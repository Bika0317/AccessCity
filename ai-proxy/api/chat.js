// AI 出行助理（多輪對話＋工具呼叫）：Groq 決定要查什麼，查詢在瀏覽器裡用本站資料執行。
//
// 流程（中繼站不保存任何對話，每次都由網頁送完整的對話）：
//   1. 網頁送 { messages, context }，中繼站加上系統提示與工具定義後問 Groq。
//   2. Groq 選一個工具：回 { type: "tool", call: { id, name, arguments } }。
//      網頁用本站資料執行工具（附近設施、設施狀態、替代推薦），把結果加進 messages 再送一次。
//   3. Groq 呼叫 answer：回 { type: "answer", reply, picks, need_location }。
//      picks 只留「這一輪工具結果裡出現過的設施編號」，模型不能推薦沒查到的地點。
// 每個問題最多查 2 次工具，第 3 次強制回答（Groq 免費方案每分鐘 10 次、每天 100 次）。
//
// 失敗時回 503 { error: "busy" }（限流或當天額度用完）或 502 { error: "upstream" }；網頁會改用關鍵字＋本站排序回答。
import { OPTIONS, groqRequest, json, readBody, replyLanguage } from "./_lib.js";

export { OPTIONS };

// 與 frontend/lib/data.ts 的 TYPE_LABELS 一致；新增類型時兩邊都要改
export const TYPES = {
  drinking_fountain: "公共飲水機",
  water_refill: "友善補水店家",
  public_toilet: "公共廁所",
  accessible_toilet: "無障礙廁所",
  family_toilet: "親子廁所（尿布台、哺乳）",
  accessible_ramp: "無障礙坡道（人行道斜坡）",
  accessible_elevator: "無障礙電梯（含捷運出口電梯）",
  mrt_station: "捷運車站無障礙設施",
  accessible_parking: "無障礙停車場",
  park_entrance: "公園無障礙出入口",
  market_accessible: "市場無障礙設施",
  aed: "AED 心臟去顫器",
};

// 與 frontend/lib/modes.ts 的 MODES 一致（自訂模式只能在網頁上勾，不給模型選）
export const MODES = {
  general: "一般市民",
  wheelchair: "輪椅使用者",
  visual: "視障者",
  elderly: "高齡者",
  stroller: "推嬰兒車",
  temporary: "暫時行動不便",
};
const ALL_MODES = { ...MODES, custom: "自訂需求" };

export const RADII = [300, 500, 1000, 2000];
export const MAX_TOOL_ROUNDS = 2;

