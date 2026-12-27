import { expect, test } from "@playwright/test";

// 先跑過同步（public/data/ 有資料），再啟動網站（npm run dev，或部署後設定 E2E_BASE_URL）

// 「各類設施」頁先選一種設施，進到地圖與清單
async function openList(page: import("@playwright/test").Page) {
  await page.goto("./#categories");
  await page.getByRole("button", { name: /公共飲水機/ }).click();
}

// 頂部功能橫幅
function navLink(page: import("@playwright/test").Page, name: string) {
  return page.getByRole("navigation", { name: "主要功能" }).getByRole("link", { name, exact: true });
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
  const details = page.locator("details#filters");
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
  for (const box of await details.getByRole("checkbox").all()) {
    if (await box.isChecked()) await box.uncheck();
  }
  await expect(page.getByText("請至少選一種設施類型。")).toBeVisible();
});

test("可以只用鍵盤操作清單", async ({ page }) => {
  await page.goto("./#categories");
  await page.getByRole("button", { name: /公共飲水機/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused(); // 進到結果後焦點在清單區
  const first = page.locator("[data-facility-id]").first();
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 3, name: "資料來源" })).toBeVisible();
});

// 沒有 Groq 時走關鍵字備案，這兩項本機也能跑
test("AI 出行助理：說了行政區就以它為中心推薦，並附資料來源與地圖編號", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("今天想要找什麼設施？").fill("大安區哪裡有飲水機");
  await page.getByRole("button", { name: "開始找" }).click();
  const picks = page.getByRole("list", { name: /推薦的地點/ });
  await expect(picks).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("以「大安區」為搜尋中心")).toBeVisible();
  await expect(page.getByText("資料來源", { exact: true })).toBeVisible();
  await picks.getByRole("button").first().click();
  await expect(page.getByRole("heading", { level: 3, name: "資料來源" })).toBeVisible();
});

test("AI 出行助理：沒有位置時追問，並可以接著回答捷運站", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("今天想要找什麼設施？").fill("想上廁所");
  await page.getByRole("button", { name: "開始找" }).click();
  const panel = page.locator('section[aria-labelledby="assistant-h"]');
  await expect(panel.getByRole("button", { name: "使用我的位置" })).toBeVisible({ timeout: 45_000 });
  await panel.getByLabel("繼續問 AI 出行助理").fill("市政府站");
  await panel.getByRole("button", { name: "送出" }).click();
  await expect(page.getByRole("list", { name: /推薦的地點/ })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText(/以「捷運市政府站」為搜尋中心/)).toBeVisible();
});

// 路線要有中繼站，只在測正式網站（設了 E2E_BASE_URL）時跑
test("問一句話 → 推薦 → 規劃路線", async ({ page }) => {
  test.skip(!process.env.E2E_BASE_URL, "需要正式網站的 Groq 中繼站");
  test.setTimeout(90_000);
  await page.goto("./");
  await page.getByLabel("今天想要找什麼設施？").fill("台北車站附近，阿嬤坐輪椅要上廁所");
  await page.getByRole("button", { name: "開始找" }).click();
  const picks = page.getByRole("list", { name: /推薦的地點/ });
  await expect(picks).toBeVisible({ timeout: 45_000 });
  await picks.getByRole("button").first().click();
  await page.getByRole("button", { name: "規劃輪椅路線" }).click();
  await expect(page.getByText(/(輪椅|一般步行)路線 .+ 分鐘/)).toBeVisible({ timeout: 45_000 });
});

test("選輪椅模式：清單依需求排序並標示符合程度，資訊卡列出判定依據，重新整理後仍記得", async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await navLink(page, "需求模式").click();
  await page.getByRole("radio", { name: /輪椅使用者/ }).check();
  await navLink(page, "各類設施").click();
  await page.getByRole("button", { name: /無障礙廁所/ }).click();
  const first = page.locator("[data-facility-id]").first();
  await expect(first).toBeVisible();
  await expect(page.getByText(/依「輪椅使用者」需求排序/)).toBeVisible();
  await expect(first.getByText(/符合輪椅需求|資料不足|不符合/)).toBeVisible();
  await first.click();
  await expect(page.getByRole("heading", { level: 3, name: /依「輪椅使用者」模式/ })).toBeVisible();
  await expect(page.getByText("無障礙廁座", { exact: false }).first()).toBeVisible();

  await page.reload();
  await navLink(page, "需求模式").click();
  await expect(page.getByRole("radio", { name: /輪椅使用者/ })).toBeChecked();
});

