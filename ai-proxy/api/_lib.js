// 共用：來源檢查、CORS、呼叫 Groq。底線開頭的檔案 Vercel 不會當成 API 網址。
const ORIGIN = process.env.ALLOWED_ORIGIN ?? "https://bika0317.github.io";

const CORS = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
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

/** 呼叫 Groq，回傳解析好的 JSON 物件；失敗回 null */
export async function groqJson(system, user) {
  const key = process.env.GROQ_API_KEY ?? process.env.groq;
  if (!key) return null;
  // 免費方案每分鐘只有 10 次；被限流（429）且要等的時間不長，就等完重試一次
  let res = null;
  for (let attempt = 0; attempt < 2; attempt++) {
  res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL ?? "openai/gpt-oss-20b",
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
      max_tokens: 1500, // 推理模型的思考也算在內
      reasoning_effort: "low",
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(15000),
  }).catch((e) => (console.error("groq fetch", e.name), null));
  if (res?.status !== 429 || attempt > 0) break;
  const text = await res.text();
  const wait = Number(res.headers.get("retry-after") ?? /try again in ([\d.]+)s/.exec(text)?.[1] ?? NaN);
  console.error("groq 429, wait", wait);
  if (!(wait <= 8)) return null;
  await new Promise((r) => setTimeout(r, wait * 1000 + 200));
  }
  if (!res?.ok) {
    if (res) console.error("groq", res.status, (await res.text()).slice(0, 300));
    return null;
  }
  try {
    const data = await res.json();
    return JSON.parse(data.choices[0].message.content);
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
