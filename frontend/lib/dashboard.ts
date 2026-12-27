// 首頁「資料概況」：各類設施數量、狀態統計、最近異常或維修、資料更新時間。
// 全部由瀏覽器已經下載的靜態 JSON 算出來，不另外打 API。
// 只用型別匯入以外的本地模組都帶副檔名，Node 可以直接跑這個檔的測試（node --test）。
import { isUnusable } from "./alternatives.ts";
import { STATUS_LABELS, TYPE_LABELS, type Dataset, type SyncStatus } from "./data.ts";
import { CONSTRUCTION_SOURCE_KEY, SCHEDULE_SOURCE_KEY, shortDate, taipeiDate, type NoticesFile, type ScheduleItem } from "./notices.ts";
import type { FacilityDetail, FacilityStatus, FacilityType } from "./types";

/** 網站每小時同步一次；超過這個時間沒成功就提醒「資料可能不是最新」 */
export const STALE_HOURS = 3;
const RECENT_DAYS = 7; // 列出過去幾天的保養
const UPCOMING_DAYS = 7; // 列出未來幾天的保養
const CANCELLED_DAYS = 14; // 官方取消或改期，列出最近幾天內發現的
const UNUSABLE_LIMIT = 8;
const STATION_NAMES_LIMIT = 3;

/** 狀態統計的顯示順序：先列需要注意的，最後才是狀態未知 */
export const STATUS_ORDER: FacilityStatus[] = ["normal", "maintenance", "abnormal", "suspended", "unknown"];

/** status_history.json：ETL 累積的官方排程歷史（含取消或改期）；還沒同步過時不存在 */
export interface HistoryFile {
  items: (ScheduleItem & { state?: "scheduled" | "removed"; removed_at?: string | null; first_seen_at?: string | null })[];
}

export interface StatusCount {
  key: FacilityStatus;
  label: string;
  count: number;
  percent: number; // 0–100，四捨五入到小數 1 位
}

export interface TypeCount {
  key: FacilityType;
  label: string;
  count: number;
  unusable: number; // 官方標示異常、維修中或暫停使用的筆數
}

export interface UnusableItem {
  id: number;
  type: FacilityType;
  type_label: string;
  name: string;
  status: FacilityStatus;
  status_label: string;
  note: string | null;
  lat: number;
  lng: number;
}

export interface ScheduleDay {
  date: string; // YYYY-MM-DD（臺北日期）
  label: string; // 「12/28（一）」
  total: number; // 電梯部數（同一部同一天同時段只算一次）
  day: number; // 日間保養部數
  night: number; // 夜間保養部數
  other: number; // 時段代碼無法判讀
  stations: string[]; // 前幾個車站名稱
  station_count: number;
}

export interface SourceSync {
  key: string;
  name: string;
  group: "facility" | "notice";
  last_success_at: string | null;
  last_attempt_at: string | null;
  ok: boolean | null; // 最近一次同步成功與否；沒有同步紀錄時為 null
  error: string | null;
  stale: boolean; // 超過 STALE_HOURS 沒有成功同步
}

