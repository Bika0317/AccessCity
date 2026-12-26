// 個人化無障礙模式：每個模式 = 一組「需求」＋預設設施類型＋呈現方式。
// 每項需求依設施的原始欄位判定「有／無／資料不足」；原始資料沒有的欄位一律是「資料不足」，不當成符合。
// 只用型別匯入，Node 可以直接跑這個檔的測試（node --test）。
import type { FacilityDetail, FacilityStatus, FacilityType } from "./types";

export type ModeKey = "general" | "wheelchair" | "visual" | "elderly" | "stroller" | "temporary" | "custom";
export type NeedKey = "step_free" | "accessible_toilet" | "wheelchair_board" | "family" | "tactile" | "audio" | "disabled_parking";
export type Verdict = "yes" | "no" | "unknown";
/** match：每項都符合；unknown：有項目資料不足；mismatch：至少一項確定不符合；none：這個模式不評估 */
export type Fit = "match" | "unknown" | "mismatch" | "none";

export interface Check {
  need: NeedKey;
  label: string;
  verdict: Verdict;
  evidence: string; // 判定依據，直接顯示在資訊卡上
  prefer?: boolean; // 加分項：有就特別標出，沒有不算不符合
}

export interface Evaluation {
  fit: Fit;
  checks: Check[];
  summary: string; // 清單上的一句話（只看必要需求）
  highlight: string; // 加分項中「有」的依據，例如「無障礙廁座 1 間」；沒有就是空字串
}

export interface Need {
  key: NeedKey;
  label: string;
  hint: string;
  types: FacilityType[]; // 自訂模式勾這項需求時要顯示的設施類型
}

export interface Mode {
  key: ModeKey;
  label: string;
  short: string; // 清單標籤用，例如「符合輪椅需求」
  description: string;
  needs: NeedKey[]; // 必要需求：決定符合／資料不足／不符合
  prefer?: NeedKey[]; // 加分項：有就特別標出並排在前面，沒有或資料不足不扣分、不標不符合
  types: FacilityType[]; // 切換到這個模式時勾選的設施類型
  radius?: number; // 建議的搜尋半徑；沒有就保留使用者原本的設定
  largeText?: boolean;
}

