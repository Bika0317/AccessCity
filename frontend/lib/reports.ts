// 市民回報：網頁這一端。回報送到 Vercel 中繼站（/api/reports），由中繼站檢查、請 AI 整理後存進 Supabase。
// 網頁不放任何 Supabase 金鑰；沒有設定中繼站（NEXT_PUBLIC_AI_ENDPOINT）時，回報區不顯示。
import type { FacilityDetail } from "./types";

export type IssueType = "broken" | "blocked" | "dirty" | "wrong_info" | "missing" | "safety" | "other";
export type ReportStatus = "pending" | "approved" | "rejected" | "resolved";
export type Severity = "low" | "medium" | "high";

// 與 ai-proxy/api/reports.js 的 ISSUE_TYPES 一致
export const ISSUE_TYPES: Record<IssueType, string> = {
  broken: "故障或無法使用",
  blocked: "被占用或擋住",
  dirty: "髒亂、需要清潔",
  wrong_info: "資料有誤（位置、時間、設備）",
  missing: "現場找不到這個設施",
  safety: "有安全疑慮",
  other: "其他",
};

export const STATUS_LABEL: Record<ReportStatus, string> = {
  pending: "待審核",
  approved: "已確認",
  rejected: "未通過",
  resolved: "已處理",
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  high: "嚴重",
  medium: "中等",
  low: "輕微",
};

export const LIMITS = { descMin: 5, descMax: 500, photoMaxBytes: 1_500_000, fileMaxBytes: 20_000_000, photoMaxSide: 1600 };

/** 一筆給前台看的回報（中繼站已依審核狀態拿掉不能公開的內容） */
export interface PublicReport {
  id: string;
  created_at: string;
  issue_type: IssueType;
  category: IssueType;
  summary: string | null; // AI 摘要
  severity: Severity | null;
  description: string | null; // 審核前可能不公開
  has_photo: boolean;
  photo_url: string | null; // 審核通過才有
  status: ReportStatus;
  ai: "done" | "fallback";
}

export interface ReportDraft {
  issueType: IssueType | "";
  description: string;
  photo: string | null; // 已壓縮的 JPEG data URL
  website?: string; // 隱藏欄位，給機器人填
}

/** 同步後不會變的設施代碼（網站內的數字編號每次同步可能不同） */
export function facilityKey(f: Pick<FacilityDetail, "source_key" | "source_record_id" | "source">): string | null {
  const source = f.source_key ?? f.source?.key;
  const id = f.source_record_id;
  if (!source || !id) return null;
  const key = `${source}:${id}`;
  return /^[a-z0-9_]{2,40}:[A-Za-z0-9_/-]{1,64}$/.test(key) ? key : null;
}

/** 表單檢查；沒問題回 null，否則回要顯示的訊息 */
export function draftError(d: ReportDraft): string | null {
  if (!d.issueType || !Object.hasOwn(ISSUE_TYPES, d.issueType)) return "請選擇問題類型。";
  const len = [...d.description.trim()].length;
  if (len < LIMITS.descMin) return `請描述現場狀況，至少 ${LIMITS.descMin} 個字。`;
  if (d.description.trim().length > LIMITS.descMax) return `描述最多 ${LIMITS.descMax} 個字。`;
  return null;
}

/** 等候時間的白話說法 */
export function waitText(sec: number | null | undefined): string {
  if (!sec || sec <= 60) return "1 分鐘後";
  if (sec < 3600) return `${Math.ceil(sec / 60)} 分鐘後`;
  return `${Math.ceil(sec / 3600)} 小時後`;
}

export class ReportError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** 中繼站錯誤 → 給使用者看的訊息 */
export function errorMessage(status: number, body: { error?: string; field?: string; reason?: string; retryAfter?: number } | null): string {
  const e = body ?? {};
  if (status === 429) {
    if (e.reason === "duplicate") return `你剛回報過這個設施，${waitText(e.retryAfter)}可以再回報。`;
    if (e.reason === "site_busy") return "今天的回報量已達上限，請明天再試。";
    return `送出太頻繁了，請${waitText(e.retryAfter)}再試。`;
  }
  if (status === 413 || e.error === "photo_too_large") return "照片太大，請換一張或不附照片。";
  if (status === 400 && e.field === "photo") return "照片格式無法處理，請換一張或不附照片。";
  if (status === 400 && e.field === "description") return `描述需要 ${LIMITS.descMin} 到 ${LIMITS.descMax} 個字。`;
  if (status === 400) return "回報內容有誤，請重新整理頁面後再試。";
  if (status === 503) return "回報功能還沒啟用，請稍後再試。";
  return "回報暫時無法送出，請稍後再試。";
}

