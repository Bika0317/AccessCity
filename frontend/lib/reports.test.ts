import assert from "node:assert/strict";
import { test } from "node:test";

import {
  dataUrlBytes,
  draftError,
  errorMessage,
  facilityKey,
  fetchReports,
  fitSize,
  reportText,
  reportsEndpoint,
  submitReport,
  waitText,
  type PublicReport,
} from "./reports.ts";
import type { FacilityDetail } from "./types.ts";

const facility = {
  id: 12,
  name: "捷運市政府站",
  type: "mrt_station",
  source_key: "taipei_mrt_accessibility",
  source_record_id: "BL18",
  source: { key: "taipei_mrt_accessibility" },
} as unknown as FacilityDetail;

test("設施代碼用來源＋原始編號（同步後不變），格式不合就不能回報", () => {
  assert.equal(facilityKey(facility), "taipei_mrt_accessibility:BL18");
  assert.equal(facilityKey({ ...facility, source_record_id: "a/b-1" }), "taipei_mrt_accessibility:a/b-1");
  assert.equal(facilityKey({ ...facility, source_record_id: undefined }), null);
  assert.equal(facilityKey({ ...facility, source_record_id: "有 空白" }), null);
  assert.equal(facilityKey({ ...facility, source_key: undefined } as FacilityDetail), "taipei_mrt_accessibility:BL18");
});

test("表單檢查：要選類型、描述 5～500 字", () => {
  assert.equal(draftError({ issueType: "", description: "電梯故障中", photo: null }), "請選擇問題類型。");
  assert.match(draftError({ issueType: "broken", description: "  壞了 ", photo: null })!, /至少 5 個字/);
  assert.match(draftError({ issueType: "broken", description: "很".repeat(501), photo: null })!, /最多 500/);
  assert.equal(draftError({ issueType: "broken", description: "出口電梯故障中", photo: null }), null);
});

test("錯誤訊息：頻率、重複、照片、未啟用", () => {
  assert.equal(errorMessage(429, { reason: "duplicate", retryAfter: 1800 }), "你剛回報過這個設施，30 分鐘後可以再回報。");
  assert.equal(errorMessage(429, { reason: "too_many", retryAfter: 30 }), "送出太頻繁了，請1 分鐘後再試。");
  assert.match(errorMessage(429, { reason: "site_busy" }), /明天/);
  assert.match(errorMessage(413, null), /照片太大/);
  assert.match(errorMessage(400, { error: "invalid", field: "photo" }), /照片格式/);
  assert.match(errorMessage(503, { error: "not_configured" }), /還沒啟用/);
  assert.match(errorMessage(502, null), /稍後再試/);
  assert.equal(waitText(7200), "2 小時後");
});

test("中繼站網址：/api/ask 換成 /api/reports；沒設定就是空的", () => {
  assert.equal(reportsEndpoint("https://p.vercel.app/api/ask"), "https://p.vercel.app/api/reports");
  assert.equal(reportsEndpoint(""), "");
});

test("照片縮小：最長邊 1600、等比例、不放大", () => {
  assert.deepEqual(fitSize(4032, 3024, 1600), { w: 1600, h: 1200 });
  assert.deepEqual(fitSize(3024, 4032, 1600), { w: 1200, h: 1600 });
  assert.deepEqual(fitSize(800, 600, 1600), { w: 800, h: 600 });
  assert.equal(dataUrlBytes(`data:image/jpeg;base64,${Buffer.from("hello!").toString("base64")}`), 6);
  assert.equal(dataUrlBytes(`data:image/jpeg;base64,${Buffer.from("hi").toString("base64")}`), 2);
});

test("列表文字：AI 摘要 → 公開的描述 → 待審核提示", () => {
  const r = { category: "broken", status: "pending", summary: null, description: null } as PublicReport;
  assert.equal(reportText({ ...r, summary: "電梯停用" }), "電梯停用");
  assert.equal(reportText({ ...r, description: "原文" }), "原文");
  assert.equal(reportText(r), "內容審核後顯示。");
  assert.equal(reportText({ ...r, status: "approved" }), "故障或無法使用");
});

test("送出：帶設施代碼、去掉頭尾空白；伺服器錯誤轉成白話訊息", async () => {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json({ ok: true, report: { id: "r1" } }, { status: 201 });
  }) as typeof fetch;
  const out = await submitReport("https://p/api/reports", facility, { issueType: "broken", description: "  出口1電梯故障  ", photo: null });
  assert.equal(out?.id, "r1");
  assert.deepEqual(sent[0].body.facility, { key: "taipei_mrt_accessibility:BL18", name: "捷運市政府站", type: "mrt_station" });
  assert.equal(sent[0].body.description, "出口1電梯故障");
  assert.equal(sent[0].body.website, "");

  globalThis.fetch = (async () => Response.json({ error: "rate_limited", reason: "duplicate", retryAfter: 600 }, { status: 429 })) as unknown as typeof fetch;
  await assert.rejects(
    submitReport("https://p/api/reports", facility, { issueType: "broken", description: "出口1電梯故障", photo: null }),
    /10 分鐘後可以再回報/,
  );
  await assert.rejects(submitReport("https://p/api/reports", facility, { issueType: "", description: "出口1電梯故障", photo: null }), /問題類型/);

  globalThis.fetch = (async () => {
    throw new TypeError("network");
  }) as typeof fetch;
  await assert.rejects(submitReport("https://p/api/reports", facility, { issueType: "broken", description: "出口1電梯故障", photo: null }), /連不上/);
});

test("查詢：網址帶編碼過的設施代碼；失敗回 null 不丟錯", async () => {
  let asked = "";
  globalThis.fetch = (async (url: string) => {
    asked = url;
    return Response.json({ items: [{ id: "a" }] });
  }) as typeof fetch;
  assert.deepEqual(await fetchReports("https://p/api/reports", { ...facility, source_record_id: "a/b" }), [{ id: "a" }]);
  assert.equal(asked, "https://p/api/reports?facility=taipei_mrt_accessibility%3Aa%2Fb");
  globalThis.fetch = (async () => new Response("x", { status: 502 })) as unknown as typeof fetch;
  assert.equal(await fetchReports("https://p/api/reports", facility), null);
  assert.equal(await fetchReports("", facility), null);
});