export const ALL_TYPES: FacilityType[] = [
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

export const NEEDS: Record<NeedKey, Need> = {
  step_free: {
    key: "step_free",
    label: "免走樓梯（電梯或坡道）",
    hint: "捷運站、停車場、市場要有電梯或坡道",
    types: ["accessible_elevator", "mrt_station", "accessible_parking", "market_accessible", "park_entrance"],
  },
  accessible_toilet: {
    key: "accessible_toilet",
    label: "無障礙廁所",
    hint: "有無障礙廁座",
    types: ["accessible_toilet", "public_toilet", "mrt_station", "accessible_parking", "market_accessible"],
  },
  wheelchair_board: {
    key: "wheelchair_board",
    label: "輪椅搭捷運",
    hint: "無障礙閘門、輪椅停靠車廂",
    types: ["mrt_station"],
  },
  family: {
    key: "family",
    label: "親子設施",
    hint: "尿布臺、兒童座椅或親子廁座",
    types: ["family_toilet", "accessible_toilet", "public_toilet"],
  },
  tactile: {
    key: "tactile",
    label: "導盲磚",
    hint: "目前只有捷運站有這項資料",
    types: ["mrt_station"],
  },
  audio: {
    key: "audio",
    label: "語音廣播",
    hint: "目前只有捷運站有這項資料",
    types: ["mrt_station"],
  },
  disabled_parking: {
    key: "disabled_parking",
    label: "身障停車格",
    hint: "公有停車場的身障汽車格",
    types: ["accessible_parking"],
  },
};

export const NEED_ORDER: NeedKey[] = ["step_free", "accessible_toilet", "wheelchair_board", "family", "tactile", "audio", "disabled_parking"];

export const MODES: Record<ModeKey, Mode> = {
  general: {
    key: "general",
    label: "一般市民",
    short: "",
    description: "顯示所有設施，依距離排序",
    needs: [],
    // 無障礙坡道近三萬筆（人行道斜坡），預設勾選會塞滿附近清單，要用時再勾
    types: ALL_TYPES.filter((t) => t !== "accessible_ramp"),
  },
  wheelchair: {
    key: "wheelchair",
    label: "輪椅使用者",
    short: "輪椅需求",
    description: "優先無障礙廁所、電梯、捷運無障礙設施、身障停車",
    needs: ["step_free", "accessible_toilet", "wheelchair_board", "disabled_parking"],
    types: ["accessible_toilet", "accessible_elevator", "mrt_station", "accessible_parking", "market_accessible", "park_entrance"],
  },
  visual: {
    key: "visual",
    label: "視障者",
    short: "視障需求",
    description: "優先有導盲磚與語音廣播的捷運站，字體放大",
    needs: ["tactile", "audio"],
    types: ["mrt_station", "accessible_toilet", "public_toilet", "drinking_fountain", "aed"],
    largeText: true,
  },
  elderly: {
    key: "elderly",
    label: "高齡者",
    short: "高齡需求",
    description: "特別標出無障礙廁所與電梯並排在前面，一般公廁照常顯示；字體放大，半徑 500 公尺",
    // 高齡者用一般公廁沒問題：無障礙廁所是加分，不是門檻（Bika 12/27 指定）
    needs: ["step_free"],
    prefer: ["accessible_toilet"],
    types: ["accessible_toilet", "public_toilet", "accessible_elevator", "mrt_station", "drinking_fountain", "park_entrance", "aed"],
    radius: 500,
    largeText: true,
  },
  stroller: {
    key: "stroller",
    label: "推嬰兒車",
    short: "嬰兒車需求",
    description: "優先親子廁所、電梯與坡道",
    needs: ["step_free", "family"],
    types: ["family_toilet", "accessible_elevator", "mrt_station", "accessible_toilet", "market_accessible", "park_entrance"],
  },
  temporary: {
    key: "temporary",
    label: "暫時行動不便",
    short: "行動不便需求",
    description: "例如受傷拄拐杖：避開樓梯、半徑 500 公尺",
    needs: ["step_free", "accessible_toilet"],
    types: ["accessible_elevator", "mrt_station", "accessible_toilet", "accessible_parking", "park_entrance"],
    radius: 500,
  },
  custom: {
    key: "custom",
    label: "自訂需求",
    short: "你的需求",
    description: "自己勾選需要的項目",
    needs: [],
    types: [],
  },
};

export const MODE_ORDER: ModeKey[] = ["general", "wheelchair", "visual", "elderly", "stroller", "temporary", "custom"];

/** 自訂模式依勾選的需求組出設定；沒有勾任何需求時等同一般市民 */
export function resolveMode(key: ModeKey, customNeeds: NeedKey[] = []): Mode {
  if (key !== "custom") return MODES[key];
  const needs = NEED_ORDER.filter((n) => customNeeds.includes(n));
  if (needs.length === 0) return { ...MODES.custom, types: MODES.general.types };
  const types = ALL_TYPES.filter((t) => needs.some((n) => NEEDS[n].types.includes(t)));
  return { ...MODES.custom, needs, types };
}

/** 模式的預設類型，只留有資料的類型 */
export function modeTypes(mode: Mode, available: FacilityType[]): FacilityType[] {
  const ok = new Set(available);
  return mode.types.filter((t) => ok.has(t));
}

// ---------- 判定 ----------

type F = Pick<FacilityDetail, "type" | "accessibility" | "extra">;

function num(f: F, key: string): number | null {
  const v = f.extra?.[key];
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function text(f: F, key: string): string | null {
  const v = f.extra?.[key];
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

function acc(f: F, key: string): boolean | null {
  const v = f.accessibility?.[key];
  return v === true || v === false ? v : null;
}

const MISSING = "原始資料沒有這項資訊";

function check(need: NeedKey, verdict: Verdict, evidence: string): Check {
  return { need, label: NEEDS[need].label, verdict, evidence };
}

function fromBool(need: NeedKey, v: boolean | null, yes: string, no: string): Check {
  if (v === true) return check(need, "yes", yes);
  if (v === false) return check(need, "no", no);
  return check(need, "unknown", MISSING);
}

function fromCount(need: NeedKey, n: number | null, what: string, unit: string): Check {
  if (n === null) return check(need, "unknown", MISSING);
  return check(need, n > 0 ? "yes" : "no", `${what} ${n} ${unit}`);
}

/** 市場的設施欄是「無障礙廁所x2、無障礙電梯x4」這種文字；沒列出的項目無法確定沒有，只能算資料不足 */
function marketHas(f: F, words: string[], need: NeedKey): Check {
  const s = text(f, "facilities");
  if (!s) return check(need, "unknown", MISSING);
  return words.some((w) => s.includes(w))
    ? check(need, "yes", `市場資料：${s}`)
    : check(need, "unknown", `市場資料只列出「${s}」，沒有提到這項`);
}

/**
 * 捷運導盲磚原始欄位：多為數量，有些是路線文字（如「出口電梯--大廳無障礙閘門--月臺」）。
 * 數量 0 或以「無／否／沒有」開頭 → 無；數量 > 0 或以「有／是」開頭 → 有；其餘文字是路線描述 → 有。
 * 不能用「含有『無』字」判斷，「無障礙」會被誤判。空白 → null（資料不足）。
 */
export function tactileFromText(raw: unknown): boolean | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (s === "") return null;
  const n = Number(s);
  if (Number.isFinite(n)) return n > 0;
  if (/^(無|否|沒有)/.test(s)) return false;
  return true;
}

function mrtTactile(f: F): Check {
  const s = text(f, "tactile_guide_paths");
  const v = tactileFromText(s);
  if (v === null) return fromBool("tactile", acc(f, "tactile_paving"), "有導盲磚", "沒有導盲磚");
  if (Number.isFinite(Number(s))) return check("tactile", v ? "yes" : "no", `導盲磚數量 ${s}`);
  return check("tactile", v ? "yes" : "no", v ? `導盲磚路線：${s}` : `導盲磚：${s}`);
}

/** 回傳 null 代表這項需求不適用於這類設施（例如尿布臺之於電梯） */
function evaluateNeed(need: NeedKey, f: F): Check | null {
  switch (need) {
    case "step_free":
      switch (f.type) {
        case "accessible_elevator": {
          const exit = text(f, "exit_number");
          return check(need, "yes", exit ? `無障礙電梯（${exit}）` : "無障礙電梯");
        }
        case "accessible_ramp":
          return check(need, "yes", "無障礙坡道");
        case "mrt_station": {
          const elevator = acc(f, "elevator");
          const exit = acc(f, "wheelchair_ramp_or_elevator_exit");
          const exits = text(f, "elevator_exits");
          if (elevator === false || exit === false) return check(need, "no", "沒有電梯或無障礙出入口");
          if (elevator && exit) return check(need, "yes", exits ? `電梯／坡道出口：${exits}` : "有電梯與無障礙出入口");
          return check(need, "unknown", MISSING);
        }
        case "accessible_parking": {
          // 沒有電梯可能是平面停車場，無法判定要不要走樓梯
          const elevator = acc(f, "elevator");
          if (elevator === false) return check(need, "unknown", "停車場沒有電梯（可能是平面停車場，無法判定）");
          return fromBool(need, elevator, "停車場有電梯", "");
        }
        case "market_accessible":
          return marketHas(f, ["電梯", "坡道"], need);
        case "park_entrance": {
          const slope = text(f, "slope");
          const width = text(f, "sidewalk_width");
          const raw = [slope && `坡度 ${slope}`, width && `人行道寬度 ${width}`].filter(Boolean).join("、");
          return check(need, "unknown", raw ? `${raw}（官方未註明單位，無法判定）` : MISSING);
        }
        default:
          return null;
      }
    case "accessible_toilet":
      switch (f.type) {
        case "accessible_toilet": {
          const n = num(f, "accessible_seats");
          if (n !== null && n > 0) return check(need, "yes", `無障礙廁座 ${n} 間`);
          return fromBool(need, acc(f, "accessible_toilet"), "資料標示為無障礙廁所", "資料標示沒有無障礙廁座");
        }
        case "public_toilet":
          return fromCount(need, num(f, "accessible_seats"), "無障礙廁座", "間");
        case "family_toilet":
          return check(need, "unknown", "原始資料沒有無障礙廁座資訊");
        case "mrt_station": {
          const where = text(f, "accessible_toilet_location");
          return fromBool(need, acc(f, "accessible_toilet"), where ? `無障礙廁所：${where}` : "站內有無障礙廁所", "站內沒有無障礙廁所");
        }
        case "accessible_parking":
          return fromBool(need, acc(f, "accessible_toilet"), "停車場有無障礙廁所", "停車場沒有無障礙廁所");
        case "market_accessible":
          return marketHas(f, ["廁所"], need);
        default:
          return null;
      }
    case "wheelchair_board": {
      if (f.type !== "mrt_station") return null;
      const gate = acc(f, "accessible_ticket_gate");
      const spaces = text(f, "wheelchair_spaces");
      if (gate === false) return check(need, "no", "沒有無障礙閘門");
      if (gate && spaces) return check(need, "yes", `輪椅停靠：${spaces}`);
      return check(need, "unknown", gate ? "有無障礙閘門，但沒有輪椅停靠車廂資料" : MISSING);
    }
    case "family":
      switch (f.type) {
        case "family_toilet": {
          const diaper = num(f, "diaper_tables");
          const seats = num(f, "child_seats");
          if (diaper === null && seats === null) return check(need, "unknown", MISSING);
          const ev = [diaper !== null && `尿布臺 ${diaper}`, seats !== null && `兒童座椅 ${seats}`].filter(Boolean).join("、");
          return check(need, (diaper ?? 0) > 0 || (seats ?? 0) > 0 ? "yes" : "no", ev);
        }
        case "accessible_toilet":
        case "public_toilet":
          return fromCount(need, num(f, "family_seats"), "親子廁座", "間");
        default:
          return null;
      }
    case "tactile":
      if (f.type === "mrt_station") return mrtTactile(f);
      // 這些設施的原始資料都沒有導盲磚欄位：照實標示資料不足
      return f.type === "aed" || f.type === "water_refill" ? null : check(need, "unknown", "原始資料沒有導盲磚資訊");
    case "audio":
      if (f.type === "mrt_station") return fromBool(need, acc(f, "audio_announcement"), "有列車到站廣播", "沒有列車到站廣播");
      return f.type === "accessible_elevator" ? check(need, "unknown", "原始資料沒有語音資訊") : null;
    case "disabled_parking": {
      if (f.type !== "accessible_parking") return null;
      const car = num(f, "disabled_car_spaces");
      const moto = num(f, "disabled_motorcycle_spaces");
      const c = fromCount(need, car, "身障汽車格", "格");
      return moto !== null && c.verdict !== "unknown" ? { ...c, evidence: `${c.evidence}、身障機車格 ${moto} 格` } : c;
    }
  }
}

/** 模式有沒有要判斷的項目（必要需求或加分項）；一般模式沒有 */
export function isPersonalized(mode: Mode): boolean {
  return mode.needs.length > 0 || (mode.prefer?.length ?? 0) > 0;
}

export function evaluate(f: F, mode: Mode): Evaluation {
  const required = mode.needs.map((n) => evaluateNeed(n, f)).filter((c): c is Check => c !== null);
  const preferred = (mode.prefer ?? [])
    .map((n) => evaluateNeed(n, f))
    .filter((c): c is Check => c !== null)
    .map((c) => ({ ...c, prefer: true }));
  const checks = [...required, ...preferred];
  const highlight = preferred.filter((c) => c.verdict === "yes").map((c) => c.evidence).join("、");
  // 例如視障模式下的 AED：沒有要判斷的必要項目，不標「資料不足」以免誤會成缺資料
  if (required.length === 0) return { fit: "none", checks, summary: "", highlight };
  const no = required.find((c) => c.verdict === "no");
  if (no) return { fit: "mismatch", checks, summary: `不符合：${no.evidence}`, highlight };
  const unknown = required.filter((c) => c.verdict === "unknown");
  if (unknown.length) return { fit: "unknown", checks, summary: `資料不足：${unknown.map((c) => c.label).join("、")}`, highlight };
  return { fit: "match", checks, summary: `符合${mode.short}`, highlight };
}

const UNUSABLE: FacilityStatus[] = ["abnormal", "maintenance", "suspended"];

/** 排序級別：符合 → 資料不足／不適用 → 不符合 → 已知無法使用；每級裡有加分項的在前，同級再依距離 */
export function tier(f: F & { status: FacilityStatus }, mode: Mode): number {
  if (UNUSABLE.includes(f.status)) return 7;
  const e = evaluate(f, mode);
  // 不適用（none）和資料不足同一級：排在確定符合的設施之後；同一級裡有加分項的在前，再依距離
  const base = e.fit === "mismatch" ? 2 : e.fit === "match" ? 0 : 1;
  return base * 2 + (e.highlight ? 0 : 1);
}

export const FIT_LABEL: Record<Exclude<Fit, "none">, string> = {
  match: "符合",
  unknown: "資料不足",
  mismatch: "不符合",
};

export const VERDICT_LABEL: Record<Verdict, string> = { yes: "有", no: "無", unknown: "資料不足" };

// ---------- 記住使用者的選擇 ----------

const STORAGE_KEY = "accesscity.mode.v1";

export interface SavedMode {
  mode: ModeKey;
  customNeeds: NeedKey[];
}

export function parseSaved(raw: string | null): SavedMode {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<SavedMode>) : null;
    const mode = v && MODE_ORDER.includes(v.mode as ModeKey) ? (v.mode as ModeKey) : "general";
    const customNeeds = Array.isArray(v?.customNeeds) ? NEED_ORDER.filter((n) => v.customNeeds!.includes(n)) : [];
    return { mode, customNeeds };
  } catch {
    return { mode: "general", customNeeds: [] };
  }
}

export function loadMode(): SavedMode {
  try {
    return parseSaved(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { mode: "general", customNeeds: [] }; // 無痕模式或停用儲存
  }
}

export function saveMode(v: SavedMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(v));
  } catch {
    /* 存不了就只在這次瀏覽有效 */
  }
}
