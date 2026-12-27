// 管理員後台：審核市民回報、看 AI 使用紀錄。同一個檔案處理全部動作（Vercel 免費方案的函式數量有限）。
//
//   POST /api/admin?action=login    { email, password }   → { access_token, refresh_token, expires_at, email }
//   POST /api/admin?action=refresh  { refresh_token }     → 同上
//   POST /api/admin?action=logout                          （帶 token）
//   GET  /api/admin?action=me                              → { email }
//   GET  /api/admin?action=reports&status=pending&offset=0 → { items, total, counts }（照片附 10 分鐘有效連結）
//   POST /api/admin?action=review   { id, status, review_note }
//   GET  /api/admin?action=ai&days=7                       → 每日統計與最近 50 筆
//
// 登入：密碼送到這裡，再轉給 Supabase Auth 驗證；這裡不存、不記錄密碼。
// 只有 public.admins 名單上的帳號能拿到 token。之後每次呼叫都帶 Authorization: Bearer <token>，
// 這裡向 Supabase 確認 token 有效、而且帳號還在管理員名單上。網頁不放任何 Supabase 金鑰。
import { OPTIONS, json, readBody } from "./_lib.js";
import {
  SupabaseError,
  adminListReports,
  countReports,
  getUser,
  isAdmin,
  listAiUsage,
  logout,
  passwordLogin,
  refreshLogin,
  signedUrls,
  supabaseConfig,
  updateReport,
} from "./_supabase.js";

export { OPTIONS };

export const STATUSES = ["pending", "approved", "rejected", "resolved"];
export const PAGE_SIZE = 30;
export const AI_DAILY_QUOTA = 100; // Groq 免費方案每天的請求數
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const noStore = (res) => {
  res.headers.set("Cache-Control", "no-store");
  return res;
};
const reply = (body, status = 200) => noStore(json(body, status));

/** 臺北日期（YYYY-MM-DD） */
export function taipeiDay(iso) {
  return new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** 同一個執行中的中繼站，30 秒內同一個 token 不重複問 Supabase（審核時會連續呼叫好幾次） */
const verified = new Map();
const CACHE_MS = 30_000;

/** 驗證 token 並確認是管理員；回 { user } 或 { error, status } */
export async function authorize(cfg, request) {
  const m = /^Bearer\s+([A-Za-z0-9._-]{20,4096})$/.exec(request.headers.get("authorization") ?? "");
  if (!m) return { error: "unauthorized", status: 401 };
  const token = m[1];
  const hit = verified.get(token);
  if (hit && hit.until > Date.now()) return { user: hit.user, token };
  let user;
  try {
    user = await getUser(cfg, token);
  } catch (e) {
    if (e instanceof SupabaseError && [400, 401, 403].includes(e.status)) return { error: "unauthorized", status: 401 };
    return { error: "storage", status: 502 };
  }
  if (!user?.id) return { error: "unauthorized", status: 401 };
  try {
    if (!(await isAdmin(cfg, user.id))) return { error: "not_admin", status: 403 };
  } catch {
    return { error: "storage", status: 502 };
  }
  const brief = { id: user.id, email: user.email ?? null };
  if (verified.size > 200) verified.clear();
  verified.set(token, { user: brief, until: Date.now() + CACHE_MS });
  return { user: brief, token };
}

export function _clearCache() {
  verified.clear();
}

/** 登入或更新 token 後：確認是管理員才把 token 交給網頁 */
async function session(cfg, s) {
  if (!s?.access_token || !s.user?.id) return reply({ error: "login_failed" }, 401);
  let admin;
  try {
    admin = await isAdmin(cfg, s.user.id);
  } catch {
    return reply({ error: "storage" }, 502);
  }
  if (!admin) {
    await logout(cfg, s.access_token); // 不是管理員：把剛拿到的 token 作廢
    return reply({ error: "not_admin" }, 403);
  }
  const expiresIn = Number(s.expires_in) || 3600;
  return reply({
    access_token: s.access_token,
    refresh_token: s.refresh_token ?? null,
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    email: s.user.email ?? null,
  });
}

async function login(cfg, body) {
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!EMAIL_RE.test(email) || password.length < 6 || password.length > 200) return reply({ error: "login_failed" }, 401);
  try {
    return await session(cfg, await passwordLogin(cfg, email, password));
  } catch (e) {
    if (e instanceof SupabaseError && e.status === 429) return reply({ error: "rate_limited" }, 429);
    if (e instanceof SupabaseError && [400, 401, 403, 422].includes(e.status)) return reply({ error: "login_failed" }, 401);
    return reply({ error: "storage" }, 502);
  }
}

async function refresh(cfg, body) {
  const token = typeof body.refresh_token === "string" ? body.refresh_token.trim() : "";
  if (!/^[A-Za-z0-9._-]{8,512}$/.test(token)) return reply({ error: "unauthorized" }, 401);
  try {
    return await session(cfg, await refreshLogin(cfg, token));
  } catch (e) {
    if (e instanceof SupabaseError && [400, 401, 403, 422].includes(e.status)) return reply({ error: "unauthorized" }, 401);
    return reply({ error: "storage" }, 502);
  }
}

