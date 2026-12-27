// AI 出行助理測試：工具（本站資料查詢）、和中繼站的來回、AI 失敗時的備案。
// 模型的回覆用假的 call 函式模擬；真的問 Groq 的評測見 scripts/ai-eval.ts。測試資料都是自行編寫的。
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AssistantError,
  cacheKey,
  cachedTurn,
  fallbackTurn,
  findPlaceInText,
  historyMessages,
  proxyCaller,
  rememberTurn,
  resolvePlace,
  runAssistant,
  runTool,
  type AssistantContext,
  type ProxyReply,
  type ProxyRequest,
  type Turn,
} from "./assistant.ts";
import { buildIndex, type Dataset } from "./data.ts";
import { MODES } from "./modes.ts";
import type { FacilityType } from "./types.ts";

const NOW = new Date("2026-12-27T04:00:00Z");
type Raw = Dataset["facilities"][number];
const LAT0 = 25.0408; // 測試用的「市政府站」
const LNG0 = 121.5651;
const north = (m: number) => LAT0 + m / 111195;

const ALL: FacilityType[] = ["accessible_toilet", "public_toilet", "mrt_station", "accessible_elevator", "drinking_fountain", "family_toilet", "aed"];

function fac(type: FacilityType, name: string, m: number, more: Partial<Raw> = {}): Raw {
  return { source_key: "wc", type, name, lat: north(m), lng: LNG0, status: "unknown", district: "信義區", ...more };
}

const rows: Raw[] = [
  fac("mrt_station", "捷運市政府站", 0, { source_key: "mrt", district: undefined, accessibility: { elevator: true, wheelchair_ramp_or_elevator_exit: true, accessible_ticket_gate: true }, extra: { elevator_exits: "出口2", wheelchair_spaces: "第3節" } }),
  fac("mrt_station", "捷運大安站", 3000, { source_key: "mrt", district: undefined }),
  fac("mrt_station", "捷運大安森林公園站", 3500, { source_key: "mrt", district: undefined }),
  fac("mrt_station", "捷運台北車站", 8000, { source_key: "mrt", district: undefined }),
  fac("mrt_station", "捷運台北101/世貿站", 1200, { source_key: "mrt", district: undefined }),
  fac("accessible_toilet", "無障礙廁所 近", 100, { extra: { accessible_seats: 1 } }),
  fac("public_toilet", "公廁 沒有無障礙廁座", 50, { extra: { accessible_seats: 0, seat_count: 4 } }),
  fac("public_toilet", "公廁 有無障礙廁座", 400, { extra: { accessible_seats: 1, seat_count: 4 } }),
  fac("accessible_toilet", "無障礙廁所 維修中", 30, { extra: { accessible_seats: 1 }, status: "maintenance" }),
  fac("accessible_toilet", "大安區的無障礙廁所", 3100, { extra: { accessible_seats: 2 }, district: "大安區" }),
  fac("accessible_elevator", "捷運市政府站出口電梯2", 20, { source_key: "mrt" }),
  fac("drinking_fountain", "飲水機 遠", 6000, { source_key: "water" }),
  fac("aed", "AED 市府大樓", 150),
];

const ds: Dataset = {
  sources: [
    { key: "wc", name: "臺北市公廁點位資訊", publisher: "臺北市政府環境保護局", dataset_url: "https://data.taipei/wc", license: "OGDL", is_test_data: false },
    { key: "mrt", name: "臺北捷運車站無障礙設施", publisher: "臺北大眾捷運股份有限公司", dataset_url: "https://data.taipei/mrt", license: "OGDL", is_test_data: false },
    { key: "water", name: "臺北市公共飲水機", publisher: "臺北自來水事業處", dataset_url: "https://data.taipei/water", license: "OGDL", is_test_data: false },
  ],
  facilities: rows,
};
const index = buildIndex(ds, { sources: { wc: { last_success_at: "2026-12-27T03:00:00Z" }, mrt: { last_success_at: null }, water: { last_success_at: null } } }, null, NOW);
const id = (name: string) => index.find((f) => f.name === name)!.id;

const HERE = { lat: LAT0, lng: LNG0, label: "你的位置", isGps: true };
const ctx = (more: Partial<AssistantContext> = {}): AssistantContext => ({ location: HERE, mode: MODES.general, available: ALL, now: NOW, ...more });

// ---------- 地點 ----------

