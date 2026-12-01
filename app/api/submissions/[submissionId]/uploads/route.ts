import { recordSubmissionIssue } from "../../../../../lib/server/submissions/issue-log";
import { withD1RetryableErrorHandling } from "../../../../../lib/server/d1-overload";
import { env } from "cloudflare:workers";

import { requireResearchParticipant } from "../../../../../lib/server/research-access";
import { privateUploadKeyFor } from "../../../../../lib/server/storage/private-r2";
import { isSameOriginRequest } from "../../../../../lib/server/request-security";
import { hasPdfStructure, safePdfFilename } from "../../../../../lib/server/storage/pdf-validation";
import { maxAiPdfFiles } from "../../../../../lib/submission-ai-policy";
import { readBoundedBody } from "../../../../../lib/server/request-body";
import { isWithinPlayerMutationLimit } from "../../../../../lib/server/request-limits";
import { validateAnswerAttachment } from "../../../../../lib/server/submissions/answer-attachment";
import {
  getSubmissionRequirements,
  maximumPrivateUploadBytes,
} from "../../../../../lib/server/submissions/requirements";

export const dynamic = "force-dynamic";

const multipartOverheadBytes = 64 * 1024;
const maximumPdfBytes = maximumPrivateUploadBytes;
type RouteContext = { params: Promise<{ submissionId: string }> };
type UploadKind = "ai_chat_pdf" | "answer_attachment";

function response(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { headers: { "Cache-Control": "no-store" }, status });
}

function uploadKindFromForm(form: FormData): UploadKind | null {
  const rawKind = form.get("kind");
  if (rawKind === null) return "ai_chat_pdf";
  return rawKind === "ai_chat_pdf" || rawKind === "answer_attachment" ? rawKind : null;
}

async function digestHex(bytes: Uint8Array): Promise<string> {
  const copied = new Uint8Array(bytes.byteLength);
  copied.set(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", copied));
  return Array.from(digest, (value) => value.toString(16).padStart(2, "0")).join("");
}

async function uploadForm(request: Request): Promise<FormData | null> {
  const body = await readBoundedBody(request, maximumPrivateUploadBytes + multipartOverheadBytes);
  if (!body) return null;
  return new Response(body as BodyInit, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } })
    .formData().catch(() => null);
}

type UploadFile = { name: string; type: string; size: number; readBytes: () => Promise<Uint8Array<ArrayBuffer>> };

async function readUpload(request: Request): Promise<{ kind: UploadKind; file: UploadFile | null } | null> {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/pdf") {
    // Raw AI PDFs avoid buffering a multipart envelope and a second File copy.
    if (request.headers.get("X-Upload-Kind") !== "ai_chat_pdf") return null;
    let name: string;
    try { name = decodeURIComponent(request.headers.get("X-Upload-Name") ?? ""); }
    catch { return null; }
    if (!name || name.length > 1024) return null;
    const bytes = await readBoundedBody(request, maximumPdfBytes);
    if (!bytes) return null;
    return { kind: "ai_chat_pdf", file: { name, type: "application/pdf", size: bytes.byteLength, readBytes: async () => bytes as Uint8Array<ArrayBuffer> } };
  }
  // Existing open clients and historical attachment consumers remain compatible.
  const form = await uploadForm(request);
  if (!form) return null;
  const kind = uploadKindFromForm(form);
  if (!kind) return null;
  const file = form.get("file");
  return { kind, file: file instanceof File ? {
    name: file.name, type: file.type, size: file.size,
    readBytes: async () => new Uint8Array(await file.arrayBuffer()),
  } : null };
}

