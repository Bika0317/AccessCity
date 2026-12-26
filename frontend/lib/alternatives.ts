// 智慧替代設施推薦：使用者選的設施不能用（自己按「這個不能用」，或官方狀態是異常／維修中／暫停使用）時，
// 在原設施附近找同類型或功能相近的設施，依權重排序並附上每一項的分數依據。
// 權重照規格：個人需求符合 35%、設施狀態 30%、距離 20%、資料品質 15%。
// 已確認無法使用的設施直接排除，不只是降低分數；狀態未知的另外標示。
import { distanceM } from "./data.ts"; // 帶副檔名：node --test 直接執行這個檔
import { MODES, NEEDS, evaluate, isPersonalized, type Evaluation, type Mode, type NeedKey } from "./modes.ts";
import { quality, type Quality } from "./quality.ts";
import type { FacilityDetail, FacilityStatus, FacilityType, LatLng } from "./types";

export const WEIGHTS = { need: 35, status: 30, distance: 20, quality: 15 } as const;

/** 已確認無法使用：排除 */
export const UNUSABLE_STATUSES: FacilityStatus[] = ["abnormal", "maintenance", "suspended"];

export function isUnusable(f: Pick<FacilityDetail, "status">): boolean {
  return UNUSABLE_STATUSES.includes(f.status);
}

/** 先在原設施 1 公里內找；少於 3 個再放寬到 2 公里 */
export const SEARCH_RADII = [1000, 2000];
const MIN_RESULTS = 3;
export const MAX_RESULTS = 5;

/**
 * 功能相近的設施類型（可互相替代）。
 * 捷運出入口的無障礙坡道（有出入口編號）可以替代電梯；人行道斜坡道不算，它不是車站出入口。
 */
type Group = "toilet" | "station_access" | "water" | FacilityType;

function groupOf(f: Pick<FacilityDetail, "type" | "extra">): Group {
  switch (f.type) {
    case "accessible_toilet":
    case "public_toilet":
    case "family_toilet":
      return "toilet";
    case "accessible_elevator":
      return "station_access";
    case "accessible_ramp":
      return f.extra?.exit_number ? "station_access" : "accessible_ramp";
    case "drinking_fountain":
    case "water_refill":
      return "water";
    default:
      return f.type;
  }
}

/**
 * 原設施本身提供的功能，替代設施也要有：無障礙廁所的替代要有無障礙廁座、親子廁所的替代要有親子設施，
 * 不論使用者選哪個模式。確定沒有的排除；資料不足的保留但需求分數減半。
 */
function originFeature(origin: Pick<FacilityDetail, "type">): NeedKey | null {
  if (origin.type === "accessible_toilet") return "accessible_toilet";
  if (origin.type === "family_toilet") return "family";
  return null;
}

/** 相近但不同類型的設施，需求分數打 8 折 */
const SIMILAR_TYPE_FACTOR = 0.8;

export interface ScorePart {
  points: number; // 這一項拿到的分數（已乘上權重）
  max: number;
  note: string; // 顯示給使用者看的依據
}

export interface Alternative {
  facility: FacilityDetail; // distance_m 為距搜尋中心的直線距離
  score: number; // 0–100
  fromOriginM: number; // 距原設施的直線距離
  sameType: boolean;
  statusUnknown: boolean;
  evaluation: Evaluation;
  quality: Quality;
  parts: { need: ScorePart; status: ScorePart; distance: ScorePart; quality: ScorePart };
}

export interface AlternativesResult {
  items: Alternative[];
  radiusM: number; // 實際用到的搜尋半徑（距原設施）
  excluded: { unusable: number; mismatch: number; lacking: number }; // 被排除的數量，畫面上說明
  feature: string | null; // 原設施的功能（例如「無障礙廁所」），替代設施也要有
}

