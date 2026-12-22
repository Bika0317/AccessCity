// 臺北市今日施工（市府每 10 分鐘更新）：代抓、TWD97 轉經緯度、拿掉包商人名與電話。
// 市府的檔案沒有開放跨網站讀取，所以由這裡轉手；Vercel 快取 10 分鐘，不會一直打市府。
//   GET → GeoJSON FeatureCollection，properties: { id, kind, purpose, item, district, addr, start, end, hours, agency, blocks }
import { OPTIONS, json } from "./_lib.js";

export { OPTIONS };

const SOURCE = "https://tpnco.blob.core.windows.net/blobfs/Appwork.json";
const KIND = { 0: "施工", 3: "銑鋪", 4: "搶修", 5: "道路維護", 6: "人手孔施工", B: "建案公設復舊" };

// TWD97 TM2（EPSG:3826，中央經線 121°）反算 WGS84，GRS80 橢球
export function twd97ToWgs84(x, y) {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const k0 = 0.9999;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const n = f / (2 - f);
  const mu = (y / k0) / (a * (1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256));
  const phi1 =
    mu +
    ((3 * n) / 2 - (27 * n ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * n ** 2) / 16 - (55 * n ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * n ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * n ** 4) / 512) * Math.sin(8 * mu);
  const s = Math.sin(phi1);
  const c = Math.cos(phi1);
  const t = Math.tan(phi1);
  const N1 = a / Math.sqrt(1 - e2 * s * s);
  const R1 = (a * (1 - e2)) / (1 - e2 * s * s) ** 1.5;
  const C1 = ep2 * c * c;
  const T1 = t * t;
  const D = (x - 250000) / (N1 * k0);
  const lat =
    phi1 -
    ((N1 * t) / R1) *
      (D ** 2 / 2 - ((5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * ep2) * D ** 4) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * ep2 - 3 * C1 ** 2) * D ** 6) / 720);
  const lng =
    (121 * Math.PI) / 180 +
    (D - ((1 + 2 * T1 + C1) * D ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * ep2 + 24 * T1 ** 2) * D ** 5) / 120) / c;
  return [Number(((lng * 180) / Math.PI).toFixed(6)), Number(((lat * 180) / Math.PI).toFixed(6))];
}

// 民國日期「115/12/11」→「2026-12-11」
function rocDate(s) {
  const m = /^(\d{2,3})\/(\d{1,2})\/(\d{1,2})/.exec(String(s ?? ""));
  return m ? `${Number(m[1]) + 1911}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : null;
}

const conv = (p) => (Array.isArray(p) && typeof p[0] === "number" ? twd97ToWgs84(p[0], p[1]) : p.map(conv));

export function toFeature(f) {
  const p = f.properties ?? {};
  const type = String(p.Positions_type ?? "");
  const geometry =
    ["MultiLineString", "MultiPolygon", "MultiPoint", "LineString", "Polygon"].includes(type) && Array.isArray(p.Positions)
      ? { type, coordinates: conv(p.Positions) }
      : { type: "Point", coordinates: twd97ToWgs84(Number(p.X), Number(p.Y)) };
  return {
    type: "Feature",
    geometry,
    properties: {
      id: String(p.Ac_no ?? ""),
      kind: KIND[p.AppMode] ?? "施工",
      purpose: p.NPurp || null,
      item: p.WItem || null,
      district: p.C_Name ? `${p.C_Name}區` : null,
      addr: p.Addr || null,
      start: rocDate(p.Cb_Da),
      end: rocDate(p.Ce_Da),
      hours: p.Co_Ti || null,
      agency: p.App_Name || null,
      blocks: p.IsBlock === "是", // 是否封閉道路
    },
  };
}

/** 抓市府今日施工並轉成 GeoJSON features；失敗回 null */
export async function loadConstruction() {
  const res = await fetch(SOURCE, { signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (!res?.ok) return null;
  try {
    const text = (await res.text()).replace(/^\uFEFF/, "");
    return (JSON.parse(text).features ?? []).map(toFeature);
  } catch (e) {
    console.error("construction parse", e.message);
    return null;
  }
}

// 施工線段、點換成路線服務能避開的多邊形（回傳 { geometry, count }，count 為涉及的施工處數）：每段線往兩側各擴 HALF 公尺成長方形
const HALF = 8;
export function avoidPolygons(features, [minLng, minLat, maxLng, maxLat]) {
  const ky = 110540;
  const polys = [];
  let count = 0;
  const inBox = ([x, y]) => x >= minLng && x <= maxLng && y >= minLat && y <= maxLat;
  const rect = (a, b) => {
    const kx = 111320 * Math.cos((a[1] * Math.PI) / 180);
    let dx = (b[0] - a[0]) * kx;
    let dy = (b[1] - a[1]) * ky;
    const len = Math.hypot(dx, dy);
    // 點或極短的線：當成 16 公尺見方
    const [ux, uy] = len < 1 ? [1, 0] : [dx / len, dy / len];
    const ex = [a[0] - (ux * HALF) / kx, a[1] - (uy * HALF) / ky];
    const ez = [b[0] + (ux * HALF) / kx, b[1] + (uy * HALF) / ky];
    const nx = (-uy * HALF) / kx;
    const ny = (ux * HALF) / ky;
    const ring = [
      [ex[0] + nx, ex[1] + ny],
      [ez[0] + nx, ez[1] + ny],
      [ez[0] - nx, ez[1] - ny],
      [ex[0] - nx, ex[1] - ny],
    ];
    polys.push([[...ring, ring[0]].map(([x, y]) => [Number(x.toFixed(6)), Number(y.toFixed(6))])]);
  };
  for (const f of features) {
    const g = f.geometry;
    const lines =
      g.type === "Point" ? [[g.coordinates]]
      : g.type === "MultiPoint" ? g.coordinates.map((p) => [p])
      : g.type === "LineString" ? [g.coordinates]
      : g.type === "MultiLineString" || g.type === "Polygon" ? g.coordinates
      : g.type === "MultiPolygon" ? g.coordinates.flat()
      : [];
    const hit = lines.filter((line) => line.some(inBox));
    if (hit.length) count++;
    for (const line of hit) {
      if (line.length === 1) rect(line[0], line[0]);
      for (let i = 1; i < line.length; i++) rect(line[i - 1], line[i]);
    }
  }
  return polys.length ? { geometry: { type: "MultiPolygon", coordinates: polys }, count } : null;
}

export async function GET() {
  const features = await loadConstruction();
  if (!features) return json({ error: "upstream" }, 502);
  const out = json({ type: "FeatureCollection", fetched_at: new Date().toISOString(), features });
  out.headers.set("Cache-Control", "public, s-maxage=600, stale-while-revalidate=300");
  return out;
}
