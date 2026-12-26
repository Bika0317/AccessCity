// node --test：用假的 fetch 模擬 Groq 與 OpenRouteService
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.GROQ_API_KEY = "test";
process.env.ORS_API_KEY = "test";
const ask = await import("./api/ask.js");
const route = await import("./api/route.js");

const req = (body, origin = "https://bika0317.github.io") =>
  new Request("https://x/api", { method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
const fakeFetch = (payload, status = 200) => async () =>
  new Response(JSON.stringify(payload), { status });

test("推薦只留候選清單裡的設施編號", async () => {
  globalThis.fetch = fakeFetch({ choices: [{ message: { content: JSON.stringify({ picks: [{ id: 2, reason: "最近" }, { id: 999, reason: "編造" }] }) } }] });
  const res = await ask.POST(req({ message: "想喝水", candidates: [{ id: 1, name: "A" }, { id: 2, name: "B" }] }));
  assert.deepEqual(await res.json(), { picks: [{ id: 2, reason: "最近" }] });
});

test("推薦帶模式時把模式與網站的判定交給模型；不認得的模式、判定值會被忽略", async () => {
  let sent = "";
  globalThis.fetch = async (_url, init) => {
    sent = JSON.parse(init.body).messages.map((m) => m.content).join("\n");
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ picks: [{ id: 1, reason: "符合" }] }) } }] }));
  };
  await ask.POST(req({ message: "要上廁所", mode: "wheelchair", candidates: [{ id: 1, name: "A", fit: "不符合", fit_note: "不符合：無障礙廁座 0 間" }, { id: 2, name: "B", fit: "亂填" }] }));
  assert.match(sent, /使用者模式：輪椅使用者/);
  assert.match(sent, /"fit":"不符合","fit_note":"不符合：無障礙廁座 0 間"/);
  assert.doesNotMatch(sent, /亂填/);
  await ask.POST(req({ message: "要上廁所", mode: "__proto__", candidates: [{ id: 1, name: "A" }] }));
  assert.doesNotMatch(sent, /使用者模式：/);
});

test("其他網站呼叫一律拒絕", async () => {
  const res = await ask.POST(req({ message: "想喝水" }, "https://evil.example"));
  assert.equal(res.status, 403);
});

test("路線：超過 10 公里或在臺灣外拒絕；正常時整理成步驟", async () => {
  const tpe = { lat: 25.0478, lng: 121.517 };
  assert.equal((await route.POST(req({ from: tpe, to: { lat: 24.15, lng: 120.67 } }))).status, 400);
  assert.equal((await route.POST(req({ from: tpe, to: { lat: 35, lng: 139 } }))).status, 400);
  globalThis.fetch = fakeFetch({
    features: [{ geometry: { type: "LineString", coordinates: [] }, properties: { summary: { distance: 812.4, duration: 650 }, segments: [{ steps: [{ instruction: "直行", distance: 100.2 }] }] } }],
  });
  const res = await route.POST(req({ from: tpe, to: { lat: 25.05, lng: 121.52 } }));
  const body = await res.json();
  assert.equal(body.distance_m, 812);
  assert.deepEqual(body.steps, [{ instruction: "直行", distance_m: 100 }]);
});

test("步行矩陣：每個設施一筆，找不到路的為 null", async () => {
  const walk = await import("./api/walk.js");
  globalThis.fetch = fakeFetch({ distances: [[420.4, null]], durations: [[310, null]] });
  const tpe = { lat: 25.0478, lng: 121.517 };
  const res = await walk.POST(req({ from: tpe, to: [{ lat: 25.05, lng: 121.52 }, { lat: 25.06, lng: 121.52 }] }));
  assert.deepEqual(await res.json(), { items: [{ distance_m: 420, duration_s: 310 }, null] });
  assert.equal((await walk.POST(req({ from: tpe, to: Array(26).fill(tpe) }))).status, 400);
});

test("回覆語言依輸入文字判斷", async () => {
  const { replyLanguage } = await import("./api/_lib.js");
  assert.equal(replyLanguage("Where is a toilet?"), "English");
  assert.equal(replyLanguage("水を飲みたい"), "日本語");
  assert.equal(replyLanguage("화장실"), "한국어");
  assert.equal(replyLanguage("想喝水"), "繁體中文");
});

test("輪椅路線找不到時退回一般步行，並標明 wheelchair: false", async () => {
  let calls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes("Appwork")) return new Response(JSON.stringify({ features: [] }));
    calls++;
    if (String(url).includes("wheelchair")) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify({ features: [{ geometry: { type: "LineString", coordinates: [] }, properties: { summary: { distance: 500, duration: 400 }, segments: [] } }] }));
  };
  const res = await route.POST(req({ from: { lat: 25.0478, lng: 121.517 }, to: { lat: 25.05, lng: 121.52 } }));
  const body = await res.json();
  assert.equal(calls, 2);
  assert.equal(body.wheelchair, false);
  assert.equal(body.distance_m, 500);
});

