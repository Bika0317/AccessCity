import type { Metadata, Viewport } from "next";
import "./globals.css";

// 與 lib/modes.ts 的 STORAGE_KEY、largeText 模式一致
const LARGE_TEXT_SCRIPT = `try{var m=JSON.parse(localStorage.getItem("accesscity.mode.v1")||"{}").mode;if(m==="visual"||m==="elderly")document.documentElement.dataset.textSize="large"}catch(e){}`;

export const metadata: Metadata = {
  title: "AccessCity 城市無礙通",
  description: "查詢臺北市附近的公共與無障礙設施，資料皆附來源與更新時間。",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant-TW" suppressHydrationWarning>
      <head>
        {/* 畫面出來前就套用記住的大字模式，回訪的視障、高齡使用者不會先看到小字再跳版 */}
        <script dangerouslySetInnerHTML={{ __html: LARGE_TEXT_SCRIPT }} />
      </head>
      <body className="text-ink">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2"
        >
          跳到設施清單
        </a>
        {children}
      </body>
    </html>
  );
}
