// 資料品質評分：依資料本身算出可解釋的參考分數（0–100），每一項都附評估依據。
// 這是「這筆資料可不可信」，不是「設施能不能用」：品質高不代表設備一定正常，畫面上兩者分開呈現。
// 只用型別匯入，Node 可以直接跑這個檔的測試（node --test）。
import type { FacilityDetail, FacilityType } from "./types";

export type QualityKey = "source" | "freshness" | "completeness" | "official_status" | "checked" | "reports";
export type QualityLevel = "high" | "medium" | "low";

export interface QualityFactor {
  key: QualityKey;
  label: string;
  points: number; // 這一項拿到的分數；市民回報是扣分項，為 0 或負數
  max: number; // 這一項的滿分；扣分項為 0
  evidence: string; // 直接顯示在資訊卡上的評估依據
}

export interface Quality {
  score: number; // 0–100，整數
  level: QualityLevel;
  label: string; // 「高／中／低」
  factors: QualityFactor[];
}

type F = Pick<
  FacilityDetail,
  "type" | "address" | "district" | "opening_hours" | "managing_unit" | "phone" | "accessibility" | "extra" | "status" | "status_checked_at" | "is_test_data" | "source"
> & Partial<Pick<FacilityDetail, "official">>;

export interface QualityContext {
  now?: Date; // 測試用；預設現在時間
  pendingReports?: number; // 尚未確認的市民異常回報數；回報功能上線前一律 0
}

/** 各項滿分：合計 100。市民回報是扣分項（每筆 -5，最多 -15） */
export const QUALITY_MAX: Record<Exclude<QualityKey, "reports">, number> = {
  source: 25,
  freshness: 20,
  completeness: 30,
  official_status: 15,
  checked: 10,
};
const REPORT_PENALTY = 5;
const REPORT_PENALTY_MAX = 15;

export const QUALITY_LEVEL_LABEL: Record<QualityLevel, string> = { high: "高", medium: "中", low: "低" };

/**
 * 80 分以上「高」、50–79「中」、未滿 50「低」。
 * 沒有官方狀態與查核紀錄時最高 75 分：只有欄位齊全、不知道現況的資料不算「高」。
 */
export function qualityLevel(score: number): QualityLevel {
  return score >= 80 ? "high" : score >= 50 ? "medium" : "low";
}

// ---------- 欄位完整度 ----------

type Field =
  | { kind: "top"; key: "address" | "district" | "opening_hours" | "managing_unit" | "phone"; label: string }
  | { kind: "extra"; key: string; label: string }
  | { kind: "acc"; key: string; label: string };

const top = (key: Extract<Field, { kind: "top" }>["key"], label: string): Field => ({ kind: "top", key, label });
const extra = (key: string, label: string): Field => ({ kind: "extra", key, label });
const accf = (key: string, label: string): Field => ({ kind: "acc", key, label });

const CORE: Field[] = [top("address", "地址"), top("district", "行政區"), top("managing_unit", "管理單位"), top("opening_hours", "開放時間")];
const TOILET: Field[] = [extra("seat_count", "廁座數"), extra("accessible_seats", "無障礙廁座數"), extra("family_seats", "親子廁座數")];

/** 每類設施對使用者有用的欄位：核心欄位＋這類設施特有的欄位。缺哪幾項會列在評估依據裡 */
export const EXPECTED_FIELDS: Record<FacilityType, Field[]> = {
  public_toilet: [...CORE, ...TOILET],
  accessible_toilet: [...CORE, ...TOILET],
  family_toilet: [...CORE, extra("diaper_tables", "尿布臺"), extra("child_seats", "兒童座椅")],
  drinking_fountain: [...CORE, top("phone", "電話"), extra("placement", "設置地點")],
  mrt_station: [
    ...CORE,
    extra("elevator_exits", "電梯／坡道出口"),
    extra("accessible_toilet_location", "無障礙廁所位置"),
    extra("wheelchair_spaces", "輪椅停靠車廂"),
    extra("tactile_guide_paths", "導盲磚路線"),
    accf("elevator", "電梯"),
    accf("accessible_ticket_gate", "無障礙閘門"),
    accf("audio_announcement", "列車到站廣播"),
  ],
  accessible_elevator: [...CORE, extra("exit_number", "出入口")],
  accessible_ramp: [...CORE],
  park_entrance: [...CORE, extra("slope", "坡度"), extra("sidewalk_width", "人行道寬度")],
  market_accessible: [...CORE, extra("facilities", "無障礙設施")],
  accessible_parking: [...CORE, top("phone", "電話"), extra("disabled_car_spaces", "身障汽車格"), accf("elevator", "電梯"), accf("accessible_toilet", "無障礙廁所")],
  aed: [...CORE, top("phone", "電話"), extra("aed_placement", "AED 放置地點"), extra("venue_type", "場所類型")],
  water_refill: [...CORE, top("phone", "電話"), extra("intro", "店家簡介")],
};

function present(f: F, field: Field): boolean {
  if (field.kind === "acc") {
    const v = f.accessibility?.[field.key];
    return v === true || v === false;
  }
  const v = field.kind === "top" ? f[field.key] : f.extra?.[field.key];
  return v !== null && v !== undefined && String(v).trim() !== "";
}

/** 回傳缺少的欄位名稱 */
export function missingFields(f: F): { total: number; missing: string[] } {
  const fields = EXPECTED_FIELDS[f.type] ?? CORE;
  return { total: fields.length, missing: fields.filter((x) => !present(f, x)).map((x) => x.label) };
}

// ---------- 各項評分 ----------

