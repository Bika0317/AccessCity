import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AdminClient,
  AdminError,
  adminEndpoint,
  adminErrorMessage,
  isExpired,
  latencyText,
  loadSession,
  runSummary,
  saveSession,
  syncOverview,
  type Session,
  type StatusFile,
} from "./admin.ts";

function memoryStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
}

const NOW = 1_800_000_000;
const session = (extra: Partial<Session> = {}): Session => ({ access_token: "tok-1", refresh_token: "ref-1", expires_at: NOW + 3600, email: "admin@example.com", ...extra });

/** 假的中繼站：依 action 回應；記下每次呼叫 */
function fakeProxy(handler: (action: string, init: RequestInit, url: URL) => { status?: number; body: unknown }) {
  const calls: { action: string; url: URL; init: RequestInit }[] = [];
  const fn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const action = url.searchParams.get("action") ?? "";
    calls.push({ action, url, init });
    const r = handler(action, init, url);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { fn, calls };
}

test("中繼站網址：/api/ask 換成 /api/admin；沒設定就是空字串", () => {
  assert.equal(adminEndpoint("https://p.vercel.app/api/ask"), "https://p.vercel.app/api/admin");
  assert.equal(adminEndpoint(""), "");
});

test("錯誤訊息：帳密錯、不是管理員、過期、限流", () => {
  assert.match(adminErrorMessage(401, "login_failed"), /密碼不正確/);
  assert.match(adminErrorMessage(403, "not_admin"), /不在管理員名單/);
  assert.match(adminErrorMessage(401, "unauthorized"), /重新登入/);
  assert.match(adminErrorMessage(429, "rate_limited"), /太多次/);
  assert.match(adminErrorMessage(0, "offline"), /連不上/);
});

test("登入狀態存在 sessionStorage，壞掉的內容當成沒登入", () => {
  const store = memoryStore();
  assert.equal(loadSession(store), null);
  saveSession(store, session());
  assert.equal(loadSession(store)?.access_token, "tok-1");
  store.setItem("accesscity.admin.v1", "{broken");
  assert.equal(loadSession(store), null);
  saveSession(store, null);
  assert.equal(store.m.size, 0);
  assert.equal(isExpired(session({ expires_at: NOW + 30 }), NOW), true); // 剩不到 1 分鐘
  assert.equal(isExpired(session(), NOW), false);
});

test("登入：成功後存起來；失敗丟出白話錯誤；密碼只送到中繼站", async () => {
  const store = memoryStore();
  const { fn, calls } = fakeProxy((action, init) => {
    const b = JSON.parse(String(init.body));
    return b.password === "correct-horse" ? { body: session() } : { status: 401, body: { error: "login_failed" } };
  });
  const c = new AdminClient("https://p.vercel.app/api/admin", store, fn, () => NOW);
  await assert.rejects(c.login("admin@example.com", "nope-nope"), (e: AdminError) => e.status === 401 && /密碼不正確/.test(e.message));
  assert.equal(loadSession(store), null);
  await c.login(" admin@example.com ", "correct-horse");
  assert.equal(loadSession(store)?.access_token, "tok-1");
  assert.equal(calls[1].url.origin, "https://p.vercel.app");
  assert.equal(JSON.parse(String(calls[1].init.body)).email, "admin@example.com");
  assert.ok(!calls[1].url.search.includes("password")); // 密碼不放網址
});

test("呼叫帶 Bearer token；token 被拒時用 refresh token 換新的再試一次", async () => {
  const store = memoryStore();
  saveSession(store, session());
  const { fn, calls } = fakeProxy((action, init) => {
    const auth = (init.headers as Record<string, string>)?.Authorization;
    if (action === "refresh") return { body: session({ access_token: "tok-2" }) };
    if (auth === "Bearer tok-1") return { status: 401, body: { error: "unauthorized" } };
    return { body: { items: [], total: 0, offset: 0, page_size: 30, counts: { pending: 0, approved: 0, rejected: 0, resolved: 0 } } };
  });
  const c = new AdminClient("https://p/api/admin", store, fn, () => NOW);
  const page = await c.reports("pending", 30);
  assert.equal(page.total, 0);
  assert.deepEqual(calls.map((x) => x.action), ["reports", "refresh", "reports"]);
  assert.equal(calls[0].url.searchParams.get("status"), "pending");
  assert.equal(calls[0].url.searchParams.get("offset"), "30");
  assert.equal(loadSession(store)?.access_token, "tok-2");
});

