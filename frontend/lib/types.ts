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
