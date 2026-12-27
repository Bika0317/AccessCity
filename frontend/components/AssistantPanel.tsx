"use client";

import { useEffect, useRef, useState } from "react";
import { FitBadges } from "@/components/FacilityList";
import type { AppliedSearch, Turn } from "@/lib/assistant";
import { formatDateTime, walkText } from "@/lib/format";
import { MODES, type Evaluation } from "@/lib/modes";
import { TYPE_LABELS } from "@/lib/data";
import type { FacilityDetail } from "@/lib/types";

const FALLBACK_TEXT: Record<string, string> = {
  busy: "AI 現在忙碌或今天的免費額度已用完，先依關鍵字與本站排序回答。",
  offline: "連不上 AI 服務，先依關鍵字與本站排序回答。",
  not_configured: "這個網站還沒有設定 AI 服務，先依關鍵字與本站排序回答。",
  error: "AI 這次沒有給出可用的回答，先依關鍵字與本站排序回答。",
};

const TOOL_TEXT: Record<string, string> = {
  search_nearby: "查附近設施",
  facility_status: "查設施狀態",
  find_alternatives: "找替代設施",
};

interface Props {
  turns: Turn[];
  busy: boolean;
  onAsk: (text: string) => void;
  onLocate: () => void; // 使用我的位置（回答後會自動接著問）
  locating: boolean;
  onSelect: (id: number) => void;
  walks: Record<number, { duration_s: number }>;
  evaluate?: (f: FacilityDetail) => Evaluation | undefined; // 個人化模式的判定（網站自己算的，不靠模型）
  currentModeKey: string;
  onUseMode: (s: AppliedSearch) => void; // 切換成這次查詢用的模式
}

function SearchLine({ s, currentModeKey, onUseMode }: { s: AppliedSearch; currentModeKey: string; onUseMode: (s: AppliedSearch) => void }) {
  return (
    <p className="mt-2 text-sm text-ink-soft">
      已在地圖與清單顯示：{s.types.map((t) => TYPE_LABELS[t]).join("、")}，{s.centerLabel}半徑 {s.radius} 公尺
      {s.modeKey !== currentModeKey && s.modeKey !== "general" && (
        <>
          ，依「{MODES[s.modeKey].label}」需求排序。
          <button type="button" className="text-link ml-1 min-h-11" onClick={() => onUseMode(s)}>
            改用這個模式
          </button>
        </>
      )}
    </p>
  );
}

/** AI 出行助理：對話紀錄＋推薦（編號與地圖上的數字一致）＋資料來源＋繼續問 */
export default function AssistantPanel({ turns, busy, onAsk, onLocate, locating, onSelect, walks, evaluate, currentModeKey, onUseMode }: Props) {
  const [text, setText] = useState("");
  const [showOld, setShowOld] = useState(false);
  const latestRef = useRef<HTMLDivElement>(null);
  const last = turns.at(-1);
  const older = turns.slice(0, -1);

  // 新回答出現時捲到它（不移動鍵盤焦點，螢幕報讀由頁面的狀態列念）
  useEffect(() => {
    latestRef.current?.scrollIntoView({ block: "nearest" });
  }, [turns.length]);

  return (
    <section aria-labelledby="assistant-h" className="card mx-4 mt-3 p-4">
      <h2 id="assistant-h" className="font-semibold">
        AI 出行助理
      </h2>
      <p className="text-sm text-ink-soft">只會推薦本站資料查得到的設施；狀態與無障礙判定以網站資料為準。</p>

      {older.length > 0 && (
        <details className="mt-2" open={showOld} onToggle={(e) => setShowOld(e.currentTarget.open)}>
          <summary className="min-h-11 cursor-pointer text-sm font-semibold">先前的問答（{older.length}）</summary>
          <ol className="mt-1 space-y-2 text-sm">
            {older.map((t, i) => (
              <li key={i} className="rounded-xl bg-mist px-3 py-2">
                <p className="font-semibold">你：{t.shownQuestion ?? t.question}</p>
                <p>{t.reply}</p>
                {t.picks.length > 0 && <p className="text-ink-soft">推薦：{t.picks.map((p) => p.facility.name).join("、")}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}

      {last && (
        <div ref={latestRef} className="mt-3">
          <p className="ml-auto w-fit max-w-[90%] rounded-xl bg-ink px-3 py-2 text-white">{last.shownQuestion ?? last.question}</p>
          <div className="mt-2 rounded-xl border border-line bg-mist px-3 py-2">
            {last.by === "fallback" && last.fallbackReason && <p className="text-sm text-ink-soft">{FALLBACK_TEXT[last.fallbackReason]}</p>}
            <p>{last.reply}</p>
            {last.tools.length > 0 && (
              <p className="mt-1 text-sm text-ink-soft">我做了：{[...new Set(last.tools)].map((t) => TOOL_TEXT[t]).join("、")}</p>
            )}
          </div>

          {last.needLocation && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className="btn-primary" onClick={onLocate} disabled={locating || busy}>
                {locating ? "定位中…" : "使用我的位置"}
              </button>
              <span className="text-sm text-ink-soft">或在下面輸入附近的捷運站、行政區，例如「市政府站」「大安區」。</span>
            </div>
          )}

          {last.picks.length > 0 && (
            <ol className="mt-2 divide-y divide-line" aria-label="推薦的地點，編號與地圖上的數字相同">
              {last.picks.map((p, i) => {
                const e = evaluate?.(p.facility);
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => onSelect(p.id)} className="flex min-h-11 w-full gap-3 py-2 text-left hover:bg-mist">
                      <span aria-hidden="true" className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-bold text-white">
                        {i + 1}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-semibold">
                          <span className="sr-only">第 {i + 1} 個：</span>
                          {p.facility.name}
                        </span>
                        <span className="block text-sm text-ink-soft">
                          {p.facility.type_label}・{p.facility.status_label}・{walkText(p.facility.distance_m, walks[p.id])}
                        </span>
                        {p.reason && <span className="block text-sm">{p.reason}</span>}
                        {e && <FitBadges e={e} className="mt-1" />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}

          {last.search && <SearchLine s={last.search} currentModeKey={currentModeKey} onUseMode={onUseMode} />}

          {last.sources.length > 0 && (
            <div className="mt-2 text-sm text-ink-soft">
              <p className="font-semibold text-ink">資料來源</p>
              <ul className="list-disc pl-5">
                {last.sources.map((s) => (
                  <li key={s.url + s.name}>
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-link">
                      {s.name}
                      <span className="sr-only">（另開視窗）</span>
                    </a>
                    {s.publisher ? `（${s.publisher}）` : ""}
                    {s.syncedAt ? `，本站同步 ${formatDateTime(s.syncedAt)}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {busy && (
        <p className="mt-3 text-ink-soft" aria-busy="true">
          查詢中…
        </p>
      )}

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t || busy) return;
          onAsk(t);
          setText("");
        }}
      >
        <label htmlFor="assistant-input" className="sr-only">
          {turns.length ? "繼續問 AI 出行助理" : "問 AI 出行助理"}
        </label>
        <input
          id="assistant-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={300}
          placeholder={turns.length ? "繼續問，例如：第一個現在能用嗎？" : "例如：市政府站附近哪裡有無障礙廁所？"}
          className="min-h-11 w-full min-w-0 rounded-lg border border-line bg-white px-3"
        />
        <button type="submit" className="btn-primary shrink-0" disabled={busy || !text.trim()}>
          {busy ? "查詢中…" : "送出"}
        </button>
      </form>
    </section>
  );
}
