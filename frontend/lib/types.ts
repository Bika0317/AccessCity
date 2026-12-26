export type FacilityType =
  | "public_toilet"
  | "accessible_toilet"
  | "drinking_fountain"
  | "mrt_station"
  | "accessible_elevator"
  | "accessible_parking"
  | "family_toilet"
  | "accessible_ramp"
  | "park_entrance"
  | "market_accessible"
  | "aed"
  | "water_refill";

export type FacilityStatus = "normal" | "abnormal" | "maintenance" | "suspended" | "unknown";

export interface FacilitySummary {
  id: number;
  type: FacilityType;
  type_label: string;
  name: string;
  address: string | null;
  district: string | null;
  lat: number;
  lng: number;
  status: FacilityStatus;
  status_label: string;
  distance_m: number | null;
  is_test_data: boolean;
}

export interface SourceBrief {
  id: number;
  key: string;
  name: string;
  publisher: string;
  dataset_url: string;
  license: string;
  is_test_data: boolean;
  last_success_at: string | null;
  update_frequency?: string | null; // 官方標示的更新頻率，例如「不定期更新」
  dataset_updated_at?: string | null; // 官方資料集最後更新日期；目前的來源都沒有提供
}

/** 一筆官方公告（目前只有捷運電梯預排保養），已對應到這個設施 */
export interface OfficialNotice {
  id: string;
  date: string; // YYYY-MM-DD（臺北日期）
  slot: "day" | "night" | null; // 日保／夜保；官方沒有公布確切時段
  slot_label: string | null;
  cycle: string | null; // 月檢、年檢
  line: string | null;
  station_code: string;
  station_name: string;
  location: string; // 出口1、月台、轉乘通道…
  elevator_no: string;
  level: "elevator" | "station"; // 對到這一部電梯，或只對到車站（站內電梯沒有個別點位）
  match_basis: string;
}

/** 設施的官方公告資訊；沒有任何公告對到的設施為 null */
export interface OfficialInfo {
  source_name: string;
  source_url: string;
  source_note: string | null;
  checked_at: string | null; // 本站最後成功同步官方公告的時間
  covers_today: boolean; // 官方排程的日期範圍有沒有涵蓋今天
  today: OfficialNotice[];
  upcoming: OfficialNotice[]; // 之後的排程（最多 5 筆）
  recent: OfficialNotice[]; // 最近 30 天內已過的排程（最多 5 筆，新的在前）
  construction: { name: string; url: string; checked_at: string | null } | null; // 官網另有電梯施工公告（無法自動對應到個別電梯）
}

export interface FacilityDetail extends FacilitySummary {
  opening_hours: string | null;
  managing_unit: string | null;
  phone: string | null;
  accessibility: Record<string, boolean | null>;
  extra: Record<string, unknown>;
  status_note: string | null;
  status_checked_at: string | null;
  is_active: boolean;
  last_seen_at: string;
  source: SourceBrief;
  source_key?: string;
  source_record_id?: string;
  official?: OfficialInfo | null;
}

export interface NearbyResult {
  center: { lat: number; lng: number };
  radius_m: number;
  count: number;
  items: FacilityDetail[];
}

export interface CountItem {
  key: string;
  label: string;
  count: number;
}

export interface Overview {
  total_active: number;
  by_type: CountItem[];
  by_status: CountItem[];
  has_test_data: boolean;
  last_data_update: string | null;
}

export interface LatLng {
  lat: number;
  lng: number;
}
