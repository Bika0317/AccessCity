import assert from "node:assert/strict";
import test from "node:test";
import { NAV_ITEMS, hashFor, viewFromHash, viewLabel } from "./views.ts";

test("網址 hash 對應到功能頁；不是功能頁的 hash 不換頁", () => {
  assert.equal(viewFromHash("#map"), "map");
  assert.equal(viewFromHash("#dashboard"), "dashboard");
  assert.equal(viewFromHash(""), "home");
  assert.equal(viewFromHash("#"), "home");
  assert.equal(viewFromHash("#home"), null);
  assert.equal(viewFromHash("#main"), null); // 「跳到主要內容」連結不會換頁
});

test("每個功能頁來回轉換一致，首頁不帶 hash", () => {
  for (const { view } of NAV_ITEMS) assert.equal(viewFromHash(hashFor(view)), view);
  assert.equal(hashFor("home"), "");
});

test("導覽列功能名稱", () => {
  assert.deepEqual(
    NAV_ITEMS.map((i) => i.label),
    ["AI 出行助理", "地圖找設施", "需求模式", "資料概況", "各類設施"],
  );
  assert.equal(viewLabel("modes"), "需求模式");
});
