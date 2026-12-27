"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AlternativesSection from "@/components/AlternativesSection";
import FacilityDetailPanel from "@/components/FacilityDetailPanel";
import AssistantPanel from "@/components/AssistantPanel";
import FacilityList from "@/components/FacilityList";
import HomeSearch from "@/components/HomeSearch";
import ModePicker from "@/components/ModePicker";
import SiteNav from "@/components/SiteNav";
import { ApiError, fetchAlternatives, fetchDashboard, fetchFacility, fetchGeojson, fetchIndex, fetchNearby, fetchOverview } from "@/lib/api";
import { cacheKey, cachedTurn, proxyCaller, rememberTurn, runAssistant, type AppliedSearch, type AssistantContext, type Turn, type UserLocation } from "@/lib/assistant";
import type { Dashboard, UnusableItem } from "@/lib/dashboard";
import { TYPE_COLORS, TYPE_ORDER, formatDateTime, formatDistance, formatRadius, transitUrl, walkText } from "@/lib/format";
import { constructionNear, constructionOnRoute, fetchConstruction, type ConstructionCollection } from "@/lib/construction";
import { AI_ENABLED, AI_ENDPOINT, walkTimes, wheelchairRoute, type Walk, type WheelchairRoute } from "@/lib/intent";
import { evaluate, isPersonalized, loadMode, modeTypes, resolveMode, saveMode, tier, type ModeKey, type NeedKey, type SavedMode } from "@/lib/modes";
import { isUnusable, type AlternativesResult } from "@/lib/alternatives";
import type { FacilityDetail, FacilitySummary, FacilityType, LatLng, Overview } from "@/lib/types";
import { hashFor, viewFromHash, type View } from "@/lib/views";

const MapView = dynamic(() => import("@/components/MapView"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-ink-soft">地圖載入中…</div>,
});

const TAIPEI_MAIN_STATION: LatLng = { lat: 25.0478, lng: 121.517 };
const RADIUS_OPTIONS = [300, 500, 1000, 2000, 5000];
const DEFAULT_RADIUS = 1000;
const OFFLINE_MESSAGE = "目前無法取得資料，請檢查網路後再試。";

type LocState =
  | { kind: "default" }
  | { kind: "locating" }
  | { kind: "gps" }
  | { kind: "map"; label?: string } // label：AI 依使用者說的捷運站或行政區移過去時的名稱
  | { kind: "error"; message: string };

function errorText(e: unknown): string {
  return e instanceof ApiError && e.status ? e.message : OFFLINE_MESSAGE;
}

