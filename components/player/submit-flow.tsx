"use client";

import { caseRoutes, scaleDescription } from "../../lib/question-pack";
import { useAiPreparation } from "../../lib/client/use-ai-preparation";
import { fetchWithDatabaseRetry } from "../../lib/client/database-retry.mjs";
import { type AiPreparation } from "../../lib/ai-preparation";
import { AiCompanionNotice } from "./ai-companion-notice";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { useLiveQuestionnaire, compatibleQuestion } from "../../lib/client/use-live-questionnaire";
import { useAnswerAutosave } from "../../lib/client/use-answer-autosave";
import { aiPdfPolicyTh, maxAiPdfFiles } from "../../lib/submission-ai-policy";
import { hasPdfStructure } from "../../lib/server/storage/pdf-validation";
import { GameFeedbackPanel } from "./game-feedback-panel";
import { useGameFeedback } from "../../lib/client/use-game-feedback";
import { InvestigativeAction } from "./investigative-action";
import { Panel, StatusBadge } from "./panel";

type FormQuestion = {
  id: string;
  key: string;
  options: unknown;
  promptTh: string;
  required: boolean;
  type: string;
};

export type QuestionForm = {
  id: string;
  key: string;
  completed: boolean;
  version: string;
  questions: FormQuestion[];
  responses: Record<string, unknown>;
  sessionId: string;
  title: string;
};

type UploadSummary = { bytes: number; id: string; original_name: string; status: string };
type UploadKind = "ai_chat_pdf";

type SubmissionRequirements = {
  allowedAnswerAttachmentExtensions: string[];
  instrumentVersion: string;
  maxAnswerAttachmentBytes: number;
  requiredAnswerQuestionKeys: string[];
  requiresAiChatPdf: boolean;
  requiresAnswerAttachment: boolean;
  requiresAnswerForm: boolean;
  requiresAiChatLink: boolean;
  requiresAnswerTextOrAttachment: boolean;
  requiresPosttest: boolean;
};

type SubmissionPayload = {
  preparation: AiPreparation;
  answerForm: QuestionForm | null;
  posttestForm: QuestionForm | null;
  previousAnswerForm?: QuestionForm | null;
  previousAnswerForms?: QuestionForm[];
  requirements: SubmissionRequirements;
  status: string;
  submissionId: string;
  reviewerNote?: string | null;
  upload: UploadSummary | null;
  uploads: {
    aiChatPdf: UploadSummary | null;
    aiChatPdfs: UploadSummary[];
    answerAttachment: UploadSummary | null;
  };
};

type Choice = { label: string; value: string };
type UploadResponse = {
  code?: string;
  upload?: { bytes: number; id: string; kind?: UploadKind; name: string; status: string };
};

type SubmissionCase = {
  id: string;
  eyebrow: string;
  image?: string;
  route: string;
  subtitle: string;
  title: string;
};

const maximumPdfBytes = 20 * 1024 * 1024;
const selectableCases: SubmissionCase[] = [
  {
    eyebrow: "NODE ZONE / CASE",
    id: "subgame-node-zone-quantum",
    image: "/node-zone-hero/quantum/AIenhance_CCTV.png",
    route: "/play/node-zone/quantum",
    subtitle: "THE CORRECT TRAJECTORY",
    title: "คดีควอนตัม",
  },
  {
    eyebrow: "NODE ZONE / CASE",
    id: "subgame-node-zone-space",
    image: "/node-zone-hero/space/AIenhance_CCTV.png",
    route: "/play/node-zone/space",
    subtitle: "THIRTEEN DAYS IN UTOPIA",
    title: "คดีอวกาศ",
  },
  {
    eyebrow: "K.A. CASEFILES / NETLOOD CITY",
    id: "subgame-ka-fintech",
    image: "/ka-casefiles/v2/maimee/scene-02.png",
    route: "/play/ka-casefiles/maimee",
    subtitle: "FinTech",
    title: "คดี MAIMEE",
  },
  {
    eyebrow: "K.A. CASEFILES / NETLOOD CITY",
    id: "subgame-ka-wa-ve",
    image: "/ka-casefiles/v2/wa-ve/cctv-01.png",
    route: "/play/ka-casefiles/wa-ve",
    subtitle: "Bio",
    title: "คดี WA VE",
  },
];

