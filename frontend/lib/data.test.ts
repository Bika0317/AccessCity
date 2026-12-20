import assert from "node:assert/strict";
import { test } from "node:test";

import { buildIndex, detail, distanceM, geojson, nearby, overview, type Dataset } from "./data.ts";

const SRC = { key: "s", name: "來源", publisher: "市府", dataset_url: "https://data.taipei/x", license: "OGDL", is_test_data: false };
const fac = (name: string, lat: number, lng: number, type: Dataset["facilities"][number]["type"] = "drinking_fountain") => ({
  source_key: "s", type, name, address: null, district: null, lat, lng, opening_hours: null,
  managing_unit: null, phone: null, accessibility: {}, extra: {}, status: "unknown" as const, status_note: null,
});
const ds: Dataset = {
  sources: [SRC],
  facilities: [fac("遠", 25.06, 121.517), fac("近", 25.048, 121.517), fac("站", 25.0479, 121.517, "mrt_station"),
    { ...fac("孤兒", 25.0478, 121.517), source_key: "gone" }],
};
const index = buildIndex(ds, { sources: { s: { last_success_at: "2026-12-20T07:52:07Z" } } });
const center = { lat: 25.0478, lng: 121.517 };

test("距離：緯度 0.001 度約 111 公尺", () => {
  assert.ok(Math.abs(distanceM(center, { lat: 25.0488, lng: 121.517 }) - 111.2) < 0.5);
});

test("附近：依距離排序、只留半徑內、依類型篩選、略過沒有來源的資料", () => {
  const r = nearby(index, center, 500, ["drinking_fountain"]);
  assert.deepEqual(r.items.map((f) => f.name), ["近"]);
  assert.equal(r.items[0].distance_m, 22.2);
  assert.deepEqual(nearby(index, center, 5000, ["drinking_fountain", "mrt_station"]).items.map((f) => f.name), ["站", "近", "遠"]);
  assert.equal(nearby(index, center, 5000, []).count, 0);
});

test("概況與詳細", () => {
  const o = overview(index);
  assert.equal(o.total_active, 3);
  assert.equal(o.by_type.find((t) => t.key === "drinking_fountain")!.count, 2);
  assert.equal(o.last_data_update, "2026-12-20T07:52:07Z");
  assert.equal(o.has_test_data, false);
  const d = detail(index, index[0].id, null)!;
  assert.equal(d.source.name, "來源");
  assert.equal(d.status_label, "狀態未知");
  assert.equal(d.distance_m, null);
  assert.equal(detail(index, 999, null), null);
  assert.equal(geojson(index, ["mrt_station"]).features.length, 1);
});
