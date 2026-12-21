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
