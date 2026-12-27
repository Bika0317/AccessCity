// 靜態資料的查詢邏輯（原本由後端 API 計算）：讀 ETL 產生的 JSON，在瀏覽器裡算距離與篩選。
// 只用型別匯入，Node 可以直接跑這個檔的測試（node --test）。
import { tactileFromText } from "./modes.ts"; // 帶副檔名：node --test 直接執行這個檔
import { applyNotices, type NoticesFile } from "./notices.ts";
import type {
  FacilityDetail,
  FacilityStatus,
  FacilityType,
  LatLng,
  NearbyResult,
  Overview,
  SourceBrief,
} from "./types";

export const TYPE_LABELS: Record<FacilityType, string> = {
  public_toilet: "公共廁所",
  accessible_toilet: "無障礙廁所",
  drinking_fountain: "公共飲水機",
  mrt_station: "捷運車站無障礙設施",
  accessible_elevator: "無障礙電梯",
  accessible_parking: "無障礙停車場",
  family_toilet: "親子廁所",
  accessible_ramp: "無障礙坡道",
  park_entrance: "公園無障礙出入口",
  market_accessible: "市場無障礙設施",
  aed: "AED 心臟去顫器",
  water_refill: "友善補水店家",
};

export const STATUS_LABELS: Record<FacilityStatus, string> = {
  normal: "正常",
  abnormal: "異常",
  maintenance: "維修中",
  suspended: "暫停使用",
  unknown: "狀態未知",
};

/** facilities.json：ETL 輸出，commit 在 repo 裡 */
export interface Dataset {
  sources: {
    key: string;
    name: string;
    publisher: string;
    dataset_url: string;
    license: string;
    is_test_data: boolean;
    update_frequency?: string | null;
    dataset_updated_at?: string | null;
  }[];
  facilities: {
    source_key: string;
    source_record_id?: string;
    type: FacilityType;
    name: string;
    address?: string | null;
    district?: string | null;
    lat: number;
    lng: number;
    opening_hours?: string | null;
    managing_unit?: string | null;
    phone?: string | null;
    accessibility?: Record<string, boolean | null>;
    extra?: Record<string, unknown>;
    status?: FacilityStatus;
    status_note?: string | null;
  }[];
}

/** status.json：每次同步的結果；本機沒跑過同步時可能不存在 */
export interface SyncStatus {
  sources: Record<
    string,
    {
      last_success_at: string | null;
      last_attempt_at?: string | null;
      status?: "success" | "failed" | string; // 最近一次同步的結果
      error?: string | null; // 失敗原因摘要（完整內容在 Actions 日誌）
    }
  >;
}

export type Index = FacilityDetail[];

const FACILITY_DEFAULTS = {
  address: null,
  district: null,
  opening_hours: null,
  managing_unit: null,
  phone: null,
  accessibility: {},
  extra: {},
  status: "unknown",
  status_note: null,
} satisfies Partial<Dataset["facilities"][number]>;

/**
 * notices：官方狀態公告（捷運電梯預排保養），依 now 的臺北日期決定今天的狀態；沒有就維持原狀態。
 */
export function buildIndex(ds: Dataset, st: SyncStatus | null, notices: NoticesFile | null = null, now: Date = new Date()): Index {
  const sources = new Map<string, SourceBrief>(
    ds.sources.map((s, i) => [
      s.key,
      {
        id: i + 1,
        key: s.key,
        name: s.name,
        publisher: s.publisher,
        dataset_url: s.dataset_url,
        license: s.license,
        is_test_data: s.is_test_data,
        last_success_at: st?.sources[s.key]?.last_success_at ?? null,
        update_frequency: s.update_frequency ?? null,
        dataset_updated_at: s.dataset_updated_at ?? null,
      },
    ]),
  );
  const base: Index = ds.facilities.flatMap((raw, i) => {
    // ETL 不寫出空值以縮小檔案，這裡補回
    const f = { ...FACILITY_DEFAULTS, ...raw };
    // 舊版 ETL 把「出口電梯--大廳無障礙閘門--月臺」這種導盲磚路線文字誤判為「無」（「無障礙」含「無」字）。
    // ETL 已修正；同步出新資料前，依原始文字更正，避免資訊卡寫「導盲磚：無」。
    if (f.type === "mrt_station") {
      const fixed = tactileFromText((f.extra as Record<string, unknown> | undefined)?.tactile_guide_paths);
      const access: Record<string, boolean | null> = f.accessibility ?? {};
      if (fixed !== null && access.tactile_paving !== fixed) f.accessibility = { ...access, tactile_paving: fixed };
    }
    const source = sources.get(f.source_key);
    if (!source) return []; // 來源已被移除的孤兒資料不顯示
    return [
      {
        ...f,
        id: i + 1,
        type_label: TYPE_LABELS[f.type],
        status_label: STATUS_LABELS[f.status],
        distance_m: null,
        is_test_data: source.is_test_data,
        status_checked_at: null,
        is_active: true,
        last_seen_at: source.last_success_at ?? "",
        source,
      },
    ];
  });
  return applyNotices(base, notices, st, now).map((f) =>
    f.status_label === STATUS_LABELS[f.status] ? f : { ...f, status_label: STATUS_LABELS[f.status] },
  );
}