test("地點：捷運站名的各種寫法都對得到，認不得回 null", () => {
  for (const t of ["市政府", "捷運市政府站", "市政府站附近", "市政府站2號出口"]) assert.equal(resolvePlace(index, t)?.name, "捷運市政府站", t);
  assert.equal(resolvePlace(index, "台北車站")?.name, "捷運台北車站");
  assert.equal(resolvePlace(index, "北車")?.name, "捷運台北車站");
  assert.equal(resolvePlace(index, "101")?.name, "捷運台北101/世貿站");
  assert.equal(resolvePlace(index, "世貿")?.name, "捷運台北101/世貿站");
  assert.equal(resolvePlace(index, "大安森林公園")?.name, "捷運大安森林公園站");
  assert.equal(resolvePlace(index, "大安")?.name, "捷運大安站");
  assert.equal(resolvePlace(index, "大安區")?.kind, "district");
  assert.equal(resolvePlace(index, "月球"), null);
});

test("地點：從整句話找捷運站或行政區（備案用），寫「區」就當行政區", () => {
  assert.equal(findPlaceInText(index, "我在大安區想找廁所")?.name, "大安區");
  assert.equal(findPlaceInText(index, "大安森林公園附近有飲水機嗎")?.name, "捷運大安森林公園站");
  assert.equal(findPlaceInText(index, "想上廁所"), null);
});

// ---------- 工具 ----------

test("附近設施：沒有位置也沒說地點時回 need_location，不用預設的臺北車站", () => {
  const out = runTool(index, "search_nearby", { types: ["accessible_toilet"] }, ctx({ location: null }));
  assert.equal(out.result.error, "need_location");
  assert.equal(out.needLocation, true);
  assert.equal(out.facilities.length, 0);
});

test("附近設施：說了地點就用地點當中心，畫面要套用的搜尋一起回傳", () => {
  const out = runTool(index, "search_nearby", { types: ["accessible_toilet"], place: "大安區" }, ctx({ location: null }));
  assert.equal(out.search?.place?.name, "大安區");
  assert.equal(out.search?.centerLabel, "大安區");
  assert.equal((out.result.items as { name: string }[])[0].name, "大安區的無障礙廁所");
});

test("附近設施：認不得的地點回 unknown_place，請使用者改說捷運站或行政區", () => {
  const out = runTool(index, "search_nearby", { types: ["aed"], place: "我家巷口" }, ctx());
  assert.equal(out.result.error, "unknown_place");
  assert.equal(out.search, undefined);
});

test("附近設施：一般模式依距離排序，最多 6 筆，帶狀態、不帶符合程度", () => {
  const out = runTool(index, "search_nearby", { types: ["accessible_toilet", "public_toilet"] }, ctx());
  const items = out.result.items as { name: string; status: string; fit?: string; distance_m: number }[];
  assert.ok(items.length <= 6);
  assert.deepEqual(items.map((i) => i.name).slice(0, 3), ["無障礙廁所 維修中", "公廁 沒有無障礙廁座", "無障礙廁所 近"]);
  assert.equal(items[0].status, "維修中");
  assert.ok(items.every((i) => i.fit === undefined));
  assert.equal(out.search?.radius, 1000);
});

test("附近設施：輪椅模式符合的排前面，維修中與不符合在後；模型指定的 mode 優先於使用者選的", () => {
  const out = runTool(index, "search_nearby", { types: ["accessible_toilet", "public_toilet"], mode: "wheelchair" }, ctx());
  const items = out.result.items as { name: string; fit?: string }[];
  assert.equal(items[0].name, "無障礙廁所 近");
  assert.equal(items[0].fit, "符合");
  const names = items.map((i) => i.name);
  assert.ok(names.indexOf("公廁 沒有無障礙廁座") > names.indexOf("公廁 有無障礙廁座"));
  assert.equal(names.at(-1), "無障礙廁所 維修中");
  assert.equal(out.search?.modeKey, "wheelchair");
  assert.equal(out.result.mode, "輪椅使用者");
});

test("附近設施：only_fit 排除確定不符合與官方標示不能用的設施", () => {
  const out = runTool(index, "search_nearby", { types: ["accessible_toilet", "public_toilet"], only_fit: true }, ctx({ mode: MODES.wheelchair }));
  const names = (out.result.items as { name: string }[]).map((i) => i.name);
  assert.ok(!names.includes("公廁 沒有無障礙廁座"));
  assert.ok(!names.includes("無障礙廁所 維修中"));
});

