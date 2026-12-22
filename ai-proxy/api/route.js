// 輪椅路線：OpenRouteService 的 wheelchair 路線（避開階梯、考慮坡度與路面），金鑰放在 Vercel。
//   { from: {lat,lng}, to: {lat,lng} } → { wheelchair, avoided, geometry, distance_m, duration_s, steps: [{ instruction, distance_m }] }
// 環境變數：ORS_API_KEY 必填（openrouteservice.org 免費註冊；API 網址已改為 api.heigit.org）
import { OPTIONS, json, readBody } from "./_lib.js";
import { avoidPolygons, loadConstruction } from "./construction.js";

export { OPTIONS };

// 路線服務只有簡體中文指引；指引用字有限，逐字換成繁體
const S2T = Object.fromEntries(
  [..."转进继续达环岛东边侧门桥楼线车场汇离开过处头调弯时间区点从对应约号为与将经这该"].map((c, i) => [c, "轉進繼續達環島東邊側門橋樓線車場匯離開過處頭調彎時間區點從對應約號為與將經這該"[i]]),
);
export const toTraditional = (s) => s.replace(/./g, (c) => S2T[c] ?? c);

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

  // 繞開起終點附近（外擴約 1 公里）的今日施工
  const pad = 0.01;
  const box = [Math.min(from[0], to[0]) - pad, Math.min(from[1], to[1]) - pad, Math.max(from[0], to[0]) + pad, Math.max(from[1], to[1]) + pad];
  const avoid = avoidPolygons((await loadConstruction()) ?? [], box);

  // 依序嘗試：輪椅＋繞施工、輪椅、步行＋繞施工、步行。
  // 臺北的 OSM 無障礙標註不完整，輪椅路線常斷；施工區塊太多也可能讓路線無解或被拒（400）。
  const tries = [];
  for (const profile of ["wheelchair", "foot-walking"]) {
    if (avoid) tries.push({ profile, avoid: avoid.geometry });
    tries.push({ profile, avoid: null });
  }
  let res = null;
  let wheelchair = true;
  let avoided = 0; // 繞開的施工處數
  for (const t of tries) {
    wheelchair = t.profile === "wheelchair";
    avoided = t.avoid ? avoid.count : 0;
    res = await fetch(`https://api.heigit.org/openrouteservice/v2/directions/${t.profile}/geojson`, {
      method: "POST",
      headers: { Authorization: key, "Content-Type": "application/json" },
      body: JSON.stringify({
        coordinates: [from, to],
        language: "zh",
        instructions: true,
        ...(t.avoid ? { options: { avoid_polygons: t.avoid } } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    }).catch((e) => (console.error("ors fetch", e.name), null));
    if (res?.ok) break;
    if (res) console.error("ors", t.profile, avoided ? "avoid" : "", res.status, (await res.text()).slice(0, 300));
    // 找不到路（404）或繞施工的區域被拒（400）才換下一種；其他錯誤直接放棄
    if (!(res?.status === 404 || (res?.status === 400 && t.avoid))) break;
  }
  if (!res) return json({ error: "upstream" }, 502);
  if (!res.ok) return json({ error: res.status === 404 ? "no route" : "upstream" }, res.status === 404 ? 404 : 502);
  try {
    const f = (await res.json()).features[0];
    const s = f.properties.summary ?? {};
    const steps = (f.properties.segments ?? [])
      .flatMap((seg) => seg.steps ?? [])
      .map((st) => ({ instruction: toTraditional(String(st.instruction ?? "")), distance_m: Math.round(st.distance ?? 0) }));
    return json({ wheelchair, avoided, geometry: f.geometry, distance_m: Math.round(s.distance ?? 0), duration_s: Math.round(s.duration ?? 0), steps });
  } catch (e) {
    console.error("ors parse", e.message);
    return json({ error: "upstream" }, 502);
  }
}
