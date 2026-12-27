// 共用：用 Supabase 的 REST（PostgREST）與 Storage API 存取市民回報。
// 只在伺服器端執行；secret key（或舊版 service_role key）放在 Vercel 環境變數，不會送到瀏覽器。
// 不用 @supabase/supabase-js，維持中繼站沒有任何套件相依。

export const BUCKET = "report-photos";

/** 沒設定時回 null */
export function supabaseConfig() {
  const url = (process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = (process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!/^https:\/\/[^/]+$/.test(url) || !key) return null;
  return { url, key };
}

// 新版 secret key（sb_secret_…）只放 apikey 標頭；舊版 service_role 是 JWT，兩個標頭都要放
function headers({ key }, extra = {}) {
  const h = { apikey: key, ...extra };
  if (key.startsWith("eyJ")) h.Authorization = `Bearer ${key}`;
  return h;
}

export class SupabaseError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

async function call(cfg, path, init = {}) {
  let res;
  try {
    res = await fetch(`${cfg.url}${path}`, { ...init, headers: headers(cfg, init.headers), signal: AbortSignal.timeout(10000) });
  } catch (e) {
    throw new SupabaseError(`fetch ${e.name}`);
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    console.error("supabase", res.status, path.split("?")[0], detail);
    throw new SupabaseError(`supabase ${res.status}`, res.status);
  }
  return res;
}

const q = (params) => new URLSearchParams(params).toString();

/** 符合條件的筆數（只拿 Content-Range 標頭，不下載資料） */
export async function countReports(cfg, filters) {
  const res = await call(cfg, `/rest/v1/reports?${q({ select: "id", ...filters })}`, {
    method: "HEAD",
    headers: { Prefer: "count=exact" },
  });
  const total = Number((res.headers.get("content-range") ?? "").split("/")[1]);
  return Number.isFinite(total) ? total : 0;
}

/** 同一個 IP 最近 24 小時的回報（限制頻率用，最多 20 筆） */
export async function recentByIp(cfg, ipHash, sinceIso) {
  const res = await call(
    cfg,
    `/rest/v1/reports?${q({ select: "created_at,facility_key", ip_hash: `eq.${ipHash}`, created_at: `gte.${sinceIso}`, order: "created_at.desc", limit: "20" })}`,
  );
  return res.json();
}

export async function insertReport(cfg, row) {
  const res = await call(cfg, "/rest/v1/reports", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(row),
  });
  const rows = await res.json();
  return rows[0];
}

/** 前台列表要的欄位（不含 ip_hash、審核者） */
export const PUBLIC_COLUMNS =
  "id,created_at,facility_key,issue_type,description,photo_path,ai_status,ai_category,ai_summary,ai_severity,ai_personal_info,status";

export async function listReports(cfg, facilityKey, limit = 20) {
  const res = await call(
    cfg,
    `/rest/v1/reports?${q({
      select: PUBLIC_COLUMNS,
      facility_key: `eq.${facilityKey}`,
      status: "in.(pending,approved,resolved)",
      ai_spam: "is.false",
      order: "created_at.desc",
      limit: String(limit),
    })}`,
  );
  return res.json();
}

export async function uploadPhoto(cfg, path, bytes) {
  await call(cfg, `/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg", "x-upsert": "false", "cache-control": "3600" },
    body: bytes,
  });
}

export async function deletePhoto(cfg, path) {
  await call(cfg, `/storage/v1/object/${BUCKET}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: [path] }),
  }).catch(() => {}); // 清不掉只是多一個沒人用的檔案
}