export interface Dashboard {
  today: string; // 臺北日期
  total: number;
  type_count: number; // 有資料的設施類型數
  by_status: StatusCount[];
  known_status: number; // 不是「狀態未知」的筆數
  by_type: TypeCount[]; // 只列有資料的類型，筆數多的在前
  unusable: UnusableItem[]; // 最多 UNUSABLE_LIMIT 筆
  unusable_total: number;
  schedule: {
    available: boolean; // 有官方排程資料
    covers_today: boolean;
    range: { from: string; to: string } | null;
    today: ScheduleDay | null;
    recent: ScheduleDay[]; // 過去 RECENT_DAYS 天，新的在前
    upcoming: ScheduleDay[]; // 未來 UPCOMING_DAYS 天，近的在前
    cancelled: number; // 最近 CANCELLED_DAYS 天內官方取消或改期的排程筆數
  };
  construction: boolean | null; // 捷運官網有沒有電梯施工公告；沒有同步過為 null
  sources: SourceSync[];
  last_data_update: string | null; // 設施資料最近一次成功同步
  failed: number; // 最近一次同步失敗的來源數
  stale: number; // 超過 STALE_HOURS 沒成功同步的來源數
  has_test_data: boolean;
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** 「2026-12-28」→「12/28（一）」 */
export function dayLabel(day: string): string {
  return `${shortDate(day)}（${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]}）`;
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** 一天的保養排程摘要；同一部電梯同一天同時段排兩次（同出口兩部電梯對到同一點位）只算一次 */
function summarizeDay(date: string, items: ScheduleItem[]): ScheduleDay {
  const seen = new Set<string>();
  let day = 0;
  let night = 0;
  let other = 0;
  const stations: string[] = [];
  for (const it of items) {
    const k = `${it.station_code ?? it.station_name}|${it.location}|${it.elevator_no}|${it.slot}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (it.slot === "day") day++;
    else if (it.slot === "night") night++;
    else other++;
    if (!stations.includes(it.station_name)) stations.push(it.station_name);
  }
  return {
    date,
    label: dayLabel(date),
    total: day + night + other,
    day,
    night,
    other,
    stations: stations.slice(0, STATION_NAMES_LIMIT),
    station_count: stations.length,
  };
}

function hoursSince(iso: string | null, now: Date): number {
  if (!iso) return Infinity;
  return (now.getTime() - new Date(iso).getTime()) / 3_600_000;
}

/**
 * 算出首頁資料概況。
 * - index：已套用官方公告的設施清單（buildIndex 的結果），狀態以這裡為準
 * - sources：facilities.json 的來源清單（取名稱）
 * - notices／history／sync：任何一個沒有都照常算，相關區塊顯示「沒有資料」
 */
export function buildDashboard(
  index: FacilityDetail[],
  sources: Dataset["sources"],
  notices: NoticesFile | null,
  history: HistoryFile | null,
  sync: SyncStatus | null,
  now: Date = new Date(),
): Dashboard {
  const today = taipeiDate(now);
  const total = index.length;

  // ---- 狀態統計 ----
  const statusCount = new Map<FacilityStatus, number>();
  index.forEach((f) => statusCount.set(f.status, (statusCount.get(f.status) ?? 0) + 1));
  const by_status = STATUS_ORDER.map((key) => {
    const count = statusCount.get(key) ?? 0;
    return { key, label: STATUS_LABELS[key], count, percent: total ? round1((count / total) * 100) : 0 };
  });

  // ---- 各類設施數量 ----
  const typeCount = new Map<FacilityType, { count: number; unusable: number }>();
  for (const f of index) {
    const t = typeCount.get(f.type) ?? { count: 0, unusable: 0 };
    t.count++;
    if (isUnusable(f)) t.unusable++;
    typeCount.set(f.type, t);
  }
  const by_type = [...typeCount.entries()]
    .map(([key, v]) => ({ key, label: TYPE_LABELS[key], ...v }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-Hant"));

  // ---- 目前官方標示不能用的設施：異常 → 暫停使用 → 維修中 ----
  const severity: Partial<Record<FacilityStatus, number>> = { abnormal: 0, suspended: 1, maintenance: 2 };
  const unusableAll = index
    .filter(isUnusable)
    .sort((a, b) => (severity[a.status] ?? 9) - (severity[b.status] ?? 9) || a.name.localeCompare(b.name, "zh-Hant") || a.id - b.id);
  const unusable = unusableAll.slice(0, UNUSABLE_LIMIT).map((f) => ({
    id: f.id,
    type: f.type,
    type_label: f.type_label,
    name: f.name,
    status: f.status,
    status_label: f.status_label,
    note: f.status_note,
    lat: f.lat,
    lng: f.lng,
  }));

  // ---- 捷運電梯保養排程 ----
  const items = notices?.schedule?.items ?? [];
  const byDate = new Map<string, ScheduleItem[]>();
  for (const it of items) (byDate.get(it.date) ?? byDate.set(it.date, []).get(it.date)!).push(it);
  const dates = [...byDate.keys()].sort();
  const range = dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null;
  // 和設施資訊卡同一個規則：今天落在排程月份範圍內，才能說「今天沒有排定」
  const covers_today = !!range && today >= `${range.from.slice(0, 7)}-01` && today <= range.to;
  const recentFrom = addDays(today, -RECENT_DAYS);
  const upcomingTo = addDays(today, UPCOMING_DAYS);
  const todayItems = byDate.get(today);
  const recent = dates
    .filter((d) => d < today && d >= recentFrom)
    .reverse()
    .map((d) => summarizeDay(d, byDate.get(d)!));
  const upcoming = dates.filter((d) => d > today && d <= upcomingTo).map((d) => summarizeDay(d, byDate.get(d)!));
  const cancelledFrom = now.getTime() - CANCELLED_DAYS * 86_400_000;
  const cancelled = (history?.items ?? []).filter(
    (h) => h.state === "removed" && h.removed_at && new Date(h.removed_at).getTime() >= cancelledFrom,
  ).length;

  // ---- 資料更新時間 ----
  const entry = (key: string) => sync?.sources[key];
  const toSync = (key: string, name: string, group: SourceSync["group"]): SourceSync => {
    const e = entry(key);
    const last_success_at = e?.last_success_at ?? null;
    const ok = e?.status === "success" ? true : e?.status === "failed" ? false : e ? (last_success_at ? true : null) : null;
    return {
      key,
      name,
      group,
      last_success_at,
      last_attempt_at: e?.last_attempt_at ?? null,
      ok,
      error: ok === false ? e?.error ?? "同步失敗（原因未提供）" : null,
      stale: !!sync && hoursSince(last_success_at, now) > STALE_HOURS,
    };
  };
  const syncList: SourceSync[] = [
    ...sources.map((s) => toSync(s.key, s.name, "facility")),
    ...(notices?.sources ?? []).map((s) => toSync(s.key, s.name, "notice")),
  ];
  const facilityTimes = syncList.filter((s) => s.group === "facility").map((s) => s.last_success_at).filter((t): t is string => !!t);
  const constructionKnown = notices?.sources.some((s) => s.key === CONSTRUCTION_SOURCE_KEY) && notices.construction;

  return {
    today,
    total,
    type_count: by_type.length,
    by_status,
    known_status: total - (statusCount.get("unknown") ?? 0),
    by_type,
    unusable,
    unusable_total: unusableAll.length,
    schedule: {
      available: notices?.sources.some((s) => s.key === SCHEDULE_SOURCE_KEY) === true && items.length > 0,
      covers_today,
      range,
      today: todayItems ? summarizeDay(today, todayItems) : null,
      recent,
      upcoming,
      cancelled,
    },
    construction: constructionKnown ? !!notices!.construction!.has_notice : null,
    sources: syncList,
    last_data_update: facilityTimes.length ? facilityTimes.reduce((a, b) => (a > b ? a : b)) : null,
    failed: syncList.filter((s) => s.ok === false).length,
    stale: syncList.filter((s) => s.stale).length,
    has_test_data: index.some((f) => f.is_test_data),
  };
}
