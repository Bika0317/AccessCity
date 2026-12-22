import { expect, test } from "@playwright/test";

// 先跑過同步（public/data/ 有資料），再啟動網站（npm run dev，或部署後設定 E2E_BASE_URL）

// 首頁先選一種設施，進到地圖與清單
async function openList(page: import("@playwright/test").Page) {
  await page.goto("./");
  await page.getByRole("button", { name: /公共飲水機/ }).click();
}

test("首頁打一句話就找到設施（有 Groq 用 Groq，沒有用關鍵字）", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { level: 1, name: "今天想要找什麼設施？" })).toBeVisible();
  await page.getByLabel("今天想要找什麼設施？").fill("口渴想喝水");
  await page.getByRole("button", { name: "開始找" }).click();
  await expect(page.locator("[data-facility-id]").first()).toBeVisible();
});
test("清單顯示附近設施，點選後可看詳細並回到原位置", async ({ page }) => {
  await openList(page);
  const heading = page.getByRole("heading", { name: /共 \d+ 筆設施/ });
  await expect(heading).toBeVisible();
  const first = page.locator("[data-facility-id]").first();
  await expect(first).toBeVisible();
  const id = await first.getAttribute("data-facility-id");
  await first.click();
  await expect(page.getByRole("heading", { level: 3, name: "資料來源" })).toBeVisible();
  await expect(page.getByText("狀態未知").first()).toBeVisible();
  await page.getByRole("button", { name: "← 回到設施清單" }).click();
  await expect(page.locator(`[data-facility-id="${id}"]`)).toBeFocused();
});

test("全部取消勾選時顯示提示，而不是一直顯示搜尋中", async ({ page }) => {
  await openList(page);
  const details = page.locator("details");
  if ((await details.getAttribute("open")) === null) await page.locator("summary").click();
  for (const box of await page.getByRole("checkbox").all()) {
    if (await box.isChecked()) await box.uncheck();
  }
  await expect(page.getByText("請至少選一種設施類型。")).toBeVisible();
});

test("可以只用鍵盤操作清單", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: /公共飲水機/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused(); // 進到結果後焦點在清單區
  const first = page.locator("[data-facility-id]").first();
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 3, name: "資料來源" })).toBeVisible();
});

// 推薦、路線要有 Groq 中繼站，只在測正式網站（設了 E2E_BASE_URL）時跑
test("問一句話 → 推薦 → 規劃路線", async ({ page }) => {
  test.skip(!process.env.E2E_BASE_URL, "需要正式網站的 Groq 中繼站");
  test.setTimeout(90_000);
  await page.goto("./");
  await page.getByLabel("今天想要找什麼設施？").fill("阿嬤坐輪椅要上廁所");
  await page.getByRole("button", { name: "開始找" }).click();
  const picks = page.getByRole("heading", { name: "推薦給你" });
  await expect(picks).toBeVisible({ timeout: 30_000 });
  await page.locator('section[aria-labelledby="picks-h"] button').first().click();
  await page.getByRole("button", { name: "規劃輪椅路線" }).click();
  await expect(page.getByText(/(輪椅|一般步行)路線 .+ 分鐘/)).toBeVisible({ timeout: 45_000 });
});