export interface AlternativesOptions {
  center: LatLng; // 搜尋中心（GPS 位置、地圖選的點，或預設的臺北車站）
  centerIsUser?: boolean; // 搜尋中心是使用者的 GPS 位置：依據寫「距你」，否則寫「距搜尋中心」
  mode: Mode;
  excludeIds?: number[]; // 這次瀏覽中使用者標記「不能用」的其他設施
  now?: Date;
  limit?: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * 需求分數：符合 1、資料不足 0.5；這個模式對這類設施沒有必要項目（例如高齡模式之於廁所）0.75，
 * 有加分項（例如高齡模式的無障礙廁座）再加 0.25，最多 1。一般模式沒有個人需求，只看類型。
 * 相近但不同類型再打 8 折；原設施的功能資料不足再減半。
 */
function needPart(e: Evaluation, personalized: boolean, sameType: boolean, typeLabel: string, feature: Evaluation | null): ScorePart {
  let base = 1;
  let fit = "";
  let featureNote = "";
  if (feature?.fit === "unknown") featureNote = `原設施的功能（${feature.checks[0]?.label}）資料不足`;
  else if (feature?.fit === "match") featureNote = `也有${feature.checks[0]?.label}`;
  if (personalized) {
    if (e.fit === "match") [base, fit] = [1, "符合需求"];
    else if (e.fit === "unknown") [base, fit] = [0.5, "需求資料不足"];
    else [base, fit] = [0.75, "這類設施沒有必要判斷的項目"];
    if (e.highlight && e.fit !== "match") base = Math.min(1, base + 0.25);
    if (e.highlight) fit += `；加分項：${e.highlight}`;
  }
  const ratio = base * (sameType ? 1 : SIMILAR_TYPE_FACTOR) * (feature?.fit === "unknown" ? 0.5 : 1);
  const type = sameType ? "同類型" : `功能相近（${typeLabel}）`;
  return { points: round1(WEIGHTS.need * ratio), max: WEIGHTS.need, note: [fit, featureNote, type].filter(Boolean).join("、") };
}

function statusPart(f: FacilityDetail): ScorePart {
  if (f.status === "normal") return { points: WEIGHTS.status, max: WEIGHTS.status, note: "官方狀態正常" };
  return { points: WEIGHTS.status / 2, max: WEIGHTS.status, note: "狀態未知，請以現場為準" };
}

/** 距離：距搜尋中心（使用者位置）與距原設施各占一半，0 公尺滿分、到搜尋半徑時 0 分（線性） */
function distancePart(fromUserM: number, fromOriginM: number, radiusM: number, centerIsUser: boolean): ScorePart {
  const s = (d: number) => Math.max(0, 1 - d / radiusM);
  const ratio = (s(fromUserM) + s(fromOriginM)) / 2;
  return {
    points: round1(WEIGHTS.distance * ratio),
    max: WEIGHTS.distance,
    note: `${centerIsUser ? "距你" : "距搜尋中心"} ${Math.round(fromUserM)} 公尺、距原設施 ${Math.round(fromOriginM)} 公尺（直線）`,
  };
}

function qualityPart(q: Quality): ScorePart {
  return { points: round1((WEIGHTS.quality * q.score) / 100), max: WEIGHTS.quality, note: `資料品質${q.label}（${q.score} 分）` };
}

export function recommendAlternatives(index: FacilityDetail[], origin: FacilityDetail, opts: AlternativesOptions): AlternativesResult {
  const { center, mode, now } = opts;
  const centerIsUser = !!opts.centerIsUser;
  const need = originFeature(origin);
  const featureMode: Mode | null = need ? { ...MODES.custom, needs: [need] } : null;
  const limit = opts.limit ?? MAX_RESULTS;
  const personalized = isPersonalized(mode);
  const group = groupOf(origin);
  const skip = new Set([origin.id, ...(opts.excludeIds ?? [])]);

  // 同功能的候選與距原設施的距離（先算一次，放寬半徑時重用）
  const pool = index
    .filter((f) => !skip.has(f.id) && groupOf(f) === group)
    .map((f) => ({ f, fromOriginM: distanceM(origin, f) }))
    .filter((x) => x.fromOriginM <= SEARCH_RADII[SEARCH_RADII.length - 1]);

  let result: AlternativesResult = { items: [], radiusM: SEARCH_RADII[0], excluded: { unusable: 0, mismatch: 0, lacking: 0 }, feature: need ? NEEDS[need].label : null };
  for (const radiusM of SEARCH_RADII) {
    const excluded = { unusable: 0, mismatch: 0, lacking: 0 };
    const items: Alternative[] = [];
    for (const { f, fromOriginM } of pool) {
      if (fromOriginM > radiusM) continue;
      if (isUnusable(f)) {
        excluded.unusable++;
        continue;
      }
      const feature = featureMode ? evaluate(f, featureMode) : null;
      // 原設施的功能確定沒有（例如沒有無障礙廁座的一般公廁之於無障礙廁所）：不能替代
      if (feature && (feature.fit === "mismatch" || feature.fit === "none")) {
        excluded.lacking++;
        continue;
      }
      const evaluation = evaluate(f, mode);
      // 確定不符合個人需求（例如沒有電梯的捷運站之於輪椅使用者）：也是不能用，排除
      if (personalized && evaluation.fit === "mismatch") {
        excluded.mismatch++;
        continue;
      }
      const fromUserM = distanceM(center, f);
      const q = quality(f, { now });
      const sameType = f.type === origin.type;
      const parts = {
        need: needPart(evaluation, personalized, sameType, f.type_label, feature),
        status: statusPart(f),
        distance: distancePart(fromUserM, fromOriginM, radiusM, centerIsUser),
        quality: qualityPart(q),
      };
      const score = Math.round(parts.need.points + parts.status.points + parts.distance.points + parts.quality.points);
      items.push({
        facility: { ...f, distance_m: round1(fromUserM) },
        score,
        fromOriginM: round1(fromOriginM),
        sameType,
        statusUnknown: f.status === "unknown",
        evaluation,
        quality: q,
        parts,
      });
    }
    items.sort((a, b) => b.score - a.score || a.fromOriginM - b.fromOriginM || a.facility.id - b.facility.id);
    result = { items: items.slice(0, limit), radiusM, excluded, feature: result.feature };
    if (items.length >= MIN_RESULTS) break;
  }
  return result;
}

/** 一句話的推薦理由（清單、螢幕報讀用） */
export function alternativeSummary(a: Alternative, omitUnknownStatus = false): string {
  const fit = a.evaluation.fit === "match" ? "符合需求" : a.evaluation.fit === "unknown" ? "需求資料不足" : "";
  const status = a.statusUnknown ? (omitUnknownStatus ? "" : "狀態未知") : "狀態正常";
  return [`推薦分數 ${a.score}`, fit, status, `資料品質${a.quality.label}`].filter(Boolean).join("・");
}
