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
