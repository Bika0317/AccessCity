// 輪椅路線：OpenRouteService 的 wheelchair 路線（避開階梯、考慮坡度與路面），金鑰放在 Vercel。
//   { from: {lat,lng}, to: {lat,lng} } → { wheelchair, geometry, distance_m, duration_s, steps: [{ instruction, distance_m }] }
// 環境變數：ORS_API_KEY 必填（openrouteservice.org 免費註冊；API 網址已改為 api.heigit.org）
import { OPTIONS, json, readBody } from "./_lib.js";

export { OPTIONS };

const MAX_KM = 10; // 只做步行範圍內的路線，也避免被拿去濫用

export function point(p) {
  const lat = Number(p?.lat);
  const lng = Number(p?.lng);
  // 臺灣本島範圍
  return lat >= 21.8 && lat <= 25.4 && lng >= 119.9 && lng <= 122.1 ? [lng, lat] : null;
}

function km([a, b], [c, d]) {
  const r = Math.PI / 180;
  const x = (c - a) * r * Math.cos(((b + d) / 2) * r);
  const y = (d - b) * r;
  return Math.hypot(x, y) * 6371;
}

export async function POST(request) {
  const body = await readBody(request);
  if (!body) return json({ error: "forbidden" }, 403);
  const key = process.env.ORS_API_KEY;
  if (!key) return json({ error: "not configured" }, 503);
  const from = point(body.from);
  const to = point(body.to);
  if (!from || !to) return json({ error: "bad request" }, 400);
  if (km(from, to) > MAX_KM) return json({ error: "too far" }, 400);

  // 臺北的 OSM 無障礙標註不完整，輪椅路線常斷；找不到時退回一般步行路線並標明
  let res = null;
  let wheelchair = true;
  for (const profile of ["wheelchair", "foot-walking"]) {
    wheelchair = profile === "wheelchair";
    res = await fetch(`https://api.heigit.org/openrouteservice/v2/directions/${profile}/geojson`, {
      method: "POST",
      headers: { Authorization: key, "Content-Type": "application/json" },
      body: JSON.stringify({ coordinates: [from, to], language: "zh", instructions: true }),
      signal: AbortSignal.timeout(15000),
    }).catch((e) => (console.error("ors fetch", e.name), null));
    if (res?.ok) break;
    if (res) console.error("ors", profile, res.status, (await res.text()).slice(0, 300));
    if (res?.status !== 404) break; // 只有「找不到路」才換下一種
  }
  if (!res) return json({ error: "upstream" }, 502);
  if (!res.ok) return json({ error: res.status === 404 ? "no route" : "upstream" }, res.status === 404 ? 404 : 502);
  try {
    const f = (await res.json()).features[0];
    const s = f.properties.summary ?? {};
    const steps = (f.properties.segments ?? [])
      .flatMap((seg) => seg.steps ?? [])
      .map((st) => ({ instruction: String(st.instruction ?? ""), distance_m: Math.round(st.distance ?? 0) }));
    return json({ wheelchair, geometry: f.geometry, distance_m: Math.round(s.distance ?? 0), duration_s: Math.round(s.duration ?? 0), steps });
  } catch (e) {
    console.error("ors parse", e.message);
    return json({ error: "upstream" }, 502);
  }
}
