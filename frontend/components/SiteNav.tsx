import { NAV_ITEMS, hashFor, type View } from "@/lib/views";

interface Props {
  current: View;
  onNavigate: (view: View) => void;
  back?: { label: string; onClick: () => void }; // 進到功能頁或詳細畫面時的返回箭頭
}

// 頂部功能橫幅：品牌＋各功能大標。桌機（1024 以上）一列排開；手機與平板分兩列，功能列太窄時可以左右滑
export default function SiteNav({ current, onNavigate, back }: Props) {
  return (
    <header className="nav-bar sticky top-0 z-30 shrink-0">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 px-3 py-1.5 md:px-6 lg:flex-nowrap xl:px-10">
        <div className="flex min-w-0 items-center gap-1">
          {back && (
            <button
              type="button"
              onClick={back.onClick}
              aria-label={back.label}
              className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2 font-semibold text-ink hover:bg-accent-soft"
            >
              <span aria-hidden="true" className="text-xl leading-none">
                ←
              </span>
              <span aria-hidden="true" className="hidden text-sm sm:inline">
                返回
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate("home")}
            className="min-h-11 whitespace-nowrap px-1 text-left text-xl font-bold tracking-wide text-ink md:text-2xl"
          >
            AccessCity 城市無礙通
            <span className="sr-only">（回首頁）</span>
          </button>
        </div>
        <nav aria-label="主要功能" className="w-full overflow-x-auto lg:w-auto lg:flex-1 lg:overflow-visible">
          <ul className="flex gap-1 pb-1 lg:justify-end lg:pb-0">
            {NAV_ITEMS.map((item) => (
              <li key={item.view} className="shrink-0">
                <a
                  href={hashFor(item.view) || "#"}
                  aria-current={current === item.view ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(item.view);
                  }}
                  className="nav-tab"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