test("token 快過期時先換新的；換不到就登出並要求重新登入", async () => {
  const store = memoryStore();
  saveSession(store, session({ expires_at: NOW + 10 }));
  const { fn, calls } = fakeProxy((action) => (action === "refresh" ? { status: 401, body: { error: "unauthorized" } } : { body: {} }));
  const c = new AdminClient("https://p/api/admin", store, fn, () => NOW);
  await assert.rejects(c.aiUsage(7), (e: AdminError) => e.status === 401);
  assert.deepEqual(calls.map((x) => x.action), ["refresh"]);
  assert.equal(loadSession(store), null);
  assert.equal(c.session, null);
});

test("不是 401 的錯誤（例如不是管理員）不重試、不登出", async () => {
  const store = memoryStore();
  saveSession(store, session());
  const { fn, calls } = fakeProxy(() => ({ status: 403, body: { error: "not_admin" } }));
  const c = new AdminClient("https://p/api/admin", store, fn, () => NOW);
  await assert.rejects(c.review("id", "approved", ""), (e: AdminError) => e.code === "not_admin");
  assert.equal(calls.length, 1);
  assert.ok(loadSession(store));
});

test("審核送出狀態與備註；登出清掉本機登入並通知中繼站", async () => {
  const store = memoryStore();
  saveSession(store, session());
  const { fn, calls } = fakeProxy((action, init) =>
    action === "review" ? { body: { ok: true, report: { id: "r1", ...JSON.parse(String(init.body)) } } } : { body: { ok: true } },
  );
  const c = new AdminClient("https://p/api/admin", store, fn, () => NOW);
  const r = await c.review("r1", "resolved", "已修好");
  assert.equal(r.status, "resolved");
  assert.equal(calls[0].init.method, "POST");
  await c.logout();
  assert.equal(calls[1].action, "logout");
  assert.equal(loadSession(store), null);
});

test("同步紀錄：失敗與太久沒成功的來源排前面，不列測試資料", () => {
  const now = new Date("2026-12-27T12:00:00Z");
  const st: StatusFile = {
    generated_at: "2026-12-27T11:17:30Z",
    sources: {
      taipei_aed: { last_success_at: "2026-12-27T11:17:00Z", status: "success" },
      taipei_toilet: { last_success_at: "2026-12-27T11:17:00Z", status: "failed", error: "下載失敗：ConnectError" },
      taipei_old: { last_success_at: "2026-12-26T00:00:00Z", status: "success" },
      taipei_drinking_fountain__fixture: { last_success_at: null, status: "success" },
    },
    runs: [
      { started_at: "2026-12-27T11:17:00Z", finished_at: "2026-12-27T11:17:30Z", command: "sync --all", ok: false, sources: [] },
      { started_at: "2026-12-27T10:17:00Z", finished_at: "2026-12-27T10:17:30Z", command: "sync --all", ok: true, sources: [] },
    ],
  };
  const o = syncOverview(st, { taipei_aed: "AED" }, now);
  assert.deepEqual(o.sources.map((s) => s.key), ["taipei_toilet", "taipei_old", "taipei_aed"]);
  assert.equal(o.sources[1].stale, true);
  assert.equal(o.sources[2].name, "AED");
  assert.equal(o.failed_runs, 1);
  assert.equal(o.generated_at, "2026-12-27T11:17:30Z");
  assert.deepEqual(syncOverview(null), { generated_at: null, sources: [], runs: [], failed_runs: 0 });
});

test("一次同步的摘要", () => {
  const base = { started_at: "", finished_at: "", command: "sync --all", ok: true };
  assert.equal(
    runSummary({ ...base, sources: [{ key: "a", status: "success", inserted: 2, updated: 10 }, { key: "b", status: "success", removed: 1 }] }),
    "2 個來源成功，新增 2、更新 10、移除 1",
  );
  assert.equal(runSummary({ ...base, ok: false, sources: [{ key: "a", status: "failed", error: "x" }] }), "1 個來源失敗（a），新增 0、更新 0、移除 0");
  assert.equal(runSummary({ ...base, sources: [] }), "沒有來源執行");
  assert.equal(latencyText(850), "850 毫秒");
  assert.equal(latencyText(1530), "1.5 秒");
  assert.equal(latencyText(null), "—");
});
