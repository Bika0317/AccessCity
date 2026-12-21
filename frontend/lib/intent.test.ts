import assert from "node:assert/strict";
import { test } from "node:test";

import { matchTypes, understand } from "./intent.ts";

const ALL = ["drinking_fountain", "water_refill", "family_toilet", "accessible_elevator", "aed", "public_toilet"] as const;

test("關鍵字：一句話對到多種設施，只回本站有的類型", () => {
  assert.deepEqual(matchTypes("帶寶寶出門要換尿布", [...ALL]), ["family_toilet"]);
  assert.deepEqual(matchTypes("有人昏倒需要AED", [...ALL]), ["aed"]);
  assert.deepEqual(matchTypes("口渴想喝水", ["drinking_fountain"]), ["drinking_fountain"]);
  assert.deepEqual(matchTypes("今天天氣很好", [...ALL]), []);
});

test("沒有設定 Groq 時改用關鍵字，並回一句說明", async () => {
  const r = await understand("想上廁所", [...ALL], { public_toilet: "公共廁所" });
  assert.equal(r.by, "keyword");
  assert.deepEqual(r.types, ["public_toilet"]);
  assert.match(r.reply, /公共廁所/);
});
