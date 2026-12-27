// 資料來源是網站內的靜態 JSON（GitHub Actions 每小時更新），沒有後端伺服器。
// 對外函式維持原本的樣子，畫面元件不用改。
import { recommendAlternatives, type AlternativesOptions } from "./alternatives";
import { buildDashboard, type HistoryFile } from "./dashboard";
import { buildIndex, detail, geojson, nearby, overview, type Dataset, type Index, type SyncStatus } from "./data";
import { taipeiDate, type NoticesFile } from "./notices";
import type { FacilityDetail, FacilityType, LatLng } from "./types";

const BASE = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/data`;

export class ApiError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

async function getJson<T>(name: string): Promise<T> {
  let res: Response;
  try {
    // no-cache：每次都向伺服器確認有沒有新版，拿到的才會是最近一次同步的資料
    res = await fetch(`${BASE}/${name}`, { cache: "no-cache" });
  } catch {
    throw new ApiError("無法取得設施資料，請檢查網路後再試。");
  }
  if (!res.ok) throw new ApiError(`設施資料讀取失敗（${res.status}）`, res.status);
  return res.json() as Promise<T>;
}

/** 一次下載的資料：查詢用的設施清單，加上首頁資料概況要用的原始檔 */
interface Bundle {
  index: Index;
  sources: Dataset["sources"];
  sync: SyncStatus | null;
  notices: NoticesFile | null;
}

let bundlePromise: Promise<Bundle> | null = null;
let bundleDay = "";

function loadBundle(): Promise<Bundle> {
  // 官方保養排程依「今天」決定狀態：頁面開著跨過臺北午夜時重新載入一次
  const today = taipeiDate(new Date());
  if (bundleDay !== today) bundlePromise = null;
  bundleDay = today;
  bundlePromise ??= Promise.all([
    getJson<Dataset>("facilities.json"),
    getJson<SyncStatus>("status.json").catch(() => null), // 只少了同步時間，不影響查詢
    getJson<NoticesFile>("notices.json").catch(() => null), // 官方公告（捷運電梯保養）；沒有就全部維持原狀態
  ]).then(([ds, sync, notices]) => ({ index: buildIndex(ds, sync, notices, new Date()), sources: ds.sources, sync, notices }));
  bundlePromise.catch(() => (bundlePromise = null)); // 失敗時允許「重試」重新下載
  return bundlePromise;
}

function loadIndex(): Promise<Index> {
  return loadBundle().then((b) => b.index);
}

async function query<T>(fn: (index: Index) => T, signal?: AbortSignal): Promise<T> {
  const index = await loadIndex();
  signal?.throwIfAborted();
  return fn(index);
}

export function fetchOverview(signal?: AbortSignal) {
  return query(overview, signal);
}

export function fetchNearby(
  center: LatLng,
  radiusM: number,
  types: FacilityType[],
  signal?: AbortSignal,
  tierOf?: (f: FacilityDetail) => number,
) {
  return query((index) => nearby(index, center, radiusM, types, 100, tierOf), signal);
}

/** 整份設施資料（AI 出行助理的工具在瀏覽器裡查這份） */
export function fetchIndex(signal?: AbortSignal) {
  return query((index) => index, signal);
}

export function fetchGeojson(types: FacilityType[], signal?: AbortSignal) {
  return query((index) => geojson(index, types), signal);
}

export async function fetchFacility(id: number, from: LatLng | null, signal?: AbortSignal) {
  const f = await query((index) => detail(index, id, from), signal);
  if (!f) throw new ApiError("找不到這個設施，資料可能剛更新過，請重新整理。", 404);
  return f;
}

/** 原設施不能用時，附近的替代設施（依需求、狀態、距離、資料品質排序） */
export function fetchAlternatives(origin: FacilityDetail, opts: AlternativesOptions, signal?: AbortSignal) {
  return query((index) => recommendAlternatives(index, origin, opts), signal);
}

let historyPromise: Promise<HistoryFile | null> | null = null;

/** 首頁資料概況：各類數量、狀態統計、最近異常或維修、各來源更新時間 */
export async function fetchDashboard(signal?: AbortSignal) {
  // 狀態歷史只用來算「取消或改期」，讀不到就略過
  historyPromise ??= getJson<HistoryFile>("status_history.json").catch(() => null);
  const [b, history] = await Promise.all([loadBundle(), historyPromise]);
  signal?.throwIfAborted();
  return buildDashboard(b.index, b.sources, b.notices, history, b.sync, new Date());
}