/** 私人照片的短期連結；失敗就不顯示照片 */
export async function signedUrls(cfg, paths, expiresIn = 3600) {
  if (!paths.length) return {};
  try {
    const res = await call(cfg, `/storage/v1/object/sign/${BUCKET}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn, paths }),
    });
    const out = {};
    for (const item of await res.json()) {
      if (item?.path && item.signedURL) out[item.path] = `${cfg.url}/storage/v1${item.signedURL}`;
    }
    return out;
  } catch {
    return {};
  }
}

// ───────────────────────── 管理員後台 ─────────────────────────

/** 管理員看的欄位：全部，但不含 ip_hash（雜湊也不必給人看） */
export const ADMIN_COLUMNS =
  "id,created_at,updated_at,facility_key,facility_name,facility_type,issue_type,description,photo_path,ai_status,ai_category,ai_summary,ai_severity,ai_spam,ai_personal_info,status,reviewed_at,reviewed_by,review_note";

/**
 * Supabase Auth（GoTrue）。apikey 用中繼站的 secret key 表示是這個專案；
 * 使用者登入後的身分由 Authorization: Bearer <使用者的 access token> 決定。
 */
async function auth(cfg, path, { method = "GET", body, token } = {}) {
  const h = { apikey: cfg.key };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body) h["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(`${cfg.url}/auth/v1${path}`, {
      method,
      headers: h,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    throw new SupabaseError(`auth fetch ${e.name}`);
  }
  if (!res.ok) {
    // 400／401／403／422 是帳號、密碼或 token 不對；其他當成服務問題
    if (![400, 401, 403, 422].includes(res.status)) console.error("supabase auth", res.status, path.split("?")[0]);
    throw new SupabaseError(`auth ${res.status}`, res.status);
  }
  return res.json();
}

/** Email＋密碼登入；回 { access_token, refresh_token, expires_in, user } */
export function passwordLogin(cfg, email, password) {
  return auth(cfg, "/token?grant_type=password", { method: "POST", body: { email, password } });
}

export function refreshLogin(cfg, refreshToken) {
  return auth(cfg, "/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: refreshToken } });
}

/** 用 access token 問 Supabase 這是誰（同時驗證 token 沒過期、沒被登出） */
export function getUser(cfg, token) {
  return auth(cfg, "/user", { token });
}

export function logout(cfg, token) {
  return auth(cfg, "/logout?scope=local", { method: "POST", token }).catch(() => null);
}

export async function isAdmin(cfg, userId) {
  const res = await call(cfg, `/rest/v1/admins?${q({ select: "user_id", user_id: `eq.${userId}`, limit: "1" })}`);
  const rows = await res.json();
  return Array.isArray(rows) && rows.length === 1;
}

/** 後台列表：status 不給就是全部；回 { items, total } */
export async function adminListReports(cfg, { status, limit = 30, offset = 0 } = {}) {
  const params = { select: ADMIN_COLUMNS, order: "created_at.desc", limit: String(limit), offset: String(offset) };
  if (status) params.status = `eq.${status}`;
  const res = await call(cfg, `/rest/v1/reports?${q(params)}`, { headers: { Prefer: "count=exact" } });
  const total = Number((res.headers.get("content-range") ?? "").split("/")[1]);
  const items = await res.json();
  return { items, total: Number.isFinite(total) ? total : items.length };
}

/** 改審核狀態；找不到回 null */
export async function updateReport(cfg, id, patch) {
  const res = await call(cfg, `/rest/v1/reports?${q({ id: `eq.${id}`, select: ADMIN_COLUMNS })}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(patch),
  });
  const rows = await res.json();
  return rows[0] ?? null;
}

/** 記一筆 AI 使用紀錄。沒設定 Supabase 或寫入失敗都不影響回答（最多等 3 秒）。 */
export async function logAiUsage(row) {
  const cfg = supabaseConfig();
  if (!cfg) return;
  try {
    const res = await fetch(`${cfg.url}/rest/v1/ai_usage`, {
      method: "POST",
      headers: headers(cfg, { "Content-Type": "application/json", Prefer: "return=minimal" }),
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) console.error("ai_usage", res.status, (await res.text().catch(() => "")).slice(0, 200));
  } catch (e) {
    console.error("ai_usage", e.name);
  }
}

export const AI_USAGE_COLUMNS = "created_at,feature,outcome,http_status,model,prompt_tokens,completion_tokens,total_tokens,latency_ms,retried";

/** 某個時間之後的 AI 使用紀錄（新的在前，最多 limit 筆） */
export async function listAiUsage(cfg, sinceIso, limit = 2000) {
  const res = await call(
    cfg,
    `/rest/v1/ai_usage?${q({ select: AI_USAGE_COLUMNS, created_at: `gte.${sinceIso}`, order: "created_at.desc", limit: String(limit) })}`,
  );
  return res.json();
}
