// 網站的功能頁面：網址用 #hash 記住目前在哪一頁（GitHub Pages 是純靜態網站），
// 瀏覽器的上一頁也能回去
export type View = "home" | "map" | "modes" | "dashboard" | "categories";

export const NAV_ITEMS: { view: View; label: string }[] = [
  { view: "home", label: "AI 出行助理" },
  { view: "map", label: "地圖找設施" },
  { view: "modes", label: "需求模式" },
  { view: "dashboard", label: "資料概況" },
  { view: "categories", label: "各類設施" },
];

const VIEWS: View[] = NAV_ITEMS.map((i) => i.view);

/** "#dashboard" → "dashboard"；空白是首頁；其他 hash（例如「跳到主要內容」的 #main）不是換頁，回 null */
export function viewFromHash(hash: string): View | null {
  const v = hash.replace(/^#/, "");
  if (v === "") return "home";
  return VIEWS.includes(v as View) && v !== "home" ? (v as View) : null;
}

export function hashFor(view: View): string {
  return view === "home" ? "" : `#${view}`;
}

export function viewLabel(view: View): string {
  return NAV_ITEMS.find((i) => i.view === view)!.label;
}