test("施工：TWD97 轉經緯度誤差小於 1 公尺（對照 pyproj），且不輸出包商人名電話", async () => {
  const { twd97ToWgs84, toFeature } = await import("./api/construction.js");
  // 臺北市無障礙停車場原始 TWD97 與 pyproj 轉出的結果
  for (const [e, n, lng, lat] of [
    [302485.636, 2775299.133, 121.5203228, 25.0850517],
    [300730.467, 2775818.774, 121.5029425, 25.0898029],
  ]) {
    const [a, b] = twd97ToWgs84(e, n);
    assert.ok(Math.abs(a - lng) * 101000 < 1 && Math.abs(b - lat) * 111000 < 1);
  }
  const f = toFeature({
    properties: {
      Ac_no: "1", AppMode: "4", X: "302485.636", Y: "2775299.133", Cb_Da: "115/12/11", Ce_Da: "116/1/3",
      Tc_Ma: "蔡ＯＯ", Tc_Tl: "0912000000", IsBlock: "是", Positions_type: "MultiLineString",
      Positions: [[[302485.636, 2775299.133], [302538.164, 2776912.616]]],
    },
  });
  assert.equal(f.properties.kind, "搶修");
  assert.equal(f.properties.start, "2026-12-11");
  assert.equal(f.properties.end, "2027-01-03");
  assert.equal(f.properties.blocks, true);
  assert.equal(f.geometry.type, "MultiLineString");
  assert.ok(!JSON.stringify(f).includes("0912") && !JSON.stringify(f).includes("蔡"));
});

test("繞開施工：起終點附近的施工換成避開區域；避開後找不到路就不繞", async () => {
  const { avoidPolygons } = await import("./api/construction.js");
  const line = { type: "Feature", geometry: { type: "MultiLineString", coordinates: [[[121.517, 25.049], [121.518, 25.049]]] } };
  const far = { type: "Feature", geometry: { type: "Point", coordinates: [121.6, 25.1] } };
  const poly = avoidPolygons([line, far], [121.5, 25.04, 121.53, 25.06]);
  assert.equal(poly.count, 1); // 遠的那筆不算
  assert.equal(poly.geometry.coordinates.length, 1);
  const ring = poly.geometry.coordinates[0][0];
  assert.deepEqual(ring[0], ring[4]); // 封閉
  // 寬約 16 公尺
  assert.ok(Math.abs((ring[0][1] - ring[3][1]) * 110540) > 15);

  const bodies = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("Appwork")) {
      return new Response(JSON.stringify({ features: [{ properties: { Ac_no: "1", X: "302000", Y: "2770700" } }] }));
    }
    const b = JSON.parse(init.body);
    bodies.push(b);
    if (b.options?.avoid_polygons) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify({ features: [{ geometry: { type: "LineString", coordinates: [] }, properties: { summary: {}, segments: [{ steps: [{ instruction: "向右转", distance: 10 }] }] } }] }));
  };
  const res = await route.POST(req({ from: { lat: 25.0478, lng: 121.517 }, to: { lat: 25.05, lng: 121.52 } }));
  const out = await res.json();
  assert.ok(bodies.some((b) => b.options?.avoid_polygons));
  assert.equal(out.wheelchair, true);
  assert.equal(out.avoided, 0);
  assert.equal(out.steps[0].instruction, "向右轉");
  assert.equal(route.toTraditional("向 西 前进"), "向西前進");
});

test("簡轉繁對照表兩邊字數相同", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("./api/route.js", import.meta.url), "utf8");
  const [, a, b] = /\[\.\.\."(.+?)"\]\.map\(\(c, i\) => \[c, "(.+?)"\[i\]\]\)/.exec(src);
  assert.equal([...a].length, [...b].length);
});

test("繞開施工若多走太多就不繞，回報少繞了多少", async () => {
  const routeOf = (d) => new Response(JSON.stringify({ features: [{ geometry: { type: "LineString", coordinates: [] }, properties: { summary: { distance: d, duration: d }, segments: [] } }] }));
  const run = async (aroundDist) => {
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("Appwork")) {
        return new Response(JSON.stringify({ features: [{ properties: { Ac_no: "1", X: "302000", Y: "2770700" } }] }));
      }
      return routeOf(JSON.parse(init.body).options ? aroundDist : 300);
    };
    return (await route.POST(req({ from: { lat: 25.0478, lng: 121.517 }, to: { lat: 25.05, lng: 121.52 } }))).json();
  };
  const ok = await run(500); // 多 200 公尺：值得
  assert.equal(ok.avoided, 1);
  assert.equal(ok.detour_m, 200);
  assert.equal(ok.distance_m, 500);
  const no = await run(5200); // 多 4.9 公里：不值得
  assert.equal(no.avoided, 0);
  assert.equal(no.skipped_detour_m, 4900);
  assert.equal(no.distance_m, 300);
});

test("Groq 被限流時等候後重試一次", async () => {
  const { groqJson } = await import("./api/_lib.js");
  let n = 0;
  globalThis.fetch = async () => {
    n++;
    if (n === 1) return new Response('{"error":{"message":"Please try again in 0.1s."}}', { status: 429 });
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":1}' } }] }));
  };
  assert.deepEqual(await groqJson("s", "u"), { ok: 1 });
  assert.equal(n, 2);
  n = 0;
  globalThis.fetch = async () => (n++, new Response('{"error":{"message":"Please try again in 30s."}}', { status: 429 }));
  assert.equal(await groqJson("s", "u"), null); // 要等太久就放棄
  assert.equal(n, 1);
});
