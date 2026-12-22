// 施工資訊：由 Groq 中繼站代抓市府「今日施工」（約 10 分鐘更新），在瀏覽器判斷離設施、離路線多近。
export interface ConstructionProps {
  id: string;
  kind: string;
  purpose: string | null;
  item: string | null;
  district: string | null;
  addr: string | null;
  start: string | null;
  end: string | null;
  hours: string | null;
  agency: string | null;
  blocks: boolean;
}
export type Construction = GeoJSON.Feature<GeoJSON.Geometry, ConstructionProps>;
export type ConstructionCollection = GeoJSON.FeatureCollection<GeoJSON.Geometry, ConstructionProps>;

const ENDPOINT = process.env.NEXT_PUBLIC_AI_ENDPOINT ?? "";

export async function fetchConstruction(signal?: AbortSignal): Promise<ConstructionCollection | null> {
  if (!ENDPOINT) return null;
  try {
    const res = await fetch(ENDPOINT.replace(/\/ask$/, "/construction"), { signal });
    return res.ok ? ((await res.json()) as ConstructionCollection) : null;
  } catch {
    return null;
  }
}

type XY = [number, number];

// 把幾何拆成線段（點視為長度 0 的線段）
function segments(g: GeoJSON.Geometry): [XY, XY][] {
  const lines = (c: XY[]): [XY, XY][] => (c.length === 1 ? [[c[0], c[0]]] : c.slice(1).map((p, i) => [c[i], p]));
  switch (g.type) {
    case "Point":
      return lines([g.coordinates as XY]);
    case "MultiPoint":
      return (g.coordinates as XY[]).flatMap((p) => lines([p]));
    case "LineString":
      return lines(g.coordinates as XY[]);
    case "MultiLineString":
    case "Polygon":
      return (g.coordinates as XY[][]).flatMap(lines);
    case "MultiPolygon":
      return (g.coordinates as XY[][][]).flat().flatMap(lines);
    default:
      return [];
  }
}

/** 點到線段的距離（公尺），小範圍內用平面近似 */
function pointToSegment([px, py]: XY, [a, b]: [XY, XY]): number {
  const kx = 111320 * Math.cos((py * Math.PI) / 180);
  const ky = 110540;
  const [ax, ay, bx, by, x, y] = [a[0] * kx, a[1] * ky, b[0] * kx, b[1] * ky, px * kx, py * ky];
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

export function distanceTo(point: XY, f: Construction): number {
  return Math.min(Infinity, ...segments(f.geometry).map((s) => pointToSegment(point, s)));
}

/** 離某點 radius 公尺內的施工，近到遠 */
export function constructionNear(point: XY, fc: ConstructionCollection | null, radius = 150) {
  return (fc?.features ?? [])
    .map((f) => ({ f, d: distanceTo(point, f) }))
    .filter((x) => x.d <= radius)
    .sort((a, b) => a.d - b.d);
}

/** 路線經過（距路線頂點 radius 公尺內）的施工 */
export function constructionOnRoute(line: GeoJSON.LineString, fc: ConstructionCollection | null, radius = 30): Construction[] {
  // shortcut: 只量路線頂點到施工的距離，頂點很稀時可能漏掉；路線點通常每數十公尺一個，夠用
  const pts = line.coordinates as XY[];
  return (fc?.features ?? []).filter((f) => pts.some((p) => distanceTo(p, f) <= radius));
}
