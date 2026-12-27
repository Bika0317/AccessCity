"use client";

import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MLMap, StyleSpecification } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { TYPE_COLORS, TYPE_SHORT } from "@/lib/format";
import type { LatLng } from "@/lib/types";

const STYLE_URL = process.env.NEXT_PUBLIC_MAP_STYLE_URL ?? "https://tiles.openfreemap.org/styles/liberty";

// MapLibre 預設從自己的 chunk 位置推算 worker 網址，打包後會指到不存在的檔案（地圖空白）。
// 改用 new URL 讓建置工具把 worker 當靜態資源輸出，網址自動含 basePath 與雜湊。
maplibregl.setWorkerUrl(new URL("../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

// 底圖載不到時仍要能顯示設施點，用純色背景代替
const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#efe9e1" } }],
};

interface Props {
  data: GeoJSON.FeatureCollection | null;
  center: LatLng;
  userLocation: LatLng | null;
  selectedId: number | null;
  flyToKey: number; // 每次遞增就把地圖移到 center
  focusPoint: (LatLng & { key: number }) | null; // 選到設施時移過去，不改搜尋中心
  onSelect: (id: number) => void;
  onCenterChange: (c: LatLng) => void;
  route?: GeoJSON.LineString | null; // 輪椅路線
  construction?: GeoJSON.FeatureCollection | null; // 今日施工
  highlights?: Highlight[]; // AI 推薦的地點：編號與清單相同，不受類型篩選與聚合影響
}

export interface Highlight {
  id: number;
  lat: number;
  lng: number;
  rank: number;
}

const typeColorExpr = [
  "match",
  ["get", "type"],
  ...Object.entries(TYPE_COLORS).flat(),
  "#6b625a",
] as unknown as maplibregl.ExpressionSpecification;

const typeShortExpr = [
  "match",
  ["get", "type"],
  ...Object.entries(TYPE_SHORT).flat(),
  "",
] as unknown as maplibregl.ExpressionSpecification;

export default function MapView({
  data,
  center,
  userLocation,
  selectedId,
  flyToKey,
  focusPoint,
  onSelect,
  onCenterChange,
  route = null,
  construction = null,
  highlights = [],
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const userMarker = useRef<maplibregl.Marker | null>(null);
  const [ready, setReady] = useState(false);
  const [baseMapFailed, setBaseMapFailed] = useState(false);
  const cb = useRef({ onSelect, onCenterChange });
  cb.current = { onSelect, onCenterChange };

  useEffect(() => {
    let cancelled = false;
    let map: MLMap | null = null;

    (async () => {
      let style: StyleSpecification | string = STYLE_URL;
      let hasGlyphs = true;
      try {
        const res = await fetch(STYLE_URL);
        if (!res.ok) throw new Error(String(res.status));
        style = (await res.json()) as StyleSpecification;
        hasGlyphs = Boolean((style as StyleSpecification).glyphs);
      } catch {
        style = FALLBACK_STYLE;
        hasGlyphs = false;
        if (!cancelled) setBaseMapFailed(true);
      }
      if (cancelled || !container.current) return;

      const m = new maplibregl.Map({
        container: container.current,
        style,
        center: [center.lng, center.lat],
        zoom: 14,
        attributionControl: { compact: true },
        locale: { "NavigationControl.ZoomIn": "放大", "NavigationControl.ZoomOut": "縮小" },
      });
      map = m;
      mapRef.current = m;
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

      m.on("load", () => {
        m.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({
          id: "route",
          type: "line",
          source: "route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#3b302a", "line-width": 6, "line-opacity": 0.85 },
        });
        // 施工範圍：橘色，面、線、點三種幾何都畫
        m.addSource("construction", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({
          id: "construction-fill",
          type: "fill",
          source: "construction",
          filter: ["==", ["geometry-type"], "Polygon"],
          paint: { "fill-color": "#ea580c", "fill-opacity": 0.3 },
        });
        m.addLayer({
          id: "construction-line",
          type: "line",
          source: "construction",
          filter: ["!=", ["geometry-type"], "Point"],
          paint: { "line-color": "#ea580c", "line-width": 4, "line-dasharray": [2, 1] },
        });
        m.addLayer({
          id: "construction-point",
          type: "circle",
          source: "construction",
          filter: ["==", ["geometry-type"], "Point"],
          paint: { "circle-color": "#ea580c", "circle-radius": 6, "circle-stroke-color": "#fff", "circle-stroke-width": 2 },
        });
        m.addSource("facilities", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
          cluster: true,
          clusterRadius: 45,
          clusterMaxZoom: 16,
        });
        m.addLayer({
          id: "clusters",
          type: "circle",
          source: "facilities",
          filter: ["has", "point_count"],
          paint: {
            "circle-color": "#5b4a40",
            "circle-radius": ["step", ["get", "point_count"], 16, 20, 22, 100, 28],
            "circle-stroke-width": 3,
            "circle-stroke-color": "#ffffff",
          },
        });
        if (hasGlyphs) {
          m.addLayer({
            id: "cluster-count",
            type: "symbol",
            source: "facilities",
            filter: ["has", "point_count"],
            layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 14 },
            paint: { "text-color": "#ffffff" },
          });
        }
        m.addLayer({
          id: "points",
          type: "circle",
          source: "facilities",
          filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-color": typeColorExpr,
            "circle-radius": 11,
            "circle-stroke-width": ["case", ["get", "is_test_data"], 3, 2],
            // 測試資料用深橘色外框提醒
            "circle-stroke-color": ["case", ["get", "is_test_data"], "#c2410c", "#ffffff"],
          },
        });
        if (hasGlyphs) {
          // 點上加單字（水、捷…），不只靠顏色分辨類型
          m.addLayer({
            id: "point-label",
            type: "symbol",
            source: "facilities",
            filter: ["!", ["has", "point_count"]],
            layout: { "text-field": typeShortExpr, "text-size": 12, "text-allow-overlap": true },
            paint: { "text-color": "#ffffff" },
          });
        }
        // 選取中的設施：外圈黑框，不只靠大小
        m.addLayer({
          id: "selected",
          type: "circle",
          source: "facilities",
          filter: ["==", ["get", "id"], -1],
          paint: {
            "circle-radius": 17,
            "circle-color": "rgba(0,0,0,0)",
            "circle-stroke-width": 4,
            "circle-stroke-color": "#3b302a",
          },
        });
        // AI 推薦：黑底白字編號的大圓點，畫在最上層，和清單編號一致
        m.addSource("picks", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({
          id: "picks",
          type: "circle",
          source: "picks",
          paint: { "circle-radius": 15, "circle-color": "#3b302a", "circle-stroke-width": 3, "circle-stroke-color": "#ffffff" },
        });
        if (hasGlyphs) {
          m.addLayer({
            id: "picks-label",
            type: "symbol",
            source: "picks",
            layout: { "text-field": ["to-string", ["get", "rank"]], "text-size": 15, "text-allow-overlap": true },
            paint: { "text-color": "#ffffff" },
          });
        }
        m.on("click", "picks", (e) => {
          const id = e.features?.[0]?.properties?.id;
          if (typeof id === "number") cb.current.onSelect(id);
        });
        m.on("click", "points", (e) => {
          const id = e.features?.[0]?.properties?.id;
          if (typeof id === "number") cb.current.onSelect(id);
        });
        m.on("click", "clusters", async (e) => {
          const f = e.features?.[0];
          if (!f) return;
          const src = m.getSource("facilities") as GeoJSONSource;
          const zoom = await src.getClusterExpansionZoom(f.properties?.cluster_id);
          m.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom });
        });
        for (const layer of ["points", "clusters", "picks"]) {
          m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
          m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
        }
        m.on("moveend", (e) => {
          // 只回報使用者手動拖曳造成的移動，程式 flyTo 不回報
          if (!(e as { originalEvent?: unknown }).originalEvent) return;
          const c = m.getCenter();
          cb.current.onCenterChange({ lat: c.lat, lng: c.lng });
        });
        setReady(true);
      });
    })();

    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
    };
    // 地圖只初始化一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !data) return;
    (map.getSource("facilities") as GeoJSONSource | undefined)?.setData(data);
  }, [data, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource("construction") as GeoJSONSource | undefined)?.setData(construction ?? { type: "FeatureCollection", features: [] });
  }, [construction, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const src = map.getSource("route") as GeoJSONSource | undefined;
    if (!route) {
      src?.setData({ type: "FeatureCollection", features: [] });
      return;
    }
    src?.setData({ type: "Feature", geometry: route, properties: {} });
    const b = new maplibregl.LngLatBounds();
    for (const c of route.coordinates) b.extend(c as [number, number]);
    if (!b.isEmpty()) map.fitBounds(b, { padding: 60, maxZoom: 17 });
  }, [route, ready]);

  // 推薦換了：更新編號點，並把地圖範圍調到看得到所有推薦（加上搜尋中心）
  const highlightKey = highlights.map((h) => `${h.id}:${h.rank}`).join(",");
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource("picks") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: highlights.map((h) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [h.lng, h.lat] },
        properties: { id: h.id, rank: h.rank },
      })),
    });
    if (highlights.length === 0) return;
    const b = new maplibregl.LngLatBounds();
    for (const h of highlights) b.extend([h.lng, h.lat]);
    b.extend([center.lng, center.lat]);
    map.fitBounds(b, { padding: 70, maxZoom: 17, duration: 600 });
    // 只在推薦換了時移動地圖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightKey, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.setFilter("selected", ["==", ["get", "id"], selectedId ?? -1]);
  }, [selectedId, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !focusPoint) return;
    map.easeTo({ center: [focusPoint.lng, focusPoint.lat], zoom: Math.max(map.getZoom(), 16) });
  }, [focusPoint, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || flyToKey === 0) return;
    map.flyTo({ center: [center.lng, center.lat], zoom: Math.max(map.getZoom(), 16) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyToKey, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (!userLocation) {
      userMarker.current?.remove();
      userMarker.current = null;
      return;
    }
    if (!userMarker.current) {
      const el = document.createElement("div");
      el.setAttribute("aria-label", "你的位置");
      el.className = "h-5 w-5 rounded-full border-4 border-white bg-blue-600 shadow-lg";
      userMarker.current = new maplibregl.Marker({ element: el });
    }
    userMarker.current.setLngLat([userLocation.lng, userLocation.lat]).addTo(map);
  }, [userLocation, ready]);

  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" />
      {baseMapFailed && (
        <p className="absolute left-2 top-2 rounded bg-white/95 px-3 py-1 text-sm text-stone-800 shadow">
          底圖載入失敗，僅顯示設施位置
        </p>
      )}
    </div>
  );
}
