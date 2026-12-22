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

export async function GET() {
  const res = await fetch(SOURCE, { signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (!res?.ok) return json({ error: "upstream" }, 502);
  try {
    const text = (await res.text()).replace(/^\uFEFF/, "");
    const features = (JSON.parse(text).features ?? []).map(toFeature);
    const out = json({ type: "FeatureCollection", fetched_at: new Date().toISOString(), features });
    out.headers.set("Cache-Control", "public, s-maxage=600, stale-while-revalidate=300");
    return out;
  } catch (e) {
    console.error("construction parse", e.message);
    return json({ error: "upstream" }, 502);
  }
}
