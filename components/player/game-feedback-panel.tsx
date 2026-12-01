"use client";

import { feedbackQuestions, technicalIssues, type FeedbackAnswers } from "../../lib/game-feedback";
import { Panel } from "./panel";

export function GameFeedbackPanel({ answers, change, ready, status, disabled, flush }: {
  answers: FeedbackAnswers; change: (answers: FeedbackAnswers) => void; ready: boolean;
  status: string; disabled: boolean; flush: () => Promise<boolean>;
}) {
  const issues = Array.isArray(answers.G07) ? answers.G07 : [];
  return <Panel className="player-submission-panel" id="submission-stage-feedback">
    <h2 className="font-display text-2xl text-white">ประสบการณ์การเล่นและข้อเสนอแนะ</h2>
    <p className="mt-3 text-sm leading-6 text-white/75">ช่วยเราพัฒนา Chao-Ngo ให้ดียิ่งขึ้นด้วยความคิดเห็นจากประสบการณ์จริงของคุณ คำตอบไม่มีผลต่อคะแนนการไขคดี กรุณาตอบตามความรู้สึกจริง ใช้เวลาประมาณ 1–2 นาทีและข้ามได้ กรุณาไม่ใส่ข้อมูลส่วนบุคคลในช่องข้อความ</p>
    <div className="mt-5 grid items-start gap-4 sm:grid-cols-2">
      {feedbackQuestions.map(question => {
        if (question.id === "G08" && !issues.some(issue => issue !== "none")) return null;
        return <fieldset key={question.id} className="min-w-0 rounded-md border border-white/15 p-3 sm:p-4" disabled={!ready || disabled}>
          <legend className="max-w-full px-1 font-semibold text-white">{question.id} · {question.title}</legend>
          <p className="mb-3 text-sm leading-6 text-white/75" id={`${question.id}-prompt`}>{question.prompt}</p>
          {question.type === "text" ? <textarea aria-labelledby={`${question.id}-prompt`} className="player-input w-full min-h-24" maxLength={1500}
            value={String(answers[question.id] ?? "")} onChange={event => change({ ...answers, [question.id]: event.target.value })} />
          : question.type === "issues" ? <div className="grid gap-1">{Object.entries(technicalIssues).map(([key, label]) => <label className="flex min-h-9 items-center gap-2 text-sm" key={key}>
            <input type="checkbox" checked={issues.includes(key)} onChange={event => {
              const next = event.target.checked ? key === "none" ? ["none"] : [...issues.filter(issue => issue !== "none"), key] : issues.filter(issue => issue !== key);
              const updated = { ...answers, G07: next };
              if (!next.some(issue => issue !== "none")) delete updated.G08;
              change(updated);
            }} />{label}</label>)}</div>
          : <div className="grid gap-1">{question.options.map((label, index) => {
            const value = question.type === "choice" ? label : index === 5 ? "unsure" : index + 1;
            return <label key={label} className="flex min-h-9 items-center gap-2 text-sm">
              <input type="radio" name={question.id} checked={answers[question.id] === value}
                onChange={() => change({ ...answers, [question.id]: value })} />{typeof value === "number" ? `${value} · ` : ""}{label}
            </label>;
          })}</div>}
        </fieldset>;
      })}
    </div>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <a className="player-button" href="#submission-stage-final">{Object.keys(answers).length ? "ไปตรวจสอบและส่ง" : "ข้ามแบบประเมิน"}</a>
      <button className="player-button" type="button" disabled={!ready || disabled} onClick={() => void flush()}>บันทึกความคิดเห็น</button>
      <p className="text-sm text-white/70" role="status">{status}</p>
    </div>
  </Panel>;
}
