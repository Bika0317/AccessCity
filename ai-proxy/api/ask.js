// Groq 中繼站（Vercel Function）：金鑰只存在 Vercel 的環境變數，網頁拿不到。
// 只做一件事：把使用者的一句話轉成本站的設施類型＋一句回覆，不回傳任何地點。
//
// 環境變數：
//   GROQ_API_KEY    必填，console.groq.com 建立的金鑰（也接受名稱 groq）
//   GROQ_MODEL      選填，預設 openai/gpt-oss-20b（支援 JSON 模式）
//   ALLOWED_ORIGIN  選填，預設 https://bika0317.github.io（只接受這個網站呼叫）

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

const SYSTEM = `你是臺北市無障礙設施查詢網站的助理。使用者會說他今天想找什麼。
從下列設施類型中挑出最相關的 1～3 個（只能用這些代碼）：
${Object.entries(TYPES).map(([k, v]) => `- ${k}：${v}`).join("\n")}
用繁體中文寫一句不超過 40 字的親切回覆，說明幫他找哪些設施。不要提供任何地址、店名或你不確定的資訊。
使用者常描述處境而不是設施名稱，請推論他需要的設施，例如：
- 「阿嬤腳不方便要出門」→ accessible_ramp、accessible_elevator、accessible_toilet
- 「有人昏倒了」→ aed
- 「帶寶寶出門」→ family_toilet
- 「好渴」→ drinking_fountain、water_refill
只有內容完全與出門、身體需求、找地方無關時（例如問天氣、聊天），types 才回空陣列，並請他描述想找的設施。
只輸出 JSON：{"types": ["代碼"], "reply": "一句話"}`;

const KEY = process.env.GROQ_API_KEY ?? process.env.groq;
const ORIGIN = process.env.ALLOWED_ORIGIN ?? "https://bika0317.github.io";

const CORS = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  Vary: "Origin",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

// 瀏覽器送 JSON 前的預檢；204 不能帶內容
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(request) {
  // 擋掉其他網站的瀏覽器呼叫（非瀏覽器仍可偽造，所以 Groq 主控台要設用量上限）
  if (request.headers.get("origin") !== ORIGIN) return json({ error: "forbidden" }, 403);
  if (!KEY) return json({ error: "not configured" }, 503);

  let message;
  try {
    ({ message } = await request.json());
  } catch {
    return json({ error: "bad request" }, 400);
  }
  if (typeof message !== "string" || !message.trim() || message.length > 300) return json({ error: "bad request" }, 400);

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL ?? "openai/gpt-oss-20b",
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: message.trim() },
      ],
      response_format: { type: "json_object" },
      max_tokens: 1000, // 推理模型的思考也算在內
      reasoning_effort: "low",
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(10000),
  }).catch((e) => (console.error("groq fetch", e.name), null));
  if (!res?.ok) {
    if (res) console.error("groq", res.status, (await res.text()).slice(0, 300));
    return json({ error: "upstream" }, 502);
  }

  try {
    const data = await res.json();
    const out = JSON.parse(data.choices[0].message.content);
    const types = (Array.isArray(out.types) ? out.types : []).filter((t) => t in TYPES).slice(0, 3);
    const reply = typeof out.reply === "string" ? out.reply.slice(0, 200) : "";
    return json({ types, reply });
  } catch {
    return json({ error: "upstream" }, 502);
  }
}
