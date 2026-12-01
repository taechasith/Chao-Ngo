import { aiPdfPolicyTh } from "../../lib/submission-ai-policy";
import { DecisionPanel } from "./interior-system";
import { InvestigativeAction } from "./investigative-action";
export const companionUrl = "https://gemini.google.com/gem/45cb7e3f0314";
export function AiCompanionNotice({ href = companionUrl, guideTarget = "case-ai" }: { href?: string; guideTarget?: string }) {
  return <DecisionPanel guideTarget={guideTarget} action={<InvestigativeAction href={href} intent="secondary" rel="noopener noreferrer" target="_blank">เปิด Gemini ↗</InvestigativeAction>} eyebrow="AI คู่คิด / GEMINI" title="การใช้ AI และการส่งบทสนทนา">
    <p>ใช้ Gemini เพื่อถาม อธิบายแนวคิด และทดสอบคำอธิบายของคุณ จากนั้นบันทึกบทสนทนาเป็น PDF เพื่อแนบตอนส่งคำตอบ</p>
    <p>{aiPdfPolicyTh}</p>
    <p>AI อาจตอบผิดได้ ตรวจคำตอบกับหลักฐานในแฟ้มคดีเสมอ คำตอบสุดท้ายยังเป็นของคุณ</p>
  </DecisionPanel>;
}