const EARTH_RADIUS_M = 6371008.8;

/** 兩點間的球面直線距離（公尺）。shortcut: 球面近似，與 PostGIS 橢球距離差 <0.5%，對「附近幾百公尺」足夠 */
export function distanceM(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function withDistance(f: FacilityDetail, from: LatLng | null): FacilityDetail {
  return { ...f, distance_m: from ? Math.round(distanceM(from, f) * 10) / 10 : null };
}

/**
 * 半徑內的設施。tierOf（個人化模式）回傳排序級別，數字小的在前，同級再依距離；
 * 要在截斷筆數前排序，符合需求但稍遠的設施才不會被擠掉。
 */
export function nearby(
  index: Index,
  center: LatLng,
  radiusM: number,
  types: FacilityType[],
  limit = 100,
  tierOf?: (f: FacilityDetail) => number,
): NearbyResult {
  const wanted = new Set(types);
  const items = index
    .filter((f) => wanted.has(f.type))
    .map((f) => withDistance(f, center))
    .filter((f) => f.distance_m! <= radiusM)
    .map((f) => ({ f, tier: tierOf ? tierOf(f) : 0 }))
    .sort((a, b) => a.tier - b.tier || a.f.distance_m! - b.f.distance_m! || a.f.id - b.f.id)
    .slice(0, limit)
    .map((x) => x.f);
  return { center, radius_m: radiusM, count: items.length, items };
}

export function overview(index: Index): Overview {
  const count = <K extends string>(key: (f: FacilityDetail) => K) => {
    const m = new Map<K, number>();
    index.forEach((f) => m.set(key(f), (m.get(key(f)) ?? 0) + 1));
    return m;
  };
  const byType = count((f) => f.type);
  const byStatus = count((f) => f.status);
  const syncTimes = index.map((f) => f.source.last_success_at).filter((t): t is string => !!t);
  return {
    total_active: index.length,
    by_type: (Object.keys(TYPE_LABELS) as FacilityType[]).map((k) => ({ key: k, label: TYPE_LABELS[k], count: byType.get(k) ?? 0 })),
    by_status: (Object.keys(STATUS_LABELS) as FacilityStatus[]).map((k) => ({ key: k, label: STATUS_LABELS[k], count: byStatus.get(k) ?? 0 })),
    has_test_data: index.some((f) => f.is_test_data),
    last_data_update: syncTimes.length ? syncTimes.reduce((a, b) => (a > b ? a : b)) : null,
  };
}

export function geojson(index: Index, types: FacilityType[]): GeoJSON.FeatureCollection {
  const wanted = new Set(types);
  return {
    type: "FeatureCollection",
    features: index
      .filter((f) => wanted.has(f.type))
      .map((f) => ({
        type: "Feature",
        id: f.id,
        geometry: { type: "Point", coordinates: [f.lng, f.lat] },
        properties: { id: f.id, name: f.name, type: f.type, status: f.status, is_test_data: f.is_test_data },
      })),
  };
}

export function detail(index: Index, id: number, from: LatLng | null): FacilityDetail | null {
  const f = index.find((x) => x.id === id);
  return f ? withDistance(f, from) : null;
}
