import { expect, test, type Page } from "@playwright/test";

// 版面跟著視窗大小：每個功能頁在寬螢幕、筆電、手機都鋪滿視窗，不會橫向捲動或留大片空白。
// 每個畫面另外存一張截圖到 test-results/screens/，CI 會上傳成 artifact 方便人工確認。

const SIZES = [
  { name: "wide", width: 1920, height: 1080 },
  { name: "laptop", width: 1366, height: 768 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "phone", width: 390, height: 844 },
];

const INFO_VIEWS = [
  { hash: "", heading: "今天想要找什麼設施？" },
  { hash: "#modes", heading: "需求模式" },
  { hash: "#dashboard", heading: "資料概況" },
  { hash: "#categories", heading: "各類設施數量" },
];

async function box(page: Page, selector: string) {
  const b = await page.locator(selector).first().boundingBox();
  expect(b, `${selector} 要看得到`).not.toBeNull();
  return b!;
}

async function noHorizontalScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, "不能出現橫向捲動").toBeLessThanOrEqual(innerWidth);
}

for (const size of SIZES) {
  test.describe(`${size.name} ${size.width}×${size.height}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    for (const v of INFO_VIEWS) {
      test(`${v.heading}：鋪滿視窗寬度與高度`, async ({ page }) => {
        await page.goto(`./${v.hash}`);
        await expect(page.getByRole("heading", { level: 1, name: v.heading })).toBeVisible();
        await noHorizontalScroll(page);

        const nav = await box(page, "header.nav-bar");
        expect(nav.x).toBe(0);
        expect(nav.width).toBe(size.width);

        // 內容區跟著視窗寬度，左右只留邊距（舊版固定 768px 置中）
        const main = await box(page, "main#main");
        expect(main.width).toBeGreaterThanOrEqual(size.width - 2);
        const content = await box(page, "main#main section");
        expect(content.width, "內容寬度要接近視窗寬度").toBeGreaterThanOrEqual(size.width - 96);

        // 頁面至少和視窗一樣高（底色不會在內容下面斷掉）
        const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
        expect(pageHeight).toBeGreaterThanOrEqual(size.height);
        const root = await box(page, "[data-page-root]");
        expect(root.height).toBeGreaterThanOrEqual(size.height - 1);

        await page.screenshot({ path: `test-results/screens/${size.name}-${v.hash.slice(1) || "home"}.png`, fullPage: true });
      });
    }

    test("首頁：問句區與功能入口剛好填滿第一個畫面（桌機）", async ({ page }) => {
      test.skip(size.width < 1024, "手機與平板的內容本來就會往下捲");
      await page.goto("./");
      await expect(page.getByRole("heading", { level: 1, name: "今天想要找什麼設施？" })).toBeVisible();
      const cards = await box(page, 'section[aria-labelledby="features-h"] ul');
      expect(cards.width).toBeGreaterThanOrEqual(size.width - 96);
      // 功能入口在第一個畫面內看得到，不用捲動
      expect(cards.y + cards.height).toBeLessThanOrEqual(size.height);
    });

    test("地圖找設施：地圖與清單填滿導覽列以下的整個視窗，不會整頁捲動", async ({ page }) => {
      await page.goto("./#categories");
      await page.getByRole("button", { name: /公共飲水機/ }).click();
      await expect(page.locator("[data-facility-id]").first()).toBeVisible();
      await noHorizontalScroll(page);
      const { scrollHeight, innerHeight } = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
      }));
      expect(scrollHeight, "地圖頁不能整頁捲動（清單自己捲）").toBeLessThanOrEqual(innerHeight);

      const nav = await box(page, "header.nav-bar");
      const map = await box(page, 'section[aria-label^="設施地圖"]');
      const list = await box(page, "main#main");
      if (size.width >= 1024) {
        // 桌機（1024 以上）：清單在左、地圖在右，兩者都從導覽列下方延伸到視窗底部（只留 16px 邊距）
        expect(map.x + map.width).toBeGreaterThanOrEqual(size.width - 17);
        expect(map.y + map.height).toBeGreaterThanOrEqual(size.height - 17);
        expect(list.y + list.height).toBeGreaterThanOrEqual(size.height - 17);
        expect(map.y).toBeLessThanOrEqual(nav.y + nav.height + 17);
        expect(map.width).toBeGreaterThan(size.width / 2);
      } else {
        // 手機與直立平板：地圖在上、清單在下，地圖滿版寬，清單延伸到視窗底部
        expect(map.width).toBe(size.width);
        expect(map.y).toBeLessThanOrEqual(nav.y + nav.height + 1);
        expect(list.y + list.height).toBeGreaterThanOrEqual(size.height - 1);
      }
      await page.screenshot({ path: `test-results/screens/${size.name}-map.png` });

      await page.locator("[data-facility-id]").first().click();
      await expect(page.getByRole("button", { name: "返回設施清單" })).toBeVisible();
      await page.screenshot({ path: `test-results/screens/${size.name}-detail.png` });
    });
  });
}