export default function HomePage() {
  // ---- 資料概況 ----
  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [overviewKey, setOverviewKey] = useState(0);
  const typesInitialized = useRef(false);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [dashboardKey, setDashboardKey] = useState(0);

  // ---- 目前在哪個功能頁（網址 #hash 記住，瀏覽器上一頁也能回去）----
  const [view, setView] = useState<View>("home");
  const started = view === "map"; // 進到地圖與清單
  const go = useCallback((v: View) => {
    const target = hashFor(v);
    if (window.location.hash !== target) {
      window.history.pushState(null, "", window.location.pathname + window.location.search + target);
    }
    setView(v);
    if (v !== "map") {
      window.scrollTo({ top: 0 });
      // 換頁後把焦點移到內容開頭，鍵盤與螢幕報讀使用者才知道畫面換了（地圖頁另外處理）
      requestAnimationFrame(() => document.getElementById("main")?.focus({ preventScroll: true }));
    }
  }, []);
  useEffect(() => {
    const sync = () => {
      const v = viewFromHash(window.location.hash);
      if (v) setView(v); // 「跳到主要內容」的 #main 不是換頁
    };
    sync();
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, []);

  // ---- 首頁問句 ----
  const [asking, setAsking] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]); // AI 出行助理的對話（最近 10 輪）
  const [walks, setWalks] = useState<Record<number, Walk>>({});
  const [construction, setConstruction] = useState<ConstructionCollection | null>(null);
  const [nearest, setNearest] = useState<FacilitySummary | null>(null);
  const [route, setRoute] = useState<WheelchairRoute | null>(null);
  const [routing, setRouting] = useState(false);
  const [routeMsg, setRouteMsg] = useState<string | null>(null);

  // ---- 個人化模式（記在瀏覽器裡）----
  const [saved, setSaved] = useState<SavedMode>({ mode: "general", customNeeds: [] });
  const mode = useMemo(() => resolveMode(saved.mode, saved.customNeeds), [saved]);
  const personalized = isPersonalized(mode);
  const tierOf = useMemo(() => (personalized ? (f: FacilityDetail) => tier(f, mode) : undefined), [personalized, mode]);

  // ---- 篩選與搜尋中心 ----
  const [types, setTypes] = useState<FacilityType[]>([]);
  const [radius, setRadius] = useState(DEFAULT_RADIUS);
  const [center, setCenter] = useState<LatLng>(TAIPEI_MAIN_STATION);
  const [userLocation, setUserLocation] = useState<LatLng | null>(null);
  const [loc, setLoc] = useState<LocState>({ kind: "default" });
  const [flyToKey, setFlyToKey] = useState(0);
  const [pendingCenter, setPendingCenter] = useState<LatLng | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(true);

  // ---- 結果 ----
  const [items, setItems] = useState<FacilityDetail[]>([]);
  const [geojson, setGeojson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [announce, setAnnounce] = useState("");

  // ---- 選取的設施 ----
  const [selected, setSelected] = useState<FacilityDetail | null>(null);
  const [selectingId, setSelectingId] = useState<number | null>(null);
  const [lastSelectedId, setLastSelectedId] = useState<number | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [focusPoint, setFocusPoint] = useState<(LatLng & { key: number }) | null>(null);
  const detailAbort = useRef<AbortController | null>(null);

  // ---- 替代設施：使用者按「這個不能用」，或官方狀態是異常／維修中／暫停使用時自動列出 ----
  const [markedUnusable, setMarkedUnusable] = useState<number[]>([]); // 只記在這次瀏覽
  const [altOpenId, setAltOpenId] = useState<number | null>(null);
  const [alt, setAlt] = useState<AlternativesResult | null>(null);
  const [altLoading, setAltLoading] = useState(false);
  const [altError, setAltError] = useState<string | null>(null);
  const [altFocus, setAltFocus] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);

  // 手機與平板（地圖在上）篩選預設收合，讓清單直接看得到
  useEffect(() => {
    if (window.matchMedia("(max-width: 1023px)").matches) setFiltersOpen(false);
    setSaved(loadMode());
  }, []);

  // 視障、高齡模式放大全站字體（Tailwind 都用 rem，跟著根字級縮放）
  useEffect(() => {
    document.documentElement.dataset.textSize = mode.largeText ? "large" : "";
  }, [mode.largeText]);

  useEffect(() => {
    const ac = new AbortController();
    setOverviewError(null);
    fetchOverview(ac.signal)
      .then((o) => {
        setOverview(o);
        if (!typesInitialized.current) {
          typesInitialized.current = true;
          // 依上次選的模式勾選類型（一般模式：坡道以外全部）
          const s = loadMode();
          const m = resolveMode(s.mode, s.customNeeds);
          setTypes(modeTypes(m, o.by_type.filter((t) => t.count > 0).map((t) => t.key as FacilityType)));
          if (m.radius) setRadius(m.radius);
        }
      })
      .catch((e) => e.name !== "AbortError" && setOverviewError(errorText(e)));
    return () => ac.abort();
  }, [overviewKey]);

  // 首頁資料概況：和設施清單共用同一次下載，另外只多讀狀態歷史
  useEffect(() => {
    const ac = new AbortController();
    setDashboardError(null);
    fetchDashboard(ac.signal)
      .then(setDashboard)
      .catch((e) => e.name !== "AbortError" && setDashboardError(errorText(e)));
    return () => ac.abort();
  }, [overviewKey, dashboardKey]);

  // 附近清單：依搜尋中心、半徑、類型
  useEffect(() => {
    if (!overview) return;
    if (types.length === 0) {
      setItems([]);
      setLoading(false);
      setError(null);
      setAnnounce("未選擇任何設施類型");
      return;
    }
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    fetchNearby(center, radius, types, ac.signal, tierOf)
      .then((near) => {
        setItems(near.items);
        setAnnounce(`${modeNotice.current}找到 ${near.items.length} 筆設施${tierOf ? "，符合需求的排在前面" : ""}`);
        modeNotice.current = "";
      })
      .catch((e) => {
        if (e.name === "AbortError") return;
        setError(errorText(e));
        setAnnounce("查詢失敗");
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [overview, types, radius, center, reloadKey, tierOf]);

  // 打開的設施官方已標示不能用（異常／維修中／暫停使用）時直接列出替代設施；日後接上捷運異常公告也會自動觸發
  const altOpen = !!selected && (isUnusable(selected) || altOpenId === selected.id);
  useEffect(() => {
    if (!altOpen || !selected) {
      setAlt(null);
      setAltError(null);
      setAltLoading(false);
      return;
    }
    const ac = new AbortController();
    setAltLoading(true);
    setAltError(null);
    fetchAlternatives(
      selected,
      { center, centerIsUser: loc.kind === "gps", mode, excludeIds: markedUnusable.filter((id) => id !== selected.id) },
      ac.signal,
    )
      .then((r) => {
        setAlt(r);
        const why = isUnusable(selected) ? `「${selected.name}」官方標示${selected.status_label}，` : `「${selected.name}」的`;
        setAnnounce(r.items.length ? `${why}替代設施找到 ${r.items.length} 個，推薦分數高的在前` : `${why}附近沒有找到可替代的設施`);
      })
      .catch((e) => {
        if (e.name === "AbortError") return;
        setAltError(errorText(e)); // 畫面上的 role="alert" 會念出來，不再另外公告
      })
      .finally(() => {
        if (!ac.signal.aborted) setAltLoading(false);
      });
    return () => ac.abort();
  }, [altOpen, selected, center, mode, markedUnusable, loc.kind]);

  // 從首頁進到結果時把焦點移到清單區，鍵盤與螢幕報讀使用者才知道畫面換了
  useEffect(() => {
    if (started) mainRef.current?.focus();
  }, [started]);

  // 今日施工：開網頁時抓一次，之後每 10 分鐘更新（跟市府資料同步頻率）
  useEffect(() => {
    const ac = new AbortController();
    const load = () => fetchConstruction(ac.signal).then((c) => c && setConstruction(c));
    load();
    const timer = setInterval(load, 10 * 60 * 1000);
    return () => {
      ac.abort();
      clearInterval(timer);
    };
  }, []);

  // 依實際步行道路算最近 25 筆（加上「最近一處」）的時間
  useEffect(() => {
    const targets = nearest ? [nearest] : items;
    setWalks({}); // 搜尋中心換了，舊時間不能用
    if (loading || targets.length === 0) return;
    const ac = new AbortController();
    walkTimes(center, targets, ac.signal).then((w) => !ac.signal.aborted && setWalks(w));
    return () => ac.abort();
  }, [items, nearest, loading, center]);

  // 半徑內沒有時，找全市最近的一筆
  useEffect(() => {
    setNearest(null);
    if (loading || error || items.length > 0 || types.length === 0 || !overview) return;
    const ac = new AbortController();
    fetchNearby(center, Infinity, types, ac.signal)
      .then((n) => setNearest(n.items[0] ?? null))
      .catch(() => {});
    return () => ac.abort();
  }, [loading, error, items, types, center, overview]);

  // 地圖點位：只跟類型有關，移動地圖不重抓
  useEffect(() => {
    if (!overview) return;
    const ac = new AbortController();
    fetchGeojson(types, ac.signal)
      .then(setGeojson)
      .catch(() => {
        /* 地圖點位失敗不影響清單；清單錯誤會另外顯示 */
      });
    return () => ac.abort();
  }, [overview, types, reloadKey]);

  const locate = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setLoc({ kind: "error", message: "這個瀏覽器不支援定位，可以拖曳地圖後按「搜尋這個區域」。" });
      return;
    }
    setLoc({ kind: "locating" });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserLocation(p);
        setCenter(p);
        setPendingCenter(null);
        setFlyToKey((k) => k + 1);
        setLoc({ kind: "gps" });
      },
      (err) => {
        const message =
          err.code === err.PERMISSION_DENIED
            ? "你沒有允許定位。可以拖曳地圖到要找的地方，再按「搜尋這個區域」。"
            : "暫時無法取得位置，請稍後再試，或拖曳地圖選擇位置。";
        setLoc({ kind: "error", message });
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }, []);

  const select = useCallback(
    (id: number) => {
      detailAbort.current?.abort();
      const ac = new AbortController();
      detailAbort.current = ac;
      setDetailError(null);
      setRoute(null);
      setRouteMsg(null);
      setSelectingId(id);
      setAltFocus(false);
      // 距離一律以搜尋中心計算，和清單一致
      fetchFacility(id, center, ac.signal)
        .then((d) => {
          setSelected(d);
          setLastSelectedId(d.id);
          setFocusPoint({ lat: d.lat, lng: d.lng, key: Date.now() });
          mainRef.current?.scrollTo({ top: 0 });
        })
        .catch((e) => e.name !== "AbortError" && setDetailError(errorText(e)))
        .finally(() => {
          if (!ac.signal.aborted) setSelectingId(null);
        });
    },
    [center],
  );

  const backToList = useCallback(() => {
    setSelected(null);
    setRoute(null);
    setRouteMsg(null);
    requestAnimationFrame(() => {
      const btn = document.querySelector<HTMLButtonElement>(`[data-facility-id="${lastSelectedId}"]`);
      (btn ?? listHeading.current)?.focus();
    });
  }, [lastSelectedId]);

  // 從資料概況點一個不能用的設施：以它為搜尋中心打開結果頁，等搜尋中心更新後再打開資訊卡（距離才會以新中心計算）
  const [pendingSelect, setPendingSelect] = useState<number | null>(null);
  useEffect(() => {
    if (pendingSelect === null || !started) return;
    select(pendingSelect);
    setPendingSelect(null);
  }, [pendingSelect, started, select]);

  const openFacility = (f: UnusableItem) => {
    setTypes((prev) => (prev.includes(f.type) ? prev : [...prev, f.type]));
    setCenter({ lat: f.lat, lng: f.lng });
    setPendingCenter(null);
    setFlyToKey((k) => k + 1);
    setLoc({ kind: "map" });
    setTurns([]);
    setSelected(null);
    setFiltersOpen(false);
    go("map");
    setPendingSelect(f.id);
  };

  // 切換模式＝套用這個模式建議的設施類型與排序。
  // 半徑只在使用者沒自己調過（仍是上一個模式的建議值）時才換成新模式的建議值。
  const modeNotice = useRef("");
  const changeMode = (key: ModeKey, customNeeds: NeedKey[]) => {
    const next = { mode: key, customNeeds };
    setSaved(next);
    saveMode(next);
    const m = resolveMode(key, customNeeds);
    const available = (overview?.by_type ?? []).filter((t) => t.count > 0).map((t) => t.key as FacilityType);
    const nextTypes = modeTypes(m, available);
    setTypes(nextTypes);
    if (radius === (mode.radius ?? DEFAULT_RADIUS)) setRadius(m.radius ?? DEFAULT_RADIUS);
    if (started) setLoading(true);
    const notice = `已切換為「${m.label}」模式，顯示 ${nextTypes.length} 種設施。`;
    modeNotice.current = started ? notice : "";
    setAnnounce(notice); // 首頁沒有清單，直接念這句；結果頁會跟查詢結果合成一句
  };

  const startWithMode = () => {
    setTurns([]);
    setSelected(null);
    setFiltersOpen(false);
    go("map");
  };

  const toggleType = (t: FacilityType) =>
    setTypes((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));

  const countByType = useMemo(
    () => Object.fromEntries((overview?.by_type ?? []).map((t) => [t.key, t.count])) as Record<string, number>,
    [overview],
  );
  const labelByType = useMemo(
    () => Object.fromEntries((overview?.by_type ?? []).map((t) => [t.key, t.label])) as Record<string, string>,
    [overview],
  );

  const categories = useMemo(
    () =>
      (overview?.by_type ?? [])
        .filter((t) => t.count > 0)
        .sort((a, b) => TYPE_ORDER.indexOf(a.key as FacilityType) - TYPE_ORDER.indexOf(b.key as FacilityType)),
    [overview],
  );

  const pick = (t: FacilityType) => {
    setTypes([t]);
    setTurns([]);
    setSelected(null);
    setFiltersOpen(false);
    go("map");
  };

  // ---- AI 出行助理：Groq 決定查什麼，工具在瀏覽器用本站資料執行；失敗時改用關鍵字＋本站排序 ----
  const askSeq = useRef(0);
  const locationAsk = useRef<string | null>(null); // 在等位置的問題：定位成功後自動再問一次

  const userLocationFor = (l: LocState, c: LatLng): UserLocation | null =>
    l.kind === "gps"
      ? { ...c, label: "你的位置", isGps: true }
      : l.kind === "map"
        ? { ...c, label: l.label ?? "地圖上選的位置", isGps: false }
        : null; // 預設的臺北車站不算使用者的位置

  // 清單與地圖跟著 AI 這次查的類型、半徑、地點走
  const applySearch = (s: AppliedSearch | null, hasPicks: boolean) => {
    if (!s) return;
    setTypes(s.types);
    setRadius(s.radius);
    if (s.place) {
      setCenter(s.center);
      setPendingCenter(null);
      setLoc({ kind: "map", label: s.place.name });
      if (!hasPicks) setFlyToKey((k) => k + 1); // 有推薦時地圖會自己調到看得到所有推薦
    }
  };

  const ask = async (text: string, opts: { fresh?: boolean; shown?: string; replaceLast?: boolean; location?: UserLocation } = {}) => {
    const seq = ++askSeq.current;
    const history = opts.fresh ? [] : opts.replaceLast ? turns.slice(0, -1) : turns;
    if (opts.fresh) setTurns([]);
    setAsking(true);
    setSelected(null);
    setFiltersOpen(false);
    go("map");
    const ctx: AssistantContext = {
      location: opts.location ?? userLocationFor(loc, center),
      mode,
      available: categories.map((c) => c.key as FacilityType),
      now: new Date(),
    };
    let turn: Turn;
    try {
      const index = await fetchIndex();
      // 同一個問題 10 分鐘內不重問（Groq 免費方案每天 100 次）
      const key = history.length === 0 ? cacheKey(text, ctx) : null;
      turn = (key && cachedTurn(key)) || (await runAssistant(index, text, history, ctx, proxyCaller(AI_ENDPOINT)));
      if (key) rememberTurn(key, turn);
    } catch (e) {
      turn = { question: text, reply: errorText(e), picks: [], sources: [], needLocation: false, by: "fallback", search: null, tools: [] };
    }
    if (seq !== askSeq.current) return; // 已經問了下一題
    if (opts.shown) turn = { ...turn, shownQuestion: opts.shown };
    setTurns([...history, turn].slice(-10));
    applySearch(turn.search, turn.picks.length > 0);
    setAnnounce(`AI 出行助理：${turn.reply}${turn.picks.length ? `推薦 ${turn.picks.length} 個地點。` : ""}`);
    setAsking(false);
  };

  // 助理在等位置時按「使用我的位置」：定位成功就用同一個問題再問一次（取代等位置的那一輪）
  const locateForAssistant = () => {
    const last = turns.at(-1);
    locationAsk.current = last?.needLocation ? last.question : null;
    locate();
  };
  useEffect(() => {
    if (loc.kind === "error") locationAsk.current = null;
    if (loc.kind !== "gps" || !locationAsk.current) return;
    const q = locationAsk.current;
    locationAsk.current = null;
    ask(q, { replaceLast: true, shown: `${q}（已提供我的位置）`, location: { ...center, label: "你的位置", isGps: true } });
    // 只在定位結果出來時觸發
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.kind]);

  const lastTurn = turns.at(-1);
  const highlights = useMemo(
    () => (lastTurn?.picks ?? []).map((p, i) => ({ id: p.id, lat: p.facility.lat, lng: p.facility.lng, rank: i + 1 })),
    [lastTurn],
  );

  if (view !== "map" && !overviewError) {
    return overview ? (
      <HomeSearch
        view={view}
        onNavigate={go}
        mode={saved.mode}
        customNeeds={saved.customNeeds}
        onModeChange={changeMode}
        modeLabel={mode.label}
        personalized={personalized}
        onStartMode={startWithMode}
        announce={announce}
        categories={categories}
        lastUpdate={overview.last_data_update}
        busy={asking}
        message={null}
        onSubmit={(t) => ask(t, { fresh: true })}
        onPick={pick}
        dashboard={dashboard}
        dashboardError={dashboardError}
        onRetryDashboard={() => setDashboardKey((k) => k + 1)}
        onOpenFacility={openFacility}
      />
    ) : (
      <div data-page-root className="surface-gradient flex min-h-dvh flex-col">
        <SiteNav current={view} onNavigate={go} />
        <p className="flex flex-1 items-center justify-center text-ink-soft">資料載入中…</p>
      </div>
    );
  }

  const planRoute = (to: LatLng) => {
    setRouting(true);
    setRouteMsg(null);
    wheelchairRoute(center, to)
      .then(setRoute)
      .catch((e: Error) => setRouteMsg(e.message))
      .finally(() => setRouting(false));
  };

  const centerText =
    loc.kind === "gps"
      ? "以你的位置為搜尋中心"
      : loc.kind === "map"
        ? loc.label
          ? `以「${loc.label}」為搜尋中心`
          : "以地圖上選的位置為搜尋中心"
        : loc.kind === "locating"
          ? "定位中…"
          : "以臺北車站為搜尋中心（尚未定位）";
  const hasUnknown = items.some((i) => i.status === "unknown");
  const evaluations = personalized ? Object.fromEntries(items.map((f) => [f.id, evaluate(f, mode)])) : undefined;

  return (
    <div data-page-root className="flex h-dvh flex-col bg-mist">
      {/* 返回箭頭：看設施資訊卡時回到清單，看清單時回首頁 */}
      <SiteNav
        current="map"
        onNavigate={go}
        back={selected ? { label: "返回設施清單", onClick: backToList } : { label: "返回首頁", onClick: () => go("home") }}
      />
      <h1 className="sr-only">地圖找設施</h1>

      {overview?.has_test_data && (
        <p role="note" className="border-b border-orange-300 bg-orange-50 px-4 py-1.5 text-sm text-orange-900">
          目前資料含「測試資料」（清單中標示「測試資料」、地圖上為深橘色外框），不是真實設施。
        </p>
      )}

      <p role="status" className="sr-only">
        {announce}
      </p>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* 手機與直立平板：地圖在上、清單在下；寬度 1024 以上才左右並排（平板並排時地圖太窄）。
            DOM 與桌機一樣清單在前，鍵盤與螢幕報讀先到清單 */}
        <main
          id="main"
          ref={mainRef}
          tabIndex={-1}
          className="order-2 min-h-0 flex-1 overflow-y-auto bg-white lg:order-1 lg:m-4 lg:mr-0 lg:w-[420px] lg:flex-none lg:rounded-2xl lg:border lg:border-line lg:shadow-sm xl:w-[460px]"
        >
          {overviewError && !overview ? (
            <div role="alert" className="m-4 rounded border border-red-700 bg-red-50 px-3 py-2 text-red-900">
              <p>{overviewError}</p>
              <button
                type="button"
                className="mt-2 min-h-11 rounded border border-red-700 px-3 font-semibold"
                onClick={() => setOverviewKey((k) => k + 1)}
              >
                重新嘗試
              </button>
            </div>
          ) : !overview ? (
            <p className="px-4 py-3 text-ink-soft">資料載入中…</p>
          ) : selected ? (
            <FacilityDetailPanel
              facility={selected}
              onBack={backToList}
              statusActions={
                <AlternativesSection
                  facility={selected}
                  autoReason={
                    isUnusable(selected)
                      ? `這個設施目前官方標示為「${selected.status_label}」，已自動列出附近可以替代的設施。`
                      : null
                  }
                  open={altOpen}
                  marked={markedUnusable.includes(selected.id)}
                  loading={altLoading}
                  error={altError}
                  result={alt}
                  focusOnResult={altFocus}
                  onFocused={() => setAltFocus(false)}
                  onReport={() => {
                    setMarkedUnusable((prev) => (prev.includes(selected.id) ? prev : [...prev, selected.id]));
                    setAltFocus(true);
                    setAltOpenId(selected.id);
                  }}
                  onUnmark={() => {
                    setMarkedUnusable((prev) => prev.filter((id) => id !== selected.id));
                    setAltOpenId(null);
                    setAnnounce(`已取消標記「${selected.name}」不能用`);
                  }}
                  onSelect={select}
                />
              }
              evaluation={personalized ? evaluate(selected, mode) : undefined}
              modeLabel={mode.label}
            >
              <section className="card mt-4 p-4" aria-labelledby="route-h">
                <h3 id="route-h" className="font-semibold">
                  怎麼過去
                </h3>
                {(() => {
                  const near = constructionNear([selected.lng, selected.lat], construction);
                  return (
                    near.length > 0 && (
                      <div className="mt-2 rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-950">
                        <p className="font-semibold">附近 150 公尺內有 {near.length} 處施工</p>
                        <ul className="mt-1 space-y-1">
                          {near.slice(0, 3).map(({ f, d }) => (
                            <li key={f.properties.id}>
                              約 {Math.round(d)} 公尺：{f.properties.kind}
                              {f.properties.item ? `（${f.properties.item}）` : ""}
                              {f.properties.blocks ? "・封閉道路" : ""}
                              <span className="block text-orange-900/80">
                                {f.properties.addr}
                                {f.properties.end ? `，預計到 ${f.properties.end}` : ""}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )
                  );
                })()}
                <p className="text-sm text-ink-soft">
                  從搜尋中心出發，{walkText(selected.distance_m, walks[selected.id])}（{formatDistance(selected.distance_m)}）。
                </p>
                {AI_ENABLED && (selected.distance_m ?? 0) <= 10000 && (
                  <button type="button" className="btn-primary mt-2" disabled={routing} onClick={() => planRoute(selected)}>
                    {routing ? "規劃中…" : "規劃輪椅路線"}
                  </button>
                )}
                {routeMsg && (
                  <p role="alert" className="mt-2 text-sm text-red-900">
                    {routeMsg}
                  </p>
                )}
                {route && (
                  <div className="mt-3">
                    <p role="status" className="font-semibold">
                      {route.wheelchair ? "輪椅路線" : "一般步行路線"} {formatDistance(route.distance_m).replace("直線 ", "")}・約{" "}
                      {Math.max(1, Math.round(route.duration_s / 60))} 分鐘
                    </p>
                    <p className="text-sm text-ink-soft">
                      {route.wheelchair
                        ? "路線避開階梯，已畫在地圖上；路段資料可能不完整，請以現場為準。"
                        : "這一帶的輪椅通行資料不足，以下是一般步行路線，途中可能有階梯或高低差，請留意。"}
                    </p>
                    {route.avoided > 0 && (
                      <p className="mt-2 rounded-xl border border-line bg-mist px-3 py-2 text-sm">
                        附近有 {route.avoided} 處施工，已因施工為你挑選最佳路段
                        {route.detour_m > 0 ? `，多走約 ${route.detour_m} 公尺` : "，不必多繞路"}。
                      </p>
                    )}
                    {(() => {
                      const hits = constructionOnRoute(route.geometry, construction);
                      return (
                        hits.length > 0 && (
                          <p className="mt-2 rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-950">
                            {route.avoided > 0 ? "仍無法完全避開，" : ""}路線經過 {hits.length} 處施工路段（地圖上橘色虛線）：
                            {hits
                              .slice(0, 3)
                              .map((h) => h.properties.addr ?? h.properties.kind)
                              .join("；")}
                            。
                            {route.skipped_detour_m !== null
                              ? `完全避開要多走約 ${(route.skipped_detour_m / 1000).toFixed(1)} 公里，所以仍走這條；`
                              : ""}
                            經過時請留意圍籬與改道。
                          </p>
                        )
                      );
                    })()}
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                      {route.steps.map((st, i) => (
                        <li key={i}>
                          {st.instruction}
                          {st.distance_m > 0 && <span className="text-ink-soft">（{st.distance_m} 公尺）</span>}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
                {(selected.distance_m ?? 0) > 1500 && (
                  <>
                    <a href={transitUrl(center, selected)} target="_blank" rel="noopener noreferrer" className="btn-quiet mt-3">
                      搭大眾運輸怎麼去（Google 地圖，另開視窗）
                    </a>
                    <p className="mt-1 text-sm text-ink-soft">距離較遠，建議搭車。大眾運輸路線不一定都有電梯，可先查看「捷運車站無障礙設施」。</p>
                  </>
                )}
              </section>
            </FacilityDetailPanel>
          ) : (
            <>
              <AssistantPanel
                turns={turns}
                busy={asking}
                onAsk={(t) => ask(t)}
                onLocate={locateForAssistant}
                locating={loc.kind === "locating"}
                onSelect={select}
                walks={walks}
                evaluate={personalized ? (f) => evaluate(f, mode) : undefined}
                currentModeKey={mode.key}
                onUseMode={(sr) => {
                  changeMode(sr.modeKey, []);
                  setTypes(sr.types);
                }}
              />
              <div className="space-y-2 border-b border-line px-4 py-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={locateForAssistant}
                    disabled={loc.kind === "locating"}
                    className="btn-primary"
                  >
                    {loc.kind === "locating" ? "定位中…" : "使用我的位置"}
                  </button>
                  {pendingCenter && (
                    <button
                      type="button"
                      onClick={() => {
                        setCenter(pendingCenter);
                        setPendingCenter(null);
                        setLoc({ kind: "map" });
                      }}
                      className="btn-quiet"
                    >
                      搜尋這個區域
                    </button>
                  )}
                </div>
                <p className="text-sm text-ink-soft">{centerText}</p>
                {loc.kind === "error" && (
                  <p role="alert" className="text-sm text-red-900">
                    {loc.message}
                  </p>
                )}

                <details id="mode-panel">
                  <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
                    需求模式：{mode.label}
                    {saved.mode === "custom" && mode.needs.length > 0 ? `（${mode.needs.length} 項）` : ""}
                  </summary>
                  <div className="mt-1 pb-2">
                    <ModePicker mode={saved.mode} customNeeds={saved.customNeeds} onChange={changeMode} compact />
                  </div>
                </details>

                <details id="filters" open={filtersOpen} onToggle={(e) => setFiltersOpen(e.currentTarget.open)}>
                  <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
                    篩選：{types.length} 種設施・半徑 {formatRadius(radius)}
                  </summary>
                  <fieldset className="mt-1">
                    <legend className="sr-only">設施類型</legend>
                    {TYPE_ORDER.map((t) => {
                      const n = countByType[t] ?? 0;
                      return (
                        <label key={t} className={`flex min-h-11 items-center gap-2 ${n === 0 ? "text-ink-soft/70" : ""}`}>
                          <input
                            type="checkbox"
                            className="h-5 w-5"
                            checked={types.includes(t)}
                            disabled={n === 0}
                            onChange={() => toggleType(t)}
                          />
                          <span aria-hidden="true" className="h-3 w-3 rounded-full" style={{ backgroundColor: TYPE_COLORS[t] }} />
                          {labelByType[t] ?? t}
                          <span className="text-sm">{n === 0 ? "（尚未匯入資料）" : `（${n}）`}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                  <label className="mt-1 flex min-h-11 items-center gap-2">
                    <span className="font-semibold">搜尋半徑</span>
                    <select
                      value={radius}
                      onChange={(e) => setRadius(Number(e.target.value))}
                      className="min-h-11 rounded border border-line px-2"
                    >
                      {RADIUS_OPTIONS.map((r) => (
                        <option key={r} value={r}>
                          {formatRadius(r)}
                        </option>
                      ))}
                    </select>
                  </label>
                </details>
              </div>

              <section aria-labelledby="results-h">
                <h2 id="results-h" ref={listHeading} tabIndex={-1} className="px-4 pt-3 font-semibold">
                  {loading ? "搜尋中…" : `搜尋中心 ${formatRadius(radius)} 內共 ${items.length} 筆設施`}
                </h2>
                {personalized && !loading && items.length > 0 && (
                  <p className="px-4 text-sm text-ink-soft">
                    依「{mode.label}」需求排序：符合的在前，資料不足其次，不符合在後；同一級再依距離。
                  </p>
                )}
                {overview && (
                  <p className="px-4 text-sm text-ink-soft">
                    全市共 {overview.total_active.toLocaleString()} 筆設施・資料更新 {formatDateTime(overview.last_data_update)}
                  </p>
                )}
                {hasUnknown && !loading && (
                  <p className="px-4 text-sm text-ink-soft">「狀態未知」表示目前沒有即時狀態資料，請以現場為準。</p>
                )}
                {error && (
                  <div role="alert" className="mx-4 my-2 rounded border border-red-700 bg-red-50 px-3 py-2 text-red-900">
                    <p>{error}</p>
                    <button
                      type="button"
                      className="mt-2 min-h-11 rounded border border-red-700 px-3 font-semibold"
                      onClick={() => setReloadKey((k) => k + 1)}
                    >
                      重新嘗試
                    </button>
                  </div>
                )}
                {nearest && (
                  <div className="card mx-4 my-2 p-4">
                    <p>
                      {formatRadius(radius)}內沒有找到。最近的是 <strong>{nearest.name}</strong>（{nearest.type_label}），
                      {formatDistance(nearest.distance_m)}，{walkText(nearest.distance_m, walks[nearest.id])}。
                    </p>
                    <button type="button" className="btn-quiet mt-2" onClick={() => select(nearest.id)}>
                      看怎麼過去
                    </button>
                  </div>
                )}
                {!loading && !error && items.length === 0 && !nearest && (
                  <p className="px-4 py-2 text-ink-soft">
                    {types.length === 0
                      ? "請至少選一種設施類型。"
                      : `${formatRadius(radius)}內沒有找到設施，可以把搜尋半徑調大，或移動地圖後按「搜尋這個區域」。`}
                  </p>
                )}
                <FacilityList
                  items={items}
                  selectedId={lastSelectedId}
                  onSelect={select}
                  walks={walks}
                  evaluations={evaluations}
                  markedIds={markedUnusable}
                />
              </section>
            </>
          )}

          {selectingId !== null && (
            <p className="px-4 py-2 text-ink-soft" aria-busy="true">
              設施資料載入中…
            </p>
          )}
          {detailError && (
            <p role="alert" className="mx-4 my-2 rounded border border-red-700 bg-red-50 px-3 py-2 text-red-900">
              {detailError}
            </p>
          )}
        </main>

        <section aria-label="設施地圖（可拖曳選擇搜尋位置；鍵盤使用者請用設施清單）" className="order-1 h-[35dvh] shrink-0 overflow-hidden lg:order-2 lg:m-4 lg:h-auto lg:flex-1 lg:rounded-2xl lg:border lg:border-line">
          <MapView
            data={geojson}
            center={center}
            userLocation={userLocation}
            selectedId={selected?.id ?? null}
            flyToKey={flyToKey}
            focusPoint={focusPoint}
            onSelect={select}
            onCenterChange={setPendingCenter}
            route={selected ? (route?.geometry ?? null) : null}
            construction={construction}
            highlights={highlights}
          />
        </section>
      </div>
    </div>
  );
}
