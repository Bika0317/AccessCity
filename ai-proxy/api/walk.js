// 實際步行時間：OpenRouteService matrix（foot-walking），一次算一個起點到多個設施的道路距離與時間。
//   { from: {lat,lng}, to: [{lat,lng}, ...最多 25 個] } → { items: [{ distance_m, duration_s } | null, ...] }
// null 代表找不到可走的路。環境變數：ORS_API_KEY
import { OPTIONS, json, readBody } from "./_lib.js";
import { point } from "./route.js";

export { OPTIONS };

export async function POST(request) {
  const body = await readBody(request);
  if (!body) return json({ error: "forbidden" }, 403);
  const key = process.env.ORS_API_KEY;
  if (!key) return json({ error: "not configured" }, 503);
  const from = point(body.from);
  const to = Array.isArray(body.to) ? body.to.map(point) : [];
  if (!from || to.length === 0 || to.length > 25 || to.some((p) => !p)) return json({ error: "bad request" }, 400);

  const res = await fetch("https://api.heigit.org/openrouteservice/v2/matrix/foot-walking", {
    method: "POST",
    headers: { Authorization: key, "Content-Type": "application/json" },
    body: JSON.stringify({
      locations: [from, ...to],
      sources: [0],
      destinations: to.map((_, i) => i + 1),
      metrics: ["distance", "duration"],
    }),
    signal: AbortSignal.timeout(15000),
  }).catch((e) => (console.error("ors matrix fetch", e.name), null));
  if (!res?.ok) {
    if (res) console.error("ors matrix", res.status, (await res.text()).slice(0, 300));
    return json({ error: "upstream" }, 502);
  }
  try {
    const m = await res.json();
    const items = to.map((_, i) => {
      const d = m.distances?.[0]?.[i];
      const t = m.durations?.[0]?.[i];
      return typeof d === "number" && typeof t === "number" ? { distance_m: Math.round(d), duration_s: Math.round(t) } : null;
    });
    return json({ items });
  } catch (e) {
    console.error("ors matrix parse", e.message);
    return json({ error: "upstream" }, 502);
  }
}
