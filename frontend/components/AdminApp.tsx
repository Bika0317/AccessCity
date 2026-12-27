"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  AdminClient,
  AdminError,
  FEATURE_LABEL,
  ISSUE_TYPES,
  NOTE_MAX,
  OUTCOME_LABEL,
  SEVERITY_LABEL,
  SOURCE_NAMES,
  STATUSES,
  STATUS_LABEL,
  adminEndpoint,
  latencyText,
  runSummary,
  syncOverview,
  type AdminReport,
  type AiUsage,
  type ReportPage,
  type ReportStatus,
  type StatusFile,
} from "@/lib/admin";
import { formatDateTime } from "@/lib/format";
import { AI_ENDPOINT } from "@/lib/intent";

const ENDPOINT = adminEndpoint(AI_ENDPOINT);
const DATA_BASE = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/data`;
const HOME = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/`;

type Tab = "reports" | "sync" | "ai";
const TABS: { key: Tab; label: string }[] = [
  { key: "reports", label: "回報審核" },
  { key: "sync", label: "同步紀錄" },
  { key: "ai", label: "AI 使用紀錄" },
];

const STATUS_BADGE: Record<ReportStatus, string> = {
  pending: "bg-slate-100 text-slate-800 border-slate-500",
  approved: "bg-amber-100 text-amber-900 border-amber-700",
  rejected: "bg-zinc-200 text-zinc-900 border-zinc-700",
  resolved: "bg-green-100 text-green-900 border-green-700",
};

function Time({ iso }: { iso: string | null | undefined }) {
  return iso ? <time dateTime={iso}>{formatDateTime(iso)}</time> : <>—</>;
}

function errText(e: unknown): string {
  return e instanceof AdminError ? e.message : "發生未預期的錯誤，請重新整理頁面。";
}

function Message({ kind, text }: { kind: "error" | "ok"; text: string }) {
  return (
    <p role={kind === "error" ? "alert" : "status"} className={`mt-3 rounded-lg border px-3 py-2 ${kind === "error" ? "border-red-700 bg-red-50 text-red-900" : "border-green-700 bg-green-50 text-green-900"}`}>
      {text}
    </p>
  );
}

// ───────────────────────── 登入 ─────────────────────────

function LoginForm({ client, onLogin }: { client: AdminClient; onLogin: () => void }) {
  const uid = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await client.login(email, password);
      setPassword("");
      onLogin();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card mx-auto mt-10 max-w-md p-6" aria-labelledby={`${uid}-title`}>
      <h2 id={`${uid}-title`} className="text-xl font-bold">
        管理員登入
      </h2>
      <p className="mt-1 text-sm text-ink-soft">只有管理員名單上的帳號能登入。關掉分頁後需要重新登入。</p>
      <label htmlFor={`${uid}-email`} className="mt-4 block font-semibold">
        Email
      </label>
      <input
        id={`${uid}-email`}
        type="email"
        autoComplete="username"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2"
      />
      <label htmlFor={`${uid}-password`} className="mt-3 block font-semibold">
        密碼
      </label>
      <input
        id={`${uid}-password`}
        type="password"
        autoComplete="current-password"
        required
        minLength={6}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2"
      />
      <button type="submit" className="btn-primary mt-5 w-full" disabled={busy}>
        {busy ? "登入中…" : "登入"}
      </button>
      {error && <Message kind="error" text={error} />}
    </form>
  );
}

// ───────────────────────── 回報審核 ─────────────────────────

