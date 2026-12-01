import { samplePdf } from "../lib/server/testing/sample-pdf";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const base = process.env.CHAO_E2E_ORIGIN ?? "http://127.0.0.1:4611";
if (!["127.0.0.1", "localhost"].includes(new URL(base).hostname)) throw new Error("Run submission QA against a local fixture.");
const fixture = process.env.CHAO_E2E_COOKIES;
test.skip(!fixture, "Set CHAO_E2E_COOKIES to the local synthetic session fixture.");
test.setTimeout(90_000);

function pdf(name: string) {
  return { name, mimeType: "application/pdf", buffer: Buffer.from(samplePdf(name)) };
}
async function open(page: Page, account: "with-ai" | "without-ai") {
  const cookies = JSON.parse(readFileSync(fixture!, "utf8")) as Record<string, string>;
  await page.context().addCookies([{ name: "better-auth.session_token", value: cookies[account], url: base, httpOnly: true }]);
  await page.goto(`${base}/submit?subgameId=subgame-ka-fintech`);
  await expect(page.getByRole("heading", { name: "ไฟล์ PDF บทสนทนากับ AI" })).toBeVisible();
}
async function answerCase(page: Page) {
  for (const id of ["#submission-stage-answer", "#submission-stage-posttest"]) {
    const form = page.locator(id);
    for (const element of await form.locator("fieldset").all()) {
      const textarea = element.locator("textarea");
      const text = element.locator('input[type="text"]');
      const rating = element.getByRole("radio");
      const select = element.locator("select");
      const checkboxes = element.getByRole("checkbox");
      if (await textarea.count()) await textarea.fill("คำตอบทดสอบจากหลักฐานของคดี");
      else if (await text.count()) await text.fill("คำตอบทดสอบจากหลักฐานของคดี");
      else if (await rating.count()) await rating.nth(3).locator("..").click();
      else if (await select.count()) await select.selectOption({ index: 1 });
      else if (await checkboxes.count()) await checkboxes.first().check();
    }
  }
}
const finalButton = (page: Page) => page.getByRole("button", { name: "ส่งคำตอบ", exact: true });

test("AI flow requires a PDF, retries a failed upload and restores feedback on refresh", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, "with-ai");
  await answerCase(page);
  await page.getByRole("radio", { name: "ใช้ AI", exact: true }).check();
  await expect(finalButton(page)).toBeDisabled();

  const uploadPattern = "**/api/submissions/*/uploads";
  await page.route(uploadPattern, route => route.fulfill({ status: 503, json: { code: "PRIVATE_STORAGE_UNAVAILABLE" } }), { times: 1 });
  await page.getByLabel("เพิ่มไฟล์ PDF").setInputFiles(pdf("first.pdf"));
  await expect(page.getByText("พื้นที่จัดเก็บไฟล์ส่วนตัวยังไม่พร้อมใช้งาน")).toBeVisible();
  await expect(page.locator("#submission-stage-answer textarea").first()).toHaveValue("คำตอบทดสอบจากหลักฐานของคดี");
  await page.getByRole("button", { name: "ลองอัปโหลดอีกครั้ง" }).click();
  await expect(page.getByRole("link", { name: /first.pdf/ })).toBeVisible();
  await page.getByLabel("เพิ่มไฟล์ PDF").setInputFiles(pdf("second.pdf"));
  await expect(page.getByRole("link", { name: /second.pdf/ })).toBeVisible();
  await page.getByLabel("แทนที่ second.pdf").setInputFiles(pdf("replaced.pdf"));
  await expect(page.getByRole("link", { name: /replaced.pdf/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /second.pdf/ })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: /first.pdf/ }).click();
  expect((await download).suggestedFilename()).toBe("ai-chat.pdf");
  await page.getByRole("button", { name: "ลบ replaced.pdf" }).click();
  await expect(page.getByRole("link", { name: /replaced.pdf/ })).toHaveCount(0);

  const feedback = page.locator("#submission-stage-feedback");
  await expect(feedback.locator('input[type="radio"]:checked')).toHaveCount(0);
  await feedback.locator('input[name="G01"]').nth(3).check();
  await feedback.getByText("ไม่พบปัญหา", { exact: true }).click();
  await expect(feedback.locator("textarea")).toHaveCount(1);
  await feedback.getByText("เว็บไซต์โหลดช้าหรือค้าง", { exact: true }).click();
  await expect(feedback.getByRole("checkbox", { name: "ไม่พบปัญหา" })).not.toBeChecked();
  await page.setViewportSize({ width: 820, height: 1180 });
  await feedback.locator("textarea").first().fill("พบข้อความระหว่างเปิดหลักฐาน");
  await expect(feedback.getByText("บันทึกความคิดเห็นแล้ว")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("radio", { name: "ใช้ AI", exact: true })).toBeChecked();
  await expect(page.getByRole("link", { name: /first.pdf/ })).toBeVisible();
  await expect(feedback.locator('input[name="G01"]').nth(3)).toBeChecked();
  await expect(feedback.locator("textarea").first()).toHaveValue("พบข้อความระหว่างเปิดหลักฐาน");
  await expect(page.getByRole("checkbox", { name: /ฉันยินยอมให้ทีมวิจัย/ })).not.toBeChecked();
  await page.locator("#submission-stage-feedback").screenshot({ path: info.outputPath("feedback-tablet.png") });
  await finalButton(page).click();
  await expect(page.getByRole("heading", { name: "คำตอบของคุณถูกบันทึกแล้ว" })).toBeVisible();
});

test("no-AI flow skips PDF and feedback on mobile", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "without-ai");
  await answerCase(page);
  await page.getByRole("radio", { name: "ไม่ได้ใช้ AI", exact: true }).check();
  await expect(page.getByLabel("เพิ่มไฟล์ PDF")).toHaveCount(0);
  await page.getByRole("link", { name: "ข้ามแบบประเมิน" }).click();
  await page.locator("#submission-stage-final").screenshot({ path: info.outputPath("review-mobile.png") });
  await finalButton(page).click();
  await expect(page.getByRole("heading", { name: "คำตอบของคุณถูกบันทึกแล้ว" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "คำตอบของคุณถูกบันทึกแล้ว" })).toBeVisible();
});
