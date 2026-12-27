// node --test：管理員後台（/api/admin）與 AI 使用紀錄，用假的 fetch 模擬 Supabase Auth、資料表與 Groq
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

process.env.GROQ_API_KEY = "test";
process.env.SUPABASE_URL = "https://proj.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
const a = await import("./api/admin.js");
const lib = await import("./api/_lib.js");

const ORIGIN = "https://bika0317.github.io";
const ADMIN_TOKEN = "admin.token.aaaaaaaaaaaaaaaaaaaaaaaa";
const USER_TOKEN = "plain.token.bbbbbbbbbbbbbbbbbbbbbbbbb";
const ID = "3f2b8c1e-1d2a-4c3b-9e8f-0a1b2c3d4e5f";
const ROW = {
  id: ID,
  created_at: "2026-12-27T08:00:00Z",
  facility_key: "taipei_aed:00572fa5aa135e7a",
  facility_name: "中飛科技",
  issue_type: "broken",
  description: "AED 箱子打不開，電話 0912-345-678",
  photo_path: "2026-12/x.jpg",
  ai_status: "done",
  ai_summary: "AED 箱無法開啟",
  status: "pending",
};

const req = (path, { method = "GET", token, body, origin = ORIGIN } = {}) =>
  new Request(`https://x/api/admin?${path}`, {
    method,
    headers: {
      origin,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

/** 假的 Supabase。users：密碼 → 使用者；admins：管理員 id；usage：ai_usage 資料 */
function fake({ admins = ["u-admin"], usage = [], updateRows = null, authStatus = 200 } = {}) {
  const calls = [];
  const users = {
    [ADMIN_TOKEN]: { id: "u-admin", email: "admin@example.com" },
    [USER_TOKEN]: { id: "u-plain", email: "someone@example.com" },
  };
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method ?? "GET";
    const call = { method, url: u, headers: init.headers ?? {}, body: init.body };
    calls.push(call);
    if (u.host === "api.groq.com") {
      return Response.json({ choices: [{ message: { content: "{}" } }], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } });
    }
    if (u.pathname === "/auth/v1/token") {
      if (authStatus !== 200) return new Response("{}", { status: authStatus });
      const b = JSON.parse(init.body);
      const grant = u.searchParams.get("grant_type");
      const token =
        grant === "password"
          ? b.password === "correct-horse" ? (b.email === "admin@example.com" ? ADMIN_TOKEN : USER_TOKEN) : null
          : b.refresh_token === "refresh-ok" ? ADMIN_TOKEN : null;
      if (!token) return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({ access_token: token, refresh_token: "refresh-ok", expires_in: 3600, user: users[token] });
    }
    if (u.pathname === "/auth/v1/user") {
      const t = (call.headers.Authorization ?? "").replace("Bearer ", "");
      return users[t] ? Response.json(users[t]) : Response.json({ msg: "invalid" }, { status: 401 });
    }
    if (u.pathname === "/auth/v1/logout") return new Response(null, { status: 204 });
    if (u.pathname === "/rest/v1/admins") {
      const id = u.searchParams.get("user_id").replace("eq.", "");
      return Response.json(admins.includes(id) ? [{ user_id: id }] : []);
    }
    if (u.pathname === "/rest/v1/reports" && method === "HEAD") {
      const n = { "eq.pending": 3, "eq.approved": 1, "eq.rejected": 0, "eq.resolved": 2 }[u.searchParams.get("status")] ?? 0;
      return new Response(null, { status: 200, headers: { "content-range": n ? `0-0/${n}` : "*/0" } });
    }
    if (u.pathname === "/rest/v1/reports" && method === "GET") {
      return Response.json([ROW], { headers: { "content-range": "0-0/3" } });
    }
    if (u.pathname === "/rest/v1/reports" && method === "PATCH") {
      const rows = updateRows ?? [{ ...ROW, ...JSON.parse(init.body) }];
      return Response.json(rows);
    }
    if (u.pathname === "/rest/v1/ai_usage" && method === "POST") return new Response(null, { status: 201 });
    if (u.pathname === "/rest/v1/ai_usage" && method === "GET") return Response.json(usage);
    if (u.pathname === "/storage/v1/object/sign/report-photos") {
      const { paths, expiresIn } = JSON.parse(init.body);
      return Response.json(paths.map((p) => ({ path: p, signedURL: `/object/sign/report-photos/${p}?token=t&e=${expiresIn}` })));
    }
    return new Response("not found", { status: 404 });
  };
  return calls;
}

beforeEach(() => a._clearCache());

test("登入：密碼對而且在管理員名單上才拿到 token；密碼不會送到 Supabase 以外", async () => {
  const calls = fake();
  const res = await a.POST(req("action=login", { method: "POST", body: { email: " Admin@Example.com ", password: "correct-horse" } }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await res.json();
  assert.equal(body.access_token, ADMIN_TOKEN);
  assert.equal(body.refresh_token, "refresh-ok");
  assert.equal(body.email, "admin@example.com");
  assert.ok(body.expires_at > Date.now() / 1000);
  const login = calls.find((c) => c.url.pathname === "/auth/v1/token");
  assert.equal(login.headers.apikey, "sb_secret_test");
  assert.equal(JSON.parse(login.body).email, "admin@example.com");
  assert.ok(calls.every((c) => c.url.host === "proj.supabase.co"));
});

test("登入：密碼錯、不是管理員、其他網站呼叫都拒絕；不是管理員時剛拿到的 token 會作廢", async () => {
  fake();
  let res = await a.POST(req("action=login", { method: "POST", body: { email: "admin@example.com", password: "wrong-pass" } }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "login_failed" });

  const calls = fake();
  res = await a.POST(req("action=login", { method: "POST", body: { email: "someone@example.com", password: "correct-horse" } }));
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.deepEqual(body, { error: "not_admin" });
  assert.ok(calls.some((c) => c.url.pathname === "/auth/v1/logout" && c.headers.Authorization === `Bearer ${USER_TOKEN}`));

  res = await a.POST(req("action=login", { method: "POST", origin: "https://evil.example", body: { email: "admin@example.com", password: "correct-horse" } }));
  assert.equal(res.status, 403);

  for (const bad of [{}, { email: "not-an-email", password: "correct-horse" }, { email: "admin@example.com", password: "123" }, { email: ["x"], password: {} }]) {
    assert.equal((await a.POST(req("action=login", { method: "POST", body: bad }))).status, 401);
  }
});

test("登入：Supabase 限制嘗試次數時回 429，連不上回 502", async () => {
  fake({ authStatus: 429 });
  assert.equal((await a.POST(req("action=login", { method: "POST", body: { email: "admin@example.com", password: "correct-horse" } }))).status, 429);
  fake({ authStatus: 500 });
  assert.equal((await a.POST(req("action=login", { method: "POST", body: { email: "admin@example.com", password: "correct-horse" } }))).status, 502);
});

test("更新 token：有效才換新的，並重新確認管理員身分", async () => {
  fake();
  let res = await a.POST(req("action=refresh", { method: "POST", body: { refresh_token: "refresh-ok" } }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).access_token, ADMIN_TOKEN);
  res = await a.POST(req("action=refresh", { method: "POST", body: { refresh_token: "expired-token" } }));
  assert.equal(res.status, 401);
  fake({ admins: [] }); // 已被移出管理員名單
  res = await a.POST(req("action=refresh", { method: "POST", body: { refresh_token: "refresh-ok" } }));
  assert.equal(res.status, 403);
});

test("沒有 token、token 無效、不是管理員：一律不能讀資料", async () => {
  const calls = fake();
  assert.equal((await a.GET(req("action=reports"))).status, 401);
  assert.equal((await a.GET(req("action=reports", { token: "short" }))).status, 401);
  assert.equal((await a.GET(req("action=reports", { token: "forged.token.ccccccccccccccccccccc" }))).status, 401);
  const res = await a.GET(req("action=reports", { token: USER_TOKEN }));
  assert.equal(res.status, 403);
  assert.ok(!calls.some((c) => c.url.pathname === "/rest/v1/reports"));
  assert.equal((await a.POST(req("action=review", { method: "POST", token: USER_TOKEN, body: { id: ID, status: "approved" } }))).status, 403);
});

test("沒設定 Supabase 回 503", async () => {
  fake();
  const url = process.env.SUPABASE_URL;
  delete process.env.SUPABASE_URL;
  assert.equal((await a.GET(req("action=me", { token: ADMIN_TOKEN }))).status, 503);
  assert.equal((await a.POST(req("action=login", { method: "POST", body: { email: "admin@example.com", password: "correct-horse" } }))).status, 503);
  process.env.SUPABASE_URL = url;
});

test("回報列表：完整描述、AI 摘要、照片 10 分鐘連結、各狀態數量；不給 ip_hash", async () => {
  const calls = fake();
  const res = await a.GET(req("action=reports&status=pending&offset=30", { token: ADMIN_TOKEN }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await res.json();
  assert.equal(body.total, 3);
  assert.equal(body.offset, 30);
  assert.deepEqual(body.counts, { pending: 3, approved: 1, rejected: 0, resolved: 2 });
  assert.equal(body.items[0].description, ROW.description); // 管理員看得到原文（不遮電話）
  assert.match(body.items[0].photo_url, /^https:\/\/proj\.supabase\.co\/storage\/v1\/object\/sign\/report-photos\/2026-12\/x\.jpg\?token=t&e=600$/);
  const list = calls.find((c) => c.method === "GET" && c.url.pathname === "/rest/v1/reports");
  assert.equal(list.url.searchParams.get("status"), "eq.pending");
  assert.equal(list.url.searchParams.get("offset"), "30");
  assert.ok(!list.url.searchParams.get("select").includes("ip_hash"));
  assert.equal(list.headers.apikey, "sb_secret_test");
});

test("回報列表：狀態參數不對回 400；不給狀態就是全部", async () => {
  const calls = fake();
  assert.equal((await a.GET(req("action=reports&status=deleted", { token: ADMIN_TOKEN }))).status, 400);
  assert.equal((await a.GET(req("action=reports", { token: ADMIN_TOKEN }))).status, 200);
  const list = calls.find((c) => c.method === "GET" && c.url.pathname === "/rest/v1/reports");
  assert.equal(list.url.searchParams.get("status"), null);
});

test("審核：改狀態、寫備註，記下審核時間與審核者", async () => {
  const calls = fake();
  const res = await a.POST(req("action=review", { method: "POST", token: ADMIN_TOKEN, body: { id: ID.toUpperCase(), status: "resolved", review_note: "  已通知管理單位\r\n明天修好  " } }));
  assert.equal(res.status, 200);
  const patch = calls.find((c) => c.method === "PATCH");
  assert.equal(patch.url.searchParams.get("id"), `eq.${ID}`);
  const sent = JSON.parse(patch.body);
  assert.equal(sent.status, "resolved");
  assert.equal(sent.review_note, "已通知管理單位\n明天修好");
  assert.equal(sent.reviewed_by, "admin@example.com");
  assert.ok(Math.abs(Date.parse(sent.reviewed_at) - Date.now()) < 5000);
  assert.deepEqual(Object.keys(sent).sort(), ["review_note", "reviewed_at", "reviewed_by", "status"]); // 不能改其他欄位
  const body = await res.json();
  assert.equal(body.report.status, "resolved");
  assert.ok(body.report.photo_url);
});

test("審核：欄位檢查；找不到這筆回 404", async () => {
  fake();
  for (const [body, field] of [
    [{ id: "1; drop table", status: "approved" }, "id"],
    [{ id: ID, status: "deleted" }, "status"],
    [{ id: ID, status: "approved", review_note: "很".repeat(501) }, "review_note"],
    [{ id: ID, status: "approved", review_note: 5 }, "review_note"],
  ]) {
    const res = await a.POST(req("action=review", { method: "POST", token: ADMIN_TOKEN, body }));
    assert.equal(res.status, 400, field);
    assert.equal((await res.json()).field, field);
  }
  assert.deepEqual(a.validateReview({ id: ID, status: "approved", review_note: "   " }).value.review_note, null);
  fake({ updateRows: [] });
  assert.equal((await a.POST(req("action=review", { method: "POST", token: ADMIN_TOKEN, body: { id: ID, status: "approved" } }))).status, 404);
});

test("登出：作廢 token，之後不能再用快取", async () => {
  const calls = fake();
  assert.equal((await a.GET(req("action=me", { token: ADMIN_TOKEN }))).status, 200);
  assert.equal((await a.POST(req("action=logout", { method: "POST", token: ADMIN_TOKEN, body: {} }))).status, 200);
  assert.ok(calls.some((c) => c.url.pathname === "/auth/v1/logout"));
  const before = calls.filter((c) => c.url.pathname === "/auth/v1/user").length;
  await a.GET(req("action=me", { token: ADMIN_TOKEN }));
  assert.equal(calls.filter((c) => c.url.pathname === "/auth/v1/user").length, before + 1);
});

test("AI 使用紀錄：依臺北日期統計各功能次數、成功、限流、失敗與 token", async () => {
  const now = new Date("2026-12-27T10:00:00Z"); // 臺北 18:00
  const rows = [
    { created_at: "2026-12-27T09:00:00Z", feature: "chat", outcome: "ok", total_tokens: 150 },
    { created_at: "2026-12-27T08:00:00Z", feature: "reports", outcome: "busy", total_tokens: null },
    { created_at: "2026-12-26T17:00:00Z", feature: "chat", outcome: "ok", total_tokens: 100 }, // 臺北 12/27 01:00
    { created_at: "2026-12-26T15:00:00Z", feature: "ask", outcome: "upstream", total_tokens: null }, // 臺北 12/26 23:00
    { created_at: "2026-12-10T00:00:00Z", feature: "chat", outcome: "ok", total_tokens: 999 }, // 範圍外
  ];
  const days = a.summarizeAi(rows, 2, now);
  assert.deepEqual(days.map((d) => d.day), ["2026-12-27", "2026-12-26"]);
  assert.deepEqual(days[0], { day: "2026-12-27", total: 3, ok: 2, busy: 1, failed: 0, tokens: 250, by_feature: { chat: 2, ask: 0, reports: 1, other: 0 } });
  assert.equal(days[1].failed, 1);
  assert.equal(days[1].by_feature.ask, 1);
});

test("AI 使用紀錄 API：只給管理員，回每日統計與最近 50 筆", async () => {
  const usage = Array.from({ length: 60 }, (_, i) => ({ created_at: new Date(Date.now() - i * 60000).toISOString(), feature: "chat", outcome: "ok", total_tokens: 10 }));
  const calls = fake({ usage });
  assert.equal((await a.GET(req("action=ai"))).status, 401);
  const res = await a.GET(req("action=ai&days=3", { token: ADMIN_TOKEN }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.days.length, 3);
  assert.equal(body.recent.length, 50);
  assert.equal(body.quota_per_day, 100);
  const q = calls.find((c) => c.url.pathname === "/rest/v1/ai_usage");
  assert.match(q.url.searchParams.get("created_at"), /^gte\.\d{4}-\d{2}-\d{2}T16:00:00\.000Z$/); // 臺北午夜
});

test("每次呼叫 Groq 記一筆使用紀錄：功能、結果、token、耗時；不記問的內容", async () => {
  const calls = fake();
  const out = await lib.groqRequest({ messages: [{ role: "user", content: "市政府站的無障礙廁所" }] }, { feature: "chat" });
  assert.ok(out.data);
  const log = calls.find((c) => c.url.pathname === "/rest/v1/ai_usage");
  const row = JSON.parse(log.body);
  assert.equal(row.feature, "chat");
  assert.equal(row.outcome, "ok");
  assert.equal(row.total_tokens, 150);
  assert.equal(row.prompt_tokens, 120);
  assert.equal(row.retried, false);
  assert.ok(Number.isInteger(row.latency_ms));
  assert.ok(!log.body.includes("市政府"));
  assert.equal(log.headers.apikey, "sb_secret_test");

  // 不認得的功能記成 other；Groq 失敗記 upstream
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: new URL(url), method: init.method ?? "GET", body: init.body, headers: init.headers ?? {} });
    return new URL(url).host === "api.groq.com" ? new Response("boom", { status: 500 }) : new Response(null, { status: 201 });
  };
  await lib.groqRequest({ messages: [] }, { feature: "weird" });
  const last = JSON.parse(calls.filter((c) => c.url.pathname === "/rest/v1/ai_usage").at(-1).body);
  assert.equal(last.feature, "other");
  assert.equal(last.outcome, "upstream");
  assert.equal(last.http_status, 500);
});

test("寫使用紀錄失敗不影響回答", async () => {
  globalThis.fetch = async (url) =>
    new URL(url).host === "api.groq.com"
      ? Response.json({ choices: [{ message: { content: "{}" } }] })
      : Promise.reject(new TypeError("network down"));
  const out = await lib.groqRequest({ messages: [] }, { feature: "ask" });
  assert.ok(out.data);
});

test("CORS 允許後台帶 Authorization 標頭", () => {
  const res = a.OPTIONS();
  assert.match(res.headers.get("access-control-allow-headers"), /Authorization/);
});