function ReviewForm({ report, client, onSaved, onAuthLost }: { report: AdminReport; client: AdminClient; onSaved: (r: AdminReport) => void; onAuthLost: () => void }) {
  const uid = useId();
  const [status, setStatus] = useState<ReportStatus>(report.status);
  const [note, setNote] = useState(report.review_note ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const changed = status !== report.status || note.trim() !== (report.review_note ?? "");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const saved = await client.review(report.id, status, note);
      onSaved(saved);
      setMsg({ kind: "ok", text: `已儲存為「${STATUS_LABEL[saved.status]}」。` });
    } catch (err) {
      if (err instanceof AdminError && err.status === 401) return onAuthLost();
      setMsg({ kind: "error", text: errText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-3 rounded-xl border border-line bg-mist/60 p-3">
      <fieldset>
        <legend className="font-semibold">審核狀態</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {STATUSES.map((s) => (
            <label key={s} className="inline-flex min-h-11 items-center gap-2">
              <input type="radio" name={`${uid}-status`} value={s} checked={status === s} onChange={() => setStatus(s)} className="h-5 w-5" />
              {STATUS_LABEL[s]}
            </label>
          ))}
        </div>
      </fieldset>
      <label htmlFor={`${uid}-note`} className="mt-2 block font-semibold">
        備註（只有管理員看得到）
      </label>
      <textarea
        id={`${uid}-note`}
        value={note}
        maxLength={NOTE_MAX}
        rows={2}
        onChange={(e) => setNote(e.target.value)}
        className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2"
      />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary" disabled={busy || !changed}>
          {busy ? "儲存中…" : "儲存"}
        </button>
        <span className="text-sm text-ink-soft">
          {note.length}/{NOTE_MAX} 字
          {report.reviewed_at && (
            <>
              ・上次由 {report.reviewed_by ?? "管理員"} 於 <Time iso={report.reviewed_at} /> 審核
            </>
          )}
        </span>
      </div>
      {msg && <Message kind={msg.kind} text={msg.text} />}
    </form>
  );
}

function ReportCard({ r, client, onSaved, onAuthLost }: { r: AdminReport; client: AdminClient; onSaved: (r: AdminReport) => void; onAuthLost: () => void }) {
  const category = r.ai_category ?? r.issue_type;
  return (
    <li className="card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold">{r.facility_name ?? "（沒有設施名稱）"}</h3>
          <p className="text-sm text-ink-soft break-all">{r.facility_key}</p>
        </div>
        <span className={`rounded-full border px-3 py-0.5 text-sm font-semibold ${STATUS_BADGE[r.status]}`}>{STATUS_LABEL[r.status]}</span>
      </div>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">送出時間</dt>
        <dd>
          <Time iso={r.created_at} />
        </dd>
        <dt className="font-semibold">使用者選的類型</dt>
        <dd>{ISSUE_TYPES[r.issue_type]}</dd>
        <dt className="font-semibold">AI 整理</dt>
        <dd>
          {r.ai_status === "done" ? (
            <>
              {r.ai_summary ?? "（沒有摘要）"}
              <span className="text-ink-soft">
                （分類：{ISSUE_TYPES[category]}
                {r.ai_severity && `，嚴重程度：${SEVERITY_LABEL[r.ai_severity]}`}）
              </span>
            </>
          ) : (
            <span className="text-ink-soft">AI 沒有整理（當天額度用完或失敗），沿用使用者選的類型</span>
          )}
        </dd>
      </dl>
      {(r.ai_spam || r.ai_personal_info) && (
        <p className="mt-2 flex flex-wrap gap-2 text-sm">
          {r.ai_spam && <span className="rounded border border-red-700 bg-red-50 px-2 text-red-900">AI 判斷可能是灌水或與設施無關（前台不顯示）</span>}
          {r.ai_personal_info && <span className="rounded border border-amber-700 bg-amber-50 px-2 text-amber-900">描述含個資（前台只顯示摘要）</span>}
        </p>
      )}
      <p className="mt-3 font-semibold">描述原文</p>
      <p className="whitespace-pre-wrap break-words">{r.description}</p>
      {r.photo_path &&
        (r.photo_url ? (
          <a href={r.photo_url} target="_blank" rel="noreferrer noopener" className="mt-3 block w-fit">
            {/* 私人照片的 10 分鐘連結；Supabase 網域不固定，不經過 next/image */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={r.photo_url} alt={`市民附的現場照片：${r.facility_name ?? r.facility_key}`} className="max-h-72 rounded-lg border border-line" loading="lazy" />
            <span className="text-sm text-ink-soft">點照片開原圖（連結 10 分鐘內有效）</span>
          </a>
        ) : (
          <p className="mt-3 text-sm text-ink-soft">有附照片，但連結暫時產生不了，請重新整理。</p>
        ))}
      <ReviewForm key={`${r.id}-${r.updated_at ?? r.reviewed_at ?? ""}`} report={r} client={client} onSaved={onSaved} onAuthLost={onAuthLost} />
    </li>
  );
}

function ReportsTab({ client, onAuthLost }: { client: AdminClient; onAuthLost: () => void }) {
  const [filter, setFilter] = useState<ReportStatus | "">("pending");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<ReportPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    client
      .reports(filter, offset)
      .then((p) => alive && setPage(p))
      .catch((e) => {
        if (!alive) return;
        if (e instanceof AdminError && e.status === 401) onAuthLost();
        else setError(errText(e));
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [client, filter, offset, reloadKey, onAuthLost]);

  const all = page ? STATUSES.reduce((n, s) => n + (page.counts[s] ?? 0), 0) : null;
  const choose = (f: ReportStatus | "") => {
    setFilter(f);
    setOffset(0);
  };
  const onSaved = (saved: AdminReport) =>
    setPage((p) => p && { ...p, items: p.items.map((x) => (x.id === saved.id ? saved : x)) });

  return (
    <section aria-labelledby="reports-title">
      <h2 id="reports-title" className="sr-only">
        回報審核
      </h2>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="依審核狀態篩選">
        {([["", "全部", all], ...STATUSES.map((s) => [s, STATUS_LABEL[s], page?.counts[s] ?? null])] as [ReportStatus | "", string, number | null][]).map(([key, label, n]) => (
          <button key={key || "all"} type="button" aria-pressed={filter === key} onClick={() => choose(key)} className={filter === key ? "btn-primary" : "btn-quiet"}>
            {label}
            {n !== null && <span className="ml-1 tabular-nums">（{n}）</span>}
          </button>
        ))}
        <button type="button" className="btn-quiet" onClick={() => setReloadKey((k) => k + 1)} disabled={loading}>
          重新整理
        </button>
      </div>
      {error && <Message kind="error" text={error} />}
      {loading && !page && <p className="mt-4 text-ink-soft">讀取中…</p>}
      {page && page.items.length === 0 && <p className="mt-4 text-ink-soft">這個狀態目前沒有回報。</p>}
      {page && page.items.length > 0 && (
        <>
          <p className="mt-4 text-sm text-ink-soft" aria-live="polite">
            第 {page.offset + 1}～{page.offset + page.items.length} 筆，共 {page.total} 筆（新的在前）
          </p>
          <ul className="mt-2 space-y-4">
            {page.items.map((r) => (
              <ReportCard key={r.id} r={r} client={client} onSaved={onSaved} onAuthLost={onAuthLost} />
            ))}
          </ul>
          <div className="mt-4 flex gap-3">
            <button type="button" className="btn-quiet" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - page.page_size))}>
              上一頁
            </button>
            <button type="button" className="btn-quiet" disabled={offset + page.items.length >= page.total || loading} onClick={() => setOffset(offset + page.page_size)}>
              下一頁
            </button>
          </div>
        </>
      )}
    </section>
  );
}

// ───────────────────────── 同步紀錄 ─────────────────────────

function SyncTab() {
  const [status, setStatus] = useState<StatusFile | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`${DATA_BASE}/status.json`, { cache: "no-cache" })
      .then((res) => (res.ok ? (res.json() as Promise<StatusFile>) : Promise.reject(new Error(String(res.status)))))
      .then((s) => alive && setStatus(s))
      .catch(() => {
        if (!alive) return;
        setStatus(null);
        setError("讀不到同步狀態檔（status.json）。本機沒跑過同步時沒有這個檔。");
      });
    return () => {
      alive = false;
    };
  }, []);

  const o = useMemo(() => (status === undefined ? null : syncOverview(status)), [status]);
  if (status === undefined) return <p className="text-ink-soft">讀取中…</p>;

  return (
    <section aria-labelledby="sync-title" className="space-y-4">
      <h2 id="sync-title" className="sr-only">
        同步紀錄
      </h2>
      {error && <Message kind="error" text={error} />}
      {o && (
        <>
          <div className="card p-4">
            <h3 className="text-lg font-bold">各資料來源最近一次同步</h3>
            <p className="text-sm text-ink-soft">
              排程每小時從臺北市資料大平臺同步一次；這份狀態產生於 <Time iso={o.generated_at} />。超過 6 小時沒成功會標示。
            </p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[36rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-line">
                    <th scope="col" className="py-2 pr-3">來源</th>
                    <th scope="col" className="py-2 pr-3">結果</th>
                    <th scope="col" className="py-2 pr-3">最近成功</th>
                    <th scope="col" className="py-2">最近嘗試</th>
                  </tr>
                </thead>
                <tbody>
                  {o.sources.map((s) => (
                    <tr key={s.key} className="border-b border-line align-top">
                      <th scope="row" className="py-2 pr-3 font-semibold">
                        {s.name}
                        <span className="block font-normal text-ink-soft">{s.key}</span>
                      </th>
                      <td className="py-2 pr-3">
                        {s.status === "success" ? "成功" : s.status === "failed" ? <span className="font-semibold text-red-800">失敗</span> : "不明"}
                        {s.stale && <span className="block font-semibold text-amber-800">超過 6 小時沒成功</span>}
                        {s.error && <span className="block text-red-800">{s.error}</span>}
                      </td>
                      <td className="py-2 pr-3">
                        <Time iso={s.last_success_at} />
                      </td>
                      <td className="py-2">
                        <Time iso={s.last_attempt_at} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card p-4">
            <h3 className="text-lg font-bold">最近的同步執行</h3>
            {o.runs.length === 0 ? (
              <p className="text-ink-soft">還沒有執行紀錄（這個功能上線後的下一次排程開始記錄，保留最近 72 次）。</p>
            ) : (
              <>
                <p className="text-sm text-ink-soft">
                  最近 {o.runs.length} 次中有 {o.failed_runs} 次有來源失敗。完整日誌在 GitHub 的 Actions 頁面。
                </p>
                <ul className="mt-2 divide-y divide-line">
                  {o.runs.map((run) => (
                    <li key={run.started_at + run.command} className="py-2">
                      <p>
                        <span className={`font-semibold ${run.ok ? "" : "text-red-800"}`}>{run.ok ? "成功" : "有失敗"}</span>
                        <span className="ml-2">
                          <Time iso={run.started_at} />
                        </span>
                        <span className="ml-2 text-sm text-ink-soft">{run.command}</span>
                      </p>
                      <p className="text-sm">{runSummary(run)}</p>
                      {run.sources
                        .filter((s) => s.error)
                        .map((s) => (
                          <p key={s.key} className="text-sm text-red-800">
                            {SOURCE_NAMES[s.key] ?? s.key}：{s.error}
                          </p>
                        ))}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

// ───────────────────────── AI 使用紀錄 ─────────────────────────

function AiTab({ client, onAuthLost }: { client: AdminClient; onAuthLost: () => void }) {
  const [data, setData] = useState<AiUsage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    client
      .aiUsage(7)
      .then((d) => alive && setData(d))
      .catch((e) => {
        if (!alive) return;
        if (e instanceof AdminError && e.status === 401) onAuthLost();
        else setError(errText(e));
      });
    return () => {
      alive = false;
    };
  }, [client, onAuthLost]);

  if (error) return <Message kind="error" text={error} />;
  if (!data) return <p className="text-ink-soft">讀取中…</p>;
  const today = data.days[0];

  return (
    <section aria-labelledby="ai-title" className="space-y-4">
      <h2 id="ai-title" className="sr-only">
        AI 使用紀錄
      </h2>
      <div className="card p-4">
        <h3 className="text-lg font-bold">今天（臺北時間）</h3>
        <p className="mt-1 text-2xl font-bold tabular-nums">
          {today?.total ?? 0} <span className="text-base font-normal text-ink-soft">/ Groq 免費方案每天 {data.quota_per_day} 次</span>
        </p>
        <p className="text-sm text-ink-soft">回報摘要每天最多用 40 次，和出行助理共用額度。只記功能、結果、token 與耗時，不記使用者問的內容。</p>
      </div>
      <div className="card p-4">
        <h3 className="text-lg font-bold">最近 7 天</h3>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm tabular-nums">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="py-2 pr-3">日期</th>
                <th scope="col" className="py-2 pr-3">總次數</th>
                <th scope="col" className="py-2 pr-3">成功</th>
                <th scope="col" className="py-2 pr-3">限流</th>
                <th scope="col" className="py-2 pr-3">失敗</th>
                <th scope="col" className="py-2 pr-3">出行助理</th>
                <th scope="col" className="py-2 pr-3">回報摘要</th>
                <th scope="col" className="py-2 pr-3">舊版問答</th>
                <th scope="col" className="py-2">token</th>
              </tr>
            </thead>
            <tbody>
              {data.days.map((d) => (
                <tr key={d.day} className="border-b border-line">
                  <th scope="row" className="py-2 pr-3 font-semibold">{d.day}</th>
                  <td className="py-2 pr-3">{d.total}</td>
                  <td className="py-2 pr-3">{d.ok}</td>
                  <td className={`py-2 pr-3 ${d.busy ? "font-semibold text-amber-800" : ""}`}>{d.busy}</td>
                  <td className={`py-2 pr-3 ${d.failed ? "font-semibold text-red-800" : ""}`}>{d.failed}</td>
                  <td className="py-2 pr-3">{d.by_feature.chat}</td>
                  <td className="py-2 pr-3">{d.by_feature.reports}</td>
                  <td className="py-2 pr-3">{d.by_feature.ask + d.by_feature.other}</td>
                  <td className="py-2">{d.tokens.toLocaleString("zh-TW")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data.truncated && <p className="mt-2 text-sm text-amber-800">紀錄超過 2000 筆，只統計最新的 2000 筆。</p>}
      </div>
      <div className="card p-4">
        <h3 className="text-lg font-bold">最近 {data.recent.length} 次呼叫</h3>
        {data.recent.length === 0 ? (
          <p className="text-ink-soft">還沒有紀錄（這個功能上線後開始記錄）。</p>
        ) : (
          <ul className="mt-2 divide-y divide-line text-sm">
            {data.recent.map((r, i) => (
              <li key={`${r.created_at}-${i}`} className="flex flex-wrap gap-x-3 py-1.5">
                <Time iso={r.created_at} />
                <span className="font-semibold">{FEATURE_LABEL[r.feature] ?? r.feature}</span>
                <span className={r.outcome === "ok" ? "" : "font-semibold text-red-800"}>
                  {OUTCOME_LABEL[r.outcome] ?? r.outcome}
                  {r.outcome !== "ok" && r.http_status ? `（${r.http_status}）` : ""}
                </span>
                <span className="text-ink-soft">{latencyText(r.latency_ms)}</span>
                {r.total_tokens != null && <span className="text-ink-soft">{r.total_tokens} token</span>}
                {r.retried && <span className="text-amber-800">等候後重試</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// ───────────────────────── 外框 ─────────────────────────

export default function AdminApp() {
  const [client, setClient] = useState<AdminClient | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("reports");
  const [notice, setNotice] = useState<string | null>(null);

  // sessionStorage 只在瀏覽器有，建置時（靜態輸出）不建立
  useEffect(() => {
    const c = new AdminClient(ENDPOINT, typeof window === "undefined" ? null : window.sessionStorage);
    setClient(c);
    setSignedIn(Boolean(c.session));
    setEmail(c.session?.email ?? null);
  }, []);

  const onAuthLost = useCallback(() => {
    setSignedIn(false);
    setNotice("登入已過期，請重新登入。");
  }, []);

  if (!ENDPOINT) {
    return (
      <main id="main" className="mx-auto max-w-3xl p-6">
        <h1 className="text-2xl font-bold">AccessCity 管理後台</h1>
        <Message kind="error" text="這個網站沒有設定中繼站（NEXT_PUBLIC_AI_ENDPOINT），後台無法使用。" />
      </main>
    );
  }

  return (
    <div className="min-h-full">
      <header className="surface-gradient border-b border-line">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <h1 className="text-xl font-bold">AccessCity 管理後台</h1>
            <a href={HOME} className="text-link text-sm">
              回到網站
            </a>
          </div>
          {signedIn && client && (
            <div className="flex items-center gap-3">
              <span className="text-sm text-ink-soft">{email}</span>
              <button
                type="button"
                className="btn-quiet"
                onClick={async () => {
                  await client.logout();
                  setSignedIn(false);
                  setNotice("已登出。");
                }}
              >
                登出
              </button>
            </div>
          )}
        </div>
        {signedIn && (
          <nav className="mx-auto flex max-w-5xl gap-1 px-4" aria-label="後台功能">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-current={tab === t.key ? "page" : undefined}
                onClick={() => setTab(t.key)}
                className={`min-h-11 rounded-t-lg px-4 font-semibold ${tab === t.key ? "border border-b-0 border-line bg-mist" : "text-ink-soft hover:text-ink"}`}
              >
                {t.label}
              </button>
            ))}
          </nav>
        )}
      </header>
      <main id="main" className="mx-auto max-w-5xl px-4 py-6">
        {!client ? (
          <p className="text-ink-soft">載入中…</p>
        ) : !signedIn ? (
          <>
            {notice && <Message kind="ok" text={notice} />}
            <LoginForm
              client={client}
              onLogin={() => {
                setNotice(null);
                setEmail(client.session?.email ?? null);
                setSignedIn(true);
              }}
            />
          </>
        ) : tab === "reports" ? (
          <ReportsTab client={client} onAuthLost={onAuthLost} />
        ) : tab === "sync" ? (
          <SyncTab />
        ) : (
          <AiTab client={client} onAuthLost={onAuthLost} />
        )}
      </main>
    </div>
  );
}
