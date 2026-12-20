import type { FacilityDetail, FacilityType, LatLng, NearbyResult, Overview } from "./types";

const BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

async function get<T>(path: string, params?: URLSearchParams, signal?: AbortSignal): Promise<T> {
  const url = `${BASE}${path}${params && params.toString() ? `?${params}` : ""}`;
  let res: Response;
  try {
    res = await fetch(url, { signal, headers: { Accept: "application/json" } });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("無法連線到後端服務，請確認後端已啟動。");
  }
  if (!res.ok) {
    let detail = `伺服器回應錯誤（${res.status}）`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") detail = body.detail;
    } catch {
      /* 保留預設訊息 */
    }
    throw new ApiError(detail, res.status);
  }
  return res.json() as Promise<T>;
}

export function fetchOverview(signal?: AbortSignal) {
  return get<Overview>("/api/analytics/overview", undefined, signal);
}

export function fetchNearby(center: LatLng, radiusM: number, types: FacilityType[], signal?: AbortSignal) {
  const p = new URLSearchParams({
    lat: center.lat.toFixed(6),
    lng: center.lng.toFixed(6),
    radius_m: String(radiusM),
    limit: "100",
  });
  types.forEach((t) => p.append("type", t));
  return get<NearbyResult>("/api/facilities/nearby", p, signal);
}

export function fetchGeojson(types: FacilityType[], signal?: AbortSignal) {
  const p = new URLSearchParams();
  types.forEach((t) => p.append("type", t));
  return get<GeoJSON.FeatureCollection>("/api/facilities/geojson", p, signal);
}

export function fetchFacility(id: number, from: LatLng | null, signal?: AbortSignal) {
  const p = new URLSearchParams();
  if (from) {
    p.set("lat", from.lat.toFixed(6));
    p.set("lng", from.lng.toFixed(6));
  }
  return get<FacilityDetail>(`/api/facilities/${id}`, p, signal);
}