export const TOOLS = [
  {
    type: "function",
    function: {
      name: "search_nearby",
      description: "查本站資料中位置附近的設施，依使用者需求模式排序（符合的在前），附每筆的狀態與符合程度。",
      parameters: {
        type: "object",
        properties: {
          types: { type: "array", items: { type: "string", enum: Object.keys(TYPES) }, minItems: 1, maxItems: 3, description: "設施類型代碼" },
          place: { type: "string", description: "使用者說的捷運站名或臺北市行政區（例如：市政府、大安區）。使用者沒說就不要填，網站會用他的位置。" },
          radius_m: { type: "integer", enum: RADII, description: "搜尋半徑（公尺），預設依模式" },
          mode: { type: "string", enum: Object.keys(MODES), description: "使用者這次說明的身分或需求；沒說就不要填，網站用他選的模式" },
          only_fit: { type: "boolean", description: "true：排除確定不符合需求或官方標示不能用的設施" },
        },
        required: ["types"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "facility_status",
      description: "查某個設施的官方狀態、今天與之後的維修排程、資料品質與資料來源。id 必須來自先前的工具結果或對話裡的推薦。",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
  },
  {
    type: "function",
    function: {
      name: "find_alternatives",
      description: "某個設施不能用或使用者想要別的選擇時，找附近可以替代的設施（依需求、狀態、距離、資料品質評分）。",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
  },
  {
    type: "function",
    function: {
      name: "answer",
      description: "回覆使用者。每個問題最後都要呼叫一次。",
      parameters: {
        type: "object",
        properties: {
          reply: { type: "string", description: "一到三句話" },
          picks: {
            type: "array",
            maxItems: 3,
            items: {
              type: "object",
              properties: { id: { type: "integer" }, reason: { type: "string", description: "30 字內，只根據工具結果的欄位" } },
              required: ["id", "reason"],
            },
          },
          need_location: { type: "boolean", description: "需要使用者提供位置才能回答時為 true" },
        },
        required: ["reply", "picks", "need_location"],
      },
    },
  },
];

const TOOL_NAMES = new Set(TOOLS.map((t) => t.function.name));

export const SYSTEM = `你是臺北市無障礙設施網站「AccessCity 城市無礙通」的出行助理。規則：
1. 設施、地點、狀態只能來自工具結果。不可自己編造地點、地址、電話、開放時間或狀態，也不可用你自己的知識推薦地點。
2. 一次只呼叫一個工具。要找設施先呼叫 search_nearby；問某個設施能不能用呼叫 facility_status；設施不能用或想要別的選擇呼叫 find_alternatives。
3. 位置：使用者說了捷運站名或行政區就填 place；沒說就不填（網站用他提供的位置）。工具回 need_location 時，呼叫 answer，need_location=true，請他按「使用我的位置」或說出附近的捷運站或行政區。工具回 unknown_place 時，請他改說捷運站名或臺北市行政區。
4. 使用者常描述處境而不是設施名稱，請推論需要的設施與模式，例如：坐輪椅→mode=wheelchair；推嬰兒車、換尿布→family_toilet；阿嬤腳不方便→mode=elderly 與電梯、廁所；好渴→drinking_fountain、water_refill；有人昏倒→aed，回覆第一句請先提醒撥打 119。
5. 最後一定呼叫 answer。reply 一到三句：說明找到什麼與要注意的事（狀態未知要說請以現場為準；符合程度是資料不足就說資料不足，不可說成符合）。picks 最多 3 個，id 只能用這一輪工具結果裡的 id；優先 fit=符合，不挑 fit=不符合（除非沒有其他選擇）。reason 30 字內。
6. 與找設施、出門無關的問題（天氣、聊天、寫作業等），answer 簡短說明你只能幫忙找臺北市的公共與無障礙設施，picks 給空陣列。
7. 只用使用者的語言回覆，中文一律用繁體中文。`;

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const CALL_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** 檢查網頁送來的對話；格式不對回 null（400） */
export function sanitizeMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > 30) return null;
  const out = [];
  let total = 0;
  const openCalls = new Set();
  for (const m of input) {
    if (!m || typeof m !== "object") return null;
    if (m.role === "user") {
      if (typeof m.content !== "string" || !m.content.trim() || m.content.length > 300) return null;
      out.push({ role: "user", content: m.content.trim() });
    } else if (m.role === "assistant") {
      if (m.content != null && typeof m.content !== "string") return null;
      const content = str(m.content, 800);
      if (m.tool_calls === undefined) {
        out.push({ role: "assistant", content });
      } else {
        const c = Array.isArray(m.tool_calls) && m.tool_calls.length === 1 ? m.tool_calls[0] : null;
        const name = c?.function?.name;
        const args = c?.function?.arguments;
        if (!c || !CALL_ID.test(String(c.id)) || !TOOL_NAMES.has(name) || name === "answer" || typeof args !== "string" || args.length > 600) return null;
        openCalls.add(c.id);
        out.push({ role: "assistant", content: content || null, tool_calls: [{ id: c.id, type: "function", function: { name, arguments: args } }] });
      }
    } else if (m.role === "tool") {
      if (!openCalls.has(m.tool_call_id) || typeof m.content !== "string" || m.content.length > 4000) return null;
      openCalls.delete(m.tool_call_id);
      out.push({ role: "tool", tool_call_id: m.tool_call_id, content: m.content });
    } else return null;
    total += JSON.stringify(out[out.length - 1]).length;
  }
  if (total > 20000) return null;
  if (out[0].role !== "user") return null;
  const last = out[out.length - 1].role;
  if (last !== "user" && last !== "tool") return null;
  if (openCalls.size) return null; // 每個工具呼叫都要有結果
  return out;
}

/** 最後一則使用者訊息之後的部分＝這一輪 */
function currentTurn(messages) {
  let i = messages.length - 1;
  while (i >= 0 && messages[i].role !== "user") i--;
  return messages.slice(i + 1);
}

/** 這一輪工具結果裡出現過的設施編號：任何物件的整數 id 欄位 */
export function allowedIds(messages) {
  const ids = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      if (Number.isInteger(v.id)) ids.add(v.id);
      Object.values(v).forEach(walk);
    }
  };
  for (const m of currentTurn(messages)) {
    if (m.role !== "tool") continue;
    try {
      walk(JSON.parse(m.content));
    } catch {
      /* 不是 JSON 的結果不提供編號 */
    }
  }
  return ids;
}

