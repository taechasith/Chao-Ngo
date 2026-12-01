import { env } from "cloudflare:workers";
import { withD1RetryableErrorHandling } from "../../../../../../lib/server/d1-overload";
import { requireResearchParticipant } from "../../../../../../lib/server/research-access";
import { isSameOriginRequest } from "../../../../../../lib/server/request-security";

type Context = { params: Promise<{ submissionId: string; uploadId: string }> };
const reply = (code: string, status: number) => Response.json({ code }, { status, headers: { "Cache-Control": "no-store" } });

export const GET = withD1RetryableErrorHandling(async (request: Request, context: Context) => {
  const participant = await requireResearchParticipant(request);
  if (participant instanceof Response) return participant;
  const { submissionId, uploadId } = await context.params;
  const file = await env.DB.prepare(`SELECT private_r2_key FROM uploads WHERE id=? AND submission_id=? AND user_id=?
    AND kind='ai_chat_pdf' AND status IN ('uploaded','accepted')`)
    .bind(uploadId, submissionId, participant.userId).first<{ private_r2_key: string }>();
  if (!env.PRIVATE_UPLOADS) return reply("PRIVATE_STORAGE_UNAVAILABLE", 503);
  const object = file && await env.PRIVATE_UPLOADS.get(file.private_r2_key);
  if (!object) return reply("UPLOAD_NOT_FOUND", 404);
  return new Response(object.body, { headers: {
    "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="ai-chat.pdf"',
    "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
  } });
});

export const DELETE = withD1RetryableErrorHandling(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return reply("CROSS_ORIGIN_REQUEST", 403);
  const participant = await requireResearchParticipant(request);
  if (participant instanceof Response) return participant;
  const { submissionId, uploadId } = await context.params;
  const file = await env.DB.prepare(`UPDATE uploads SET status='rejected', rejection_reason='player_removed', updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND submission_id=? AND user_id=? AND kind='ai_chat_pdf'
      AND (status IN ('uploaded','accepted') OR rejection_reason='player_removed')
      AND EXISTS (SELECT 1 FROM submissions WHERE id=? AND user_id=? AND status='draft')
    RETURNING private_r2_key`)
    .bind(uploadId, submissionId, participant.userId, submissionId, participant.userId).first<{ private_r2_key: string }>();
  if (!file) return reply("UPLOAD_NOT_FOUND", 404);
  try { await env.PRIVATE_UPLOADS.delete(file.private_r2_key); }
  catch { return reply("PRIVATE_STORAGE_UNAVAILABLE", 503); }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
});
