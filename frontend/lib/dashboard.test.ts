import assert from "node:assert/strict";
import { test } from "node:test";

import { buildDashboard, dayLabel, type HistoryFile } from "./dashboard.ts";
import { buildIndex, type Dataset, type SyncStatus } from "./data.ts";
import type { NoticesFile, ScheduleItem } from "./notices.ts";

// 測試資料是自行編寫的，不是真實設施或排程
const EX = "taipei_mrt_exit_accessible";
const ST = "taipei_mrt_accessibility";
const WC = "taipei_public_toilet";
const SCHED = "taipei_mrt_elevator_maintenance";
const CONS = "metro_taipei_elevator_construction";
const SRC = (key: string, name: string) => ({ key, name, publisher: "測試", dataset_url: "https://example.org/" + key, license: "OGDL", is_test_data: false });

const DS: Dataset = {
  sources: [SRC(EX, "出入口電梯"), SRC(ST, "車站無障礙設施"), SRC(WC, "公廁")],
  facilities: [
    { source_key: EX, source_record_id: "ximen4", type: "accessible_elevator", name: "西門站出口4電梯", lat: 25.042, lng: 121.508 },
    { source_key: EX, source_record_id: "ximen6", type: "accessible_elevator", name: "西門站出口6電梯", lat: 25.0425, lng: 121.5085 },
    { source_key: ST, source_record_id: "BL11", type: "mrt_station", name: "捷運西門站", lat: 25.042, lng: 121.508 },
    { source_key: WC, source_record_id: "t1", type: "public_toilet", name: "公廁一", lat: 25.04, lng: 121.5 },
    { source_key: WC, source_record_id: "t2", type: "public_toilet", name: "公廁二", lat: 25.04, lng: 121.5, status: "normal" },
    { source_key: WC, source_record_id: "t3", type: "public_toilet", name: "公廁三", lat: 25.04, lng: 121.5, status: "abnormal" },
  ],
};

function item(id: string, date: string, slot: ScheduleItem["slot"], more: Partial<ScheduleItem> = {}): ScheduleItem {
  return {
    id, date, slot, slot_label: slot === "day" ? "日保" : slot === "night" ? "夜保" : "X", cycle: "月檢",
    station_code: "BL11", station_name: "西門站", location: "出口4", elevator_no: "2",
    station_key: `${ST}:BL11`, elevator_key: `${EX}:ximen4`, match_basis: "出口編號相同", ...more,
  };
}

const ITEMS: ScheduleItem[] = [
  item("a", "2026-12-27", "day"),
  item("a2", "2026-12-27", "day"), // 同一部電梯同一天同時段重複，只算一次
  item("b", "2026-12-27", "night", { location: "月台", elevator_no: "1", elevator_key: null }),
  item("c", "2026-12-28", "night", { location: "出口6", elevator_no: "3", elevator_key: `${EX}:ximen6` }),
  item("d", "2026-12-29", "day", { station_code: "R10", station_name: "台北車站", station_key: null, elevator_key: null }),
  item("e", "2026-12-20", "day"), // 7 天前：算在過去 7 天
  item("f", "2026-12-19", "day"), // 8 天前：不列
  item("g", "2027-01-05", "day"), // 9 天後：不列
  item("h", "2026-12-01", "night"),
];

function notices(items = ITEMS, construction = false): NoticesFile {
  return {
    sources: [
      { key: SCHED, name: "臺北捷運車站電梯維修預排時程表", dataset_url: "https://example.org/sched" },
      { key: CONS, name: "臺北捷運電梯施工公告", dataset_url: "https://example.org/cons" },
    ],
    construction: { has_notice: construction },
    schedule: { items },
  };
}

// 臺北 12/27 10:00
const NOW = new Date("2026-12-27T02:00:00Z");
const SYNC: SyncStatus = {
  sources: {
    [EX]: { last_success_at: "2026-12-27T01:17:00Z", status: "success" },
    [ST]: { last_success_at: "2026-12-26T20:00:00Z", last_attempt_at: "2026-12-27T01:17:00Z", status: "failed", error: "下載失敗：ConnectTimeout" },
    [WC]: { last_success_at: "2026-12-27T01:17:00Z", status: "success" },
    [SCHED]: { last_success_at: "2026-12-26T21:00:00Z", status: "success" }, // 5 小時前：超過 3 小時
    [CONS]: { last_success_at: "2026-12-27T01:17:00Z", status: "success" },
  },
};

function build(n: NoticesFile | null = notices(), sync: SyncStatus | null = SYNC, history: HistoryFile | null = null, now = NOW) {
  return buildDashboard(buildIndex(DS, sync, n, now), DS.sources, n, history, sync, now);
}

test("星期標示用臺北日期，不受電腦時區影響", () => {
  assert.equal(dayLabel("2026-12-27"), "12/27（日）");
  assert.equal(dayLabel("2027-01-01"), "1/1（五）");
});

