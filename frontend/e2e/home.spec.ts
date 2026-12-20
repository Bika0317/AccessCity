import { expect, test } from "@playwright/test";

// 先跑過同步（public/data/ 有資料），再啟動網站（npm run dev，或部署後設定 E2E_BASE_URL）
test("清單顯示附近設施，點選後可看詳細並回到原位置", async ({ page }) => {
  await page.goto("./");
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
  await page.goto("./");
  const details = page.locator("details");
  if ((await details.getAttribute("open")) === null) await page.locator("summary").click();
  for (const box of await page.getByRole("checkbox").all()) {
    if (await box.isChecked()) await box.uncheck();
  }
  await expect(page.getByText("請至少選一種設施類型。")).toBeVisible();
});

test("可以只用鍵盤操作清單", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("[data-facility-id]").first()).toBeVisible();
  await page.keyboard.press("Tab"); // 跳到設施清單
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
});
