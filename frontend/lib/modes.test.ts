import assert from "node:assert/strict";
import { test } from "node:test";

import { buildIndex, nearby, type Dataset } from "./data.ts";
import { MODES, MODE_ORDER, evaluate, modeTypes, parseSaved, resolveMode, tactileFromText, tier } from "./modes.ts";
import type { FacilityType } from "./types.ts";

type Raw = Dataset["facilities"][number];
const base = (type: FacilityType, name: string, extra: Record<string, unknown> = {}, accessibility: Record<string, boolean | null> = {}, lat = 25.048): Raw => ({
  source_key: "s", type, name, lat, lng: 121.517, extra, accessibility, status: "unknown",
});
const f = (r: Raw) => ({ type: r.type, extra: r.extra ?? {}, accessibility: r.accessibility ?? {}, status: r.status ?? ("unknown" as const) });

const MRT = base("mrt_station", "捷運永寧站", {
  elevator_exits: "出口1、出口2",
  accessible_toilet_location: "非付費區(B1)",
  wheelchair_spaces: "第1節、第6節車廂",
  tactile_guide_paths: "出口電梯--大廳無障礙閘門--月臺電梯--月臺",
}, {
  elevator: true, wheelchair_ramp_or_elevator_exit: true, accessible_ticket_gate: true,
  accessible_toilet: true, audio_announcement: true, tactile_paving: false, // 舊 ETL 誤判
});
const MRT_NO_TACTILE = base("mrt_station", "捷運頂埔站", { tactile_guide_paths: "0", wheelchair_spaces: "第1節" }, {
  elevator: true, wheelchair_ramp_or_elevator_exit: true, accessible_ticket_gate: true, accessible_toilet: true, audio_announcement: true,
});
const ACC_TOILET = base("accessible_toilet", "無障礙廁所", { accessible_seats: 1, family_seats: 0 }, { accessible_toilet: true });
const PUB_TOILET = base("public_toilet", "一般公廁", { accessible_seats: 0, family_seats: 2 }, { accessible_toilet: false });
const FAMILY = base("family_toilet", "親子廁所", { diaper_tables: 1, child_seats: 0 });
const PARK = base("park_entrance", "公園出入口", { slope: "5", sidewalk_width: "1.5" });
const PARKING = base("accessible_parking", "停車場", { disabled_car_spaces: 0 }, { elevator: true, accessible_toilet: true });
const MARKET = base("market_accessible", "市場", { facilities: "無障礙坡道x1" });
const FOUNTAIN = base("drinking_fountain", "飲水機", { placement: "館內" });

test("一般模式不評估，維持原本行為", () => {
  const e = evaluate(f(ACC_TOILET), MODES.general);
  assert.equal(e.fit, "none");
  assert.equal(MODES.general.types.includes("accessible_ramp"), false);
});

test("輪椅：資料齊全的捷運站符合，判定附上依據", () => {
  const e = evaluate(f(MRT), MODES.wheelchair);
  assert.equal(e.fit, "match");
  assert.equal(e.summary, "符合輪椅需求");
  assert.deepEqual(e.checks.map((c) => c.need), ["step_free", "accessible_toilet", "wheelchair_board"]);
  assert.match(e.checks[0].evidence, /出口1、出口2/);
});

test("輪椅：一般公廁無障礙廁座 0 間 → 不符合；停車場身障汽車格 0 → 不符合", () => {
  const pub = evaluate(f(PUB_TOILET), MODES.wheelchair);
  assert.equal(pub.fit, "mismatch");
  assert.equal(pub.summary, "不符合：無障礙廁座 0 間");
  assert.equal(evaluate(f(PARKING), MODES.wheelchair).fit, "mismatch");
});

