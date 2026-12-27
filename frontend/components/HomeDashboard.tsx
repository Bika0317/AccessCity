import type { Dashboard, ScheduleDay, SourceSync, UnusableItem } from "@/lib/dashboard";
import { STALE_HOURS, dayLabel } from "@/lib/dashboard";
import { STATUS_STYLE, formatDateTime } from "@/lib/format";
import type { FacilityStatus } from "@/lib/types";

interface Props {
  data: Dashboard;
  onOpenFacility: (f: UnusableItem) => void;
}

// 狀態條的顏色只是輔助，旁邊的圖例一定寫出狀態名稱、筆數與比例
const BAR_COLOR: Record<FacilityStatus, string> = {
  normal: "bg-[#5f7f5a]", // 灰綠
  maintenance: "bg-[#c49a4a]", // 土黃
  abnormal: "bg-[#a4473f]", // 磚紅
  suspended: "bg-[#6b625a]", // 灰褐
  unknown: "bg-stone-300",
};

function Time({ iso }: { iso: string | null }) {
  return iso ? <time dateTime={iso}>{formatDateTime(iso)}</time> : <>未提供</>;
}

/** 比例四捨五入到 0.1%；有筆數但太少時不要顯示成 0% */
function percentText(count: number, percent: number, total: number): string {
  if (count > 0 && percent < 0.1) return "不到 0.1%";
  if (count < total && percent >= 100) return "超過 99.9%";
  return `${percent}%`;
}

function slotSummary(d: ScheduleDay): string {
  const parts = [d.day && `白天 ${d.day} 部`, d.night && `夜間 ${d.night} 部`, d.other && `時段不明 ${d.other} 部`].filter(Boolean);
  return parts.join("、");
}

function stationSummary(d: ScheduleDay): string {
  return d.station_count > d.stations.length ? `${d.stations.join("、")} 等 ${d.station_count} 站` : d.stations.join("、");
}

function DayList({ days }: { days: ScheduleDay[] }) {
  return (
    <ul className="mt-1 divide-y divide-line">
      {days.map((d) => (
        <li key={d.date} className="py-2">
          <p>
            <span className="font-semibold">{d.label}</span>
            <span className="ml-2 tabular-nums">共 {d.total} 部電梯</span>
            <span className="text-ink-soft">（{slotSummary(d)}）</span>
          </p>
          <p className="text-sm text-ink-soft">{stationSummary(d)}</p>
        </li>
      ))}
    </ul>
  );
}

function syncText(s: SourceSync): string {
  if (s.ok === false) return `上次同步失敗，顯示的是 ${s.last_success_at ? formatDateTime(s.last_success_at) : "更早"} 的資料`;
  if (s.ok === null) return "沒有同步紀錄";
  if (s.stale) return `超過 ${STALE_HOURS} 小時沒有成功同步`;
  return "同步正常";
}

function SourceRow({ s }: { s: SourceSync }) {
  const problem = s.ok === false || s.stale;
  return (
    <li className="py-2">
      <p className="font-medium">{s.name}</p>
      <p className="text-sm text-ink-soft">
        最後成功同步：<Time iso={s.last_success_at} />
      </p>
      <p className={`text-sm ${problem ? "font-semibold text-red-800" : "text-ink-soft"}`}>
        {syncText(s)}
        {s.error && <span className="block font-normal">原因：{s.error}</span>}
      </p>
    </li>
  );
}

