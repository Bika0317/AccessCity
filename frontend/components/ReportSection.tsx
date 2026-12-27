import { useEffect, useId, useRef, useState } from "react";
import { formatDateTime } from "@/lib/format";
import { AI_ENDPOINT } from "@/lib/intent";
import {
  ISSUE_TYPES,
  LIMITS,
  ReportError,
  SEVERITY_LABEL,
  STATUS_LABEL,
  compressPhoto,
  facilityKey,
  fetchReports,
  reportText,
  reportsEndpoint,
  submitReport,
  type IssueType,
  type PublicReport,
} from "@/lib/reports";
import type { FacilityDetail } from "@/lib/types";

const ENDPOINT = reportsEndpoint(AI_ENDPOINT);

const STATUS_BADGE: Record<PublicReport["status"], string> = {
  pending: "bg-slate-100 text-slate-800 border-slate-500",
  approved: "bg-amber-100 text-amber-900 border-amber-700",
  rejected: "bg-zinc-200 text-zinc-900 border-zinc-700",
  resolved: "bg-green-100 text-green-900 border-green-700",
};

/** 設施資訊卡裡的「市民回報」：最近的回報與回報表單。沒有設定中繼站時不顯示。 */
export default function ReportSection({ facility }: { facility: FacilityDetail }) {
  const key = facilityKey(facility);
  const uid = useId();
  const [items, setItems] = useState<PublicReport[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [issueType, setIssueType] = useState<IssueType | "">("");
  const [description, setDescription] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // 換設施時清空表單、重新讀回報
  useEffect(() => {
    setItems(null);
    setLoadFailed(false);
    setOpen(false);
    setIssueType("");
    setDescription("");
    setPhoto(null);
    setMessage(null);
    if (!ENDPOINT || !key) return;
    const ctrl = new AbortController();
    fetchReports(ENDPOINT, facility, ctrl.signal)
      .then((list) => {
        setItems(list ?? []);
        setLoadFailed(list === null);
      })
      .catch(() => {});
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!ENDPOINT || !key) return null;

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoBusy(true);
    setMessage(null);
    try {
      setPhoto(await compressPhoto(file));
    } catch (err) {
      setPhoto(null);
      if (fileInput.current) fileInput.current.value = "";
      setMessage({ kind: "error", text: err instanceof ReportError ? err.message : "照片無法讀取，請換一張。" });
    } finally {
      setPhotoBusy(false);
    }
  }

  function removePhoto() {
    setPhoto(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || photoBusy) return;
    setBusy(true);
    setMessage(null);
    try {
      const report = await submitReport(ENDPOINT, facility, { issueType, description, photo, website });
      if (report) setItems((prev) => [report, ...(prev ?? [])]);
      setIssueType("");
      setDescription("");
      removePhoto();
      setOpen(false);
      setMessage({ kind: "ok", text: "謝謝你的回報！已收到，審核後會在這裡標示處理狀態。" });
    } catch (err) {
      setMessage({ kind: "error", text: err instanceof ReportError ? err.message : "回報暫時無法送出，請稍後再試。" });
    } finally {
      setBusy(false);
    }
  }

  const count = items?.length ?? 0;
  const descLen = [...description.trim()].length;

  return (
    <section className="card mt-3 p-3" aria-labelledby={`${uid}-h`}>
      <h3 id={`${uid}-h`} className="font-semibold">
        市民回報{items ? `（最近 ${count} 則）` : ""}
      </h3>
      <p className="mt-1 text-sm text-ink-soft">市民回報未經官方確認，僅供參考；請以現場與官方公告為準。</p>

      {items === null && <p className="mt-1 text-sm">讀取中…</p>}
      {loadFailed && <p className="mt-1 text-sm">目前讀不到回報紀錄，你仍可以送出新的回報。</p>}
      {items && items.length === 0 && !loadFailed && <p className="mt-1 text-sm">目前沒有人回報這個設施的問題。</p>}
      {items && items.length > 0 && (
        <ul className="mt-2 divide-y divide-line">
          {items.slice(0, 5).map((r) => (
            <li key={r.id} className="py-2">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className={`rounded border px-2 py-0.5 ${STATUS_BADGE[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                <strong>{ISSUE_TYPES[r.category] ?? "其他"}</strong>
                {r.severity && <span className="text-ink-soft">・{SEVERITY_LABEL[r.severity]}</span>}
                <span className="text-ink-soft">・{formatDateTime(r.created_at)}</span>
              </p>
              <p className="mt-1 break-words">{reportText(r)}</p>
              {r.summary && r.description && r.description !== r.summary && (
                <details className="mt-1">
                  <summary className="min-h-11 cursor-pointer py-2.5 text-sm text-link">看原文</summary>
                  <p className="whitespace-pre-line break-words text-sm">{r.description}</p>
                </details>
              )}
              {r.summary && <p className="text-xs text-ink-soft">摘要由 AI 整理，可能有誤。</p>}
              {r.photo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={r.photo_url} alt={`市民回報照片：${reportText(r)}`} className="mt-1 max-h-60 rounded border border-line" loading="lazy" />
              ) : (
                r.has_photo && <p className="text-xs text-ink-soft">附有照片，審核通過後顯示。</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {message && (
        <p
          role={message.kind === "error" ? "alert" : "status"}
          className={`mt-2 rounded border px-3 py-2 text-sm ${message.kind === "error" ? "border-red-700 bg-red-50 text-red-900" : "border-green-700 bg-green-50 text-green-900"}`}
        >
          {message.text}
        </p>
      )}

      {!open ? (
        <button type="button" className="btn-quiet mt-2" onClick={() => setOpen(true)} aria-expanded={false}>
          回報這個設施的問題
        </button>
      ) : (
        <form className="mt-2 space-y-3" onSubmit={onSubmit} noValidate>
          <div>
            <label htmlFor={`${uid}-type`} className="block font-semibold">
              問題類型
            </label>
            <select
              id={`${uid}-type`}
              value={issueType}
              onChange={(e) => setIssueType(e.target.value as IssueType | "")}
              className="mt-1 min-h-11 w-full rounded border border-slate-400 bg-white px-2"
              required
            >
              <option value="">請選擇</option>
              {Object.entries(ISSUE_TYPES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-desc`} className="block font-semibold">
              現場狀況
            </label>
            <textarea
              id={`${uid}-desc`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              maxLength={LIMITS.descMax}
              aria-describedby={`${uid}-desc-hint`}
              className="mt-1 w-full rounded border border-slate-400 bg-white px-2 py-1.5"
              placeholder="例如：2 號出口電梯停用，貼有暫停使用告示"
              required
            />
            <p id={`${uid}-desc-hint`} className="text-sm text-ink-soft">
              {descLen} / {LIMITS.descMax} 字，至少 {LIMITS.descMin} 字。請不要寫姓名、電話、車牌等個人資料。
            </p>
          </div>

          <div>
            <label htmlFor={`${uid}-photo`} className="block font-semibold">
              照片（選填）
            </label>
            <input
              id={`${uid}-photo`}
              ref={fileInput}
              type="file"
              accept="image/*"
              onChange={onPhoto}
              aria-describedby={`${uid}-photo-hint`}
              className="mt-1 block w-full text-sm file:mr-3 file:min-h-11 file:rounded file:border file:border-slate-400 file:bg-white file:px-3"
            />
            <p id={`${uid}-photo-hint`} className="text-sm text-ink-soft">
              請避免拍到人臉與車牌。照片會縮小並移除拍攝位置資料，審核通過後才公開。
            </p>
            {photoBusy && <p className="text-sm">處理照片中…</p>}
            {photo && (
              <div className="mt-1 flex items-start gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo} alt="要附上的照片預覽" className="max-h-32 rounded border border-line" />
                <button type="button" className="btn-quiet" onClick={removePhoto}>
                  移除照片
                </button>
              </div>
            )}
          </div>

          {/* 給機器人填的欄位：畫面與輔助科技都看不到 */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
            <label>
              網站
              <input type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={busy || photoBusy}>
              {busy ? "送出中…" : "送出回報"}
            </button>
            <button type="button" className="btn-quiet" onClick={() => setOpen(false)} disabled={busy}>
              取消
            </button>
          </div>
          <p className="text-sm text-ink-soft">送出後由 AI 整理摘要與分類，再由管理員審核。同一個設施 1 小時內只能回報 1 次。</p>
        </form>
      )}
    </section>
  );
}
