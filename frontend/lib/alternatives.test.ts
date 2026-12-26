import assert from "node:assert/strict";
import { test } from "node:test";

import { WEIGHTS, alternativeSummary, isUnusable, recommendAlternatives } from "./alternatives.ts";
import { buildIndex, type Dataset } from "./data.ts";
import { MODES } from "./modes.ts";
import type { FacilityStatus, FacilityType } from "./types.ts";

const NOW = new Date("2026-12-27T00:00:00Z");
type Raw = Dataset["facilities"][number];

// 緯度每 0.001 度約 111 公尺
const LAT0 = 25.05;
const LNG0 = 121.52;
const at = (metersNorth: number) => LAT0 + metersNorth / 111195;

function fac(type: FacilityType, name: string, north: number, more: Partial<Raw> = {}): Raw {
  return { source_key: "s", type, name, lat: at(north), lng: LNG0, status: "unknown" as FacilityStatus, district: "中正區", ...more };
}

function index(rows: Raw[]) {
  const ds: Dataset = {
    sources: [{ key: "s", name: "測試來源", publisher: "臺北市政府", dataset_url: "https://example.org", license: "OGDL", is_test_data: false }],
    facilities: rows,
  };
  return buildIndex(ds, { sources: { s: { last_success_at: NOW.toISOString() } } });
}

const toilet = (name: string, north: number, seats: number, more: Partial<Raw> = {}) =>
  fac("accessible_toilet", name, north, { extra: { accessible_seats: seats, family_seats: 0, seat_count: 3 }, accessibility: { accessible_toilet: seats > 0 }, ...more });

const CENTER = { lat: LAT0, lng: LNG0 };
const byName = (idx: ReturnType<typeof index>, name: string) => idx.find((f) => f.name === name)!;
const run = (idx: ReturnType<typeof index>, origin: string, mode = MODES.general, more = {}) =>
  recommendAlternatives(idx, byName(idx, origin), { center: CENTER, mode, now: NOW, ...more });

test("權重合計 100，照規格：需求 35、狀態 30、距離 20、品質 15", () => {
  assert.deepEqual(WEIGHTS, { need: 35, status: 30, distance: 20, quality: 15 });
});

test("已確認無法使用的設施直接排除，不只降分；原設施本身也不會出現", () => {
  const idx = index([
    toilet("原設施", 0, 1),
    toilet("維修中", 50, 1, { status: "maintenance" }),
    toilet("異常", 60, 1, { status: "abnormal" }),
    toilet("暫停", 70, 1, { status: "suspended" }),
    toilet("可用", 300, 1),
  ]);
  const r = run(idx, "原設施");
  assert.deepEqual(r.items.map((a) => a.facility.name), ["可用"]);
  assert.equal(r.excluded.unusable, 3);
});

test("狀態正常排在狀態未知前面，未知另外標示", () => {
  const idx = index([toilet("原設施", 0, 1), toilet("未知但近", 100, 1), toilet("正常但稍遠", 200, 1, { status: "normal" })]);
  const r = run(idx, "原設施");
  assert.equal(r.items[0].facility.name, "正常但稍遠");
  assert.equal(r.items[0].statusUnknown, false);
  assert.equal(r.items[1].statusUnknown, true);
  assert.match(r.items[1].parts.status.note, /狀態未知/);
  assert.equal(r.items[0].parts.status.points, 30);
  assert.equal(r.items[1].parts.status.points, 15);
});

test("無障礙廁所的替代一定也要有無障礙廁座（不論模式）；資料不足的保留但需求分數減半", () => {
  const idx = index([
    toilet("原設施", 0, 1),
    fac("public_toilet", "沒有無障礙廁座的公廁", 50, { extra: { accessible_seats: 0, seat_count: 4 }, accessibility: { accessible_toilet: false } }),
    fac("family_toilet", "親子廁所（沒有無障礙資料）", 60, { extra: { diaper_tables: 1 } }),
    toilet("有無障礙廁座", 400, 1),
  ]);
  const r = run(idx, "原設施");
  assert.equal(r.feature, "無障礙廁所");
  assert.deepEqual(r.items.map((a) => a.facility.name), ["有無障礙廁座", "親子廁所（沒有無障礙資料）"]);
  assert.equal(r.excluded.lacking, 1);
  assert.match(r.items[0].parts.need.note, /也有無障礙廁所/);
  assert.equal(r.items[1].parts.need.points, 14); // 35 × 0.8（相近類型）× 0.5（資料不足）
  assert.match(r.items[1].parts.need.note, /原設施的功能（無障礙廁所）資料不足/);
});

test("親子廁所的替代要有親子設施", () => {
  const idx = index([
    fac("family_toilet", "原親子廁所", 0, { extra: { diaper_tables: 1, child_seats: 1 } }),
    fac("family_toilet", "沒有尿布臺", 50, { extra: { diaper_tables: 0, child_seats: 0 } }),
    toilet("有親子廁座", 100, 1, { extra: { accessible_seats: 1, family_seats: 2, seat_count: 3 } }),
  ]);
  const r = run(idx, "原親子廁所");
  assert.deepEqual(r.items.map((a) => a.facility.name), ["有親子廁座"]);
  assert.equal(r.excluded.lacking, 1);
});

const station = (name: string, north: number, accessibility: Record<string, boolean | null>) =>
  fac("mrt_station", name, north, { extra: { wheelchair_spaces: "第1節" }, accessibility });
const OK = { elevator: true, wheelchair_ramp_or_elevator_exit: true, accessible_ticket_gate: true, accessible_toilet: true };