test("附近設施：本站沒有的類型丟掉；全部不合法回 no_types", () => {
  assert.equal(runTool(index, "search_nearby", { types: ["accessible_parking", "spaceship"] }, ctx()).result.error, "no_types");
  const out = runTool(index, "search_nearby", { types: ["aed", "spaceship"] }, ctx());
  assert.deepEqual(out.search?.types, ["aed"]);
});

test("附近設施：半徑不合法時用模式的建議值（高齡 500 公尺）", () => {
  const out = runTool(index, "search_nearby", { types: ["aed"], radius_m: 12345 }, ctx({ mode: MODES.elderly }));
  assert.equal(out.search?.radius, 500);
});

test("附近設施：半徑內沒有時給最近的幾筆並說明", () => {
  const out = runTool(index, "search_nearby", { types: ["drinking_fountain"], radius_m: 300 }, ctx());
  assert.match(String(out.result.note), /300 公尺內沒有/);
  assert.equal((out.result.items as { name: string }[])[0].name, "飲水機 遠");
});

test("設施狀態：維修中說官方標示不能用，狀態未知要以現場為準，附資料品質與來源；編號不存在回 not_found", () => {
  const a = runTool(index, "facility_status", { id: id("無障礙廁所 維修中") }, ctx()).result;
  assert.equal(a.usable, "官方標示不能用");
  assert.equal(a.source, "臺北市公廁點位資訊");
  assert.match(String(a.data_quality), /分/);
  const b = runTool(index, "facility_status", { id: id("無障礙廁所 近") }, ctx()).result;
  assert.match(String(b.usable), /現場/);
  assert.equal(runTool(index, "facility_status", { id: 99999 }, ctx()).result.error, "not_found");
});

test("替代推薦：沿用替代評分，排除不能用的設施，結果都可以被推薦", () => {
  const out = runTool(index, "find_alternatives", { id: id("無障礙廁所 維修中") }, ctx({ mode: MODES.wheelchair }));
  const names = out.facilities.map((f) => f.name);
  assert.ok(names.includes("無障礙廁所 近"));
  assert.ok(!names.includes("無障礙廁所 維修中"));
  assert.ok((out.result.items as { score: number }[]).every((i) => typeof i.score === "number"));
});

// ---------- 和中繼站來回 ----------

/** 依序回覆的假中繼站，記下每次收到的請求 */
function fakeProxy(replies: (ProxyReply | Error)[]) {
  const seen: ProxyRequest[] = [];
  const call = async (req: ProxyRequest) => {
    seen.push(JSON.parse(JSON.stringify(req)));
    const r = replies.shift();
    if (!r) throw new Error("沒有更多回覆");
    if (r instanceof Error) throw r;
    return r;
  };
  return { call, seen };
}
const searchCall = (args: Record<string, unknown>): ProxyReply => ({ type: "tool", call: { id: "c1", name: "search_nearby", arguments: args } });

test("對話：先查附近再回答；推薦附上設施資料，畫面套用搜尋，來源由網站附上", async () => {
  const { call, seen } = fakeProxy([
    searchCall({ types: ["accessible_toilet"], mode: "wheelchair" }),
    { type: "answer", reply: "最近的無障礙廁所在 100 公尺。", picks: [{ id: id("無障礙廁所 近"), reason: "最近且符合" }], need_location: false },
  ]);
  const turn = await runAssistant(index, "我坐輪椅想上廁所", [], ctx(), call);
  assert.equal(turn.by, "ai");
  assert.equal(turn.picks[0].facility.name, "無障礙廁所 近");
  assert.equal(turn.search?.modeKey, "wheelchair");
  assert.deepEqual(turn.tools, ["search_nearby"]);
  assert.deepEqual(turn.sources.map((s) => s.name), ["臺北市公廁點位資訊"]);
  assert.equal(turn.sources[0].syncedAt, "2026-12-27T03:00:00Z");
  // 第二次請求帶著工具呼叫與結果
  const msgs = seen[1].messages;
  assert.equal(msgs.at(-2)?.tool_calls?.[0].function.name, "search_nearby");
  assert.equal(msgs.at(-1)?.role, "tool");
  assert.match(String(msgs.at(-1)?.content), /無障礙廁所 近/);
  assert.equal(seen[0].final, false);
});

