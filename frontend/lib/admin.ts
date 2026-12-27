// 管理員後台：網頁這一端。登入、審核、AI 使用紀錄都經過 Vercel 中繼站（/api/admin），
// 由中繼站向 Supabase 驗證帳號與管理員名單。網頁不放任何 Supabase 金鑰。
// 登入後的 token 存在 sessionStorage：關掉分頁就要重新登入。
// 只用型別匯入以外的本地模組都帶副檔名，Node 可以直接跑這個檔的測試（node --test）。
import { ISSUE_TYPES, SEVERITY_LABEL, STATUS_LABEL, type IssueType, type ReportStatus, type Severity } from "./reports.ts";

export { ISSUE_TYPES, SEVERITY_LABEL, STATUS_LABEL };
export type { IssueType, ReportStatus, Severity };

export const STATUSES: ReportStatus[] = ["pending", "approved", "rejected", "resolved"];
export const NOTE_MAX = 500;
const SESSION_KEY = "accesscity.admin.v1";

export interface AdminReport {
  id: string;
  created_at: string;
  updated_at?: string;
  facility_key: string;
  facility_name: string | null;
  facility_type: string | null;
  issue_type: IssueType;
  description: string;
  photo_path: string | null;
  photo_url: string | null;
  ai_status: "done" | "fallback";
  ai_category: IssueType | null;
  ai_summary: string | null;
  ai_severity: Severity | null;
  ai_spam: boolean;
  ai_personal_info: boolean;
  status: ReportStatus;
  reviewed_at: string | null;
  reviewed_by: string | null;
  review_note: string | null;
}

export interface ReportPage {
  items: AdminReport[];
  total: number;
  offset: number;
  page_size: number;
  counts: Record<ReportStatus, number>;
}

export type AiFeature = "chat" | "ask" | "reports" | "other";
export type AiOutcome = "ok" | "busy" | "upstream" | "no_key" | "error";

export interface AiDay {
  day: string;
  total: number;
  ok: number;
  busy: number;
  failed: number;
  tokens: number;
  by_feature: Record<AiFeature, number>;
}

export interface AiUsageRow {
  created_at: string;
  feature: AiFeature;
  outcome: AiOutcome;
  http_status: number | null;
  model: string | null;
  total_tokens: number | null;
  latency_ms: number | null;
  retried: boolean;
}

export interface AiUsage {
  days: AiDay[];
  recent: AiUsageRow[];
  quota_per_day: number;
  truncated: boolean;
}

export const FEATURE_LABEL: Record<AiFeature, string> = {
  chat: "AI 出行助理",
  ask: "舊版問答",
  reports: "回報摘要",
  other: "其他",
};

export const OUTCOME_LABEL: Record<AiOutcome, string> = {
  ok: "成功",
  busy: "限流或額度用完",
  upstream: "Groq 回錯誤",
  no_key: "沒設定金鑰",
  error: "錯誤",
};

export interface Session {
  access_token: string;
  refresh_token: string | null;
  expires_at: number; // Unix 秒
  email: string | null;
}

export function adminEndpoint(aiEndpoint: string): string {
  return aiEndpoint ? aiEndpoint.replace(/\/ask$/, "/admin") : "";
}

/** 中繼站錯誤 → 給管理員看的訊息 */
export function adminErrorMessage(status: number, error?: string): string {
  if (error === "not_admin") return "這個帳號不在管理員名單上。";
  if (error === "login_failed") return "Email 或密碼不正確。";
  if (error === "rate_limited" || status === 429) return "登入嘗試太多次，請過幾分鐘再試。";
  if (error === "not_configured" || status === 503) return "中繼站還沒設定 Supabase。";
  if (status === 401) return "登入已過期，請重新登入。";
  if (status === 404 && error === "not_found") return "找不到這筆回報，可能已被刪除。";
  if (status === 400) return "資料格式不對，請重新整理頁面後再試。";
  return "暫時連不上後台服務，請稍後再試。";
}

export class AdminError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(adminErrorMessage(status, code));
    this.status = status;
    this.code = code;
  }
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function loadSession(store: Store | null): Session | null {
  try {
    const s = JSON.parse(store?.getItem(SESSION_KEY) ?? "null") as Session | null;
    return s && typeof s.access_token === "string" && Number.isFinite(s.expires_at) ? s : null;
  } catch {
    return null;
  }
}