test("輪椅模式：確定不符合需求的排除，資料不足的排在符合的後面", () => {
  const idx = index([
    station("原站", 0, OK),
    station("沒有電梯", 50, { ...OK, elevator: false }),
    station("資料不足", 60, { accessible_ticket_gate: true }),
    station("符合", 700, OK),
  ]);
  const r = run(idx, "原站", MODES.wheelchair);
  assert.deepEqual(r.items.map((a) => a.facility.name), ["符合", "資料不足"]);
  assert.equal(r.excluded.mismatch, 1);
  assert.equal(r.items[0].parts.need.points, 35);
  assert.equal(r.items[1].parts.need.points, 17.5);
});

test("一般模式不排除「不符合」：沒有個人需求", () => {
  const idx = index([station("原站", 0, OK), station("沒有電梯", 50, { ...OK, elevator: false })]);
  assert.equal(run(idx, "原站").items.length, 1);
});

test("功能相近的類型可以替代，但同類型優先（8 折）", () => {
  const idx = index([
    fac("drinking_fountain", "原飲水機", 0, { address: "a" }),
    fac("water_refill", "補水店家", 100),
    fac("drinking_fountain", "另一台飲水機", 100),
    fac("aed", "AED", 10),
  ]);
  const r = run(idx, "原飲水機");
  assert.deepEqual(r.items.map((a) => a.facility.name), ["另一台飲水機", "補水店家"]);
  assert.equal(r.items[1].sameType, false);
  assert.match(r.items[1].parts.need.note, /功能相近/);
});

test("電梯的替代：其他出口電梯、捷運出入口坡道可以；人行道斜坡道不行", () => {
  const idx = index([
    fac("accessible_elevator", "出口電梯2", 0, { extra: { exit_number: "2" } }),
    fac("accessible_elevator", "出口電梯1", 200, { extra: { exit_number: "1" } }),
    fac("accessible_ramp", "出口坡道", 150, { extra: { exit_number: "3" } }),
    fac("accessible_ramp", "人行道斜坡", 20),
  ]);
  const names = run(idx, "出口電梯2", MODES.wheelchair).items.map((a) => a.facility.name);
  assert.deepEqual(names.sort(), ["出口坡道", "出口電梯1"].sort());
});

test("距離同時考慮使用者與原設施；1 公里內不到 3 個時放寬到 2 公里", () => {
  const idx = index([toilet("原設施", 0, 1), toilet("近", 300, 1), toilet("遠", 1500, 1), toilet("太遠", 2500, 1)]);
  const r = run(idx, "原設施");
  assert.equal(r.radiusM, 2000);
  assert.deepEqual(r.items.map((a) => a.facility.name), ["近", "遠"]);
  assert.match(r.items[0].parts.distance.note, /距搜尋中心 300 公尺、距原設施 300 公尺/);
  const gps = run(idx, "原設施", MODES.general, { centerIsUser: true });
  assert.match(gps.items[0].parts.distance.note, /^距你 300 公尺/);
  assert.equal(r.items[0].facility.distance_m, 300);
});

test("1 公里內已有 3 個就不放寬", () => {
  const idx = index([toilet("原設施", 0, 1), toilet("a", 100, 1), toilet("b", 200, 1), toilet("c", 300, 1), toilet("d", 1500, 1)]);
  const r = run(idx, "原設施");
  assert.equal(r.radiusM, 1000);
  assert.equal(r.items.length, 3);
});

test("使用者這次標記不能用的其他設施也排除", () => {
  const idx = index([toilet("原設施", 0, 1), toilet("也壞了", 100, 1), toilet("可用", 200, 1)]);
  const r = run(idx, "原設施", MODES.general, { excludeIds: [byName(idx, "也壞了").id] });
  assert.deepEqual(r.items.map((a) => a.facility.name), ["可用"]);
});

test("高齡模式：有無障礙廁座（加分項）的公廁排前面，一般公廁照樣可以替代", () => {
  const pub = (name: string, north: number, acc: number) =>
    fac("public_toilet", name, north, { extra: { accessible_seats: acc, family_seats: 0, seat_count: 4 }, accessibility: { accessible_toilet: acc > 0 } });
  const idx = index([pub("原公廁", 0, 0), pub("一般公廁", 100, 0), pub("有無障礙廁座", 150, 1)]);
  const r = run(idx, "原公廁", MODES.elderly);
  assert.deepEqual(r.items.map((a) => a.facility.name), ["有無障礙廁座", "一般公廁"]);
  assert.equal(r.excluded.mismatch, 0);
  assert.match(r.items[0].parts.need.note, /加分項：無障礙廁座 1 間/);
});

test("分數 = 四項加總，最多 5 筆，摘要含分數與狀態", () => {
  const rows = [toilet("原設施", 0, 1), ...Array.from({ length: 8 }, (_, i) => toilet(`t${i}`, 50 + i * 50, 1))];
  const r = run(idx(rows), "原設施");
  assert.equal(r.items.length, 5);
  for (const a of r.items) {
    const sum = a.parts.need.points + a.parts.status.points + a.parts.distance.points + a.parts.quality.points;
    assert.equal(a.score, Math.round(sum));
  }
  assert.match(alternativeSummary(r.items[0]), /^推薦分數 \d+・狀態未知・資料品質中$/);
  assert.match(alternativeSummary(r.items[0], true), /^推薦分數 \d+・資料品質中$/);
  function idx(r: Raw[]) {
    return index(r);
  }
});

test("isUnusable", () => {
  assert.equal(isUnusable({ status: "maintenance" }), true);
  assert.equal(isUnusable({ status: "unknown" }), false);
  assert.equal(isUnusable({ status: "normal" }), false);
});
