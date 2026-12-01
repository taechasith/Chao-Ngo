import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  use: {
    channel: process.env.CHAO_E2E_CHROME === "1" ? "chrome" : undefined,
    trace: "retain-on-failure",
  },
});
