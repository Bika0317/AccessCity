// 共用：來源檢查、CORS、呼叫 Groq。底線開頭的檔案 Vercel 不會當成 API 網址。
import { logAiUsage } from "./_supabase.js";

const ORIGIN = process.env.ALLOWED_ORIGIN ?? "https://bika0317.github.io";

const CORS = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization", // Authorization：後台的登入 token
  Vary: "Origin",
};

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

// 瀏覽器送 JSON 前的預檢；204 不能帶內容
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

// 擋掉其他網站的瀏覽器呼叫（非瀏覽器仍可偽造，所以 Groq、OpenRouteService 都要設用量上限）
export async function readBody(request) {
  if (request.headers.get("origin") !== ORIGIN) return null;
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

/**
 * 送一次 Groq chat completions。免費方案每分鐘 10 次、每天 100 次：
 * 被限流（429）且要等的時間不長（8 秒內）就等完重試一次；要等更久（例如當天額度用完）就回 busy。
 * 回傳 { data } 或 { error: "no_key" | "busy" | "upstream", status?, detail? }
 * feature：哪個功能用的（chat／ask／reports），記進 Supabase 的 ai_usage 給後台看；不記內容。
 */
export async function groqRequest(payload, { timeoutMs = 15000, feature = "other" } = {}) {
  const started = Date.now();
  const model = process.env.GROQ_MODEL ?? "openai/gpt-oss-20b";
  const log = async (out, extra = {}) => {
    await logAiUsage({
      feature: ["chat", "ask", "reports"].includes(feature) ? feature : "other",
      outcome: out.data ? "ok" : out.error,
      http_status: out.status ?? (out.data ? 200 : null),
      model: model.slice(0, 80),
      latency_ms: Date.now() - started,
      ...extra,
    });
    return out;
  };
  const key = process.env.GROQ_API_KEY ?? process.env.groq;
  if (!key) return log({ error: "no_key" });
  let res = null;
  let retried = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, ...payload }),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((e) => (console.error("groq fetch", e.name), null));
    if (res?.status !== 429) break;
    const text = await res.text();
    const wait = Number(res.headers.get("retry-after") ?? /try again in ([\d.]+)s/.exec(text)?.[1] ?? NaN);
    console.error("groq 429, wait", wait);
    if (attempt > 0 || !(wait <= 8))
      return log({ error: "busy", status: 429, retryAfter: Number.isFinite(wait) ? Math.ceil(wait) : null }, { retried });
    retried = true;
    await new Promise((r) => setTimeout(r, wait * 1000 + 200));
  }
  if (!res?.ok) {
    const detail = res ? (await res.text()).slice(0, 500) : "";
    if (res) console.error("groq", res.status, detail.slice(0, 300));
    return log({ error: "upstream", status: res?.status ?? 0, detail }, { retried });
  }
  try {
    const data = await res.json();
    const u = data?.usage ?? {};
    const n = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
    return log({ data }, { retried, prompt_tokens: n(u.prompt_tokens), completion_tokens: n(u.completion_tokens), total_tokens: n(u.total_tokens) });
  } catch (e) {
    console.error("groq parse", e.message);
    return log({ error: "upstream", status: 200 }, { retried });
  }
}

/** 呼叫 Groq，回傳解析好的 JSON 物件；失敗回 null */
export async function groqJson(system, user, feature = "other") {
  const out = await groqRequest({
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_object" },
    max_tokens: 1500, // 推理模型的思考也算在內
    reasoning_effort: "low",
    temperature: 0.2,
  }, { feature });
  if (!out.data) return null;
  try {
    return JSON.parse(out.data.choices[0].message.content);
  } catch (e) {
    console.error("groq parse", e.message);
    return null;
  }
}

/** 依文字判斷回覆語言；模型常忽略「跟著使用者語言」的指示，所以明確告訴它 */
export function replyLanguage(text) {
  if (/[\u3040-\u30ff]/.test(text)) return "日本語";
  if (/[\uac00-\ud7af]/.test(text)) return "한국어";
  if (/[\u4e00-\u9fff]/.test(text)) return "繁體中文";
  if (/[a-z]/i.test(text)) return "English";
  return "繁體中文";
}
