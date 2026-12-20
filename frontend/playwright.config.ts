import { defineConfig } from "@playwright/test";

// 先同步資料並啟動網站（npm run dev），再執行：npm run test:e2e；測正式網站設 E2E_BASE_URL
export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", locale: "zh-TW" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