export function reportsEndpoint(aiEndpoint: string): string {
  return aiEndpoint ? aiEndpoint.replace(/\/ask$/, "/reports") : "";
}

/** 等比例縮小到最長邊 max 以內 */
export function fitSize(w: number, h: number, max: number): { w: number; h: number } {
  const s = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/** data URL 解碼後的大約位元組數 */
export function dataUrlBytes(dataUrl: string): number {
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return Math.floor((b64.length * 3) / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
}

/**
 * 在瀏覽器裡把照片縮小並重新壓成 JPEG。重新壓縮也會拿掉照片裡的拍攝位置等資料
 * （中繼站會再檢查一次）。iPhone 的 HEIC 由瀏覽器先轉檔；轉不了就請使用者換一張。
 */
export async function compressPhoto(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new ReportError("photo", "請選擇照片檔。");
  if (file.size > LIMITS.fileMaxBytes) throw new ReportError("photo", "照片太大（超過 20 MB），請換一張。");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ReportError("photo", "這張照片的格式無法讀取，請換一張（例如 JPEG 或 PNG）。");
  }
  try {
    for (const [side, quality] of [
      [LIMITS.photoMaxSide, 0.8],
      [1280, 0.7],
      [1024, 0.6],
    ] as const) {
      const { w, h } = fitSize(bitmap.width, bitmap.height, side);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.fillStyle = "#fff"; // 透明背景的 PNG 轉 JPEG 時補白底
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bitmap, 0, 0, w, h);
      const url = canvas.toDataURL("image/jpeg", quality);
      if (url.startsWith("data:image/jpeg;base64,") && dataUrlBytes(url) <= LIMITS.photoMaxBytes) return url;
    }
  } finally {
    bitmap.close();
  }
  throw new ReportError("photo", "照片壓縮後還是太大，請換一張。");
}

export async function submitReport(
  endpoint: string,
  f: FacilityDetail,
  d: ReportDraft,
  signal?: AbortSignal,
): Promise<PublicReport | null> {
  const key = facilityKey(f);
  if (!endpoint || !key) throw new ReportError("not_configured", "這個設施目前不能回報。");
  const err = draftError(d);
  if (err) throw new ReportError("invalid", err);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        facility: { key, name: f.name, type: f.type },
        issue_type: d.issueType,
        description: d.description.trim(),
        photo: d.photo,
        website: d.website ?? "",
      }),
      signal: signal ?? AbortSignal.timeout(30000),
    });
  } catch (e) {
    if ((e as Error).name === "AbortError" && signal?.aborted) throw e;
    throw new ReportError("offline", "連不上回報服務，請檢查網路後再試。");
  }
  const body = (await res.json().catch(() => null)) as { ok?: boolean; report?: PublicReport | null; error?: string } | null;
  if (!res.ok || !body?.ok) throw new ReportError(body?.error ?? "error", errorMessage(res.status, body));
  return body.report ?? null;
}

export async function fetchReports(endpoint: string, f: FacilityDetail, signal?: AbortSignal): Promise<PublicReport[] | null> {
  const key = facilityKey(f);
  if (!endpoint || !key) return null;
  try {
    const res = await fetch(`${endpoint}?facility=${encodeURIComponent(key)}`, { signal });
    if (!res.ok) return null;
    const body = (await res.json()) as { items?: PublicReport[] };
    return Array.isArray(body.items) ? body.items : null;
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    return null;
  }
}

/** 列表上這筆要顯示的主要文字 */
export function reportText(r: PublicReport): string {
  if (r.summary) return r.summary;
  if (r.description) return r.description;
  return r.status === "pending" ? "內容審核後顯示。" : ISSUE_TYPES[r.category] ?? "其他";
}