test("各類數量與狀態統計：今天白天保養的電梯算維修中，比例加總約 100%", () => {
  const d = build();
  assert.equal(d.total, 6);
  assert.equal(d.type_count, 3);
  assert.deepEqual(
    d.by_type.map((t) => [t.key, t.count, t.unusable]),
    [
      ["public_toilet", 3, 1],
      ["accessible_elevator", 2, 1],
      ["mrt_station", 1, 0],
    ],
  );
  const s = Object.fromEntries(d.by_status.map((x) => [x.key, x.count]));
  assert.deepEqual(s, { normal: 1, maintenance: 1, abnormal: 1, suspended: 0, unknown: 3 });
  assert.equal(d.known_status, 3);
  assert.equal(d.by_status.map((x) => x.key).join(","), "normal,maintenance,abnormal,suspended,unknown");
  assert.ok(Math.abs(d.by_status.reduce((n, x) => n + x.percent, 0) - 100) < 0.5);
});

test("官方標示不能用：異常排在維修中前面，附上位置供首頁直接打開", () => {
  const d = build();
  assert.equal(d.unusable_total, 2);
  assert.deepEqual(d.unusable.map((f) => [f.name, f.status_label]), [["公廁三", "異常"], ["西門站出口4電梯", "維修中"]]);
  assert.equal(typeof d.unusable[1].lat, "number");
  assert.match(d.unusable[1].note ?? "", /日間保養/);
});

test("保養排程：今天、過去 7 天、未來 7 天，同一部電梯重複只算一次", () => {
  const { schedule } = build();
  assert.equal(schedule.available, true);
  assert.equal(schedule.covers_today, true);
  assert.deepEqual(schedule.range, { from: "2026-12-01", to: "2027-01-05" });
  assert.deepEqual(
    [schedule.today?.total, schedule.today?.day, schedule.today?.night, schedule.today?.stations],
    [2, 1, 1, ["西門站"]],
  );
  assert.deepEqual(schedule.upcoming.map((x) => x.date), ["2026-12-28", "2026-12-29"]);
  assert.equal(schedule.upcoming[1].label, "12/29（二）");
  assert.deepEqual(schedule.recent.map((x) => x.date), ["2026-12-20"]);
});

test("排程沒有涵蓋今天：不說今天沒有保養", () => {
  const { schedule } = build(notices([item("x", "2026-11-30", "day")]));
  assert.equal(schedule.available, true);
  assert.equal(schedule.covers_today, false);
  assert.equal(schedule.today, null);
});

test("沒有 notices.json、status.json 時照常算，只是沒有排程與同步紀錄", () => {
  const d = build(null, null);
  assert.equal(d.schedule.available, false);
  assert.equal(d.construction, null);
  assert.equal(d.unusable_total, 1); // 只剩原本就標異常的公廁
  assert.equal(d.last_data_update, null);
  assert.equal(d.sources.length, 3);
  assert.ok(d.sources.every((s) => s.ok === null && !s.stale));
  assert.equal(d.failed, 0);
  assert.equal(d.stale, 0);
});

test("資料更新時間：標出同步失敗與超過 3 小時沒更新的來源", () => {
  const d = build();
  assert.equal(d.last_data_update, "2026-12-27T01:17:00Z");
  const st = d.sources.find((s) => s.key === ST)!;
  assert.equal(st.ok, false);
  assert.equal(st.error, "下載失敗：ConnectTimeout");
  assert.equal(st.stale, true); // 6 小時前
  const sched = d.sources.find((s) => s.key === SCHED)!;
  assert.deepEqual([sched.group, sched.ok, sched.stale], ["notice", true, true]);
  assert.equal(d.failed, 1);
  assert.equal(d.stale, 2);
  assert.equal(d.sources.length, 5);
});

test("同步紀錄裡沒有的來源不算過期，標示沒有同步紀錄", () => {
  const sync: SyncStatus = { sources: { [EX]: { last_success_at: "2026-12-27T01:17:00Z" } } };
  const d = build(notices(), sync);
  const ex = d.sources.find((s) => s.key === EX)!;
  assert.equal(ex.ok, true); // 舊格式沒有 status 欄位，有成功時間就算成功
  const wc = d.sources.find((s) => s.key === WC)!;
  assert.equal(wc.ok, null);
  assert.equal(wc.stale, true); // 從沒成功過：提醒
});

test("取消或改期：只算最近 14 天內發現的", () => {
  const history: HistoryFile = {
    items: [
      { ...item("r1", "2026-12-30", "day"), state: "removed", removed_at: "2026-12-26T00:00:00Z" },
      { ...item("r2", "2026-12-31", "day"), state: "removed", removed_at: "2026-12-01T00:00:00Z" },
      { ...item("r3", "2026-12-31", "day"), state: "scheduled" },
    ],
  };
  assert.equal(build(notices(), SYNC, history).schedule.cancelled, 1);
});

test("捷運官網有電梯施工公告時標示出來", () => {
  assert.equal(build(notices(ITEMS, true)).construction, true);
  assert.equal(build(notices(ITEMS, false)).construction, false);
});
