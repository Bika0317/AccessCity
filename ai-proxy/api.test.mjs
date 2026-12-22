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
