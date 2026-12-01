export const feedbackVersion = "game-feedback-v1";

export const technicalIssues = {
  none: "ไม่พบปัญหา",
  login: "เข้าสู่ระบบไม่ได้หรือบัญชีหลุด",
  slow: "เว็บไซต์โหลดช้าหรือค้าง",
  navigation: "ปุ่มหรือเมนูไม่ทำงาน",
  evidence: "เปิดหรืออ่านหลักฐานไม่ได้",
  credits: "ระบบเครดิตหรือการซื้อหลักฐานผิดปกติ",
  lost_progress: "ข้อมูลหรือความคืบหน้าที่บันทึกไว้สูญหาย",
  ai_assistant: "ไม่สามารถเข้าถึง AI Assistant",
  upload: "อัปโหลดไฟล์ไม่สำเร็จ",
  submission: "ส่งคำตอบไม่สำเร็จ",
  display: "การแสดงผลบนอุปกรณ์ผิดปกติ",
  other: "อื่น ๆ",
} as const;

export const feedbackQuestions = [
  { id: "G01", title: "ความสนุก", prompt: "โดยรวมแล้ว คุณสนุกกับการสืบสวนคดีนี้มากน้อยเพียงใด", type: "rating",
    options: ["ไม่สนุกเลย", "สนุกน้อย", "ปานกลาง", "สนุกมาก", "สนุกมากที่สุด"] },
  { id: "G02", title: "ระดับความยาก", prompt: "คุณรู้สึกว่าระดับความยากของคดีนี้เป็นอย่างไร", type: "choice",
    options: ["ง่ายเกินไป", "ค่อนข้างง่าย", "เหมาะสม", "ค่อนข้างยาก", "ยากเกินไป"] },
  { id: "G03", title: "User Interface (UI)", prompt: "ข้อความ ปุ่ม เมนู และองค์ประกอบบนหน้าจอสามารถอ่านและมองเห็นได้ชัดเจนเพียงใด", type: "rating",
    options: ["ไม่ชัดเจนเลย", "ไม่ค่อยชัดเจน", "ปานกลาง", "ชัดเจน", "ชัดเจนมาก"] },
  { id: "G04", title: "User Experience (UX)", prompt: "คุณสามารถเข้าใจวิธีเล่นและค้นหาสิ่งที่ต้องการภายในเกมได้ง่ายเพียงใด", type: "rating",
    options: ["ยากมาก", "ค่อนข้างยาก", "ปานกลาง", "ค่อนข้างง่าย", "ง่ายมาก"] },
  { id: "G05", title: "ระบบเกม", prompt: "ระบบเครดิตและการเลือกซื้อหลักฐานส่งผลต่อการวางแผนสืบสวนของคุณอย่างไร", type: "choice",
    options: ["ทำให้ต้องวางแผนน้อยลงมาก", "ทำให้ต้องวางแผนน้อยลงเล็กน้อย", "ไม่ส่งผลต่อการวางแผน", "ทำให้ต้องวางแผนมากขึ้นเล็กน้อย", "ทำให้ต้องวางแผนมากขึ้นมาก", "ไม่ได้ใช้ระบบร้านค้า"] },
  { id: "G06", title: "บทบาทของวิทยาศาสตร์", prompt: "ความรู้ทางวิทยาศาสตร์มีบทบาทต่อการไขคดีของคุณมากน้อยเพียงใด", type: "rating",
    options: ["ไม่มีบทบาทเลย", "มีบทบาทน้อย", "ปานกลาง", "มีบทบาทมาก", "มีบทบาทมากที่สุด", "ไม่แน่ใจ"] },
  { id: "G07", title: "ปัญหาด้านเทคนิค", prompt: "ระหว่างเล่น คุณพบปัญหาด้านการทำงานของระบบใดบ้าง", type: "issues" },
  { id: "G08", title: "รายละเอียดปัญหา", prompt: "หากพบปัญหา กรุณาระบุว่าเกิดขึ้นที่หน้าใด ขณะกำลังทำอะไร และเกิดอะไรขึ้น", type: "text" },
  { id: "G09", title: "ความตั้งใจกลับมาเล่น", prompt: "คุณอยากกลับมาเล่นคดีอื่นของ Chao-Ngo มากน้อยเพียงใด", type: "rating",
    options: ["ไม่อยากเล่นต่อเลย", "ไม่ค่อยอยากเล่นต่อ", "ยังไม่แน่ใจ", "อยากเล่นต่อ", "อยากเล่นต่อมากที่สุด"] },
  { id: "G10", title: "สิ่งที่อยากให้ปรับปรุง", prompt: "หากทีมพัฒนาสามารถปรับปรุงเกมได้หนึ่งอย่าง คุณอยากให้ปรับปรุงอะไรเป็นอันดับแรก และเพราะเหตุใด", type: "text" },
] as const;

export type FeedbackAnswers = Partial<Record<(typeof feedbackQuestions)[number]["id"], string | number | string[]>>;

export function parseFeedback(input: unknown): FeedbackAnswers | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const answers: FeedbackAnswers = {};
  for (const [id, value] of Object.entries(input)) {
    const question = feedbackQuestions.find(item => item.id === id);
    if (!question) return null;
    if (question.type === "text") {
      if (typeof value !== "string" || value.length > 1500) return null;
      if (value.trim()) answers[question.id] = value.trim();
    } else if (question.type === "issues") {
      if (!Array.isArray(value) || value.length > Object.keys(technicalIssues).length ||
          value.some(item => typeof item !== "string" || !Object.hasOwn(technicalIssues, item))) return null;
      const issues = [...new Set<string>(value)];
      if (issues.includes("none") && issues.length > 1) return null;
      if (issues.length) answers.G07 = issues;
    } else if (question.type === "choice") {
      if (!question.options.some(item => item === value)) return null;
      answers[question.id] = value as string;
    } else {
      if (question.id === "G06" && value === "unsure") answers.G06 = value;
      else if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5) answers[question.id] = value;
      else return null;
    }
  }
  if (answers.G08 && (!Array.isArray(answers.G07) || !answers.G07.some(issue => issue !== "none"))) return null;
  return answers;
}
