// 30 組 AI 測試案例在「AI 不能用」時的表現：用真的設施資料（public/data/facilities.json）跑關鍵字備案。
// 真的問 Groq 的版本：scripts/ai-eval.ts（需要 GROQ_API_KEY，會用掉免費額度）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CASES, checkTurn } from "./assistant.cases.ts";
import { fallbackTurn, runAssistant, AssistantError, type AssistantContext, type Turn } from "./assistant.ts";
import { buildIndex, type Dataset } from "./data.ts";
import { MODES } from "./modes.ts";
import type { FacilityType } from "./types.ts";

const ds = JSON.parse(readFileSync(new URL("../public/data/facilities.json", import.meta.url), "utf8")) as Dataset;
const index = buildIndex(ds, null, null, new Date("2026-12-27T04:00:00Z"));
const available = [...new Set(index.map((f) => f.type))] as FacilityType[];
// 使用者的位置：捷運市政府站一帶
const HERE = { lat: 25.0412, lng: 121.5655, label: "你的位置", isGps: true };
const ctx = (noLocation?: boolean): AssistantContext => ({ location: noLocation ? null : HERE, mode: MODES.general, available });
const busy = async () => {
  throw new AssistantError("busy");
};

test("30 組案例都有編號、問句，且不重複", () => {
  assert.equal(CASES.length, 30);
  assert.equal(new Set(CASES.map((c) => c.id)).size, 30);
  assert.ok(CASES.every((c) => c.q.trim().length > 0 && c.q.length <= 300));
});

for (const c of CASES.filter((x) => x.fallback)) {
  test(`備案 #${c.id}：${c.q}`, async () => {
    const history: Turn[] = [];
    for (const h of c.history ?? []) history.push(await runAssistant(index, h.q, history, ctx(h.noLocation), busy));
    const turn = await runAssistant(index, c.q, history, ctx(c.noLocation), busy);
    assert.equal(turn.by, "fallback");
    const { fail } = checkTurn(turn, c.fallback!);
    assert.deepEqual(fail, [], `${c.q} → ${turn.reply}`);
    // 推薦的一定是本站資料裡的設施
    assert.ok(turn.picks.every((p) => index.some((f) => f.id === p.id)));
  });
}

test("備案不推薦官方標示不能用的設施（還有其他選擇時）", () => {
  const turn = fallbackTurn(index, "附近哪裡有無障礙廁所", ctx(), "busy");
  assert.ok(turn.picks.every((p) => !["abnormal", "maintenance", "suspended"].includes(p.facility.status)));
});
