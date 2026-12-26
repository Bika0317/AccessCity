// 官方設施狀態公告（ETL 產生的 notices.json）：依瀏覽器當下的「臺北日期」算出今天的狀態，
// 所以凌晨換日不用等下一次同步。
//
// 目前的來源：
// - 臺北捷運車站電梯維修預排時程表：最近 2 個月的預定保養，不含臨時故障，官方沒有公布確切時段。
//   今天排「日保」的出入口電梯 → 維修中（保養期間無法使用）；排「夜保」→ 狀態不變，只加說明。
//   月台、轉乘通道等站內電梯沒有個別點位，只在車站資訊卡列出，不改車站狀態。
// - 臺北捷運官網電梯施工公告：有公告時在捷運設施上提醒，無法自動對應到個別電梯。
// 臨時故障沒有公開資料，所以這裡不會產生「異常」；沒有公告的時候維持「狀態未知」，不會變成「正常」。
// 只用型別匯入，Node 可以直接跑這個檔的測試（node --test）。
import type { FacilityDetail, OfficialInfo, OfficialNotice } from "./types";

export const SCHEDULE_SOURCE_KEY = "taipei_mrt_elevator_maintenance";
export const CONSTRUCTION_SOURCE_KEY = "metro_taipei_elevator_construction";
const MRT_EXIT_SOURCE_KEY = "taipei_mrt_exit_accessible";
const RECENT_DAYS = 30;
const LIST_LIMIT = 5;

export interface ScheduleItem {
  id: string;
  date: string;
  slot: "day" | "night" | null;
  slot_label: string | null;
  cycle: string | null;
  line?: string | null;
  station_code?: string;
  station_name: string;
  location: string;
  elevator_no: string;
  station_key: string | null;
  elevator_key: string | null;
  match_basis: string;
}

/** notices.json：ETL 輸出，commit 在 repo 裡；還沒同步過時不存在 */
export interface NoticesFile {
  sources: { key: string; name: string; dataset_url: string; note?: string | null }[];
  construction?: { has_notice?: boolean } | null;
  schedule?: { items: ScheduleItem[] } | null;
}

type SyncTimes = { sources: Record<string, { last_success_at: string | null }> } | null;

const TPE_DATE = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });

