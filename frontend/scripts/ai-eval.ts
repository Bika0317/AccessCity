// 真的問 Groq 的 AI 出行助理評測：跑 lib/assistant.cases.ts 的 30 組案例，直接呼叫 ai-proxy 的程式（不用部署）。
//
//   cd frontend
//   GROQ_API_KEY=gsk_... node scripts/ai-eval.ts            # 全部（約 70～90 次 Groq 呼叫）
//   GROQ_API_KEY=gsk_... node scripts/ai-eval.ts 1-10       # 只跑第 1～10 組
//
// 注意：Groq 免費方案每分鐘 10 次、每天 100 次，和正式網站共用額度。每次呼叫之間會等 7 秒；
// 全部跑完會用掉大部分當天額度，建議分天跑，或在網站使用量少的時候跑。
import { readFileSync } from "node:fs";

import { CASES, checkTurn } from "../lib/assistant.cases.ts";
import { AssistantError, runAssistant, type AssistantContext, type ProxyReply, type ProxyRequest, type Turn } from "../lib/assistant.ts";
import { buildIndex, type Dataset } from "../lib/data.ts";
import { MODES } from "../lib/modes.ts";
import type { FacilityType } from "../lib/types.ts";

if (!process.env.GROQ_API_KEY && !process.env.groq) {
  console.error("請先設定 GROQ_API_KEY");
  process.exit(1);
}
// @ts-expect-error 中繼站是純 JavaScript，沒有型別
const chat = await import("../../ai-proxy/api/chat.js");

const ORIGIN = process.env.ALLOWED_ORIGIN ?? "https://bika0317.github.io";
const WAIT_MS = 7000;
let calls = 0;

async function call(req: ProxyRequest): Promise<ProxyReply> {
  if (calls++ > 0) await new Promise((r) => setTimeout(r, WAIT_MS));
  const res: Response = await chat.POST(
    new Request("https://local/api/chat", { method: "POST", headers: { origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify(req) }),
  );
  const body = await res.json();
  if (res.status === 503) throw new AssistantError(body.error === "busy" ? "busy" : "not_configured");
  if (!res.ok) throw new AssistantError("error");
  return body as ProxyReply;
}

const ds = JSON.parse(readFileSync(new URL("../public/data/facilities.json", import.meta.url), "utf8")) as Dataset;
const index = buildIndex(ds, null, null, new Date());
const available = [...new Set(index.map((f) => f.type))] as FacilityType[];
const HERE = { lat: 25.0412, lng: 121.5655, label: "你的位置", isGps: true }; // 捷運市政府站一帶
const ctx = (noLocation?: boolean): AssistantContext => ({ location: noLocation ? null : HERE, mode: MODES.general, available });

const range = process.argv[2]?.match(/^(\d+)(?:-(\d+))?$/);
const from = range ? Number(range[1]) : 1;
const to = range ? Number(range[2] ?? range[1]) : 30;

let pass = 0;
let total = 0;
for (const c of CASES.filter((x) => x.id >= from && x.id <= to)) {
  total++;
  const history: Turn[] = [];
  for (const h of c.history ?? []) history.push(await runAssistant(index, h.q, history, ctx(h.noLocation), call));
  const turn = await runAssistant(index, c.q, history, ctx(c.noLocation), call);
  const { fail, warn } = checkTurn(turn, c.expect);
  if (turn.by === "fallback") fail.unshift(`AI 沒有回答（${turn.fallbackReason}），用了備案`);
  if (fail.length === 0) pass++;
  console.log(`${fail.length ? "✗" : "✓"} #${c.id} ${c.q}`);
  console.log(`    工具：${turn.tools.join("→") || "無"}｜查詢：${turn.search ? `${turn.search.types.join("/")} @ ${turn.search.centerLabel} ${turn.search.radius}m ${turn.search.modeKey}` : "無"}`);
  console.log(`    回覆：${turn.reply}`);
  if (turn.picks.length) console.log(`    推薦：${turn.picks.map((p) => `${p.facility.name}（${p.reason}）`).join("；")}`);
  for (const f of fail) console.log(`    不符合：${f}`);
  for (const w of warn) console.log(`    參考：${w}`);
}
console.log(`\n通過 ${pass}/${total}，共呼叫 Groq ${calls} 次`);