test("模式可以只用鍵盤切換（方向鍵），視障模式放大字體，切回一般模式就恢復", async ({ page }) => {
  await page.goto("./#modes");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const general = page.getByRole("radio", { name: /一般市民/ });
  await general.focus();
  await page.keyboard.press("ArrowDown"); // 輪椅
  await page.keyboard.press("ArrowDown"); // 視障
  await expect(page.getByRole("radio", { name: /視障者/ })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
  await page.getByRole("radio", { name: /一般市民/ }).check();
  await expect(page.locator("html")).toHaveAttribute("data-text-size", "");
});

test("結果頁切換到嬰兒車模式後，類型與排序跟著改；自訂模式可以勾需求", async ({ page }) => {
  await page.goto("./#categories");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole("button", { name: /公共飲水機/ }).click();
  const panel = page.locator("details#mode-panel");
  await panel.locator("summary").click();
  await panel.getByRole("radio", { name: /推嬰兒車/ }).check();
  await expect(panel.locator("summary")).toContainText("推嬰兒車");
  await expect(page.locator("details#filters summary")).toContainText("篩選：6 種設施");
  await expect(page.getByText(/依「推嬰兒車」需求排序/)).toBeVisible();

  await panel.getByRole("radio", { name: /自訂需求/ }).check();
  await expect(page.getByText("還沒勾選")).toBeVisible();
  await panel.getByRole("checkbox", { name: /身障停車格/ }).check();
  await expect(page.locator("details#filters summary")).toContainText("篩選：1 種設施");
  await expect(panel.locator("summary")).toContainText("自訂需求（1 項）");
});

test("資訊卡顯示資料可信度與評估依據，和設施狀態分開", async ({ page }) => {
  await openList(page);
  await page.locator("[data-facility-id]").first().click();
  await expect(page.getByRole("heading", { level: 3, name: "設施狀態" })).toBeVisible();
  const q = page.getByRole("heading", { level: 3, name: /資料可信度：(高|中|低)（\d+ 分）/ });
  await expect(q).toBeVisible();
  await page.getByText("看評估依據").click();
  await expect(page.getByText("欄位完整度")).toBeVisible();
  await expect(page.getByText("不代表設備一定能用")).toBeVisible();
});

test("按「這個不能用」用鍵盤就能找到替代設施，焦點移到結果", async ({ page }) => {
  await openList(page);
  await page.locator("[data-facility-id]").first().click();
  const report = page.getByRole("button", { name: "這個不能用，幫我找替代設施" });
  await report.focus();
  await page.keyboard.press("Enter");
  const heading = page.getByRole("heading", { name: "附近的替代設施" });
  await expect(heading).toBeFocused();
  await expect(page.getByText(/排序權重：個人需求 35%/)).toBeVisible();
  const first = page.locator('section[aria-labelledby="alt-h"] ol > li > button').first();
  await expect(first).toBeVisible();
  await first.click();
  await expect(page.getByRole("heading", { level: 3, name: "資料來源" })).toBeVisible();
});

test("資料概況頁：看得到設施數量、狀態統計、最近異常或維修、資料更新時間", async ({ page }) => {
  await page.goto("./");
  await navLink(page, "資料概況").click();
  await expect(page.getByRole("heading", { level: 1, name: "資料概況" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "設施狀態統計" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "最近異常或維修" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "資料更新時間" })).toBeVisible();
  await expect(page.getByText(/狀態未知/).first()).toBeVisible();
  // 手機寬度也不會出現橫向捲動
  await page.setViewportSize({ width: 375, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});

test("頂部橫幅列出各功能，點進去有返回箭頭，瀏覽器上一頁也能回來", async ({ page }) => {
  await page.goto("./");
  const nav = page.getByRole("navigation", { name: "主要功能" });
  await expect(nav.getByRole("link")).toHaveText(["AI 出行助理", "地圖找設施", "需求模式", "資料概況", "各類設施"]);
  await expect(navLink(page, "AI 出行助理")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "返回首頁" })).toHaveCount(0); // 首頁不用返回

  await navLink(page, "各類設施").click();
  await expect(page).toHaveURL(/#categories$/);
  await expect(page.getByRole("heading", { level: 1, name: "各類設施數量" })).toBeVisible();
  await expect(navLink(page, "各類設施")).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "返回首頁" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "今天想要找什麼設施？" })).toBeVisible();

  await page.getByRole("button", { name: /需求模式/ }).click(); // 首頁的功能入口卡片
  await expect(page.getByRole("heading", { level: 1, name: "需求模式" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "今天想要找什麼設施？" })).toBeVisible();
});

test("地圖頁的返回箭頭：資訊卡回到清單，清單回到首頁", async ({ page }) => {
  await openList(page);
  await expect(navLink(page, "地圖找設施")).toHaveAttribute("aria-current", "page");
  const first = page.locator("[data-facility-id]").first();
  const id = await first.getAttribute("data-facility-id");
  await first.click();
  await expect(page.getByRole("heading", { level: 3, name: "資料來源" })).toBeVisible();
  await page.getByRole("button", { name: "返回設施清單" }).click();
  await expect(page.locator(`[data-facility-id="${id}"]`)).toBeVisible();
  await page.getByRole("button", { name: "返回首頁" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "今天想要找什麼設施？" })).toBeVisible();
});
