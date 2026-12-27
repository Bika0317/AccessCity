import { defineConfig } from "@playwright/test";

// 先同步資料並啟動網站（npm run dev），再執行：npm run test:e2e；測正式網站設 E2E_BASE_URL
// E2E_STATIC=1：先 npm run build，再用 out/ 的靜態檔測（CI 的版面測試用這個）
export default defineConfig({
  testDir: "./e2e",
  webServer: process.env.E2E_STATIC
    ? { command: "python3 -m http.server 3000 --directory out", url: "http://localhost:3000", reuseExistingServer: true }
    : undefined,
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", locale: "zh-TW" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
