import { useState } from "react";
import HomeDashboard from "@/components/HomeDashboard";
import ModePicker from "@/components/ModePicker";
import type { Dashboard, UnusableItem } from "@/lib/dashboard";
import { formatDateTime } from "@/lib/format";
import type { ModeKey, NeedKey } from "@/lib/modes";
import type { CountItem, FacilityType } from "@/lib/types";

interface Props {
  mode: ModeKey;
  customNeeds: NeedKey[];
  onModeChange: (mode: ModeKey, customNeeds: NeedKey[]) => void;
  modeLabel: string;
  personalized: boolean; // 選了一般以外、且有需求的模式
  onStartMode: () => void;
  announce: string;
  categories: CountItem[];
  lastUpdate: string | null;
  busy: boolean;
  message: string | null;
  onSubmit: (text: string) => void;
  onPick: (type: FacilityType) => void;
  dashboard: Dashboard | null; // 資料概況；載入中或失敗時為 null
  dashboardError: string | null;
  onRetryDashboard: () => void;
  onOpenFacility: (f: UnusableItem) => void;
}

// 版面參考「置中大問句＋搜尋框＋分類標籤」的搜尋型首頁模板；手機改成靠左標題＋整排清單，手指好點
export default function HomeSearch({ mode, customNeeds, onModeChange, modeLabel, personalized, onStartMode, announce, categories, lastUpdate, busy, message, onSubmit, onPick, dashboard, dashboardError, onRetryDashboard, onOpenFacility }: Props) {
  const [text, setText] = useState("");
  const total = categories.reduce((n, c) => n + c.count, 0);
  const max = Math.max(1, ...categories.map((c) => c.count));
  const unusableByType = Object.fromEntries((dashboard?.by_type ?? []).map((t) => [t.key, t.unusable]));

  return (
    <div className="surface-gradient min-h-dvh">
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl px-5 pb-12 pt-10 md:px-8 md:pt-[14vh] md:text-center">
        <p className="text-sm font-semibold tracking-[0.2em] text-ink-soft">AccessCity 城市無礙通</p>
        <h1 className="mt-3 text-3xl font-bold leading-tight md:text-5xl">今天想要找什麼設施？</h1>
        <p className="mt-3 text-ink-soft md:text-lg">
          用一句話描述，或直接選下面的類型。臺北市 {total.toLocaleString()} 筆公開資料，每小時同步。
        </p>

        <form
          className="mt-6 flex flex-col gap-3 md:mt-8 md:flex-row md:rounded-2xl md:border md:border-line md:bg-white md:p-2 md:shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) onSubmit(text.trim());
          }}
        >
          <label htmlFor="ask" className="sr-only">
            今天想要找什麼設施？
          </label>
          <input
            id="ask"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={300}
            placeholder="例如：想找可以換尿布的地方"
            className="min-h-13 w-full rounded-xl border border-line bg-white px-4 text-lg placeholder:text-slate-500 md:border-0 md:focus-visible:outline-offset-0"
          />
          <button type="submit" disabled={busy || !text.trim()} className="btn-primary min-h-13 shrink-0 text-lg md:px-8">
            {busy ? "理解中…" : "開始找"}
          </button>
        </form>
        {message && (
          <p role="status" className="mt-3 text-left text-ink-soft md:text-center">
            {message}
          </p>
        )}

        <section className="mt-8 md:mt-10">
          <ModePicker mode={mode} customNeeds={customNeeds} onChange={onModeChange} />
          {personalized && (
            <button type="button" onClick={onStartMode} className="btn-primary mt-3 w-full md:w-auto">
              看附近適合「{modeLabel}」的設施
            </button>
          )}
          <p className="mt-2 text-left text-sm text-ink-soft md:text-center">會記住你的選擇；結果頁的「需求模式」也可以隨時切換。</p>
          <p role="status" className="sr-only">
            {announce}
          </p>
        </section>

        {dashboard ? (
          <HomeDashboard data={dashboard} onOpenFacility={onOpenFacility} />
        ) : dashboardError ? (
          <div role="alert" className="mt-10 rounded-xl border border-red-700 bg-red-50 px-4 py-3 text-left text-red-900">
            <p>資料概況暫時載入不到：{dashboardError}</p>
            <button type="button" onClick={onRetryDashboard} className="mt-2 min-h-11 rounded border border-red-700 px-3 font-semibold">
              重新嘗試
            </button>
          </div>
        ) : (
          <p className="mt-10 text-ink-soft">資料概況載入中…</p>
        )}

        <section aria-labelledby="cats-h" className="mt-10 md:mt-12">
          <h2 id="cats-h" className="text-left font-semibold md:text-center md:text-sm md:tracking-[0.15em] md:text-ink-soft">
            各類設施數量
          </h2>
          <p className="mt-1 text-left text-sm text-ink-soft md:text-center">點選類型，查看附近的設施</p>
          <ul className="card mt-3 divide-y divide-line overflow-hidden md:grid md:grid-cols-3 md:gap-3 md:divide-y-0 md:overflow-visible md:border-0 md:bg-transparent">
            {categories.map((c) => (
              <li key={c.key}>
                <button
                  type="button"
                  onClick={() => onPick(c.key as FacilityType)}
                  className="flex min-h-13 w-full items-center justify-between gap-3 px-4 py-3 text-left font-semibold transition hover:bg-mist md:h-full md:rounded-xl md:border md:border-line md:bg-white md:hover:border-ink-soft md:hover:bg-white"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block">{c.label}</span>
                    {/* 長度代表筆數多寡，旁邊有寫出筆數，不只靠長度 */}
                    <span className="mt-1.5 block h-1.5 rounded-full bg-mist" aria-hidden="true">
                      <span className="block h-full rounded-full bg-ink-soft/70" style={{ width: `${Math.max(2, (c.count / max) * 100)}%` }} />
                    </span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap text-right text-sm font-normal tabular-nums text-ink-soft">
                    {c.count.toLocaleString()} 筆
                    {unusableByType[c.key] > 0 && <span className="block font-semibold text-amber-900">{unusableByType[c.key]} 筆不能用</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <p className="mt-8 text-sm text-ink-soft">資料最後同步：{formatDateTime(lastUpdate)}・來源：臺北市資料大平臺、臺北捷運</p>
      </main>
    </div>
  );
}