/** 臺北當地日期 YYYY-MM-DD（不受使用者電腦時區影響；用 formatToParts 自己組，不依賴某個語系的日期格式） */
export function taipeiDate(now: Date): string {
  const part = (type: string) => TPE_DATE.formatToParts(now).find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 「2026-12-27」→「12/27」 */
export function shortDate(day: string): string {
  const [, m, d] = day.split("-");
  return `${Number(m)}/${Number(d)}`;
}

export function slotText(n: Pick<OfficialNotice, "slot" | "slot_label">): string {
  return n.slot === "day" ? "日間保養" : n.slot === "night" ? "夜間保養" : `保養（時段：${n.slot_label ?? "未提供"}）`;
}

/** 「出口1電梯（3 號）」；車站層級加上線別，轉乘站兩條線的電梯才分得開 */
export function elevatorText(n: Pick<OfficialNotice, "location" | "elevator_no" | "line" | "level">): string {
  const line = n.level === "station" && n.line ? `${n.line} ` : "";
  return `${line}${n.location}電梯（${n.elevator_no} 號）`;
}

function view(item: ScheduleItem, level: OfficialNotice["level"]): OfficialNotice {
  const { id, date, slot, slot_label, cycle, station_name, location, elevator_no, match_basis } = item;
  const line = item.line ?? null;
  const station_code = item.station_code ?? "";
  return { id, date, slot, slot_label, cycle, line, station_code, station_name, location, elevator_no, level, match_basis };
}

function keyOf(f: Pick<FacilityDetail, "source_key" | "source_record_id">): string {
  return `${f.source_key}:${f.source_record_id}`;
}

function isMrt(f: FacilityDetail): boolean {
  return f.type === "mrt_station" || f.source_key === MRT_EXIT_SOURCE_KEY;
}

function byDate(a: OfficialNotice, b: OfficialNotice) {
  return a.date.localeCompare(b.date) || a.location.localeCompare(b.location) || a.elevator_no.localeCompare(b.elevator_no);
}

/** 同一部電梯同一天排了兩次（同出口兩部電梯對到同一個點位）只列一次 */
function dedupe(list: OfficialNotice[]): OfficialNotice[] {
  const seen = new Set<string>();
  return list.filter((n) => {
    const k = `${n.date}|${n.slot}|${n.level === "station" ? `${n.station_code}|${n.location}|${n.elevator_no}` : ""}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function elevatorNote(today: OfficialNotice[], covers: boolean, day: string): string {
  const d = today.find((n) => n.slot === "day");
  if (d)
    return `官方預排今天（${shortDate(day)}）日間保養${d.cycle ? `（${d.cycle}）` : ""}，保養期間無法使用；確切時段官方沒有公布，以車站現場告示為準。`;
  const n = today.find((x) => x.slot === "night");
  if (n) return `官方預排今天（${shortDate(day)}）夜間保養，晚間可能暫停使用；其他時段的狀態仍未知，請以現場為準。`;
  if (today.length) return `官方預排今天（${shortDate(day)}）保養，但時段代碼無法判讀；狀態仍未知，請以現場為準。`;
  if (!covers) return "官方保養時程沒有涵蓋今天，狀態仍未知，請以現場為準。";
  return "官方預排保養時程中今天沒有這部電梯；臨時故障不在公告內，請以現場為準。";
}

function stationNote(today: OfficialNotice[], covers: boolean): string {
  if (today.length) {
    const day = today.filter((n) => n.slot === "day").length;
    const list = today.map((n) => `${elevatorText(n)}${slotText(n)}`).join("、");
    return `今天站內有 ${today.length} 部電梯預定保養${day ? `（${day} 部在白天）` : ""}：${list}。保養期間該電梯無法使用，站內其他電梯狀態未知，請以現場為準。`;
  }
  if (!covers) return "官方保養時程沒有涵蓋今天，站內電梯狀態仍未知。";
  return "官方預排保養時程中，今天站內沒有電梯排定保養；臨時故障不在公告內，請以現場為準。";
}

const CONSTRUCTION_NOTE = "捷運官網目前另有電梯施工公告，本站無法自動對應到個別電梯，出發前請查看官網。";

/**
 * 把官方公告套到設施上，回傳新的設施清單（不改原物件）。
 * 只有「今天、日間保養、對到這一部出入口電梯」會把狀態改成維修中；其他情況狀態維持原樣、只補說明。
 * status_label 由呼叫端（buildIndex）依新的 status 重新對照，避免兩邊各寫一份標籤。
 */
export function applyNotices(index: FacilityDetail[], file: NoticesFile | null, sync: SyncTimes, now: Date): FacilityDetail[] {
  if (!file) return index;
  const items = file.schedule?.items ?? [];
  const source = file.sources.find((s) => s.key === SCHEDULE_SOURCE_KEY);
  const csource = file.sources.find((s) => s.key === CONSTRUCTION_SOURCE_KEY);
  const construction =
    file.construction?.has_notice && csource
      ? { name: csource.name, url: csource.dataset_url, checked_at: sync?.sources[CONSTRUCTION_SOURCE_KEY]?.last_success_at ?? null }
      : null;
  if (!items.length && !construction) return index;

  const today = taipeiDate(now);
  const recentFrom = addDays(today, -RECENT_DAYS);
  const dates = items.map((i) => i.date).sort();
  // 官方排程是「最近 2 個月」：今天落在排程月份範圍內才能說「今天沒有排定」
  const covers = !!dates.length && today >= `${dates[0].slice(0, 7)}-01` && today <= dates[dates.length - 1];
  const checkedAt = sync?.sources[SCHEDULE_SOURCE_KEY]?.last_success_at ?? null;

  const byElevator = new Map<string, OfficialNotice[]>();
  const byStation = new Map<string, OfficialNotice[]>();
  for (const it of items) {
    if (it.elevator_key) (byElevator.get(it.elevator_key) ?? byElevator.set(it.elevator_key, []).get(it.elevator_key)!).push(view(it, "elevator"));
    if (it.station_key) (byStation.get(it.station_key) ?? byStation.set(it.station_key, []).get(it.station_key)!).push(view(it, "station"));
  }

  return index.map((f) => {
    const k = keyOf(f);
    const asElevator = byElevator.get(k);
    const asStation = asElevator ? undefined : byStation.get(k);
    const list = dedupe([...(asElevator ?? asStation ?? [])].sort(byDate));
    const showConstruction = construction && isMrt(f) ? construction : null;
    if (!list.length && !showConstruction) return f;

    const todays = list.filter((n) => n.date === today);
    const official: OfficialInfo = {
      source_name: source?.name ?? "臺北捷運車站電梯維修預排時程表",
      source_url: source?.dataset_url ?? "",
      source_note: source?.note ?? null,
      checked_at: list.length ? checkedAt : null,
      covers_today: list.length > 0 && covers,
      today: todays,
      upcoming: list.filter((n) => n.date > today).slice(0, LIST_LIMIT),
      recent: list.filter((n) => n.date < today && n.date >= recentFrom).reverse().slice(0, LIST_LIMIT),
      construction: showConstruction,
    };

    let { status, status_note, status_checked_at } = f;
    if (asElevator) {
      status_note = elevatorNote(todays, covers, today);
      if (todays.some((n) => n.slot === "day")) {
        status = "maintenance";
        status_checked_at = checkedAt;
      }
    } else if (asStation) {
      status_note = stationNote(todays, covers);
    }
    if (showConstruction) status_note = [status_note, CONSTRUCTION_NOTE].filter(Boolean).join("");
    return { ...f, status, status_note, status_checked_at, official };
  });
}