const DAY_MS = 24 * 60 * 60 * 1000;

function days(from: string, now: Date): number | null {
  const t = Date.parse(from);
  return Number.isFinite(t) ? Math.max(0, (now.getTime() - t) / DAY_MS) : null;
}

function sourceFactor(f: F): QualityFactor {
  const max = QUALITY_MAX.source;
  if (f.is_test_data || f.source.is_test_data)
    return { key: "source", label: "資料來源", points: 0, max, evidence: "測試資料，不是真實設施" };
  return { key: "source", label: "資料來源", points: max, max, evidence: `政府開放資料：${f.source.publisher}` };
}

/**
 * 資料更新時間。官方有提供資料集最後更新日期時依它評分（90 天內滿分、一年內 12 分、更久 4 分）。
 * 臺北市這些資料集都只標「不定期更新」、沒有更新日期，這時只能確認本站拿到的是官方目前公開的版本，
 * 最多給一半（10 分）：3 天內同步成功 10 分、14 天內 6 分、60 天內 3 分，更久或沒有紀錄 0 分。
 */
function freshnessFactor(f: F, now: Date): QualityFactor {
  const max = QUALITY_MAX.freshness;
  const label = "資料更新時間";
  const freq = f.source.update_frequency ? `官方更新頻率：${f.source.update_frequency}` : "";
  const updated = f.source.dataset_updated_at ? days(f.source.dataset_updated_at, now) : null;
  if (updated !== null) {
    const points = updated <= 90 ? max : updated <= 365 ? 12 : 4;
    return { key: "freshness", label, points, max, evidence: `官方資料 ${Math.floor(updated)} 天前更新${freq ? `；${freq}` : ""}` };
  }
  const synced = f.source.last_success_at;
  const d = synced ? days(synced, now) : null;
  const note = "官方沒有提供這份資料的更新日期";
  if (d === null)
    return { key: "freshness", label, points: 0, max, evidence: [note, "本站沒有同步紀錄", freq].filter(Boolean).join("；") };
  const points = d <= 3 ? 10 : d <= 14 ? 6 : d <= 60 ? 3 : 0;
  const ago = d < 1 ? "1 天內" : `${Math.floor(d)} 天前`;
  return {
    key: "freshness",
    label,
    points,
    max,
    evidence: [`${note}，只能確認本站 ${ago}拿到官方目前公開的版本（最多 10 分）`, freq].filter(Boolean).join("；"),
  };
}

function completenessFactor(f: F): QualityFactor {
  const max = QUALITY_MAX.completeness;
  const { total, missing } = missingFields(f);
  const have = total - missing.length;
  const points = total === 0 ? max : Math.round((have / total) * max);
  const evidence =
    missing.length === 0 ? `${total} 項欄位都有提供` : `${total} 項欄位有 ${have} 項；缺：${missing.join("、")}`;
  return { key: "completeness", label: "欄位完整度", points, max, evidence };
}

/**
 * 官方狀態公告。今天有官方公告決定的狀態（例如預排保養 → 維修中）滿分；
 * 有官方保養時程涵蓋、但今天沒有排定（狀態仍未知，因為臨時故障不在公告內）給 4 分；完全沒有 0 分。
 * 4 分讓「狀態未知」的資料最多 79 分，不會被評為「高」。
 */
const OFFICIAL_SCHEDULE_ONLY = 4;

function officialStatusFactor(f: F): QualityFactor {
  const max = QUALITY_MAX.official_status;
  const label = "官方狀態公告";
  if (f.status === "unknown") {
    if (f.official?.covers_today)
      return {
        key: "official_status",
        label,
        points: OFFICIAL_SCHEDULE_ONLY,
        max,
        evidence: `有官方預排保養時程（${f.official.source_name}），但不含臨時故障，今天的即時狀態仍未知`,
      };
    return { key: "official_status", label, points: 0, max, evidence: "沒有官方即時狀態資料" };
  }
  const why = f.official?.today.length ? `官方預排今天保養（${f.official.source_name}）` : "有官方狀態資料";
  return { key: "official_status", label, points: max, max, evidence: why };
}

function checkedFactor(f: F): QualityFactor {
  const max = QUALITY_MAX.checked;
  if (!f.status_checked_at) return { key: "checked", label: "單筆查核紀錄", points: 0, max, evidence: "這筆設施沒有查核紀錄" };
  return { key: "checked", label: "單筆查核紀錄", points: max, max, evidence: "有單筆查核時間" };
}

function reportsFactor(pending: number): QualityFactor {
  const n = Math.max(0, Math.floor(pending));
  const points = n === 0 ? 0 : -Math.min(REPORT_PENALTY_MAX, n * REPORT_PENALTY);
  const evidence = n === 0 ? "沒有尚未確認的異常回報" : `有 ${n} 筆尚未確認的市民異常回報（每筆扣 ${REPORT_PENALTY} 分）`;
  return { key: "reports", label: "未確認的市民回報", points, max: 0, evidence };
}

export function quality(f: F, ctx: QualityContext = {}): Quality {
  const now = ctx.now ?? new Date();
  const factors = [
    sourceFactor(f),
    freshnessFactor(f, now),
    completenessFactor(f),
    officialStatusFactor(f),
    checkedFactor(f),
    reportsFactor(ctx.pendingReports ?? 0),
  ];
  const score = Math.max(0, Math.min(100, factors.reduce((s, x) => s + x.points, 0)));
  const level = qualityLevel(score);
  return { score, level, label: QUALITY_LEVEL_LABEL[level], factors };
}