test("缺欄位一律資料不足，不當成符合", () => {
  // 公園坡度、寬度官方未註明單位
  const park = evaluate(f(PARK), MODES.wheelchair);
  assert.equal(park.fit, "unknown");
  assert.match(park.checks[0].evidence, /坡度 5、人行道寬度 1\.5（官方未註明單位，無法判定）/);
  // 市場只列坡道：免樓梯符合，廁所沒提到 → 資料不足
  const market = evaluate(f(MARKET), MODES.wheelchair);
  assert.equal(market.fit, "unknown");
  assert.equal(market.summary, "資料不足：無障礙廁所");
  // 親子廁所沒有無障礙廁座欄位
  assert.equal(evaluate(f(FAMILY), MODES.wheelchair).fit, "unknown");
  // 飲水機沒有任何可判斷輪椅需求的欄位
  // 飲水機沒有任何輪椅要判斷的項目：標「不適用」（none），不冒充資料不足
  const fountain = evaluate(f(FOUNTAIN), MODES.wheelchair);
  assert.equal(fountain.fit, "none");
  assert.equal(fountain.checks.length, 0);
  assert.ok(tier(f(FOUNTAIN), MODES.wheelchair) > tier(f(ACC_TOILET), MODES.wheelchair));
  // 捷運站完全沒有無障礙欄位
  const bare = evaluate(f(base("mrt_station", "x")), MODES.wheelchair);
  assert.equal(bare.fit, "unknown");
});

test("視障：導盲磚依原始路線文字判定，不受舊 ETL 誤判影響；數量 0 → 不符合", () => {
  assert.equal(evaluate(f(MRT), MODES.visual).fit, "match");
  const none = evaluate(f(MRT_NO_TACTILE), MODES.visual);
  assert.equal(none.fit, "mismatch");
  assert.equal(none.summary, "不符合：導盲磚數量 0");
  // 其他設施沒有導盲磚資料 → 資料不足；AED 不適用這項
  assert.equal(evaluate(f(ACC_TOILET), MODES.visual).summary, "資料不足：導盲磚");
  assert.equal(evaluate(f(base("aed", "AED")), MODES.visual).fit, "none");
});

test("導盲磚文字：明確的「無」照字面，路線文字含「無障礙」仍算有", () => {
  assert.equal(tactileFromText("無"), false);
  assert.equal(tactileFromText("沒有導盲磚"), false);
  assert.equal(tactileFromText("有"), true);
  assert.equal(tactileFromText("出口--大廳無障礙閘門--月臺"), true);
  assert.equal(tactileFromText("0"), false);
  assert.equal(tactileFromText(" "), null);
  const no = evaluate(f(base("mrt_station", "x", { tactile_guide_paths: "無" }, { audio_announcement: true })), MODES.visual);
  assert.equal(no.fit, "mismatch");
});

test("停車場沒有電梯不判不符合（可能是平面停車場）", () => {
  const e = evaluate(f(base("accessible_parking", "平面", { disabled_car_spaces: 2 }, { elevator: false, accessible_toilet: true })), MODES.wheelchair);
  assert.equal(e.fit, "unknown");
});

test("高齡：無障礙廁所是加分項，特別標出並排前面；一般公廁不標不符合", () => {
  const acc = evaluate(f(ACC_TOILET), MODES.elderly);
  assert.equal(acc.highlight, "無障礙廁座 1 間");
  assert.equal(acc.checks[0].prefer, true);
  const pub = evaluate(f(PUB_TOILET), MODES.elderly);
  assert.notEqual(pub.fit, "mismatch");
  assert.equal(pub.summary, "");
  assert.equal(pub.highlight, "");
  // 捷運站：免走樓梯符合，再加上站內無障礙廁所
  const mrt = evaluate(f(MRT), MODES.elderly);
  assert.equal(mrt.fit, "match");
  assert.match(mrt.highlight, /無障礙廁所：非付費區/);
  // 排序：無障礙廁所（較遠）在一般公廁（較近）前面
  assert.ok(tier(f(ACC_TOILET), MODES.elderly) < tier(f(PUB_TOILET), MODES.elderly));
});

test("嬰兒車：親子廁所有尿布臺符合；無障礙廁所親子廁座 0 → 不符合", () => {
  assert.equal(evaluate(f(FAMILY), MODES.stroller).fit, "match");
  assert.equal(evaluate(f(ACC_TOILET), MODES.stroller).summary, "不符合：親子廁座 0 間");
  assert.equal(evaluate(f(PUB_TOILET), MODES.stroller).fit, "match");
});

