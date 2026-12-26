import { formatDateTime } from "@/lib/format";
import { elevatorText, shortDate, slotText } from "@/lib/notices";
import type { OfficialInfo, OfficialNotice } from "@/lib/types";

function line(n: OfficialNotice): string {
  const what = n.level === "station" ? `${elevatorText(n)} ` : "";
  return `${shortDate(n.date)} ${what}${slotText(n)}${n.cycle ? `（${n.cycle}）` : ""}`;
}

function List({ items }: { items: OfficialNotice[] }) {
  return (
    <ul className="mt-1 list-disc pl-5 text-sm">
      {items.map((n) => (
        <li key={`${n.id}-${n.level}`}>{line(n)}</li>
      ))}
    </ul>
  );
}

/** 設施狀態下方：官方公告（捷運電梯預排保養、官網電梯施工公告）的排程、來源與同步時間 */
export default function OfficialNotices({ info }: { info: OfficialInfo }) {
  const hasSchedule = info.today.length + info.upcoming.length + info.recent.length > 0 || info.checked_at !== null;
  return (
    <div className="mt-2 rounded border border-line px-3 py-2" aria-label="官方公告">
      {hasSchedule && (
        <>
          <p className="font-semibold">官方預排保養</p>
          {info.today.length > 0 && (
            <>
              <p className="mt-1 text-sm font-semibold">今天</p>
              <List items={info.today} />
            </>
          )}
          {info.upcoming.length > 0 ? (
            <>
              <p className="mt-1 text-sm font-semibold">接下來</p>
              <List items={info.upcoming} />
            </>
          ) : (
            <p className="mt-1 text-sm text-ink-soft">官方排程裡之後沒有這裡的保養。</p>
          )}
          {info.recent.length > 0 && (
            <details className="mt-1">
              <summary className="min-h-11 cursor-pointer py-2.5 text-sm text-link">最近 30 天已過的保養</summary>
              <List items={info.recent} />
            </details>
          )}
          <p className="mt-1 text-sm text-ink-soft">
            來源：
            {info.source_url ? (
              <a className="text-link" href={info.source_url} target="_blank" rel="noopener noreferrer">
                {info.source_name}（另開視窗）
              </a>
            ) : (
              info.source_name
            )}
          </p>
          {info.source_note && <p className="text-sm text-ink-soft">{info.source_note}。</p>}
          <p className="text-sm text-ink-soft">本站最後同步官方排程：{formatDateTime(info.checked_at)}</p>
        </>
      )}
      {info.construction && (
        <p className={`text-sm ${hasSchedule ? "mt-2" : ""}`}>
          捷運官網另有電梯施工公告：
          <a className="text-link" href={info.construction.url} target="_blank" rel="noopener noreferrer">
            {info.construction.name}（另開視窗）
          </a>
          <span className="block text-ink-soft">本站最後確認官網公告：{formatDateTime(info.construction.checked_at)}</span>
        </p>
      )}
    </div>
  );
}
