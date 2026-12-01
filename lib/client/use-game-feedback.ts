"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FeedbackAnswers } from "../game-feedback";
import { fetchWithDatabaseRetry } from "./database-retry.mjs";

export function useGameFeedback(id: string | undefined) {
  const [answers, setAnswers] = useState<FeedbackAnswers>({});
  const [status, setStatus] = useState("");
  const [ready, setReady] = useState(false);
  const state = useRef<{ id?: string; pending?: FeedbackAnswers }>({});
  const flight = useRef<Promise<boolean> | null>(null);

  const flush = useCallback(async (): Promise<boolean> => {
    if (flight.current) await flight.current;
    const snapshot = state.current;
    if (!snapshot.id || !snapshot.pending) return true;
    const pending = snapshot.pending;
    setStatus("กำลังบันทึกความคิดเห็น…");
    const work = (async () => {
      try {
        const response = await fetchWithDatabaseRetry(`/api/submissions/${encodeURIComponent(snapshot.id!)}/feedback`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pending),
        });
        if (!response.ok) throw new Error("feedback save failed");
        if (state.current === snapshot) {
          state.current = { id: snapshot.id };
          try { sessionStorage.removeItem(`chao-feedback:${snapshot.id}`); } catch { /* Optional storage. */ }
          setStatus("บันทึกความคิดเห็นแล้ว");
        }
        return true;
      } catch {
        if (state.current === snapshot) setStatus("ความคิดเห็นยังค้างในแท็บนี้ กรุณาลองบันทึกอีกครั้ง");
        return false;
      }
    })();
    flight.current = work;
    const ok = await work;
    if (flight.current === work) flight.current = null;
    return ok && state.current.pending ? flush() : ok;
  }, []);

  useEffect(() => {
    state.current = { id };
    setAnswers({});
    setStatus("");
    setReady(false);
    if (!id) return;
    const controller = new AbortController();
    try {
      const saved = sessionStorage.getItem(`chao-feedback:${id}`);
      if (saved) {
        const pending = JSON.parse(saved) as FeedbackAnswers;
        state.current = { id, pending };
        setAnswers(pending);
        setReady(true);
        void flush();
        return;
      }
    } catch { /* Load the server copy if browser storage is unavailable. */ }
    void fetchWithDatabaseRetry(`/api/submissions/${encodeURIComponent(id)}/feedback`, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("feedback load failed");
        const result = await response.json() as { answers: FeedbackAnswers };
        if (!controller.signal.aborted && !state.current.pending) { setAnswers(result.answers); setReady(true); }
      })
      .catch(() => { if (!controller.signal.aborted) setStatus("โหลดความคิดเห็นเดิมไม่ได้ กรุณารีเฟรชเพื่อลองใหม่"); });
    return () => controller.abort();
  }, [id, flush]);

  useEffect(() => {
    if (!state.current.pending) return;
    const timer = window.setTimeout(() => void flush(), 900);
    return () => window.clearTimeout(timer);
  }, [answers, flush]);

  useEffect(() => {
    const retry = () => void flush();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [flush]);

  function change(next: FeedbackAnswers) {
    state.current = { id, pending: next };
    setAnswers(next);
    try { sessionStorage.setItem(`chao-feedback:${id}`, JSON.stringify(next)); } catch { /* Optional storage. */ }
  }

  return { answers, change, flush, ready, status };
}