function contextLine(ctx, lastUser) {
  const mode = typeof ctx?.mode === "string" && Object.hasOwn(ALL_MODES, ctx.mode) ? ALL_MODES[ctx.mode] : "一般市民";
  const loc = ctx?.location_known ? `已提供（${str(ctx.location_label, 40) || "使用者的位置"}）` : "未提供（預設的臺北車站不算）";
  return `\n\n目前狀況：使用者選的模式＝${mode}；使用者位置＝${loc}。\n回覆語言：${replyLanguage(lastUser)}。`;
}

function parseArgs(raw) {
  if (raw && typeof raw === "object") return raw;
  try {
    const v = JSON.parse(raw ?? "{}");
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** 只留每個工具認得的參數；類型、模式、半徑不合法的值丟掉（網頁端還會再檢查一次） */
export function sanitizeToolArgs(name, args) {
  if (name === "search_nearby") {
    const out = { types: [...new Set((Array.isArray(args.types) ? args.types : []).filter((t) => Object.hasOwn(TYPES, t)))].slice(0, 3) };
    const place = str(args.place, 30).trim();
    if (place) out.place = place;
    if (RADII.includes(args.radius_m)) out.radius_m = args.radius_m;
    if (typeof args.mode === "string" && Object.hasOwn(MODES, args.mode)) out.mode = args.mode;
    if (args.only_fit === true) out.only_fit = true;
    return out;
  }
  const id = Number(args.id);
  return Number.isInteger(id) && id > 0 ? { id } : null;
}

/** 把 Groq 的回覆整理成給網頁的格式 */
export function normalize(data, messages, callIndex = 0) {
  const msg = data?.choices?.[0]?.message;
  const call = Array.isArray(msg?.tool_calls) ? msg.tool_calls[0] : null;
  if (!call) {
    // 沒有呼叫工具：把文字當成回覆，不帶推薦
    const reply = str(msg?.content, 500).trim();
    return reply ? { type: "answer", reply, picks: [], need_location: false } : null;
  }
  const name = call.function?.name;
  const args = parseArgs(call.function?.arguments);
  if (!TOOL_NAMES.has(name) || !args) return null;
  if (name === "answer") {
    const ok = allowedIds(messages);
    const seen = new Set();
    const picks = (Array.isArray(args.picks) ? args.picks : [])
      .map((p) => ({ id: Number(p?.id), reason: str(p?.reason, 80) }))
      .filter((p) => ok.has(p.id) && !seen.has(p.id) && seen.add(p.id))
      .slice(0, 3);
    return { type: "answer", reply: str(args.reply, 500).trim(), picks, need_location: args.need_location === true };
  }
  const clean = sanitizeToolArgs(name, args);
  if (!clean) return null;
  const id = CALL_ID.test(String(call.id)) ? String(call.id) : `call_${callIndex}`;
  return { type: "tool", call: { id, name, arguments: clean } };
}

export async function POST(request) {
  const body = await readBody(request);
  if (!body) return json({ error: "forbidden" }, 403);
  const messages = sanitizeMessages(body.messages);
  if (!messages) return json({ error: "bad request" }, 400);
  const rounds = currentTurn(messages).filter((m) => m.role === "tool").length;
  const final = body.final === true || rounds >= MAX_TOOL_ROUNDS;
  const lastUser = [...messages].reverse().find((m) => m.role === "user").content;

  const payload = (toolChoice) => ({
    messages: [{ role: "system", content: SYSTEM + contextLine(body.context, lastUser) }, ...messages],
    tools: TOOLS,
    tool_choice: toolChoice,
    max_tokens: 1200, // 推理模型的思考也算在內
    reasoning_effort: "low",
    temperature: 0.2,
  });
  let out = await groqRequest(payload(final ? { type: "function", function: { name: "answer" } } : "required"), { timeoutMs: 20000, feature: "chat" });
  // 萬一模型不接受指定工具：改由模型自己決定，再試一次
  if (out.error === "upstream" && out.status === 400 && /tool_choice/i.test(out.detail ?? "")) out = await groqRequest(payload("auto"), { timeoutMs: 20000, feature: "chat" });

  if (out.error === "busy") return json({ error: "busy", retry_after: out.retryAfter ?? null }, 503);
  if (out.error === "no_key") return json({ error: "not configured" }, 503);
  if (out.error) return json({ error: "upstream" }, 502);
  const result = normalize(out.data, messages, rounds);
  if (!result) return json({ error: "upstream" }, 502);
  return json(result);
}