async function handlePOST(request: Request, context: RouteContext): Promise<Response> {
  if (!isSameOriginRequest(request)) return response({ code: "CROSS_ORIGIN_REQUEST" }, 403);
  const participant = await requireResearchParticipant(request);
  if (participant instanceof Response) return participant;
  if (!(await isWithinPlayerMutationLimit(participant.userId, "submission-upload", 12))) return response({ code: "REQUEST_RATE_LIMITED" }, 429);

  const { submissionId } = await context.params;
  const draft = await env.DB.prepare(
    "SELECT id, subgame_id, questionnaire_session_id, ai_used FROM submissions WHERE id = ? AND user_id = ? AND status = 'draft'",
  ).bind(submissionId, participant.userId).first<{ id: string; subgame_id: string; questionnaire_session_id: string | null; ai_used: number | null }>();
  if (!draft) return response({ code: "DRAFT_NOT_FOUND" }, 404);

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > maximumPrivateUploadBytes + multipartOverheadBytes) return response({ code: "PDF_SIZE_INVALID" }, 413);

  const input = await readUpload(request);
  if (!input) return response({ code: "UPLOAD_FORM_INVALID" }, 400);
  const { kind, file: formFile } = input;
  if (!formFile) return response({ code: kind === "ai_chat_pdf" ? "PDF_REQUIRED" : "ANSWER_ATTACHMENT_REQUIRED" }, 400);

  const bucket = env.PRIVATE_UPLOADS;
  if (!bucket) return response({ code: "PRIVATE_STORAGE_UNAVAILABLE" }, 503);

  if (kind === "ai_chat_pdf") {
    if (draft.ai_used !== 1) return response({ code: "AI_USAGE_REQUIRED" }, 403);
    const replace = request.headers.get("X-Replace-Upload");
    const activeFiles = await env.DB.prepare(
      "SELECT id, private_r2_key, sha256 FROM uploads WHERE submission_id = ? AND user_id = ? AND kind = 'ai_chat_pdf' AND status IN ('uploaded','accepted')",
    ).bind(submissionId, participant.userId).all<{ id: string; private_r2_key: string; sha256: string }>();
    const replacement = activeFiles.results.find(row => row.id === replace);
    if (replace && !replacement) return response({ code: "UPLOAD_NOT_FOUND" }, 404);
    if (formFile.size < 12 || formFile.size > maximumPdfBytes) return response({ code: "PDF_SIZE_INVALID" }, 413);
    if (!formFile.name.toLowerCase().endsWith(".pdf") || formFile.type !== "application/pdf") {
      return response({ code: "PDF_TYPE_INVALID" }, 400);
    }

    const bytes = await formFile.readBytes();
    if (!hasPdfStructure(bytes)) return response({ code: "PDF_SIGNATURE_INVALID" }, 400);
    const uploadId = crypto.randomUUID();
    const originalName = safePdfFilename(formFile.name);
    const key = privateUploadKeyFor({ submissionId, uploadId, userId: participant.userId });
    const checksum = await digestHex(bytes);
    const duplicate = !replace && activeFiles.results.find(row => row.sha256 === checksum);
    if (duplicate) {
      const file = await env.DB.prepare("SELECT id, original_name, bytes, status FROM uploads WHERE id=? AND status IN ('uploaded','accepted')")
        .bind(duplicate.id).first<{ id: string; original_name: string; bytes: number; status: string }>();
      if (file) return response({ upload: { ...file, name: file.original_name, kind } }, 201);
    }
    if (!replace && activeFiles.results.length >= maxAiPdfFiles) return response({ code: "UPLOAD_LIMIT_REACHED" }, 429);

    try {
      await bucket.put(key, bytes, {
        httpMetadata: { cacheControl: "private, no-store", contentType: "application/pdf" },
        customMetadata: { checksum, uploadedBy: participant.userId },
      });
      const stored = await bucket.head(key);
      if (!stored || stored.size !== bytes.byteLength || stored.customMetadata?.checksum !== checksum) {
        await bucket.delete(key);
        await recordSubmissionIssue(submissionId, participant.userId, "upload", "PRIVATE_STORAGE_INTEGRITY_FAILED");
        return response({ code: "PRIVATE_STORAGE_INTEGRITY_FAILED" }, 503);
      }
    } catch {
      await recordSubmissionIssue(submissionId, participant.userId, "upload", "PRIVATE_STORAGE_UNAVAILABLE");
      return response({ code: "PRIVATE_STORAGE_UNAVAILABLE" }, 503);
    }

    try {
      const insert = env.DB.prepare(
        `INSERT INTO uploads (
           id, submission_id, user_id, kind, private_r2_key, original_name, stored_name,
           bytes, mime_declared, mime_detected, sha256, status, uploaded_at
         ) SELECT ?, ?, ?, 'ai_chat_pdf', ?, ?, ?, ?, ?, 'application/pdf', ?, 'uploaded', CURRENT_TIMESTAMP
           WHERE EXISTS (SELECT 1 FROM submissions WHERE id = ? AND user_id = ? AND status = 'draft' AND ai_used = 1)
             AND (? IS NULL OR EXISTS (SELECT 1 FROM uploads WHERE id=? AND submission_id=? AND user_id=?
               AND kind='ai_chat_pdf' AND status IN ('uploaded','accepted')))
             AND EXISTS (SELECT 1 FROM consent_records WHERE user_id = ? AND consent_version = ?
               AND research_participation = 1 AND withdrawn_at IS NULL)
             AND (SELECT COUNT(*) FROM uploads WHERE submission_id = ? AND kind = 'ai_chat_pdf'
               AND status IN ('uploaded','accepted') AND id IS NOT ?) < ?`,
      ).bind(
        uploadId,
        submissionId,
        participant.userId,
        key,
        originalName,
        `${uploadId}.pdf`,
        bytes.byteLength,
        formFile.type.slice(0, 100) || "application/pdf",
        checksum,
        submissionId, participant.userId,
        replace, replace, submissionId, participant.userId,
        participant.userId, participant.consentVersion,
        submissionId, replace, maxAiPdfFiles,
      );
      const writes = [insert];
      if (replacement) writes.push(env.DB.prepare(
        "UPDATE uploads SET status='rejected', rejection_reason='player_removed', updated_at=CURRENT_TIMESTAMP WHERE id=? AND changes()>0",
      ).bind(replacement.id));
      writes.push(env.DB.prepare(`INSERT INTO activity_events (id,event_id,user_id,event_type,payload_json)
        SELECT ?,?,?,'ai_pdf_upload_completed','{}' WHERE EXISTS (SELECT 1 FROM uploads WHERE id=?)`)
        .bind(crypto.randomUUID(), `upload:${uploadId}`, participant.userId, uploadId));
      const [result] = await env.DB.batch(writes);
      if (!result.meta.changes) {
        await bucket.delete(key);
        return response({ code: "SUBMISSION_CHANGED" }, 409);
      }
      if (replacement) await bucket.delete(replacement.private_r2_key).catch(() => {});
    } catch (error) {
      const saved = await env.DB.prepare("SELECT id FROM uploads WHERE id = ?").bind(uploadId).first();
      if (!saved) { await bucket.delete(key); throw error; }
    }

    return response({ upload: { bytes: bytes.byteLength, id: uploadId, kind, name: originalName, status: "uploaded" } }, 201);
  }

  const requirements = await getSubmissionRequirements(env.DB, draft.subgame_id, draft.questionnaire_session_id);
  if (!requirements.requiresAnswerTextOrAttachment || !requirements.allowedAnswerAttachmentExtensions.length) {
    return response({ code: "ANSWER_ATTACHMENT_NOT_ALLOWED" }, 409);
  }
  if (/^(?:text\/html|application\/xhtml\+xml)$/i.test(formFile.type)) {
    return response({ code: "ANSWER_ATTACHMENT_TYPE_INVALID" }, 400);
  }

  const bytes = await formFile.readBytes();
  const validation = validateAnswerAttachment({ bytes, filename: formFile.name, requirements });
  if (!validation.success) return response({ code: validation.code }, validation.code === "ANSWER_ATTACHMENT_SIZE_INVALID" ? 413 : 400);

  const count = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM uploads WHERE submission_id = ? AND user_id = ? AND kind = 'answer_attachment' AND status IN ('uploaded','accepted')",
  ).bind(submissionId, participant.userId).first<{ count: number }>();
  if ((count?.count ?? 0) >= 1) return response({ code: "UPLOAD_LIMIT_REACHED" }, 429);

  const uploadId = crypto.randomUUID();
  const key = privateUploadKeyFor({
    extension: validation.extension,
    submissionId,
    uploadId,
    userId: participant.userId,
  });
  const checksum = await digestHex(bytes);

  try {
    await bucket.put(key, bytes, {
      httpMetadata: { cacheControl: "private, no-store", contentType: validation.detectedMime },
      customMetadata: { checksum, uploadedBy: participant.userId },
    });
    const stored = await bucket.head(key);
    if (!stored || stored.size !== bytes.byteLength || stored.customMetadata?.checksum !== checksum) {
      await bucket.delete(key);
      return response({ code: "PRIVATE_STORAGE_INTEGRITY_FAILED" }, 503);
    }
  } catch {
    return response({ code: "PRIVATE_STORAGE_UNAVAILABLE" }, 503);
  }

  try {
    const result = await env.DB.prepare(
      `INSERT INTO uploads (
         id, submission_id, user_id, kind, private_r2_key, original_name, stored_name,
         bytes, mime_declared, mime_detected, sha256, status, uploaded_at
       ) SELECT ?, ?, ?, 'answer_attachment', ?, ?, ?, ?, ?, ?, ?, 'uploaded', CURRENT_TIMESTAMP
         WHERE EXISTS (SELECT 1 FROM submissions WHERE id = ? AND user_id = ? AND status = 'draft')
           AND EXISTS (SELECT 1 FROM consent_records WHERE user_id = ? AND consent_version = ?
             AND research_participation = 1 AND withdrawn_at IS NULL)
           AND (SELECT COUNT(*) FROM uploads WHERE submission_id = ? AND kind = 'answer_attachment' AND status IN ('uploaded','accepted')) < 1`,
    ).bind(
      uploadId,
      submissionId,
      participant.userId,
      key,
      validation.originalName,
      `${uploadId}.${validation.extension}`,
      bytes.byteLength,
      formFile.type.slice(0, 100) || validation.detectedMime,
      validation.detectedMime,
      checksum,
      submissionId, participant.userId,
      participant.userId, participant.consentVersion,
      submissionId,
    ).run();
    if (!result.meta.changes) {
      await bucket.delete(key);
      return response({ code: "SUBMISSION_CHANGED" }, 409);
    }
    await env.DB.prepare(
      `INSERT INTO activity_events (id, event_id, user_id, event_type, subgame_id, payload_json)
       VALUES (?, ?, ?, 'submission_draft_saved', ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      `upload:${uploadId}`,
      participant.userId,
      draft.subgame_id,
      JSON.stringify({ attachment: "answer", instrumentVersion: requirements.instrumentVersion }),
    ).run();
  } catch (error) {
    const saved = await env.DB.prepare("SELECT id FROM uploads WHERE id = ?").bind(uploadId).first();
    if (!saved) await bucket.delete(key);
    throw error;
  }

  return response({
    upload: {
      bytes: bytes.byteLength,
      id: uploadId,
      kind,
      name: validation.originalName,
      status: "uploaded",
    },
  }, 201);
}

export const POST = withD1RetryableErrorHandling(handlePOST);
