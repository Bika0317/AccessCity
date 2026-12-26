import type { FacilityStatus, FacilityType } from "./types";

export const TYPE_ORDER: FacilityType[] = [
  "accessible_toilet",
  "public_toilet",
  "mrt_station",
  "accessible_elevator",
  "drinking_fountain",
  "accessible_parking",
  "accessible_ramp",
  "park_entrance",
  "market_accessible",
  "family_toilet",
  "water_refill",
  "aed",
];

// 色彩只是輔助，畫面上一定同時有文字標籤（不只靠顏色辨識）
// 色相彼此分開；地圖上另有單字標籤，不只靠顏色
export const TYPE_COLORS: Record<FacilityType, string> = {
  accessible_toilet: "#1d4ed8",
  public_toilet: "#0f766e",
  mrt_station: "#7c3aed",
  accessible_elevator: "#a16207",
  drinking_fountain: "#be185d",
  accessible_parking: "#15803d",
  family_toilet: "#c2410c",
  accessible_ramp: "#57534e",
  park_entrance: "#4d7c0f",
  market_accessible: "#4338ca",
  aed: "#b91c1c",
  water_refill: "#0e7490",
};

export const TYPE_SHORT: Record<FacilityType, string> = {
  accessible_toilet: "無",
  public_toilet: "廁",
  mrt_station: "捷",
  accessible_elevator: "梯",
  drinking_fountain: "水",
  accessible_parking: "停",
  family_toilet: "親",
  accessible_ramp: "坡",
  park_entrance: "園",
  market_accessible: "市",
  aed: "心",
  water_refill: "補",
};

export const STATUS_STYLE: Record<FacilityStatus, string> = {
  normal: "bg-green-100 text-green-900 border-green-700",
  abnormal: "bg-red-100 text-red-900 border-red-700",
  maintenance: "bg-amber-100 text-amber-900 border-amber-700",
  suspended: "bg-zinc-200 text-zinc-900 border-zinc-700",
  unknown: "bg-slate-100 text-slate-800 border-slate-500",
};

// 個人化模式的符合程度；標籤文字本身就寫出「符合／資料不足／不符合」，不只靠顏色
export const FIT_STYLE: Record<"match" | "unknown" | "mismatch" | "none", string> = {
  match: "bg-green-50 text-green-900 border-green-700",
  unknown: "bg-white text-slate-800 border-slate-500 border-dashed",
  mismatch: "bg-red-50 text-red-900 border-red-700",
  none: "",
};

// 資料可信度；標籤文字寫出「高／中／低」與分數，不只靠顏色
export const QUALITY_STYLE: Record<"high" | "medium" | "low", string> = {
  high: "bg-green-50 text-green-900 border-green-700",
  medium: "bg-white text-slate-800 border-slate-500",
  low: "bg-amber-50 text-amber-900 border-amber-700",
};

export function formatDistance(m: number | null): string {
  if (m === null) return "";
  if (m < 1000) return `直線 ${Math.round(m)} 公尺`;
  return `直線 ${(m / 1000).toFixed(1)} 公里`;
}

/** 有實際步行道路時間就用它；沒有時（路線服務未設定或失敗）才用直線距離估算，並標「估」 */
export function walkText(m: number | null, walk?: { duration_s: number }): string {
  if (walk) {
    const min = Math.max(1, Math.round(walk.duration_s / 60));
    return min > 60 ? "步行超過 1 小時" : `步行 ${min} 分鐘`;
  }
  if (m === null) return "";
  // 直線 ×1.3 當路程、每分鐘 67 公尺（時速 4 公里）
  const min = Math.max(1, Math.round((m * 1.3) / 67));
  return min > 60 ? "步行超過 1 小時（估）" : `步行約 ${min} 分鐘（估）`;
}

export function transitUrl(from: { lat: number; lng: number }, to: { lat: number; lng: number }): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${to.lat},${to.lng}&travelmode=transit`;
}

export function formatRadius(r: number): string {
  return r < 1000 ? `${r} 公尺` : `${r / 1000} 公里`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return "未提供";
  return new Date(iso).toLocaleString("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export const ACCESSIBILITY_LABELS: Record<string, string> = {
  elevator: "電梯",
  wheelchair_ramp_or_elevator_exit: "無障礙出入口（電梯或坡道）",
  accessible_ticket_gate: "無障礙閘門",
  accessible_toilet: "無障礙廁所",
  anti_slip_strips: "防滑條",
  tactile_paving: "導盲磚",
  priority_seats_visually_impaired: "視障者優先座位",
  audio_announcement: "列車到站廣播",
  stair_handrail: "無障礙樓梯扶手",
};

export const EXTRA_LABELS: Record<string, string> = {
  placement: "設置地點",
  unit_count: "飲水台數",
  line: "路線",
  station_code: "車站代碼",
  station_form: "車站型式",
  elevator_exits: "電梯／坡道出口",
  accessible_ticket_gate: "無障礙閘門位置",
  accessible_toilet_location: "無障礙廁所位置",
  wheelchair_spaces: "輪椅停靠車廂",
  doors_open_side: "開門方向",
  tactile_guide_paths: "導盲磚路線",
  sign_language_service: "1999 手語服務",
  toilet_category: "公廁類別",
  seat_count: "廁座數",
  accessible_seats: "無障礙廁座數",
  family_seats: "親子廁座數",
  other_facilities: "其他設施",
  care_bed: "照護床位置",
  slop_sink: "污物盆位置",
  toilet_grade: "公廁等級",
  diaper_tables: "尿布臺",
  child_seats: "兒童座椅",
  award: "親子友善評鑑獲獎",
  exit_number: "出入口",
  disabled_car_spaces: "身障汽車格",
  disabled_motorcycle_spaces: "身障機車格",
  venue_category: "場所分類",
  venue_type: "場所類型",
  aed_placement: "AED 放置地點",
  aed_description: "AED 地點描述",
  sidewalk_width: "人行道寬度",
  slope: "坡度",
  facilities: "無障礙設施",
  note: "備註",
  intro: "店家簡介",
};

export function triState(v: boolean | null | undefined): string {
  if (v === true) return "有";
  if (v === false) return "無";
  return "資料未提供";
}