test("對話：模型推薦沒查到的設施編號會被丟掉，不會出現在畫面上", async () => {
  const { call } = fakeProxy([
    searchCall({ types: ["aed"] }),
    { type: "answer", reply: "找到 AED。", picks: [{ id: 424242, reason: "編造的" }, { id: id("AED 市府大樓"), reason: "150 公尺" }], need_location: false },
  ]);
  const turn = await runAssistant(index, "哪裡有AED", [], ctx(), call);
  assert.deepEqual(turn.picks.map((p) => p.facility.name), ["AED 市府大樓"]);
});

test("對話：沒有位置時工具回 need_location，回答標示要位置，請求的 context 也說位置未提供", async () => {
  const { call, seen } = fakeProxy([
    searchCall({ types: ["family_toilet"] }),
    { type: "answer", reply: "請按「使用我的位置」或告訴我附近的捷運站。", picks: [], need_location: true },
  ]);
  const turn = await runAssistant(index, "想換尿布", [], ctx({ location: null }), call);
  assert.equal(turn.needLocation, true);
  assert.equal(turn.search, null);
  assert.equal(seen[0].context.location_known, false);
  assert.match(String(seen[1].messages.at(-1)?.content), /need_location/);
});

test("對話：Groq 忙碌時改用關鍵字與本站排序，標示原因", async () => {
  const { call } = fakeProxy([new AssistantError("busy")]);
  const turn = await runAssistant(index, "想找無障礙廁所", [], ctx(), call);
  assert.equal(turn.by, "fallback");
  assert.equal(turn.fallbackReason, "busy");
  assert.ok(turn.picks.length > 0);
  assert.ok(turn.picks.every((p) => p.facility.status !== "maintenance"));
});

test("對話：查完之後才失敗，直接用已經查到的結果回答", async () => {
  const { call } = fakeProxy([searchCall({ types: ["aed"], place: "市政府" }), new AssistantError("busy")]);
  const turn = await runAssistant(index, "附近哪裡有電擊器", [], ctx({ location: null }), call);
  assert.equal(turn.by, "fallback");
  assert.equal(turn.picks[0].facility.name, "AED 市府大樓");
  assert.equal(turn.search?.place?.name, "捷運市政府站");
});

test("對話：最多查兩次工具，第三次要求強制回答；還是要查就用已查到的結果", async () => {
  const { call, seen } = fakeProxy([
    searchCall({ types: ["accessible_toilet"] }),
    { type: "tool", call: { id: "c2", name: "facility_status", arguments: { id: id("無障礙廁所 近") } } },
    { type: "tool", call: { id: "c3", name: "facility_status", arguments: { id: id("無障礙廁所 近") } } },
  ]);
  const turn = await runAssistant(index, "附近無障礙廁所能用嗎", [], ctx(), call);
  assert.deepEqual(seen.map((s) => s.final), [false, false, true]);
  assert.equal(turn.by, "fallback");
  assert.ok(turn.picks.length > 0);
});

test("對話：查狀態後回答，來源也附上設施的官方來源（有的話）", async () => {
  const { call } = fakeProxy([
    { type: "tool", call: { id: "c1", name: "facility_status", arguments: { id: id("無障礙廁所 維修中") } } },
    { type: "answer", reply: "官方標示維修中。", picks: [], need_location: false },
  ]);
  const turn = await runAssistant(index, "那間能用嗎", [], ctx(), call);
  assert.deepEqual(turn.tools, ["facility_status"]);
  assert.equal(turn.sources[0].name, "臺北市公廁點位資訊");
});

test("多輪：上一輪的推薦帶編號送給模型（才能接「第一個」），只送最近 4 輪", async () => {
  const prev: Turn = {
    question: "附近廁所",
    reply: "找到兩間。",
    picks: [{ id: id("無障礙廁所 近"), reason: "近", facility: index.find((f) => f.name === "無障礙廁所 近")! }],
    sources: [],
    needLocation: false,
    by: "ai",
    search: null,
    tools: ["search_nearby"],
  };
  const msgs = historyMessages([prev, prev, prev, prev, prev]);
  assert.equal(msgs.length, 8);
  assert.match(String(msgs[1].content), new RegExp(`1\\. #${id("無障礙廁所 近")} 無障礙廁所 近`));
  const { call, seen } = fakeProxy([{ type: "answer", reply: "好的", picks: [], need_location: false }]);
  await runAssistant(index, "第一個能用嗎", [prev], ctx(), call);
  assert.equal(seen[0].messages.length, 3);
  assert.equal(seen[0].messages[2].content, "第一個能用嗎");
});

