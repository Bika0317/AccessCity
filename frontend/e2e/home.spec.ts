import { expect, test } from "@playwright/test";

// 先跑過同步（public/data/ 有資料），再啟動網站（npm run dev，或部署後設定 E2E_BASE_URL）

// 首頁先選一種設施，進到地圖與清單
async function openList(page: import("@playwright/test").Page) {
  await page.goto("./");
  await page.getByRole("button", { name: /公共飲水機/ }).click();
}

test("首頁打一句話，沒有 Groq 時用關鍵字找到設施", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { level: 1, name: "今天想要找什麼設施？" })).toBeVisible();
  await page.getByLabel("今天想要找什麼設施？").fill("口渴想喝水");
  await page.getByRole("button", { name: "開始找" }).click();
  await expect(page.getByText(/幫你找附近的/)).toBeVisible();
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
  await openList(page);
  await expect(page.locator("[data-facility-id]").first()).toBeVisible();
  await page.keyboard.press("Tab"); // 跳到設施清單
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
});