// 「資料概況」頁：手機一欄往下排，桌機兩欄、寬螢幕三欄鋪滿；每一塊都有標題，螢幕報讀可用標題跳讀
export default function HomeDashboard({ data, onOpenFacility }: Props) {
  const { schedule } = data;
  const problems = data.sources.filter((s) => s.ok === false || s.stale);
  const okSources = data.sources.filter((s) => !(s.ok === false || s.stale));
  const unknown = data.by_status.find((s) => s.key === "unknown")!;
  const shownStatus = data.by_status.filter((s) => s.count > 0);

  return (
    <section aria-labelledby="dash-h" className="text-left">
      <h1 id="dash-h" className="text-2xl font-bold leading-tight md:text-3xl">
        資料概況
      </h1>
      <p className="mt-1 text-ink-soft">今天是 {dayLabel(data.today)}・資料每小時自動同步</p>

      <dl className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4">
          <dt className="text-sm text-ink-soft">設施總數</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums">{data.total.toLocaleString()}</dd>
          <dd className="text-sm text-ink-soft">{data.type_count} 類設施</dd>
        </div>
        <div className="card p-4">
          <dt className="text-sm text-ink-soft">官方標示不能用</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums">{data.unusable_total.toLocaleString()}</dd>
          <dd className="text-sm text-ink-soft">異常、維修中或暫停使用</dd>
        </div>
        <div className="card p-4">
          <dt className="text-sm text-ink-soft">今天捷運電梯保養</dt>
          {!schedule.available ? (
            <dd className="mt-1 text-ink-soft">沒有排程資料</dd>
          ) : !schedule.covers_today ? (
            <dd className="mt-1 text-ink-soft">官方排程沒有涵蓋今天</dd>
          ) : (
            <>
              <dd className="mt-1 text-2xl font-bold tabular-nums">{schedule.today?.total ?? 0} 部</dd>
              <dd className="text-sm text-ink-soft">{schedule.today ? slotSummary(schedule.today) : "今天沒有排定保養"}</dd>
            </>
          )}
        </div>
        <div className="card p-4">
          <dt className="text-sm text-ink-soft">設施資料更新</dt>
          <dd className="mt-1 font-bold tabular-nums">
            <Time iso={data.last_data_update} />
          </dd>
          <dd className={`text-sm ${problems.length ? "font-semibold text-red-800" : "text-ink-soft"}`}>
            {data.sources.every((s) => s.ok === null)
              ? "沒有同步紀錄"
              : problems.length
                ? `${problems.length} 個來源需要注意`
                : "所有來源同步正常"}
          </dd>
        </div>
      </dl>

      <div className="mt-3 grid items-start gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        <section aria-labelledby="dash-status-h" className="card p-4">
          <h3 id="dash-status-h" className="font-semibold">
            設施狀態統計
          </h3>
          {data.total > 0 && (
            <div className="mt-3 flex h-4 overflow-hidden rounded-full bg-mist" aria-hidden="true">
              {shownStatus.map((s) => (
                <div key={s.key} className={BAR_COLOR[s.key]} style={{ width: `${(s.count / data.total) * 100}%`, minWidth: "4px" }} />
              ))}
            </div>
          )}
          <ul className="mt-3 space-y-1.5">
            {data.by_status.map((s) => (
              <li key={s.key} className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2">
                  <span className={`inline-block size-3 shrink-0 rounded-sm ${BAR_COLOR[s.key]}`} aria-hidden="true" />
                  <span className={`rounded border px-1.5 text-sm ${STATUS_STYLE[s.key]}`}>{s.label}</span>
                </span>
                <span className="tabular-nums">
                  {s.count.toLocaleString()} 筆<span className="ml-1 text-sm text-ink-soft">（{percentText(s.count, s.percent, data.total)}）</span>
                </span>
              </li>
            ))}
          </ul>
          {unknown.count > 0 && (
            <p className="mt-3 text-sm text-ink-soft">
              大多數設施的官方資料沒有提供即時狀態，所以標示「狀態未知」，不代表不能用。目前只有捷運出入口電梯能依官方保養排程判斷。
            </p>
          )}
        </section>

        <section aria-labelledby="dash-sync-h" className="card p-4">
          <h3 id="dash-sync-h" className="font-semibold">
            資料更新時間
          </h3>
          <p className="mt-2">
            設施資料最後同步：
            <span className="font-semibold tabular-nums">
              <Time iso={data.last_data_update} />
            </span>
          </p>
          {problems.length > 0 && (
            <div role="note" className="mt-2 rounded-xl border border-red-700 bg-red-50 px-3">
              <ul className="divide-y divide-red-200">
                {problems.map((s) => (
                  <SourceRow key={s.key} s={s} />
                ))}
              </ul>
            </div>
          )}
          {okSources.length > 0 && (
            <details className="mt-2">
              <summary className="min-h-11 cursor-pointer py-2 font-medium">
                {problems.length ? "其他" : "全部"} {okSources.length} 個資料來源
              </summary>
              <ul className="divide-y divide-line">
                {okSources.map((s) => (
                  <SourceRow key={s.key} s={s} />
                ))}
              </ul>
            </details>
          )}
        </section>

      <section aria-labelledby="dash-recent-h" className="card p-4 lg:col-span-2 2xl:col-span-1">
        <h3 id="dash-recent-h" className="font-semibold">
          最近異常或維修
        </h3>

        <h4 className="mt-3 text-sm font-semibold text-ink-soft">目前官方標示不能用的設施</h4>
        {data.unusable.length === 0 ? (
          <p className="mt-1">目前沒有官方標示異常、維修中或暫停使用的設施。臨時故障沒有公開資料，出發前仍請以現場為準。</p>
        ) : (
          <>
            <ul className="mt-1 divide-y divide-line">
              {data.unusable.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => onOpenFacility(f)}
                    className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-left hover:bg-mist"
                  >
                    <span>
                      <span className="font-semibold">{f.name}</span>
                      <span className="ml-2 text-sm text-ink-soft">{f.type_label}</span>
                    </span>
                    <span className={`rounded border px-1.5 text-sm ${STATUS_STYLE[f.status]}`}>{f.status_label}</span>
                  </button>
                </li>
              ))}
            </ul>
            {data.unusable_total > data.unusable.length && (
              <p className="mt-1 text-sm text-ink-soft">另外還有 {data.unusable_total - data.unusable.length} 筆，可在地圖上查看。</p>
            )}
          </>
        )}

        <h4 className="mt-4 text-sm font-semibold text-ink-soft">捷運電梯保養排程</h4>
        {!schedule.available ? (
          <p className="mt-1">還沒有官方保養排程資料。</p>
        ) : (
          <>
            <p className="mt-1">
              {schedule.covers_today
                ? schedule.today
                  ? `今天 ${schedule.today.total} 部電梯預定保養（${slotSummary(schedule.today)}）：${stationSummary(schedule.today)}。`
                  : "今天沒有排定保養。"
                : `官方排程只涵蓋到 ${schedule.range ? dayLabel(schedule.range.to) : "更早"}，要等官方上傳新月份，才知道今天有沒有保養。`}
            </p>
            {schedule.upcoming.length > 0 && (
              <>
                <p className="mt-3 font-medium">接下來 7 天</p>
                <DayList days={schedule.upcoming} />
              </>
            )}
            {schedule.recent.length > 0 && (
              <details className="mt-2">
                <summary className="min-h-11 cursor-pointer py-2 font-medium">過去 7 天（{schedule.recent.length} 天有保養）</summary>
                <DayList days={schedule.recent} />
              </details>
            )}
            {schedule.cancelled > 0 && (
              <p className="mt-2 text-sm">最近 14 天，官方取消或改期了 {schedule.cancelled} 筆保養排程。</p>
            )}
            <p className="mt-2 text-sm text-ink-soft">
              來源是臺北捷運預排保養時程，不含臨時故障；白天保養的出入口電梯當天會標示「維修中」，確切時段官方沒有公布。
              {schedule.range && `目前排程範圍 ${dayLabel(schedule.range.from)}到 ${dayLabel(schedule.range.to)}。`}
            </p>
          </>
        )}
        {data.construction === true && (
          <p className="mt-2 text-sm font-semibold text-amber-900">捷運官網目前另有電梯施工公告，本站無法自動對應到個別電梯，出發前請查看官網。</p>
        )}
      </section>
      </div>
    </section>
  );
}
