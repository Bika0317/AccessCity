import assert from "node:assert/strict";
import { test } from "node:test";

import { constructionNear, constructionOnRoute, type ConstructionCollection } from "./construction.ts";

const props = { id: "1", kind: "施工", purpose: null, item: null, district: null, addr: null, start: null, end: null, hours: null, agency: null, blocks: false };
// 一段東西向施工線，約在臺北車站北側
const fc: ConstructionCollection = {
  type: "FeatureCollection",
  features: [{ type: "Feature", properties: props, geometry: { type: "MultiLineString", coordinates: [[[121.515, 25.049], [121.519, 25.049]]] } }],
};

test("設施離施工線的距離：線段中間也算，不只端點", () => {
  // 線中點正南方約 111 公尺
  const near = constructionNear([121.517, 25.048], fc, 150);
  assert.equal(near.length, 1);
  assert.ok(Math.abs(near[0].d - 110.5) < 2);
  assert.equal(constructionNear([121.517, 25.046], fc, 150).length, 0);
});

test("路線穿過施工線才算經過", () => {
  const cross = { type: "LineString" as const, coordinates: [[121.517, 25.048], [121.517, 25.049], [121.517, 25.05]] };
  const away = { type: "LineString" as const, coordinates: [[121.53, 25.048], [121.53, 25.05]] };
  assert.equal(constructionOnRoute(cross, fc).length, 1);
  assert.equal(constructionOnRoute(away, fc).length, 0);
});