// ---------- 備案 ----------

test("備案：找 AED 時先提醒撥打 119", () => {
  const turn = fallbackTurn(index, "有人昏倒了", ctx(), "busy");
  assert.match(turn.reply, /^如果有人昏倒或沒有呼吸，請先撥打 119/);
  assert.equal(turn.picks[0].facility.type, "aed");
});

test("備案：看不懂的問題不亂推薦", () => {
  const turn = fallbackTurn(index, "今天天氣如何", ctx(), "busy");
  assert.equal(turn.picks.length, 0);
  assert.equal(turn.search, null);
});

test("備案：沒有位置也沒說地點時請使用者提供位置", () => {
  const turn = fallbackTurn(index, "想上廁所", ctx({ location: null }), "offline");
  assert.equal(turn.needLocation, true);
  assert.match(turn.reply, /使用我的位置/);
});

test("備案：追問「那大安區呢」沿用上一輪的類型，改用新地點", () => {
  const prev = runTool(index, "search_nearby", { types: ["accessible_toilet"] }, ctx()).search!;
  const turn = fallbackTurn(index, "那大安區呢", ctx(), "busy", { prev });
  assert.equal(turn.search?.place?.name, "大安區");
  assert.equal(turn.picks[0].facility.name, "大安區的無障礙廁所");
});

test("備案：上一輪在等位置，這一輪只回「市政府站」，沿用上一輪問句的類型", async () => {
  const waiting = fallbackTurn(index, "想上廁所", ctx({ location: null }), "busy");
  const { call } = fakeProxy([new AssistantError("busy")]);
  const turn = await runAssistant(index, "市政府站", [waiting], ctx({ location: null }), call);
  assert.equal(turn.search?.place?.name, "捷運市政府站");
  assert.ok(turn.picks.length > 0);
  assert.ok(turn.picks.every((p) => /廁所|公廁/.test(p.facility.type_label)));
});

// ---------- 快取與中繼站呼叫 ----------

test("快取：只記 AI 的回答，10 分鐘後失效；位置或模式不同就是不同的問題", () => {
  const turn = { by: "ai" } as Turn;
  const key = cacheKey("想上廁所", ctx());
  rememberTurn(key, turn, 1000);
  assert.equal(cachedTurn(key, 1000 + 60_000), turn);
  assert.equal(cachedTurn(key, 1000 + 11 * 60_000), null);
  rememberTurn("x", { by: "fallback" } as Turn, 1000);
  assert.equal(cachedTurn("x", 1000), null);
  assert.notEqual(cacheKey("想上廁所", ctx({ mode: MODES.wheelchair })), key);
  assert.notEqual(cacheKey("想上廁所", ctx({ location: null })), key);
});

test("中繼站：網址 /ask 換成 /chat；503 忙碌、404 舊版、網路錯誤分別轉成原因", async () => {
  const req: ProxyRequest = { messages: [{ role: "user", content: "hi" }], context: { mode: "general", location_known: false }, final: false };
  const orig = globalThis.fetch;
  try {
    let url = "";
    globalThis.fetch = (async (u: string) => {
      url = u;
      return new Response(JSON.stringify({ type: "answer", reply: "ok", picks: [], need_location: false }));
    }) as typeof fetch;
    assert.equal((await proxyCaller("https://x.vercel.app/api/ask")(req)).type, "answer");
    assert.equal(url, "https://x.vercel.app/api/chat");
    const reason = async (res: () => Promise<Response>) => {
      globalThis.fetch = res as unknown as typeof fetch;
      try {
        await proxyCaller("https://x/api/ask")(req);
        return "none";
      } catch (e) {
        return (e as AssistantError).reason;
      }
    };
    assert.equal(await reason(async () => new Response(JSON.stringify({ error: "busy" }), { status: 503 })), "busy");
    assert.equal(await reason(async () => new Response("", { status: 404 })), "not_configured");
    assert.equal(await reason(async () => new Response("{}", { status: 502 })), "error");
    assert.equal(await reason(async () => new Response(JSON.stringify({ type: "weird" }))), "error");
    assert.equal(await reason(async () => { throw new TypeError("fetch failed"); }), "offline");
    await assert.rejects(proxyCaller("")(req), (e: AssistantError) => e.reason === "not_configured");
  } finally {
    globalThis.fetch = orig;
  }
});
