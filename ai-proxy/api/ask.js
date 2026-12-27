// Groq 中繼站（Vercel Function）：金鑰只存在 Vercel 的環境變數，網頁拿不到。
// 兩種用法：
//   { message }               → { types, reply }：一句話轉成本站的設施類型
//   { message, candidates }   → { picks: [{ id, reason }] }：從本站算好的附近設施中挑推薦
//     可另帶 mode（使用者的需求模式）；候選可帶 fit／fit_note（網站依原始資料判定的符合程度）
// 模型只能挑本站給的類型與設施，不會產生任何地點。
//
// 環境變數：
//   GROQ_API_KEY    必填，console.groq.com 建立的金鑰（也接受名稱 groq）
//   GROQ_MODEL      選填，預設 openai/gpt-oss-20b（支援 JSON 模式）
//   ALLOWED_ORIGIN  選填，預設 https://bika0317.github.io（只接受這個網站呼叫）
import { OPTIONS, groqJson, json, readBody, replyLanguage } from "./_lib.js";

export { OPTIONS };

// 與 frontend/lib/data.ts 的 TYPE_LABELS 一致；新增類型時兩邊都要改
const TYPES = {
  drinking_fountain: "公共飲水機",
  water_refill: "友善補水店家",
  public_toilet: "公共廁所",
  accessible_toilet: "無障礙廁所",
  family_toilet: "親子廁所（尿布台、哺乳）",
  accessible_ramp: "無障礙坡道（人行道斜坡、捷運出口坡道）",
  accessible_elevator: "無障礙電梯",
  mrt_station: "捷運車站無障礙設施",
  accessible_parking: "無障礙停車場",
  park_entrance: "公園無障礙出入口",
  market_accessible: "市場無障礙設施",
  aed: "AED 心臟去顫器",
};

// 與 frontend/lib/modes.ts 的 MODES 一致；只接受這些代碼，其他值忽略
const MODES = {
  wheelchair: "輪椅使用者",
  visual: "視障者",
  elderly: "高齡者",
  stroller: "推嬰兒車",
  temporary: "暫時行動不便",
  custom: "自訂需求",
};
const FITS = new Set(["符合", "資料不足", "不符合"]);

const SYSTEM = `IMPORTANT: Write "reply" in the SAME language as the user's message (English in → English out).
你是臺北市無障礙設施查詢網站的助理。使用者會說他今天想找什麼。
從下列設施類型中挑出最相關的 1～3 個（只能用這些代碼）：
${Object.entries(TYPES).map(([k, v]) => `- ${k}：${v}`).join("\n")}
用和使用者輸入相同的語言（英文輸入就用英文、日文輸入就用日文，中文一律用繁體中文）寫一句不超過 40 字的親切回覆，直接說明幫他找哪些設施，不要反問（位置由網站處理）。不要提供任何地址、店名或你不確定的資訊。
使用者常描述處境而不是設施名稱，請推論他需要的設施，例如：
- 「阿嬤腳不方便要出門」→ accessible_ramp、accessible_elevator、accessible_toilet
- 「有人昏倒了」→ aed
- 「帶寶寶出門」→ family_toilet
- 「好渴」→ drinking_fountain、water_refill
只有內容完全與出門、身體需求、找地方無關時（例如問天氣、聊天），types 才回空陣列，並請他描述想找的設施。
只輸出 JSON：{"types": ["代碼"], "reply": "一句話"}`;

const PICK_SYSTEM = `IMPORTANT: Write every "reason" in the SAME language as the user's need (English in → English out).
你是臺北市無障礙設施查詢網站的助理。根據使用者的需求，從候選設施中挑出最適合的 1～3 個並排序。
每個附一句不超過 30 字的推薦理由，只能根據候選資料裡的欄位（類型、距離、狀態、行政區、符合程度 fit／fit_note），不要補充候選資料沒有的事。
用和使用者輸入相同的語言（英文輸入就用英文、日文輸入就用日文，中文一律用繁體中文）寫理由。
如果有「使用者模式」，候選的 fit 欄是網站依原始資料判定的符合程度：優先挑 fit=符合；fit=資料不足 的要在理由說明「資料不足」；不要挑 fit=不符合，除非沒有其他候選。不可把資料不足說成符合。
只輸出 JSON：{"picks": [{"id": 數字, "reason": "理由"}]}`;

export async function POST(request) {
  const body = await readBody(request);
  if (!body) return json({ error: "forbidden" }, 403);
  const { message, candidates, mode } = body;
  if (typeof message !== "string" || !message.trim() || message.length > 300) return json({ error: "bad request" }, 400);

  if (candidates !== undefined) {
    if (!Array.isArray(candidates) || candidates.length === 0 || candidates.length > 10) return json({ error: "bad request" }, 400);
    // 只把需要的欄位送給模型，字串截短
    const list = candidates.map((c) => ({
      id: Number(c?.id),
      name: String(c?.name ?? "").slice(0, 60),
      type: String(c?.type_label ?? "").slice(0, 30),
      distance_m: Math.round(Number(c?.distance_m) || 0),
      status: String(c?.status_label ?? "").slice(0, 10),
      district: String(c?.district ?? "").slice(0, 10),
      ...(FITS.has(c?.fit) ? { fit: c.fit, fit_note: String(c?.fit_note ?? "").slice(0, 60) } : {}),
    }));
    const modeLine = typeof mode === "string" && Object.hasOwn(MODES, mode) ? `\n使用者模式：${MODES[mode]}` : "";
    const out = await groqJson(PICK_SYSTEM, `需求：${message.trim()}${modeLine}\n候選：${JSON.stringify(list)}\nreason 必須用這個語言寫：${replyLanguage(message)}`, "ask");
    if (!out) return json({ error: "upstream" }, 502);
    const ids = new Set(list.map((c) => c.id));
    const picks = (Array.isArray(out.picks) ? out.picks : [])
      .filter((p) => ids.has(Number(p?.id)))
      .slice(0, 3)
      .map((p) => ({ id: Number(p.id), reason: typeof p.reason === "string" ? p.reason.slice(0, 120) : "" }));
    return json({ picks });
  }

  const out = await groqJson(SYSTEM, `${message.trim()}\n\n（reply 必須用這個語言寫：${replyLanguage(message)}）`, "ask");
  if (!out) return json({ error: "upstream" }, 502);
  const types = (Array.isArray(out.types) ? out.types : []).filter((t) => t in TYPES).slice(0, 3);
  const reply = typeof out.reply === "string" ? out.reply.slice(0, 200) : "";
  return json({ types, reply });
}