function caseForSubgameId(subgameId: string): SubmissionCase {
  return selectableCases.find((item) => item.id === subgameId) ?? {
    eyebrow: "SUBMISSION / CASE",
    id: subgameId,
    route: "/play",
    subtitle: "",
    title: "แฟ้มคดี",
  };
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function choices(value: unknown): Choice[] {
  return Array.isArray(value) ? value.filter((item): item is Choice =>
    typeof item === "object" && item !== null &&
    typeof (item as Choice).label === "string" && typeof (item as Choice).value === "string",
  ) : [];
}

function thaiError(code: string): string {
  const messages: Record<string, string> = {
    QUESTIONNAIRE_UPDATED: "แอดมินแก้ไขคำถามแล้ว กรุณารออัปเดตและทบทวนคำตอบก่อนส่งอีกครั้ง",
    AI_USAGE_REQUIRED: "กรุณาระบุว่าคุณได้ใช้ AI หรือไม่",
    AI_CHAT_PDF_REQUIRED: "กรุณาแนบ PDF บทสนทนากับ AI อย่างน้อย 1 ไฟล์",
    REMOVE_AI_PDFS_FIRST: "กรุณาลบไฟล์ AI ที่แนบไว้ก่อนส่งในสถานะไม่ได้ใช้ AI",
    UPLOAD_NOT_FOUND: "ไม่พบไฟล์นี้ กรุณารีเฟรชรายการ",
    PRIVATE_STORAGE_INTEGRITY_FAILED: "ไฟล์ที่เก็บไม่ตรงกับไฟล์ต้นฉบับ กรุณาลองอัปโหลดอีกครั้ง",
    AI_CHAT_LINK_REQUIRED: "กรุณาใส่ลิงก์แชร์บทสนทนากับ AI ที่ขึ้นต้นด้วย https://",
    CASE_PRETEST_REQUIRED: "กรุณาตอบแบบทดสอบก่อนเล่นของคดีนี้ก่อนเปิดหน้าส่งคำตอบ",
    SUBMISSION_ANSWERS_INCOMPLETE: "กรุณาตอบคำถามที่จำเป็นให้ครบก่อนส่ง",
    DATABASE_BUSY: "ระบบบันทึกไม่พร้อมชั่วคราว กรุณารอสักครู่แล้วลองอีกครั้ง",
    ACKNOWLEDGEMENT_REQUIRED: "กรุณายืนยันเงื่อนไขการใช้ไฟล์ PDF ก่อนอัปโหลด",
    ANSWER_ATTACHMENT_NOT_ALLOWED: "แฟ้มคดีนี้ไม่รับไฟล์แนบคำตอบ",
    ANSWER_ATTACHMENT_REQUIRED: "กรุณาเลือกไฟล์คำตอบ",
    ANSWER_ATTACHMENT_SIZE_INVALID: "ไฟล์คำตอบต้องมีขนาดไม่เกินที่คดีกำหนด",
    ANSWER_ATTACHMENT_TYPE_INVALID: "ไฟล์คำตอบต้องเป็น TXT, DOCX, PDF, PPTX, PNG, JPG หรือ JPEG ที่ตรวจสอบได้",
    ANSWER_TEXT_OR_ATTACHMENT_REQUIRED: "กรุณากรอกคำตอบในระบบให้ครบ",
    PDF_SIGNATURE_INVALID: "ไฟล์นี้ไม่ใช่ PDF ที่อ่านได้",
    PDF_SIZE_INVALID: "ไฟล์ PDF ต้องมีขนาดไม่เกิน 20 MB",
    PDF_TYPE_INVALID: "กรุณาเลือกไฟล์ PDF เท่านั้น",
    PRIVATE_STORAGE_UNAVAILABLE: "พื้นที่จัดเก็บไฟล์ส่วนตัวยังไม่พร้อมใช้งาน",
    RESEARCH_CONSENT_REQUIRED: "กรุณาให้ความยินยอมการวิจัยก่อนดำเนินการ",
    RESEARCH_DATA_EXPIRED: "ข้อมูลวิจัยของบัญชีนี้ไม่พร้อมใช้งานแล้ว",
    REQUEST_RATE_LIMITED: "คุณลองดำเนินการหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่",
    SUBMISSION_CHANGED: "สถานะการส่งคำตอบเปลี่ยนไป กรุณารีเฟรชหน้าแล้วลองใหม่",
    UNAUTHENTICATED: "เข้าสู่ระบบก่อนส่งคำตอบ",
    UPLOAD_KIND_INVALID: "ชนิดไฟล์ที่ส่งไม่ถูกต้อง",
    UPLOAD_LIMIT_REACHED: "แนบ PDF ได้สูงสุด 3 ไฟล์ กรุณาลบหรือเลือกแทนที่ไฟล์เดิม",
  };
  return messages[code] ?? "ดำเนินการไม่สำเร็จ ตรวจสอบข้อมูลแล้วลองอีกครั้ง";
}

function hasAnswer(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return value !== null && value !== undefined;
}

function SubmissionStageRail({ stages }: { stages: { href: string; label: string; number: string }[] }) {
  const [activeStage, setActiveStage] = useState(stages[0]?.href ?? "");
  const stageIds = stages.map((stage) => stage.href.slice(1)).join("|");

  useEffect(() => {
    const sections = stageIds.split("|").map((id) => document.getElementById(id)).filter((section): section is HTMLElement => Boolean(section));
    if (!sections.length) return;
    const observer = new IntersectionObserver(() => {
      const current = [...sections].reverse().find((section) => section.getBoundingClientRect().top <= window.innerHeight * 0.38);
      setActiveStage(`#${current?.id ?? sections[0].id}`);
    }, { rootMargin: "-12% 0px -58% 0px" });
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [stageIds]);

  return <nav aria-label="ส่วนของแฟ้มส่งคำตอบ" className="player-form-stages">
    {stages.map(stage => <a aria-current={activeStage === stage.href ? "step" : undefined} href={stage.href} key={stage.href} onClick={() => setActiveStage(stage.href)}><span className="player-stage-number">{stage.number}</span><span className="player-stage-label">{stage.label}</span></a>)}
  </nav>;
}

export function SubmitFlow({ initialSubgameId = "", assistantUrls }: { initialSubgameId?: string; assistantUrls?: { node: string; ka: string } }) {
  const [subgameId, setSubgameId] = useState(initialSubgameId);
  const [submission, setSubmission] = useState<SubmissionPayload | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [failedFile, setFailedFile] = useState<{ file: File; replace?: string } | null>(null);
  const [fileMessage, setFileMessage] = useState("");
  const fileBusy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [researchReady, setResearchReady] = useState<boolean | null>(null);
  const { saver, status: answerSaveState, pendingCount } = useAnswerAutosave(setMessage);
  const ai = useAiPreparation(submission?.submissionId, submission?.preparation, submission?.status === "draft");
  const feedback = useGameFeedback(submission?.status === "draft" ? submission.submissionId : undefined);
  const completedSessions = useRef(new Set<string>());
  const answersRef = useRef<Record<string, unknown>>({});
  const submissionRef = useRef<SubmissionPayload | null>(null);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  useEffect(() => {
    submissionRef.current = submission;
  }, [submission]);

  const live = useLiveQuestionnaire({
    forms: [submission?.answerForm, submission?.posttestForm].filter((form): form is QuestionForm => Boolean(form)),
    enabled: submission?.status === "draft" && !saving && !uploading,
    saver,
    onUpdate: async (old, next, pending) => {
      const current = submissionRef.current;
      if (!current || current.status !== "draft") return;
      const response = await fetch(`/api/submissions?subgameId=${encodeURIComponent(subgameId)}`, {cache:"no-store"});
      if (!response.ok) throw new Error("Unable to reload current requirements");
      const result = await response.json() as {submission:SubmissionPayload};
      const updated = result.submission;
      if (updated.previousAnswerForms) updated.previousAnswerForms = updated.previousAnswerForms.map(form => form.sessionId === old.sessionId ? {...form,responses:{...form.responses,...answersRef.current,...saver.historyAnswers(form.sessionId)}} : form);
      const values = {...answersRef.current,...next.responses,...pending};
      completedSessions.current.delete(old.sessionId);
      submissionRef.current = updated; answersRef.current = values;
      setSubmission(updated); setAnswers(values);
      void saver.flush(next.sessionId);
    },
  });

  const startDraft = useCallback(async (selectedSubgameId: string) => {
    setSubgameId(selectedSubgameId);
    setLoading(true);
    setMessage("");
    setFailedFile(null);
    setFileMessage("");
    completedSessions.current.clear();
    try {
      const response = await fetch("/api/submissions", {
        body: JSON.stringify({ subgameId: selectedSubgameId }),
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const result = await response.json() as { code?: string; submission?: SubmissionPayload };
      if (!response.ok || !result.submission) {
        setMessage(thaiError(result.code ?? (response.status === 401 ? "UNAUTHENTICATED" : "")));
        return;
      }
      setSubmission(result.submission);
      const initial = {
        ...(result.submission.answerForm?.responses ?? {}),
        ...(result.submission.posttestForm?.responses ?? {}),
      };
      for (const form of [result.submission.answerForm, result.submission.posttestForm]) {
        if (!form) continue;
        if (form.completed) saver.forget(form.sessionId);
        else Object.assign(initial, saver.restore(form.sessionId, form.questions.map(question => question.id)));
      }
      if (result.submission.status === "draft") {
        const active = result.submission.answerForm;
        for (const previous of result.submission.previousAnswerForms ?? []) {
          previous.responses = {...previous.responses,...saver.historyAnswers(previous.sessionId)};
          if (!active || previous.key !== active.key) continue;
          saver.restore(previous.sessionId, previous.questions.map(q=>q.id));
          Object.assign(initial, await saver.rebindSession(previous.sessionId,active.sessionId,(id,value)=>{
            const source=previous.questions.find(q=>q.id===id); const target=active.questions.find(q=>q.key===source?.key);
            return source && target && compatibleQuestion(source,target,value) ? target.id : undefined;
          }));
          previous.responses = {...previous.responses,...saver.historyAnswers(previous.sessionId)};
        }
      }
      void saver.flush();
      answersRef.current = initial;
      setAnswers(initial);
    } catch {
      setMessage("เชื่อมต่อระบบไม่ได้ ลองอีกครั้งเมื่อเครือข่ายพร้อม");
    } finally {
      setLoading(false);
    }
  }, [saver]);

  useEffect(() => {
    void fetch("/api/research-consent/notice", { credentials: "same-origin" })
      .then(async (response) => response.ok
        ? await response.json() as {
            collectionEnabled?: boolean;
          }
        : null)
      .then((payload) => {
        setResearchReady(Boolean(payload?.collectionEnabled));
      })
      .catch(() => setResearchReady(false));
  }, []);

  useEffect(() => {
    if (researchReady && initialSubgameId) void startDraft(initialSubgameId);
  }, [initialSubgameId, researchReady, startDraft]);

  function changeAnswer(sessionId: string, questionId: string, value: unknown) {
    const next = { ...answersRef.current, [questionId]: value };
    answersRef.current = next;
    setAnswers(next);
    setMessage("");
    saver.enqueue(sessionId, questionId, value);
  }

  async function completeForm(form: QuestionForm | null, requiredQuestionKeys: string[] = []): Promise<boolean> {
    if (await live.refresh()) return false;
    if (!form || form.completed || completedSessions.current.has(form.sessionId)) return true;
    setMessage("");
    const missingText = form.questions.some((question) => {
      if (!requiredQuestionKeys.includes(question.key)) return false;
      const value = answersRef.current[question.id];
      return typeof value !== "string" || !value.trim();
    });
    if (missingText) {
      setMessage(submissionRef.current?.requirements.requiresAnswerForm ? "กรุณาตอบคำถามที่จำเป็นให้ครบก่อนบันทึก" : "กรุณากรอกคำตอบในระบบให้ครบ หรือเลือกส่งไฟล์คำตอบแทน");
      return false;
    }
    if (!(await saver.flush(form.sessionId))) return false;
    try {
      const response = await fetch(`/api/questionnaire-sessions/${form.sessionId}/complete`, {
        credentials: "same-origin",
        method: "POST",
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({})) as { code?: string };
        setMessage(response.status === 401 || result.code === "UNAUTHENTICATED"
          ? "กรุณาเข้าสู่ระบบอีกครั้ง แล้วลองบันทึกแบบสอบถามใหม่ คำตอบของคุณยังอยู่"
          : response.status >= 500
            ? "ระบบยังบันทึกแบบสอบถามไม่ได้ กรุณาลองอีกครั้งภายหลัง คำตอบของคุณยังอยู่"
            : result.code === "QUESTIONNAIRE_INCOMPLETE"
              ? "ตอบคำถามที่จำเป็นให้ครบก่อนดำเนินการต่อ"
              : thaiError(result.code ?? ""));
        return false;
      }
    } catch {
      setMessage("เชื่อมต่อระบบไม่ได้ ลองบันทึกแบบสอบถามอีกครั้งเมื่อเครือข่ายพร้อม คำตอบของคุณยังอยู่");
      return false;
    }
    completedSessions.current.add(form.sessionId);
    setSubmission(current => current ? { ...current,
      answerForm: current.answerForm?.sessionId === form.sessionId ? { ...current.answerForm, completed: true } : current.answerForm,
      posttestForm: current.posttestForm?.sessionId === form.sessionId ? { ...current.posttestForm, completed: true } : current.posttestForm,
    } : current);
    saver.forget(form.sessionId);
    return true;
  }

  async function uploadFile(file: File | undefined, replace?: string) {
    const current = submissionRef.current;
    if (!current || !file || fileBusy.current || ai.aiCompanionUsed !== true) return;
    setFailedFile(null);
    if (file.size < 12 || file.size > maximumPdfBytes) { setFileMessage(thaiError("PDF_SIZE_INVALID")); return; }
    if (!file.name.toLowerCase().endsWith(".pdf") || (file.type && file.type !== "application/pdf")) {
      setFileMessage(thaiError("PDF_TYPE_INVALID")); return;
    }

    fileBusy.current = true;
    setUploading(true);
    setUploadProgress(null);
    setFileMessage("กำลังตรวจสอบไฟล์และอัปโหลด…");
    try {
      if (!hasPdfStructure(new Uint8Array(await file.arrayBuffer()))) {
        setFileMessage(thaiError("PDF_SIGNATURE_INVALID")); return;
      }
      if (!(await ai.flush())) throw new Error("AI_USAGE_REQUIRED");
      const path = `/api/submissions/${current.submissionId}/uploads`;
      const uploaded = await new Promise<UploadResponse["upload"]>((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open("POST", path);
        request.setRequestHeader("Content-Type", "application/pdf");
        request.setRequestHeader("X-Upload-Kind", "ai_chat_pdf");
        request.setRequestHeader("X-Upload-Name", encodeURIComponent(file.name));
        if (replace) request.setRequestHeader("X-Replace-Upload", replace);
        request.responseType = "json";
        request.upload.addEventListener("progress", event => {
          if (event.lengthComputable) setUploadProgress(Math.round((event.loaded / event.total) * 100));
        });
        request.addEventListener("error", () => reject(new Error("UPLOAD_NETWORK_ERROR")));
        request.addEventListener("load", () => {
          const body = request.response as UploadResponse | null;
          if (request.status >= 200 && request.status < 300 && body?.upload) resolve(body.upload);
          else reject(new Error(body?.code ?? "UPLOAD_FAILED"));
        });
        request.send(file);
      });
      if (!uploaded) throw new Error("UPLOAD_FAILED");
      const entry = { id: uploaded.id, bytes: uploaded.bytes, original_name: uploaded.name, status: uploaded.status };
      setSubmission(value => {
        if (value?.submissionId !== current.submissionId) return value;
        const files = [entry, ...value.uploads.aiChatPdfs.filter(item => item.id !== replace && item.id !== entry.id)];
        return { ...value, upload: entry, uploads: { ...value.uploads, aiChatPdf: entry, aiChatPdfs: files } };
      });
      setFileMessage("บันทึก PDF แล้ว");
    } catch (error) {
      const code = error instanceof Error ? error.message : "UPLOAD_FAILED";
      setFileMessage(code === "UPLOAD_NETWORK_ERROR" ? "อัปโหลดไม่สำเร็จ ตรวจสอบเครือข่ายแล้วลองใหม่" : thaiError(code));
      setFailedFile({ file, replace });
    } finally {
      fileBusy.current = false;
      setUploading(false);
      setUploadProgress(null);
    }
  }

  async function removePdf(uploadId: string) {
    const current = submissionRef.current;
    if (!current || fileBusy.current) return;
    fileBusy.current = true;
    setUploading(true);
    setFailedFile(null);
    try {
      const response = await fetchWithDatabaseRetry(`/api/submissions/${current.submissionId}/uploads/${uploadId}`, { method: "DELETE" });
      if (!response.ok) throw new Error("remove failed");
      setSubmission(value => {
        if (value?.submissionId !== current.submissionId) return value;
        const files = value.uploads.aiChatPdfs.filter(item => item.id !== uploadId);
        return { ...value, upload: files[0] ?? null, uploads: { ...value.uploads, aiChatPdf: files[0] ?? null, aiChatPdfs: files } };
      });
      setFileMessage("ลบไฟล์แล้ว");
    } catch {
      setFileMessage("ยังลบไฟล์ไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      fileBusy.current = false;
      setUploading(false);
    }
  }

  async function finalize() {
    if (await live.refresh()) return;
    const current = submissionRef.current;
    if (!current || fileBusy.current) return;
    setSaving(true);
    setMessage("");
    try {
      if (ai.aiCompanionUsed === null) { setMessage(thaiError("AI_USAGE_REQUIRED")); return; }
      if (!(await ai.flush())) { setMessage("ยังบันทึกข้อมูล AI ไม่ครบ กรุณาตรวจลิงก์หรือลองบันทึกใหม่ก่อนส่ง"); return; }
      if (!(await feedback.flush())) { setMessage("ความคิดเห็นยังค้างบันทึก กรุณาลองบันทึกอีกครั้งก่อนส่ง"); return; }
      for (const form of [current.answerForm, current.posttestForm]) {
        if (form && !(await saver.flush(form.sessionId))) {
          setMessage("ยังมีคำตอบค้างบันทึก กรุณาลองอีกครั้งก่อนส่ง");
          return;
        }
      }
      if (
        current.requirements.requiresAnswerTextOrAttachment &&
        !(await completeForm(current.answerForm, current.requirements.requiredAnswerQuestionKeys))
      ) return;
      if (current.requirements.requiresPosttest && !(await completeForm(current.posttestForm))) return;
      const response = await fetch(`/api/submissions/${current.submissionId}/finalize`, {
        credentials: "same-origin",
        method: "POST",
      });
      const result = await response.json() as { code?: string; status?: string };
      if (!response.ok) {
        setMessage(thaiError(result.code ?? ""));
        return;
      }
      setSubmission((value) => value ? {
        ...value, status: "submitted", preparation: { aiCompanionUsed: ai.aiCompanionUsed, researchConsent: ai.researchConsent, additionalAiLinks: ai.linksText.split(/\r?\n/).map(link => link.trim()).filter(Boolean) },
        answerForm: value.answerForm ? { ...value.answerForm, responses: { ...answersRef.current } } : null,
        posttestForm: value.posttestForm ? { ...value.posttestForm, responses: { ...answersRef.current } } : null,
      } : value);
      setMessage("ส่งคำตอบแล้ว ระบบบันทึกความคืบหน้าของคุณเรียบร้อย");
    } catch {
      setMessage("ส่งคำตอบไม่ได้ในขณะนี้ ลองอีกครั้งเมื่อเครือข่ายพร้อม");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <Panel><p role="status">กำลังเปิดแฟ้มส่งคำตอบ…</p></Panel>;

  if (researchReady === null) return <Panel><p role="status">กำลังตรวจสอบสถานะการส่งคำตอบ…</p></Panel>;

  if (!researchReady) {
    return (
      <section className="player-submit-locked" data-player-reveal="primary">
        <article className="player-locked-dossier">
          <StatusBadge>SUBMISSION / LOCKED</StatusBadge>
          <h1>ยังส่งคำตอบไม่ได้</h1>
          <p>ระบบรับคำตอบของงานวิจัยกำลังเตรียมเปิดใช้งาน</p>
          <div className="player-locked-reason">
            <strong>สิ่งที่กำลังรอ</strong>
            <p>การส่งคำตอบจะเปิดเมื่อการตั้งค่าฝั่งงานวิจัยและสิทธิ์เข้าร่วมพร้อม</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link className="player-button player-button--primary" href="/play">กลับไปที่แฟ้มคดี</Link>
            <Link className="player-button" href="/profile">ดูความคืบหน้า</Link>
          </div>
        </article>
        <aside className="player-locked-rail" aria-label="ลำดับเมื่อระบบพร้อม">
          <span><b>01</b>เลือกคดี</span>
          <span><b>02</b>สำรวจหลักฐาน</span>
          <span><b>03</b>ส่งคำตอบตามเงื่อนไขของคดี</span>
        </aside>
      </section>
    );
  }

  if (!submission) {
    return (
      <div className="player-content">
        <header className="player-page-heading" data-player-reveal="heading">
          <StatusBadge>ส่งคำตอบ / CASEFILE</StatusBadge>
          <h1 className="font-display text-3xl text-white sm:text-4xl">เมื่อคุณคิดว่ารู้คำตอบแล้ว</h1>
          <p className="max-w-2xl text-sm leading-6 text-white/70">เลือกคดีที่ทำเสร็จแล้ว จากนั้นส่งคำตอบตามเงื่อนไขของแฟ้มคดีนั้น</p>
        </header>
        <div className="player-submission-choices" data-guide="submit-case" data-player-reveal="primary">
          {selectableCases.map((item, index) => (
            <button className="player-choice" key={item.id} onClick={() => void startDraft(item.id)} type="button">
              {item.image ? <img alt="" aria-hidden="true" className="player-choice-image" src={item.image} /> : null}
              <span className="player-choice-index">CASE / {String(index + 1).padStart(2, "0")}</span>
              <span className="player-eyebrow">{item.eyebrow}</span>
              <strong>{item.title}</strong>
              <span className="player-choice-subtitle">{item.subtitle}</span>
              <span className="player-choice-action">เปิดแฟ้มส่งคำตอบ <span aria-hidden="true">↗</span></span>
            </button>
          ))}
        </div>
        {message ? <p aria-live="polite" className="text-sm text-red-200">{message} {subgameId && caseRoutes[subgameId] ? <Link className="underline" href={caseRoutes[subgameId]}>กลับไปเปิดคดีและทำแบบทดสอบก่อนเล่น</Link> : <Link className="underline" href="/login">เข้าสู่ระบบ</Link>}</p> : null}
      </div>
    );
  }

  if (["submitted", "accepted", "needs_revision"].includes(submission.status)) {
    const needsRevision = submission.status === "needs_revision";
    return <div className="player-content"><Panel>
      <StatusBadge>{needsRevision ? "รอแก้ไข" : submission.status === "accepted" ? "ผ่านการตรวจแล้ว" : "ส่งแล้ว"}</StatusBadge>
      <h1 className="mt-4 font-display text-3xl text-white">{needsRevision ? "มีคำตอบที่ต้องแก้ไข" : "คำตอบของคุณถูกบันทึกแล้ว"}</h1>
      <p className="mt-3 text-sm leading-6 text-white/70">{caseForSubgameId(subgameId).title} · เลขที่งานส่ง {submission.submissionId}</p>
      {submission.preparation.additionalAiLinks.length ? <section className="mt-5"><h2 className="text-lg">ลิงก์ AI อื่นที่ส่งไว้</h2><ul className="mt-3 grid gap-2">{submission.preparation.additionalAiLinks.map(link => <li className="break-all" key={link}><a className="underline" href={link} target="_blank" rel="noopener noreferrer">{link}</a></li>)}</ul></section> : null}
      {submission.reviewerNote ? <p className="mt-4 whitespace-pre-wrap border border-white/20 p-4 text-sm leading-6 text-white/85">หมายเหตุจากผู้ดูแล: {submission.reviewerNote}</p> : null}
      {needsRevision ? <><p className="mt-4 text-sm leading-6 text-white/70">สร้างแบบร่างใหม่จากคำตอบเดิมเพื่อแก้ไข งานที่ส่งครั้งก่อนจะยังเก็บไว้ หากส่งเป็นไฟล์ให้แนบไฟล์ฉบับแก้ไขอีกครั้ง</p><InvestigativeAction className="mt-5" disabled={saving} onClick={() => void (async () => {
        setSaving(true); setMessage("");
        try {
          const response = await fetch(`/api/submissions/${encodeURIComponent(submission.submissionId)}/revise`, { method: "POST", credentials: "same-origin" });
          if (!response.ok) throw new Error("สร้างแบบร่างแก้ไขไม่ได้ กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง");
          await startDraft(subgameId);
        } catch (error) { setMessage(error instanceof Error ? error.message : "เชื่อมต่อไม่ได้"); }
        finally { setSaving(false); }
      })()}> {saving ? "กำลังสร้างแบบร่าง…" : "แก้ไขคำตอบ"}</InvestigativeAction></> : null}
      {message ? <p className="mt-4 text-sm text-red-200" role="alert">{message}</p> : null}
      <p className="mt-5 text-sm text-white/70"><Link className="underline" href="/profile">ดูความคืบหน้าที่โปรไฟล์</Link></p>
    </Panel>
      {[submission.answerForm, submission.posttestForm].filter((form): form is QuestionForm => Boolean(form)).map(form => <Panel key={form.sessionId}><h2 className="font-display text-xl text-white">{form.title}</h2><div className="mt-5 grid gap-4">{form.questions.map((question, index) => {
        const value = form.responses[question.id];
        const label = (item: unknown) => choices(question.options).find(option => option.value === item)?.label ?? String(item);
        const text = value === undefined || value === null ? "ไม่ได้กรอก" : Array.isArray(value) ? value.map(label).join(" · ") : label(value);
        return <article className="border border-white/15 p-4" key={question.id}><h3 className="text-sm leading-6 text-white/70">Q{String(index + 1).padStart(2, "0")} · {question.promptTh}</h3><p className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-white">{text}</p></article>;
      })}</div></Panel>)}
      {[submission.uploads.answerAttachment, ...submission.uploads.aiChatPdfs].some(Boolean) ? <Panel><h2 className="font-display text-xl text-white">ไฟล์ที่บันทึกไว้</h2>{[submission.uploads.answerAttachment, ...submission.uploads.aiChatPdfs].map(file => file ? <p className="mt-3 break-words text-sm text-white/75" key={file.id}>{file.original_name} · {formatFileSize(file.bytes)}</p> : null)}</Panel> : null}
    </div>;
  }

  const activeCase = caseForSubgameId(subgameId);
  const stages = [
    { href: "#submission-stage-case", label: "คดีที่กำลังส่ง", number: "01" },
    ...(submission.answerForm ? [{ href: "#submission-stage-answer", label: "คำตอบ", number: "02" }] : []),
    ...(submission.posttestForm && submission.requirements.requiresPosttest ? [{ href: "#submission-stage-posttest", label: "post-test", number: "03" }] : []),
    { href: "#submission-stage-ai-pdf", label: "AI Chat PDF", number: "04" },
    { href: "#submission-stage-feedback", label: "ประสบการณ์การเล่น", number: "05" },
    { href: "#submission-stage-final", label: "ตรวจสอบและส่ง", number: "06" },
  ];
  const pdfs = submission.uploads.aiChatPdfs;

  return (
    <div className="player-content">
      <header className="player-page-heading" data-player-reveal="heading">
        <StatusBadge>SUBMISSION / READY</StatusBadge>
        <h1>เมื่อคุณคิดว่ารู้คำตอบแล้ว</h1>
        <p className="text-sm text-white/65">แบบร่างบันทึกอัตโนมัติเมื่อคุณเปลี่ยนคำตอบ</p>
      </header>
      <AiCompanionNotice href={subgameId.startsWith("subgame-ka-") ? assistantUrls?.ka : assistantUrls?.node} />
      <SubmissionStageRail stages={stages} />
        <div aria-live="polite" className="player-system-note">
          <p>{answerSaveState === "error" ? `มีคำตอบค้างบันทึก ${pendingCount} รายการ` : pendingCount ? "กำลังบันทึกคำตอบ…" : answerSaveState === "saved" ? "บันทึกคำตอบล่าสุดแล้ว" : "คำตอบจะบันทึกอัตโนมัติ"}</p>
          {pendingCount ? <button className="player-button" onClick={() => { setMessage(""); void saver.flush(); }} type="button">บันทึกตอนนี้ / ลองอีกครั้ง</button> : null}
        </div>
      <section className="player-submission-case" id="submission-stage-case">
        {activeCase.image ? <img alt="" aria-hidden="true" className="player-submission-case-image" src={activeCase.image} /> : null}
        <div className="player-submission-case-content">
          <span className="player-eyebrow">กำลังบันทึกคำให้การ / {activeCase.eyebrow}</span>
          <h2>{activeCase.title}</h2>
          <p>{activeCase.subtitle || "อ่านหลักฐานให้ครบก่อนสรุปคำตอบ"}</p>
          <Link className="player-text-action" href={activeCase.route}>↗ กลับไปเปิดหลักฐาน</Link>
        </div>
        <span aria-hidden="true" className="player-submission-case-mark">CASE<br />FILE</span>
      </section>
      {(submission.previousAnswerForms ?? (submission.previousAnswerForm ? [submission.previousAnswerForm] : [])).map(form => <details className="player-system-note" key={form.sessionId}>
        <summary className="cursor-pointer">ดูคำตอบฉบับก่อนหน้า · {form.version}</summary>
        <p className="mt-3 text-sm text-white/65">คำตอบที่ตรงกับแบบใหม่ถูกคัดลอกมาให้แล้ว กรุณาตรวจทาน คำตอบเดิมยังเก็บไว้ด้านล่าง</p>
        {form.questions.map(question => <div className="mt-4" key={question.id}>
          <p className="font-semibold">{question.promptTh}</p>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm text-white/70">{String(form.responses[question.id] ?? "ยังไม่ได้ตอบ")}</p>
        </div>)}
      </details>)}
      {live.notice ? <p role="status" className="player-system-note">{live.notice}</p> : null}
      {live.updating ? <p role="status">กำลังอัปเดตคำถาม… คำตอบที่กรอกไว้ยังอยู่</p> : null}
      {submission.answerForm ? (
        <fieldset className="contents" disabled={live.updating}><QuestionnairePanel
          answers={answers}
          form={submission.answerForm}
          guideTarget="submit-answer"
          key={submission.answerForm.sessionId}
          onChange={changeAnswer}
          onComplete={completeForm}
          errorMessage={message}
          requiredQuestionKeys={submission.requirements.requiredAnswerQuestionKeys}
          sectionId="submission-stage-answer"
          stage="02"
        /></fieldset>
      ) : null}
      {submission.posttestForm && submission.requirements.requiresPosttest ? (
        <fieldset className="contents" disabled={live.updating}><QuestionnairePanel
          answers={answers}
          form={submission.posttestForm}
          guideTarget="submit-posttest"
          key={submission.posttestForm.sessionId}
          onChange={changeAnswer}
          onComplete={completeForm}
          errorMessage={message}
          sectionId="submission-stage-posttest"
          stage="03"
        /></fieldset>
      ) : null}
      <Panel className="player-submission-panel" data-guide="submit-ai-pdf" id="submission-stage-ai-pdf">
        <h2 className="font-display text-2xl text-white">ไฟล์ PDF บทสนทนากับ AI</h2>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-white/75">{aiPdfPolicyTh}</p>
        <fieldset className="mt-4 grid gap-2" disabled={saving || uploading}>
          <legend className="mb-2 font-semibold">คุณได้ใช้ AI ระหว่างสืบสวนคดีนี้หรือไม่</legend>
          {[true, false].map(used => <label key={String(used)} className="flex min-h-10 items-center gap-2">
            <input type="radio" name="ai-used" checked={ai.aiCompanionUsed === used}
              onChange={() => { setFailedFile(null); setFileMessage(""); ai.change(used ? { aiCompanionUsed: true } : { aiCompanionUsed: false, researchConsent: false, linksText: "" }); }} />
            {used ? "ใช้ AI" : "ไม่ได้ใช้ AI"}
          </label>)}
        </fieldset>
        {ai.aiCompanionUsed === true ? <div className="mt-4 grid gap-4">
          <p className="text-sm leading-6 text-white/75">ทีมวิจัยศึกษาวิธีตั้งคำถาม วิเคราะห์หลักฐาน และเรียนรู้ร่วมกับ AI จากไฟล์ที่คุณอนุญาตให้ใช้ ไฟล์ทุกฉบับเก็บในพื้นที่ส่วนตัว แนบได้สูงสุด {maxAiPdfFiles} ไฟล์ ขนาดไม่เกิน 20 MB ต่อไฟล์</p>
          <label className="flex items-start gap-2 text-sm leading-6">
            <input className="mt-1" type="checkbox" checked={ai.researchConsent} disabled={saving || uploading}
              onChange={event => ai.change({ researchConsent: event.currentTarget.checked })} />
            ฉันยินยอมให้ทีมวิจัยที่ได้รับอนุญาตนำไฟล์บทสนทนาของงานส่งนี้ไปใช้ในการวิจัย (สมัครใจ ส่งคำตอบได้แม้ไม่เลือก)
          </label>
          {pdfs.length < maxAiPdfFiles ? <label className="player-attachment-zone grid gap-2 text-sm">
            เพิ่มไฟล์ PDF
            <input className="w-full min-w-0" type="file" accept="application/pdf,.pdf" disabled={uploading || saving}
              onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void uploadFile(file); }} />
          </label> : null}
        </div> : null}
        {pdfs.length ? <ul className="mt-4 grid gap-2">
          {pdfs.map(file => <li key={file.id} className="flex flex-wrap items-center gap-3 rounded-md border border-white/15 p-3 text-sm">
            <a className="break-all underline" href={`/api/submissions/${submission.submissionId}/uploads/${file.id}`}>{file.original_name} · {formatFileSize(file.bytes)}</a>
            {ai.aiCompanionUsed === true ? <label className="player-button cursor-pointer">แทนที่
              <input aria-label={`แทนที่ ${file.original_name}`} className="sr-only" type="file" accept="application/pdf,.pdf" disabled={uploading || saving}
                onChange={event => { const next = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void uploadFile(next, file.id); }} />
            </label> : null}
            <button aria-label={`ลบ ${file.original_name}`} className="player-button" type="button" disabled={uploading || saving} onClick={() => void removePdf(file.id)}>ลบ</button>
          </li>)}
        </ul> : null}
        {ai.aiCompanionUsed === false && pdfs.length > 0 ? <p className="mt-3 text-sm text-orange-200">{thaiError("REMOVE_AI_PDFS_FIRST")}</p> : null}
        <p className="mt-3 text-sm text-white/75" role="status">{uploading && uploadProgress !== null ? `กำลังอัปโหลด ${uploadProgress}%` : fileMessage || ai.status}</p>
        {failedFile ? <button className="player-button mt-3" disabled={uploading || saving} type="button" onClick={() => void uploadFile(failedFile.file, failedFile.replace)}>ลองอัปโหลดอีกครั้ง</button> : null}
      </Panel>
      <GameFeedbackPanel {...feedback} disabled={saving} />
      <section className="player-submission-review" data-guide="submit-final" id="submission-stage-final">
        <span className="player-eyebrow">FINAL / ตรวจสอบและส่ง</span>
        <h2>พร้อมยืนยันสิ่งที่คุณคิดแล้วหรือยัง?</h2>
        <p>ตรวจคำตอบและแบบทดสอบของคดีให้ครบก่อนส่ง</p>
        <p className="player-upload-state">{ai.aiCompanionUsed === true ? `ใช้ AI · แนบ PDF ${pdfs.length} ไฟล์`
          : ai.aiCompanionUsed === false ? "ไม่ได้ใช้ AI" : "ยังไม่ได้ระบุการใช้ AI"}</p>
        {message ? <p aria-live="polite" className="mt-4 text-sm text-red-200">{message}</p> : null}
        <InvestigativeAction className="mt-6 w-full sm:w-auto" disabled={ai.aiCompanionUsed === null || live.updating || saving || uploading || (ai.aiCompanionUsed ? !pdfs.length : pdfs.length > 0)} onClick={() => void finalize()}>
          {saving ? "กำลังส่งคำตอบ…" : "ส่งคำตอบ"}
        </InvestigativeAction>
        <p className="mt-3 text-xs leading-5 text-white/50">ยังไม่มั่นใจ? กลับไปเปิดหลักฐานได้ทุกเมื่อ</p>
      </section>
    </div>
  );
}

export function QuestionnairePanel({
  answers,
  form,
  errorMessage,
  guideTarget,
  onChange,
  onComplete,
  requiredQuestionKeys = [],
  sectionId,
  stage,
}: {
  answers: Record<string, unknown>;
  form: QuestionForm;
  errorMessage: string;
  guideTarget: string;
  onChange: (sessionId: string, questionId: string, value: unknown) => void;
  onComplete: (form: QuestionForm, requiredQuestionKeys?: string[]) => Promise<boolean>;
  requiredQuestionKeys?: string[];
  sectionId: string;
  stage: string;
}) {
  const [locallyComplete, setComplete] = useState(form.completed);
  const complete = form.completed || locallyComplete;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const visibleQuestions = form.questions.filter(question => question.key !== "ai_chat_link");
  const answeredCount = visibleQuestions.filter((question) => hasAnswer(answers[question.id])).length;
  const questionCount = visibleQuestions.length;

  return (
    <Panel className="player-questionnaire" data-guide={guideTarget} id={sectionId}>
      <div className="player-questionnaire-heading">
        <div><span className="player-eyebrow">{stage} / {stage === "02" ? "คำตอบของคุณ" : stage === "PRE" ? "ก่อนเล่น" : "POST-TEST"}</span><h2>{form.title}</h2></div>
        <div aria-label={`กรอกแล้ว ${answeredCount} จาก ${questionCount} ข้อ`} className="player-questionnaire-count"><strong>{String(answeredCount).padStart(2, "0")}</strong><span>/ {String(questionCount).padStart(2, "0")} ข้อที่กรอก</span></div>
      </div>
      <div aria-label={`ความคืบหน้าการกรอก ${answeredCount} จาก ${questionCount} ข้อ`} aria-valuemax={questionCount} aria-valuemin={0} aria-valuenow={answeredCount} className="player-questionnaire-progress" role="progressbar"><span style={{ width: `${questionCount ? answeredCount / questionCount * 100 : 0}%` }} /></div>
      <p className="player-questionnaire-help">{stage === "03" && form.version.startsWith("CQ-ADMIN-2.0") ? "คำถามต่อไปนี้ใช้ศึกษาความเข้าใจหลังสืบสวน โปรดตอบด้วยความเข้าใจของตัวเองโดยไม่เปิด AI หรือเอกสารช่วยระหว่างทำแบบทดสอบ หากไม่ทราบเลือก “ยังไม่แน่ใจ” ได้" : form.questions.some(question => question.key === "ai_chat_link") ? "ตอบคำถามทั้ง 5 ข้อ พร้อมใส่ลิงก์ AI ในส่วนที่ 6 ด้านล่าง คำตอบบันทึกอัตโนมัติ" : "อ่านคำถามทีละข้อ แล้วบันทึกแบบสอบถามเมื่อพร้อม"}</p>
      <div className="player-question-list">
        {visibleQuestions.map((question, index) => {
          const required = question.required || requiredQuestionKeys.includes(question.key);
          const answered = hasAnswer(answers[question.id]);
          const promptId = `question-${form.sessionId}-${question.id}`;
          return (
            <fieldset aria-labelledby={promptId} className="player-question text-sm leading-6 text-white/85" data-answered={answered} disabled={complete} key={question.id}>
              <div className="player-question-heading" id={promptId}><span className="player-question-number">Q{String(index + 1).padStart(2, "0")}</span><span className="player-question-prompt">{question.promptTh}{required ? <span className="ml-1 text-orange-200">*</span> : null}</span></div>
              {question.key === "ai_chat_link" ? <p className="text-sm leading-6 text-white/65">กดแชร์บทสนทนาใน AI ที่คุณใช้ แล้วคัดลอกลิงก์ https:// มาใส่ที่นี่ ลิงก์นี้จะไม่เผยแพร่สาธารณะ ใช้สำหรับงานวิจัยโดยทีมที่ได้รับสิทธิ์เท่านั้น</p> : null}
              {question.type === "scale" ? <p className="text-sm text-white/65">{scaleDescription(question.options) || "1 = มั่นใจน้อยที่สุด · 5 = มั่นใจมากที่สุด"}</p> : null}
              <span className="player-question-state">{answered ? "กรอกแล้ว" : required ? "รอคำตอบ" : "ข้ามได้"}</span>
              {question.type === "scale" ? (
                <span className="grid grid-cols-5 gap-2">
                  {Array.from({ length: 5 }, (_, index) => index + 1).map((value) => (
                    <label className="player-scale-option" key={value}>
                      <input aria-label={`${question.promptTh}: ${value}`} checked={answers[question.id] === value} className="sr-only" name={question.id} onChange={() => onChange(form.sessionId, question.id, value)} type="radio" />{value}
                    </label>
                  ))}
                </span>
              ) : question.type === "single" ? (
                <select aria-label={question.promptTh} className="player-input" name={question.id} value={typeof answers[question.id] === "string" ? String(answers[question.id]) : ""} onChange={(event) => onChange(form.sessionId, question.id, event.currentTarget.value)}>
                  <option value="">เลือกคำตอบ</option>
                  {choices(question.options).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              ) : question.type === "multi" ? (
                <span className="grid gap-2">
                  {choices(question.options).map((option) => {
                    const selected = Array.isArray(answers[question.id]) ? answers[question.id] as string[] : [];
                    return <label className="player-option" key={option.value}><input checked={selected.includes(option.value)} name={question.id} onChange={(event) => onChange(form.sessionId, question.id, event.target.checked ? [...selected, option.value] : selected.filter((item) => item !== option.value))} type="checkbox" /><span>{option.label}</span></label>;
                  })}
                </span>
              ) : question.type === "short" ? (
                <input aria-label={question.promptTh} className="player-input" name={question.id} type={question.key === "ai_chat_link" ? "url" : "text"} placeholder={question.key === "ai_chat_link" ? "https://…" : undefined} maxLength={500} value={typeof answers[question.id] === "string" ? String(answers[question.id]) : ""} onChange={(event) => onChange(form.sessionId, question.id, event.currentTarget.value)} />
              ) : (
                <textarea aria-label={question.promptTh} className="player-input min-h-32 resize-y leading-6" name={question.id} maxLength={4000} value={typeof answers[question.id] === "string" ? String(answers[question.id]) : ""} onChange={(event) => onChange(form.sessionId, question.id, event.currentTarget.value)} />
              )}
            </fieldset>
          );
        })}
      </div>
      {saveError ? <p className="mt-4 text-sm text-red-200" role="alert">{errorMessage || "ยังบันทึกส่วนนี้ไม่ได้ กรุณาลองอีกครั้ง"}</p> : null}
      <button className="player-button mt-6 w-full sm:w-auto" disabled={saving || complete} onClick={async () => {
        setSaving(true);
        setSaveError(false);
        try { const ok = await onComplete(form, requiredQuestionKeys); setComplete(ok); setSaveError(!ok); }
        catch { setSaveError(true); }
        finally { setSaving(false); }
      }} type="button">
        {complete ? "บันทึกแล้ว" : saving ? "กำลังบันทึก…" : stage === "PRE" ? "บันทึกและเปิดแฟ้มคดี" : "บันทึกแบบสอบถาม"}
      </button>
    </Panel>
  );
}
