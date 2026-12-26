import assert from "node:assert/strict";
import { test } from "node:test";

import { buildIndex, type Dataset } from "./data.ts";
import { QUALITY_MAX, missingFields, quality, qualityLevel } from "./quality.ts";

const NOW = new Date("2026-12-27T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86400000).toISOString();

const SOURCE: Dataset["sources"][number] = {
  key: "s",
  name: "臺北市公廁點位資訊",
  publisher: "臺北市政府環保局",
  dataset_url: "https://example.org",
  license: "OGDL",
  is_test_data: false,
  update_frequency: "不定期更新",
};

function one(raw: Partial<Dataset["facilities"][number]>, opts: { synced?: string | null; test?: boolean; updated?: string } = {}) {
  const ds: Dataset = {
    sources: [{ ...SOURCE, is_test_data: !!opts.test, dataset_updated_at: opts.updated ?? null }],
    facilities: [{ source_key: "s", type: "public_toilet", name: "公廁", lat: 25.05, lng: 121.52, status: "unknown", ...raw }],
  };
  const synced = opts.synced === undefined ? daysAgo(0.5) : opts.synced;
  return buildIndex(ds, { sources: { s: { last_success_at: synced } } })[0];
}

const FULL_TOILET = {
  address: "臺北市中正區",
  district: "中正區",
  managing_unit: "環保局",
  opening_hours: "24 小時",
  extra: { seat_count: 4, accessible_seats: 1, family_seats: 0 }, // 0 也算有提供
};

test("滿分各項加起來是 100", () => {
  assert.equal(Object.values(QUALITY_MAX).reduce((a, b) => a + b, 0), 100);
});

test("政府資料、剛同步、欄位齊全但沒有即時狀態與更新日期：65 分「中」，不會是「高」", () => {
  const q = quality(one(FULL_TOILET), { now: NOW });
  assert.equal(q.score, 65);
  assert.equal(q.level, "medium");
  const by = Object.fromEntries(q.factors.map((x) => [x.key, x]));
  assert.equal(by.source.points, 25);
  assert.match(by.source.evidence, /環保局/);
  assert.equal(by.freshness.points, 10); // 官方沒有更新日期，同步成功最多一半
  assert.match(by.freshness.evidence, /官方沒有提供這份資料的更新日期/);
  assert.match(by.freshness.evidence, /不定期更新/);
  assert.equal(by.completeness.points, 30);
  assert.equal(by.official_status.points, 0);
  assert.match(by.official_status.evidence, /沒有官方即時狀態/);
  assert.equal(by.checked.points, 0);
  assert.equal(by.reports.points, 0);
});

test("有官方狀態與查核紀錄才可能是「高」", () => {
  const f = { ...one({ ...FULL_TOILET, status: "normal" }, { updated: daysAgo(30) }), status_checked_at: daysAgo(1) };
  const q = quality(f, { now: NOW });
  assert.equal(q.score, 100);
  assert.equal(quality({ ...f, status_checked_at: null }, { now: NOW }).score, 90);
  // 只有欄位齊全、不知道現況：最高 75，不到「高」
  assert.equal(quality(one(FULL_TOILET, { updated: daysAgo(30) }), { now: NOW }).score, 75);
  assert.equal(q.level, "high");
});

test("可信度與可用狀態分開：維修中的設施資料品質仍可能很高", () => {
  const f = { ...one({ ...FULL_TOILET, status: "maintenance" }, { updated: daysAgo(30) }), status_checked_at: daysAgo(1) };
  assert.equal(quality(f, { now: NOW }).level, "high");
});

test("欄位完整度依缺少的欄位扣分，並列出缺哪幾項", () => {
  const f = one({ address: "某路", extra: { accessible_seats: 1 } });
  const m = missingFields(f);
  assert.equal(m.total, 7);
  assert.deepEqual(m.missing, ["行政區", "管理單位", "開放時間", "廁座數", "親子廁座數"]);
  const c = quality(f, { now: NOW }).factors.find((x) => x.key === "completeness")!;
  assert.equal(c.points, Math.round((2 / 7) * 30));
  assert.match(c.evidence, /7 項欄位有 2 項；缺：行政區/);
});

test("捷運站的無障礙欄位：明確寫「無」也算有提供，空白才算缺", () => {
  const base = { type: "mrt_station" as const, extra: {}, accessibility: { elevator: false, accessible_ticket_gate: null } };
  const m = missingFields(one(base));
  assert.ok(!m.missing.includes("電梯"));
  assert.ok(m.missing.includes("無障礙閘門"));
});

test("新鮮度依同步時間分級，沒有紀錄 0 分", () => {
  const pts = (synced: string | null) => quality(one(FULL_TOILET, { synced }), { now: NOW }).factors.find((x) => x.key === "freshness")!;
  assert.equal(pts(daysAgo(2)).points, 10);
  assert.equal(pts(daysAgo(10)).points, 6);
  assert.equal(pts(daysAgo(30)).points, 3);
  assert.equal(pts(daysAgo(90)).points, 0);
  const none = pts(null);
  assert.equal(none.points, 0);
  assert.match(none.evidence, /沒有同步紀錄/);
  assert.equal(pts("不是日期").points, 0);
});

test("官方有提供更新日期時依它評分", () => {
  const pts = (updated: string) => quality(one(FULL_TOILET, { updated }), { now: NOW }).factors.find((x) => x.key === "freshness")!;
  assert.equal(pts(daysAgo(30)).points, 20);
  assert.match(pts(daysAgo(30)).evidence, /官方資料 30 天前更新/);
  assert.equal(pts(daysAgo(200)).points, 12);
  assert.equal(pts(daysAgo(800)).points, 4);
});

test("測試資料來源 0 分", () => {
  const q = quality(one(FULL_TOILET, { test: true }), { now: NOW });
  assert.equal(q.factors[0].points, 0);
  assert.match(q.factors[0].evidence, /測試資料/);
});

test("未確認的市民異常回報每筆扣 5 分，最多扣 15 分，總分不低於 0", () => {
  const f = one(FULL_TOILET);
  assert.equal(quality(f, { now: NOW, pendingReports: 2 }).score, 55);
  assert.equal(quality(f, { now: NOW, pendingReports: 10 }).score, 50);
  const bare = one({}, { synced: null, test: true });
  assert.equal(quality(bare, { now: NOW, pendingReports: 3 }).score, 0);
});

test("分級門檻", () => {
  assert.equal(qualityLevel(80), "high");
  assert.equal(qualityLevel(79), "medium");
  assert.equal(qualityLevel(50), "medium");
  assert.equal(qualityLevel(49), "low");
});