test("自訂：依勾選需求組出類型；沒勾等同一般", () => {
  const m = resolveMode("custom", ["disabled_parking", "family"]);
  assert.deepEqual(m.needs, ["family", "disabled_parking"]);
  assert.deepEqual(m.types, ["accessible_toilet", "public_toilet", "accessible_parking", "family_toilet"]);
  assert.equal(evaluate(f(PARKING), m).fit, "mismatch");
  const empty = resolveMode("custom", []);
  assert.equal(evaluate(f(PARKING), empty).fit, "none");
  assert.deepEqual(empty.types, MODES.general.types);
});

test("每個模式的預設類型只留有資料的類型；高齡、暫時行動不便建議半徑 500", () => {
  for (const k of MODE_ORDER) {
    const m = resolveMode(k);
    assert.ok(modeTypes(m, ["aed", "mrt_station"]).every((t) => ["aed", "mrt_station"].includes(t)));
  }
  assert.equal(MODES.elderly.radius, 500);
  assert.equal(MODES.temporary.radius, 500);
  assert.equal(MODES.wheelchair.radius, undefined);
});

test("排序：符合 → 資料不足 → 不符合 → 已知無法使用；同級依距離，且在截斷前排序", () => {
  const ds: Dataset = {
    sources: [{ key: "s", name: "來源", publisher: "市府", dataset_url: "https://data.taipei/x", license: "OGDL", is_test_data: false }],
    facilities: [
      { ...PUB_TOILET, lat: 25.0479 }, // 最近但不符合
      { ...FAMILY, lat: 25.048 }, // 資料不足
      { ...ACC_TOILET, lat: 25.05 }, // 符合但較遠
      { ...ACC_TOILET, name: "維修中", lat: 25.0478, status: "maintenance" },
    ],
  };
  const index = buildIndex(ds, null);
  const center = { lat: 25.0478, lng: 121.517 };
  const types: FacilityType[] = ["public_toilet", "family_toilet", "accessible_toilet"];
  const byTier = nearby(index, center, 1000, types, 100, (x) => tier(x, MODES.wheelchair));
  assert.deepEqual(byTier.items.map((x) => x.name), ["無障礙廁所", "親子廁所", "一般公廁", "維修中"]);
  // 只取 1 筆時，符合需求但較遠的仍排得進來
  assert.deepEqual(nearby(index, center, 1000, types, 1, (x) => tier(x, MODES.wheelchair)).items.map((x) => x.name), ["無障礙廁所"]);
  // 不傳模式時照距離
  assert.equal(nearby(index, center, 1000, types).items[0].name, "維修中");
});

test("舊資料的捷運導盲磚在讀入時更正，資訊卡不會寫「無」", () => {
  const ds: Dataset = {
    sources: [{ key: "s", name: "來源", publisher: "市府", dataset_url: "https://data.taipei/x", license: "OGDL", is_test_data: false }],
    facilities: [MRT, MRT_NO_TACTILE],
  };
  const [a, b] = buildIndex(ds, null);
  assert.equal(a.accessibility.tactile_paving, true);
  assert.equal(b.accessibility.tactile_paving, false); // 數量 0
});

test("記住的模式：壞資料、未知代碼都退回一般", () => {
  assert.deepEqual(parseSaved(JSON.stringify({ mode: "wheelchair", customNeeds: [] })), { mode: "wheelchair", customNeeds: [] });
  assert.deepEqual(parseSaved(JSON.stringify({ mode: "custom", customNeeds: ["tactile", "bogus", "step_free"] })), {
    mode: "custom",
    customNeeds: ["step_free", "tactile"],
  });
  assert.deepEqual(parseSaved("{not json"), { mode: "general", customNeeds: [] });
  assert.deepEqual(parseSaved(JSON.stringify({ mode: "admin" })), { mode: "general", customNeeds: [] });
  assert.deepEqual(parseSaved(null), { mode: "general", customNeeds: [] });
});
