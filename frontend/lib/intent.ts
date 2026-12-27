// 把「今天想找什麼」的一句話轉成設施類型。
// 有設定 Groq 中繼站（NEXT_PUBLIC_AI_ENDPOINT）就問 Groq；沒設定或失敗就用關鍵字比對，網站照樣能用。
// Groq 只負責挑類型與回一句話，設施與距離一律用本站資料計算，不讓模型編造地點。
import type { FacilityType } from "./types";

export interface Intent {
  types: FacilityType[];
  reply: string;
  by: "groq" | "keyword";
}

const KEYWORDS: [FacilityType, string[]][] = [
  ["drinking_fountain", ["飲水", "喝水", "水機", "口渴", "裝水"]],
  ["water_refill", ["補水", "裝水", "水壺", "口渴"]],
  ["accessible_toilet", ["無障礙廁所", "輪椅廁所", "無障礙洗手間"]],
  ["public_toilet", ["廁所", "洗手間", "尿尿", "上廁所", "化妝室"]],
  ["family_toilet", ["親子", "尿布", "嬰兒", "小孩", "寶寶", "哺乳", "推車"]],
  ["accessible_ramp", ["坡道", "斜坡", "輪椅", "人行道"]],
  ["accessible_elevator", ["電梯", "升降", "輪椅", "推車"]],
  ["mrt_station", ["捷運", "車站", "地鐵"]],
  ["accessible_parking", ["停車", "身障車位", "車位"]],
  ["park_entrance", ["公園", "散步"]],
  ["market_accessible", ["市場", "買菜"]],
  ["aed", ["aed", "心臟", "急救", "昏倒", "去顫", "電擊"]],
];

export function matchTypes(text: string, available: FacilityType[]): FacilityType[] {
  const t = text.toLowerCase();
  const ok = new Set(available);
  return KEYWORDS.filter(([type, words]) => ok.has(type) && words.some((w) => t.includes(w))).map(([type]) => type);
}

const ENDPOINT = process.env.NEXT_PUBLIC_AI_ENDPOINT ?? "";

export async function understand(
  text: string,
  available: FacilityType[],
  labels: Record<string, string>,
): Promise<Intent> {
  if (ENDPOINT) {
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text.slice(0, 300) }),
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const body = (await res.json()) as { types?: unknown; reply?: unknown };
        const ok = new Set(available);
        // 模型回傳的類型不可信任：只留本站真的有的
        const types = (Array.isArray(body.types) ? body.types : []).filter((x): x is FacilityType => ok.has(x));
        if (types.length) return { types, reply: typeof body.reply === "string" ? body.reply.slice(0, 200) : "", by: "groq" };
      }
    } catch {
      /* 網路或模型失敗：改用關鍵字 */
    }
  }
  const types = matchTypes(text, available);
  return {
    types,
    reply: types.length
      ? `幫你找附近的${types.map((t) => labels[t] ?? t).join("、")}。`
      : "沒看懂想找哪一類設施，可以直接點下面的類型。",
    by: "keyword",
  };
}

export const AI_ENABLED = Boolean(ENDPOINT);
export const AI_ENDPOINT = ENDPOINT;

export interface Pick {
  id: number;
  reason: string;
}

export interface Candidate {
  id: number;
  name: string;
  type_label: string;
  distance_m: number | null;
  status_label: string;
  district: string | null;
  fit?: string; // 個人化模式的判定：符合／資料不足／不符合
  fit_note?: string; // 判定依據，例如「不符合：無障礙廁座 0 間」
}

/** 從本站算好的附近設施（最多 10 個）請 Groq 挑推薦；mode 是使用者選的需求模式。沒設定或失敗回空陣列 */
export async function recommend(
  question: string,
  candidates: Candidate[],
  signal?: AbortSignal,
  mode?: { key: string; label: string },
): Promise<Pick[]> {
  if (!ENDPOINT || candidates.length === 0) return [];
  // 只送模型需要的欄位
  const list = candidates.slice(0, 10).map(({ id, name, type_label, distance_m, status_label, district, fit, fit_note }) => ({
    id, name, type_label, distance_m, status_label, district, fit, fit_note,
  }));
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: question.slice(0, 300), candidates: list, mode: mode?.key }),
      signal: signal ?? AbortSignal.timeout(20000),
    });
    if (!res.ok) return [];
    const body = (await res.json()) as { picks?: Pick[] };
    const ids = new Set(candidates.map((c) => c.id));
    return (body.picks ?? []).filter((p) => ids.has(p.id));
  } catch {
    return [];
  }
}

export interface WheelchairRoute {
  wheelchair: boolean; // false：輪椅路線資料不足，改給一般步行路線
  avoided: number; // 為了繞開施工而避開的施工處數，0 代表沒有繞
  detour_m: number; // 繞開施工多走的距離
  skipped_detour_m: number | null; // 繞開要多走太多而沒繞時，會多走的距離
  geometry: GeoJSON.LineString;
  distance_m: number;
  duration_s: number;
  steps: { instruction: string; distance_m: number }[];
}

const ROUTE_ERRORS: Record<string, string> = {
  "no route": "找不到可以讓輪椅通行的路線，附近可能缺少無障礙路段資料。",
  "too far": "距離超過 10 公里，請先移動搜尋中心或改用大眾運輸。",
};

/** 輪椅路線；失敗時丟出可以直接顯示的中文訊息 */
export async function wheelchairRoute(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<WheelchairRoute> {
  let res: Response;
  try {
    res = await fetch(ENDPOINT.replace(/\/ask$/, "/route"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from, to }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new Error("目前無法規劃路線，請檢查網路後再試。");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(ROUTE_ERRORS[body.error] ?? "目前無法規劃路線，請稍後再試。");
  return body as WheelchairRoute;
}

export interface Walk {
  distance_m: number;
  duration_s: number;
}

/** 依實際步行道路算時間（最多 25 筆）；沒設定或失敗回空物件，畫面改用估算 */
export async function walkTimes(
  from: { lat: number; lng: number },
  items: { id: number; lat: number; lng: number }[],
  signal?: AbortSignal,
): Promise<Record<number, Walk>> {
  const list = items.slice(0, 25);
  if (!ENDPOINT || list.length === 0) return {};
  try {
    const res = await fetch(ENDPOINT.replace(/\/ask$/, "/walk"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: list.map(({ lat, lng }) => ({ lat, lng })) }),
      signal: signal ?? AbortSignal.timeout(20000),
    });
    if (!res.ok) return {};
    const body = (await res.json()) as { items?: (Walk | null)[] };
    const out: Record<number, Walk> = {};
    list.forEach((f, i) => {
      const w = body.items?.[i];
      if (w) out[f.id] = w;
    });
    return out;
  } catch {
    return {};
  }
}
