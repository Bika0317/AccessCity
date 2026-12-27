import { useState } from "react";
import HomeDashboard from "@/components/HomeDashboard";
import ModePicker from "@/components/ModePicker";
import SiteNav from "@/components/SiteNav";
import type { Dashboard, UnusableItem } from "@/lib/dashboard";
import { formatDateTime } from "@/lib/format";
import type { ModeKey, NeedKey } from "@/lib/modes";
import type { CountItem, FacilityType } from "@/lib/types";
import type { View } from "@/lib/views";

export type InfoView = Exclude<View, "map">;

interface Props {
  view: InfoView; // 首頁（AI 出行助理）、需求模式、資料概況、各類設施
  onNavigate: (view: View) => void;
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

type FeatureView = Exclude<View, "home">;

// 功能入口卡片左側的莫蘭迪色條（只是裝飾，卡片本身有標題與說明）
const STRIPE: Record<FeatureView, string> = {
  map: "bg-clay",
  modes: "bg-rose",
  dashboard: "bg-sage",
  categories: "bg-sand",
};

// 首頁＝AI 出行助理的問句，下面是各功能入口；其他功能各自一頁，左上角有返回箭頭。
// 版面跟著視窗寬度鋪滿（不再固定 768px 置中一欄），寬螢幕多排幾欄。
export default function HomeSearch(props: Props) {
  const { view, onNavigate, announce, lastUpdate } = props;

  return (
    <div data-page-root className="surface-gradient flex min-h-dvh flex-col">
      <SiteNav
        current={view}
        onNavigate={onNavigate}
        back={view === "home" ? undefined : { label: "返回首頁", onClick: () => onNavigate("home") }}
      />
      <main id="main" tabIndex={-1} className="flex w-full flex-1 flex-col px-4 pb-8 pt-6 md:px-6 md:pt-8 xl:px-10">
        {view === "home" && <HomeView {...props} />}
        {view === "modes" && <ModesView {...props} />}
        {view === "dashboard" && <DashboardView {...props} />}
        {view === "categories" && <CategoriesView {...props} />}
        <p role="status" className="sr-only">
          {announce}
        </p>
        <p className="mt-8 text-sm text-ink-soft">資料最後同步：{formatDateTime(lastUpdate)}・來源：臺北市資料大平臺、臺北捷運</p>
      </main>
    </div>
  );
}

function PageHeading({ id, title, intro }: { id: string; title: string; intro: string }) {
  return (
    <div className="mb-5">
      <h1 id={id} className="text-2xl font-bold leading-tight md:text-3xl">
        {title}
      </h1>
      <p className="mt-1 text-ink-soft">{intro}</p>
    </div>
  );
}

function HomeView({ onNavigate, modeLabel, categories, busy, message, onSubmit, dashboard }: Props) {
  const [text, setText] = useState("");
  const total = categories.reduce((n, c) => n + c.count, 0);

  const features: { view: FeatureView; title: string; desc: string; stat: string }[] = [
    {
      view: "map",
      title: "地圖找設施",
      desc: "在地圖和清單上看附近的設施；點設施可看詳細資料、規劃路線，也能回報現場狀況。",
      stat: `${total.toLocaleString()} 筆設施`,
    },
    { view: "modes", title: "需求模式", desc: "輪椅、視障、高齡、推嬰兒車等需求，符合的設施排在前面。", stat: `目前：${modeLabel}` },
    {
      view: "dashboard",
      title: "資料概況",
      desc: "設施狀態統計、捷運電梯保養排程與各資料來源的更新時間。",
      stat: dashboard ? `${dashboard.unusable_total.toLocaleString()} 筆官方標示不能用` : "載入中…",
    },
    { view: "categories", title: "各類設施", desc: "每一類設施有多少筆，點一類直接看附近的。", stat: `${categories.length} 類設施` },
  ];

  return (
    <>
      <section aria-labelledby="ask-h" className="flex flex-1 flex-col justify-center py-4 md:items-center md:py-10 md:text-center">
        <p className="text-sm font-semibold tracking-[0.2em] text-ink-soft">AI 出行助理</p>
        <h1 id="ask-h" className="mt-3 text-3xl font-bold leading-tight md:text-5xl">
          今天想要找什麼設施？
        </h1>
        <p className="mt-3 text-ink-soft md:text-lg">
          用一句話描述，AI 幫你找附近適合的設施。臺北市 {total.toLocaleString()} 筆公開資料，每小時同步。
        </p>

        <form
          className="mt-6 flex w-full flex-col gap-3 md:mt-8 md:max-w-4xl md:flex-row md:rounded-2xl md:border md:border-line md:bg-white md:p-2 md:shadow-sm"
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
            className="min-h-13 w-full rounded-xl border border-line bg-white px-4 text-lg placeholder:text-stone-500 md:border-0 md:focus-visible:outline-offset-0"
          />
          <button type="submit" disabled={busy || !text.trim()} className="btn-primary min-h-13 shrink-0 text-lg md:px-8">
            {busy ? "理解中…" : "開始找"}
          </button>
        </form>
        {message && (
          <p role="status" className="mt-3 text-ink-soft">
            {message}
          </p>
        )}
      </section>

      <section aria-labelledby="features-h" className="mt-6">
        <h2 id="features-h" className="font-semibold">
          其他功能
        </h2>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {features.map((f) => (
            <li key={f.view}>
              <button
                type="button"
                onClick={() => onNavigate(f.view)}
                className="card flex h-full w-full overflow-hidden text-left transition hover:border-ink-soft hover:shadow-sm"
              >
                <span aria-hidden="true" className={`w-2 shrink-0 ${STRIPE[f.view]}`} />
                <span className="flex min-w-0 flex-1 flex-col gap-1 p-4">
                  <span className="flex items-center justify-between gap-2 text-lg font-bold">
                    {f.title}
                    <span aria-hidden="true" className="text-ink-soft">
                      →
                    </span>
                  </span>
                  <span className="text-sm text-ink-soft">{f.desc}</span>
                  <span className="mt-auto pt-1 text-sm font-semibold">{f.stat}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function ModesView({ mode, customNeeds, onModeChange, modeLabel, personalized, onStartMode }: Props) {
  return (
    <section aria-labelledby="modes-h">
      <PageHeading
        id="modes-h"
        title="需求模式"
        intro="選一個最接近你的需求，地圖與清單會把符合的設施排在前面。會記住你的選擇；地圖頁也可以隨時切換。"
      />
      <ModePicker mode={mode} customNeeds={customNeeds} onChange={onModeChange} />
      <button type="button" onClick={onStartMode} className="btn-primary mt-4 w-full sm:w-auto">
        {personalized ? `看附近適合「${modeLabel}」的設施` : "到地圖找附近的設施"}
      </button>
    </section>
  );
}

function DashboardView({ dashboard, dashboardError, onRetryDashboard, onOpenFacility }: Props) {
  if (dashboard) return <HomeDashboard data={dashboard} onOpenFacility={onOpenFacility} />;
  return (
    <section aria-labelledby="dash-h">
      <PageHeading id="dash-h" title="資料概況" intro="設施狀態、捷運電梯保養與資料更新時間。" />
      {dashboardError ? (
        <div role="alert" className="rounded-xl border border-red-700 bg-red-50 px-4 py-3 text-red-900">
          <p>資料概況暫時載入不到：{dashboardError}</p>
          <button type="button" onClick={onRetryDashboard} className="mt-2 min-h-11 rounded border border-red-700 px-3 font-semibold">
            重新嘗試
          </button>
        </div>
      ) : (
        <p className="text-ink-soft">資料概況載入中…</p>
      )}
    </section>
  );
}

function CategoriesView({ categories, onPick, dashboard }: Props) {
  const max = Math.max(1, ...categories.map((c) => c.count));
  const unusableByType = Object.fromEntries((dashboard?.by_type ?? []).map((t) => [t.key, t.unusable]));

  return (
    <section aria-labelledby="cats-h">
      <PageHeading id="cats-h" title="各類設施數量" intro="點選類型，查看附近的設施。" />
      <ul className="card divide-y divide-line overflow-hidden sm:grid sm:grid-cols-2 sm:gap-3 sm:divide-y-0 sm:overflow-visible sm:border-0 sm:bg-transparent lg:grid-cols-3 2xl:grid-cols-4">
        {categories.map((c) => (
          <li key={c.key}>
            <button
              type="button"
              onClick={() => onPick(c.key as FacilityType)}
              className="flex min-h-13 w-full items-center justify-between gap-3 px-4 py-3 text-left font-semibold transition hover:bg-mist sm:h-full sm:rounded-xl sm:border sm:border-line sm:bg-white sm:hover:border-ink-soft sm:hover:bg-white"
            >
              <span className="min-w-0 flex-1">
                <span className="block">{c.label}</span>
                {/* 長度代表筆數多寡，旁邊有寫出筆數，不只靠長度 */}
                <span className="mt-1.5 block h-1.5 rounded-full bg-mist" aria-hidden="true">
                  <span className="block h-full rounded-full bg-clay" style={{ width: `${Math.max(2, (c.count / max) * 100)}%` }} />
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
  );
}
