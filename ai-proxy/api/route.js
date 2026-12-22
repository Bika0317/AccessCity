// 輪椅路線：OpenRouteService 的 wheelchair 路線（避開階梯、考慮坡度與路面），金鑰放在 Vercel。
//   { from: {lat,lng}, to: {lat,lng} } → { wheelchair, avoided, detour_m, skipped_detour_m, geometry, distance_m, duration_s, steps: [{ instruction, distance_m }] }
// 環境變數：ORS_API_KEY 必填（openrouteservice.org 免費註冊；API 網址已改為 api.heigit.org）
import { OPTIONS, json, readBody } from "./_lib.js";
import { avoidPolygons, loadConstruction } from "./construction.js";

export { OPTIONS };

// 路線服務只有簡體中文指引；指引用字有限，逐字換成繁體
const S2T = Object.fromEntries(
  [..."铁华转进继续达环岛东边侧门桥楼线车场汇离开过处头调弯时间区点从对应约号为与将经这该"].map((c, i) => [c, "鐵華轉進繼續達環島東邊側門橋樓線車場匯離開過處頭調彎時間區點從對應約號為與將經這該"[i]]),
);
// 轉繁體，並拿掉中文字之間多餘的空格（「向 西 前進」→「向西前進」）
export const toTraditional = (s) =>
  s.replace(/./g, (c) => S2T[c] ?? c).replace(/(?<=[\u4e00-\u9fff]) +(?=[\u4e00-\u9fff])/g, "");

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

function summarize(f) {
  const s = f.properties?.summary ?? {};
  const steps = (f.properties?.segments ?? [])
    .flatMap((seg) => seg.steps ?? [])
    .map((st) => ({ instruction: toTraditional(String(st.instruction ?? "")), distance_m: Math.round(st.distance ?? 0) }));
  return { geometry: f.geometry, distance_m: Math.round(s.distance ?? 0), duration_s: Math.round(s.duration ?? 0), steps };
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

  // 輪椅優先、找不到再改一般步行（臺北的 OSM 無障礙標註不完整，輪椅路線常斷）。
  // 每種都同時算「繞開施工」與「不繞」，繞路太遠就不繞，改為提醒。
  const ors = async (profile, avoidGeom) => {
    const r = await fetch(`https://api.heigit.org/openrouteservice/v2/directions/${profile}/geojson`, {
      method: "POST",
      headers: { Authorization: key, "Content-Type": "application/json" },
      body: JSON.stringify({
        coordinates: [from, to],
        language: "zh",
        instructions: true,
        ...(avoidGeom ? { options: { avoid_polygons: avoidGeom } } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    }).catch((e) => (console.error("ors fetch", e.name), null));
    if (!r) return { status: 0 };
    if (!r.ok) {
      console.error("ors", profile, avoidGeom ? "avoid" : "", r.status, (await r.text()).slice(0, 300));
      return { status: r.status };
    }
    try {
      return { status: 200, f: (await r.json()).features[0] };
    } catch {
      return { status: 0 };
    }
  };
  const dist = (x) => x.f?.properties?.summary?.distance ?? 0;

  let last = { status: 0 };
  for (const profile of ["wheelchair", "foot-walking"]) {
    const [plain, around] = await Promise.all([ors(profile, null), avoid ? ors(profile, avoid.geometry) : { status: 0 }]);
    last = plain;
    if (plain.status !== 200 && around.status !== 200) {
      if (plain.status === 404) continue; // 這種走法找不到路，換下一種
      break;
    }
    const extra = plain.status === 200 && around.status === 200 ? Math.round(dist(around) - dist(plain)) : null;
    // 繞路最多多走原路線的一半或 400 公尺（取大者），再多就不值得
    const worth = around.status === 200 && (extra === null || extra <= Math.max(dist(plain) * 0.5, 400));
    const chosen = worth ? around : plain;
    return json({
      ...summarize(chosen.f),
      wheelchair: profile === "wheelchair",
      avoided: worth ? avoid.count : 0, // 為了避開施工而考慮的施工處數
      detour_m: worth ? Math.max(0, extra ?? 0) : 0, // 繞開施工多走的距離
      skipped_detour_m: !worth && extra !== null ? extra : null, // 繞開要多走太多而沒繞
    });
  }
  return json({ error: last.status === 404 ? "no route" : "upstream" }, last.status === 404 ? 404 : 502);
}