async function reports(cfg, url) {
  const status = url.searchParams.get("status") ?? "";
  if (status && !STATUSES.includes(status)) return reply({ error: "invalid", field: "status" }, 400);
  const offset = Math.min(Math.max(Number.parseInt(url.searchParams.get("offset") ?? "0", 10) || 0, 0), 10000);
  const [list, ...counts] = await Promise.all([
    adminListReports(cfg, { status: status || undefined, limit: PAGE_SIZE, offset }),
    ...STATUSES.map((s) => countReports(cfg, { status: `eq.${s}` })),
  ]);
  const urls = await signedUrls(cfg, list.items.filter((r) => r.photo_path).map((r) => r.photo_path), 600);
  return reply({
    items: list.items.map((r) => ({ ...r, photo_url: r.photo_path ? (urls[r.photo_path] ?? null) : null })),
    total: list.total,
    offset,
    page_size: PAGE_SIZE,
    counts: Object.fromEntries(STATUSES.map((s, i) => [s, counts[i]])),
  });
}

/** 審核表單檢查；錯了回 { error: 欄位 } */
export function validateReview(body) {
  if (typeof body?.id !== "string" || !UUID_RE.test(body.id)) return { error: "id" };
  if (!STATUSES.includes(body.status)) return { error: "status" };
  const note = body.review_note == null ? "" : body.review_note;
  if (typeof note !== "string") return { error: "review_note" };
  const clean = note.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\r\n?/g, "\n").trim();
  if (clean.length > 500) return { error: "review_note" };
  return { value: { id: body.id.toLowerCase(), status: body.status, review_note: clean || null } };
}

async function review(cfg, user, body) {
  const checked = validateReview(body);
  if (checked.error) return reply({ error: "invalid", field: checked.error }, 400);
  const { id, ...patch } = checked.value;
  const row = await updateReport(cfg, id, {
    ...patch,
    reviewed_at: new Date().toISOString(),
    reviewed_by: (user.email ?? user.id).slice(0, 200),
  });
  if (!row) return reply({ error: "not_found" }, 404);
  const urls = row.photo_path ? await signedUrls(cfg, [row.photo_path], 600) : {};
  return reply({ ok: true, report: { ...row, photo_url: row.photo_path ? (urls[row.photo_path] ?? null) : null } });
}

/** AI 使用紀錄 → 每日（臺北時間）各功能的次數、成功與失敗、token */
export function summarizeAi(rows, days, now = new Date()) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const day = taipeiDay(new Date(now.getTime() - i * 86400_000).toISOString());
    out.push({ day, total: 0, ok: 0, busy: 0, failed: 0, tokens: 0, by_feature: { chat: 0, ask: 0, reports: 0, other: 0 } });
  }
  const byDay = new Map(out.map((d) => [d.day, d]));
  for (const r of rows) {
    const d = byDay.get(taipeiDay(r.created_at));
    if (!d) continue;
    d.total += 1;
    if (r.outcome === "ok") d.ok += 1;
    else if (r.outcome === "busy") d.busy += 1;
    else d.failed += 1;
    d.tokens += Number.isFinite(r.total_tokens) ? r.total_tokens : 0;
    const f = Object.hasOwn(d.by_feature, r.feature) ? r.feature : "other";
    d.by_feature[f] += 1;
  }
  return out;
}

async function ai(cfg, url, now = new Date()) {
  const days = Math.min(Math.max(Number.parseInt(url.searchParams.get("days") ?? "7", 10) || 7, 1), 30);
  // 從 days 天前的臺北午夜開始算
  const startDay = taipeiDay(new Date(now.getTime() - (days - 1) * 86400_000).toISOString());
  const since = new Date(`${startDay}T00:00:00+08:00`).toISOString();
  const rows = await listAiUsage(cfg, since);
  return reply({
    days: summarizeAi(rows, days, now),
    recent: rows.slice(0, 50),
    quota_per_day: AI_DAILY_QUOTA,
    truncated: rows.length >= 2000,
  });
}

export async function GET(request) {
  const cfg = supabaseConfig();
  if (!cfg) return reply({ error: "not_configured" }, 503);
  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  const who = await authorize(cfg, request);
  if (who.error) return reply({ error: who.error }, who.status);
  try {
    if (action === "me") return reply({ email: who.user.email });
    if (action === "reports") return await reports(cfg, url);
    if (action === "ai") return await ai(cfg, url);
  } catch {
    return reply({ error: "storage" }, 502);
  }
  return reply({ error: "unknown_action" }, 404);
}

export async function POST(request) {
  const body = await readBody(request);
  if (!body) return reply({ error: "forbidden" }, 403);
  const cfg = supabaseConfig();
  if (!cfg) return reply({ error: "not_configured" }, 503);
  const action = new URL(request.url).searchParams.get("action");
  if (action === "login") return login(cfg, body);
  if (action === "refresh") return refresh(cfg, body);
  const who = await authorize(cfg, request);
  if (who.error) return reply({ error: who.error }, who.status);
  try {
    if (action === "review") return await review(cfg, who.user, body);
    if (action === "logout") {
      verified.delete(who.token);
      await logout(cfg, who.token);
      return reply({ ok: true });
    }
  } catch {
    return reply({ error: "storage" }, 502);
  }
  return reply({ error: "unknown_action" }, 404);
}
