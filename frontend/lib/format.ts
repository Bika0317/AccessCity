import type { FacilityStatus, FacilityType } from "./types";

export const TYPE_ORDER: FacilityType[] = [
  "accessible_toilet",
  "public_toilet",
  "mrt_station",
  "accessible_elevator",
  "drinking_fountain",
  "accessible_parking",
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
};

export const TYPE_SHORT: Record<FacilityType, string> = {
  accessible_toilet: "無",
  public_toilet: "廁",
  mrt_station: "捷",
  accessible_elevator: "梯",
  drinking_fountain: "水",
  accessible_parking: "停",
};

export const STATUS_STYLE: Record<FacilityStatus, string> = {
  normal: "bg-green-100 text-green-900 border-green-700",
  abnormal: "bg-red-100 text-red-900 border-red-700",
  maintenance: "bg-amber-100 text-amber-900 border-amber-700",
  suspended: "bg-zinc-200 text-zinc-900 border-zinc-700",
  unknown: "bg-slate-100 text-slate-800 border-slate-500",
};

export function formatDistance(m: number | null): string {
  if (m === null) return "";
  if (m < 1000) return `直線 ${Math.round(m)} 公尺`;
  return `直線 ${(m / 1000).toFixed(1)} 公里`;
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
};

export function triState(v: boolean | null | undefined): string {
  if (v === true) return "有";
  if (v === false) return "無";
  return "資料未提供";
}