export function saveSession(store: Store | null, s: Session | null): void {
  try {
    if (s) store?.setItem(SESSION_KEY, JSON.stringify(s));
    else store?.removeItem(SESSION_KEY);
  } catch {
    // 無痕模式等存不了：只是重新整理後要再登入
  }
}

/** token 還剩不到 60 秒就當成過期，先換新的 */
export function isExpired(s: Session, nowSec = Date.now() / 1000): boolean {
  return s.expires_at - 60 <= nowSec;
}

type Fetch = typeof fetch;

/**
 * 呼叫 /api/admin。token 快過期或被拒（401）時用 refresh token 換新的再試一次；
 * 換不到就清掉登入狀態，丟 AdminError(401)。
 */
export class AdminClient {
  session: Session | null;
  private endpoint: string;
  private store: Store | null;
  private fetchFn: Fetch;
  private now: () => number;
  constructor(endpoint: string, store: Store | null, fetchFn: Fetch = (...args) => fetch(...args), now: () => number = () => Date.now() / 1000) {
    this.endpoint = endpoint;
    this.store = store;
    this.fetchFn = fetchFn;
    this.now = now;
    this.session = loadSession(store);
  }

  private async send(action: string, init: { method?: "GET" | "POST"; body?: unknown; query?: Record<string, string>; token?: string } = {}) {
    const qs = new URLSearchParams({ action, ...(init.query ?? {}) });
    const headers: Record<string, string> = {};
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    if (init.token) headers.Authorization = `Bearer ${init.token}`;
    let res: Response;
    try {
      res = await this.fetchFn(`${this.endpoint}?${qs}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        cache: "no-store",
      });
    } catch {
      throw new AdminError(0, "offline");
    }
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) throw new AdminError(res.status, typeof body?.error === "string" ? body.error : "error");
    return body ?? {};
  }

  private setSession(s: Session | null) {
    this.session = s;
    saveSession(this.store, s);
  }

  async login(email: string, password: string): Promise<Session> {
    const s = (await this.send("login", { method: "POST", body: { email: email.trim(), password } })) as unknown as Session;
    this.setSession(s);
    return s;
  }

  private async refresh(): Promise<boolean> {
    const rt = this.session?.refresh_token;
    if (!rt) return false;
    try {
      this.setSession((await this.send("refresh", { method: "POST", body: { refresh_token: rt } })) as unknown as Session);
      return true;
    } catch {
      return false;
    }
  }

  /** 帶 token 呼叫；需要時自動換新 token */
  async call(action: string, init: { method?: "GET" | "POST"; body?: unknown; query?: Record<string, string> } = {}) {
    if (!this.session) throw new AdminError(401, "unauthorized");
    if (isExpired(this.session, this.now()) && !(await this.refresh())) {
      this.setSession(null);
      throw new AdminError(401, "unauthorized");
    }
    try {
      return await this.send(action, { ...init, token: this.session!.access_token });
    } catch (e) {
      if (!(e instanceof AdminError) || e.status !== 401) throw e;
      if (!(await this.refresh())) {
        this.setSession(null);
        throw e;
      }
      return this.send(action, { ...init, token: this.session!.access_token });
    }
  }

  async logout(): Promise<void> {
    const s = this.session;
    this.setSession(null);
    if (s && !isExpired(s, this.now())) await this.send("logout", { method: "POST", body: {}, token: s.access_token }).catch(() => null);
  }

  reports(status: ReportStatus | "", offset = 0): Promise<ReportPage> {
    const query: Record<string, string> = { offset: String(offset) };
    if (status) query.status = status;
    return this.call("reports", { query }) as unknown as Promise<ReportPage>;
  }

  async review(id: string, status: ReportStatus, note: string): Promise<AdminReport> {
    const body = await this.call("review", { method: "POST", body: { id, status, review_note: note } });
    return body.report as AdminReport;
  }

  aiUsage(days = 7): Promise<AiUsage> {
    return this.call("ai", { query: { days: String(days) } }) as unknown as Promise<AiUsage>;
  }
}

// ───────────────────────── 同步紀錄（status.json） ─────────────────────────

export interface SyncRunSource {
  key: string;
  status: string | null;
  inserted?: number | null;
  updated?: number | null;
  removed?: number | null;
  rows_valid?: number | null;
  error?: string | null;
}

export interface SyncRun {
  started_at: string;
  finished_at: string;
  command: string;
  ok: boolean;
  sources: SyncRunSource[];
}

export interface SyncSourceState {
  last_success_at: string | null;
  last_attempt_at?: string | null;
  status?: string;
  error?: string | null;
  rows_valid?: number;
}

export interface StatusFile {
  generated_at?: string;
  sources: Record<string, SyncSourceState>;
  runs?: SyncRun[];
}

export interface SyncOverview {
  generated_at: string | null;
  sources: { key: string; name: string; status: string; last_success_at: string | null; last_attempt_at: string | null; error: string | null; stale: boolean }[];
  runs: SyncRun[];
  failed_runs: number;
}

/** 同步來源的簡稱（status.json 只有代碼） */
export const SOURCE_NAMES: Record<string, string> = {
  taipei_aed: "AED",
  taipei_drinking_fountain: "飲水機",
  taipei_family_toilet: "親子友善廁所",
  taipei_market_accessible: "市場無障礙設施",
  taipei_mrt_accessibility: "捷運車站無障礙設施",
  taipei_mrt_exit_accessible: "捷運出入口電梯與坡道",
  taipei_park_accessible_entrance: "公園無障礙出入口",
  taipei_parking_accessible: "停車場無障礙設施",
  taipei_public_toilet: "公廁",
  taipei_sidewalk_ramp: "人行道無障礙斜坡道",
  taipei_water_refill: "提供飲水店家",
  taipei_mrt_elevator_maintenance: "捷運電梯保養排程",
  metro_taipei_elevator_construction: "捷運電梯施工公告",
};

/** 超過這麼久沒有成功同步就標示（排程每小時一次） */
export const SYNC_STALE_HOURS = 6;

/** status.json → 後台的同步紀錄：各來源最近一次結果（失敗與過久沒更新的排前面）＋最近幾次執行 */
export function syncOverview(st: StatusFile | null, names: Record<string, string> = SOURCE_NAMES, now = new Date()): SyncOverview {
  const sources = Object.entries(st?.sources ?? {})
    .filter(([key]) => !key.endsWith("__fixture"))
    .map(([key, s]) => {
      const last = s.last_success_at ?? null;
      const stale = !last || now.getTime() - Date.parse(last) > SYNC_STALE_HOURS * 3600_000;
      return {
        key,
        name: names[key] ?? key,
        status: s.status ?? "unknown",
        last_success_at: last,
        last_attempt_at: s.last_attempt_at ?? null,
        error: s.error ?? null,
        stale,
      };
    })
    .sort((a, b) => Number(b.status === "failed") - Number(a.status === "failed") || Number(b.stale) - Number(a.stale) || a.name.localeCompare(b.name, "zh-Hant"));
  const runs = Array.isArray(st?.runs) ? st.runs : [];
  return { generated_at: st?.generated_at ?? null, sources, runs, failed_runs: runs.filter((r) => !r.ok).length };
}

/** 一次執行的白話摘要，例如「3 個來源成功，新增 2、更新 120、移除 0」 */
export function runSummary(run: SyncRun): string {
  const failed = run.sources.filter((s) => s.status !== "success");
  const sum = (k: "inserted" | "updated" | "removed") => run.sources.reduce((n, s) => n + (Number(s[k]) || 0), 0);
  const counts = `新增 ${sum("inserted")}、更新 ${sum("updated")}、移除 ${sum("removed")}`;
  if (!run.sources.length) return "沒有來源執行";
  if (!failed.length) return `${run.sources.length} 個來源成功，${counts}`;
  return `${failed.length} 個來源失敗（${failed.map((s) => s.key).join("、")}），${counts}`;
}

/** 毫秒 → 「1.2 秒」 */
export function latencyText(ms: number | null | undefined): string {
  if (!Number.isFinite(ms)) return "—";
  return ms! < 1000 ? `${ms} 毫秒` : `${(ms! / 1000).toFixed(1)} 秒`;
}
