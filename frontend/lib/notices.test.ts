import assert from "node:assert/strict";
import { test } from "node:test";

import { isUnusable } from "./alternatives.ts";
import { buildIndex, type Dataset, type SyncStatus } from "./data.ts";
import { applyNotices, taipeiDate, type NoticesFile, type ScheduleItem } from "./notices.ts";
import { quality } from "./quality.ts";

// 測試資料是自行編寫的，不是真實排程
const EX = "taipei_mrt_exit_accessible";
const ST = "taipei_mrt_accessibility";
const SRC = (key: string, name: string) => ({ key, name, publisher: "臺北捷運", dataset_url: "https://example.org/" + key, license: "OGDL", is_test_data: false });

const DS: Dataset = {
  sources: [SRC(EX, "出入口電梯"), SRC(ST, "車站無障礙設施"), SRC("taipei_public_toilet", "公廁")],
  facilities: [
    { source_key: EX, source_record_id: "ximen4", type: "accessible_elevator", name: "捷運西門站出口電梯1", lat: 25.042, lng: 121.508, status_note: "此資料集未提供即時設備狀態" },
    { source_key: EX, source_record_id: "ximen6", type: "accessible_elevator", name: "捷運西門站出口電梯2", lat: 25.0425, lng: 121.5085 },
    { source_key: EX, source_record_id: "nomatch", type: "accessible_elevator", name: "捷運台北車站出口電梯2", lat: 25.046, lng: 121.517 },
    { source_key: ST, source_record_id: "BL11/G12", type: "mrt_station", name: "捷運西門站", lat: 25.042, lng: 121.508 },
    { source_key: "taipei_public_toilet", source_record_id: "t1", type: "public_toilet", name: "公廁", lat: 25.042, lng: 121.508 },
  ],
};

function item(id: string, date: string, slot: ScheduleItem["slot"], more: Partial<ScheduleItem> = {}): ScheduleItem {
  return {
    id, date, slot, slot_label: slot === "day" ? "日保" : slot === "night" ? "夜保" : "X", cycle: "月檢",
    station_name: "西門站", location: "出口4", elevator_no: "2",
    station_key: `${ST}:BL11/G12`, elevator_key: `${EX}:ximen4`, match_basis: "出口編號相同", ...more,
  };
}

const ITEMS: ScheduleItem[] = [
  item("a", "2026-12-15", "day"),
  item("b", "2026-12-28", "night", { location: "出口6", elevator_no: "3", elevator_key: `${EX}:ximen6` }),
  item("c", "2026-12-15", "night", { location: "月台", elevator_no: "1", elevator_key: null }),
  item("d", "2027-01-12", "day"),
  item("e", "2026-12-01", "day"),
];

function file(items = ITEMS, construction = false): NoticesFile {
  return {
    sources: [
      { key: "taipei_mrt_elevator_maintenance", name: "臺北捷運車站電梯維修預排時程表", dataset_url: "https://data.gov.tw/dataset/128499", note: "不含臨時性故障" },
      { key: "metro_taipei_elevator_construction", name: "臺北捷運電梯施工公告", dataset_url: "https://example.org/construction" },
    ],
    construction: { has_notice: construction },
    schedule: { items },
  };
}

const SYNC: SyncStatus = { sources: { taipei_mrt_elevator_maintenance: { last_success_at: "2026-12-15T01:17:00Z" } } };
// 臺北 12/15 10:00
const DEC15 = new Date("2026-12-15T02:00:00Z");
const by = (idx: ReturnType<typeof buildIndex>, rid: string) => idx.find((f) => f.source_record_id === rid)!;

test("臺北日期不受電腦時區影響：UTC 16:30 已是臺北隔天", () => {
  assert.equal(taipeiDate(new Date("2026-12-14T16:30:00Z")), "2026-12-15");
  assert.equal(taipeiDate(new Date("2026-12-14T15:59:00Z")), "2026-12-14");
});

test("今天日間保養的出入口電梯 → 維修中，觸發替代推薦，有最後確認時間", () => {
  const f = by(buildIndex(DS, SYNC, file(), DEC15), "ximen4");
  assert.equal(f.status, "maintenance");
  assert.equal(f.status_label, "維修中");
  assert.equal(f.status_checked_at, "2026-12-15T01:17:00Z");
  assert.match(f.status_note!, /日間保養.*確切時段官方沒有公布/);
  assert.equal(isUnusable(f), true);
  assert.equal(f.official!.today.length, 1);
  assert.deepEqual(f.official!.upcoming.map((n) => n.date), ["2027-01-12"]);
  assert.deepEqual(f.official!.recent.map((n) => n.date), ["2026-12-01"]);
});

test("換日後就不再是維修中：凌晨跨日依臺北日期判斷", () => {
  const before = by(buildIndex(DS, SYNC, file(), new Date("2026-12-14T15:30:00Z")), "ximen4"); // 臺北 12/14 23:30
  const after = by(buildIndex(DS, SYNC, file(), new Date("2026-12-14T16:30:00Z")), "ximen4"); // 臺北 12/15 00:30
  assert.equal(before.status, "unknown");
  assert.equal(after.status, "maintenance");
});

test("夜間保養不改狀態，只加說明；沒有排定的日子說今天沒有，不會變成正常", () => {
  const night = by(buildIndex(DS, SYNC, file(), new Date("2026-12-28T02:00:00Z")), "ximen6");
  assert.equal(night.status, "unknown");
  assert.match(night.status_note!, /夜間保養/);
  assert.equal(night.status_checked_at, null);
  const free = by(buildIndex(DS, SYNC, file(), DEC15), "ximen6");
  assert.equal(free.status, "unknown");
  assert.match(free.status_note!, /今天沒有這部電梯；臨時故障不在公告內/);
  assert.equal(free.official!.covers_today, true);
});

test("車站只列站內電梯排程，不改車站狀態", () => {
  const st = by(buildIndex(DS, SYNC, file(), DEC15), "BL11/G12");
  assert.equal(st.status, "unknown");
  assert.equal(st.official!.today.length, 2);
  assert.ok(st.official!.today.every((n) => n.level === "station"));
  assert.match(st.status_note!, /今天站內有 2 部電梯預定保養（1 部在白天）/);
  assert.match(st.status_note!, /月台電梯（1 號）夜間保養/);
});

test("排程沒有涵蓋今天：不說「今天沒有排定」，官方狀態不給分", () => {
  const idx = buildIndex(DS, SYNC, file(), new Date("2027-03-01T02:00:00Z"));
  const f = by(idx, "ximen4");
  assert.equal(f.status, "unknown");
  assert.equal(f.official!.covers_today, false);
  assert.match(f.status_note!, /沒有涵蓋今天/);
  assert.equal(quality(f, { now: DEC15 }).factors.find((x) => x.key === "official_status")!.points, 0);
});

test("對不到公告的設施與非捷運設施維持原樣", () => {
  const idx = buildIndex(DS, SYNC, file(), DEC15);
  for (const rid of ["nomatch", "t1"]) {
    const f = by(idx, rid);
    assert.equal(f.status, "unknown");
    assert.equal(f.official, undefined);
  }
  // 沒有 notices.json（還沒同步過）
  const plain = by(buildIndex(DS, SYNC, null, DEC15), "ximen4");
  assert.equal(plain.status, "unknown");
  assert.equal(plain.status_note, "此資料集未提供即時設備狀態");
});

test("轉乘站兩條線同編號的站內電梯分開列，並標出線別", () => {
  const two = [
    item("p1", "2026-12-15", "night", { location: "月台", elevator_no: "1", elevator_key: null, station_code: "BL11", line: "板南線" }),
    item("p2", "2026-12-15", "night", { location: "月台", elevator_no: "1", elevator_key: null, station_code: "G12", line: "松山新店線" }),
  ];
  const st = by(buildIndex(DS, SYNC, file(two), DEC15), "BL11/G12");
  assert.equal(st.official!.today.length, 2);
  assert.match(st.status_note!, /板南線 月台電梯（1 號）.*松山新店線 月台電梯（1 號）/);
});

test("同一部電梯同一天排兩次只列一次", () => {
  const twice = [item("a", "2026-12-15", "day"), item("a2", "2026-12-15", "day", { elevator_no: "3" })];
  const f = by(buildIndex(DS, SYNC, file(twice), DEC15), "ximen4");
  assert.equal(f.official!.today.length, 1);
});

test("官網有電梯施工公告：捷運設施都提醒，其他設施不會", () => {
  const idx = buildIndex(DS, SYNC, file(ITEMS, true), DEC15);
  const unmatched = by(idx, "nomatch");
  assert.deepEqual(unmatched.official!.construction, { name: "臺北捷運電梯施工公告", url: "https://example.org/construction", checked_at: null });
  assert.match(unmatched.status_note!, /捷運官網目前另有電梯施工公告/);
  assert.equal(unmatched.status, "unknown");
  assert.ok(by(idx, "BL11/G12").official!.construction);
  assert.equal(by(idx, "t1").official, undefined);
});

test("資料品質：官方公告決定的狀態滿分；只有排程涵蓋給 4 分，狀態未知最多 79 分不到「高」", () => {
  const idx = buildIndex(DS, SYNC, file(), DEC15);
  const official = (rid: string) => quality(by(idx, rid), { now: DEC15 }).factors.find((x) => x.key === "official_status")!;
  assert.equal(official("ximen4").points, 15);
  assert.match(official("ximen4").evidence, /官方預排今天保養/);
  assert.equal(official("ximen6").points, 4);
  assert.match(official("ximen6").evidence, /不含臨時故障/);
  assert.equal(official("nomatch").points, 0);
  assert.ok(25 + 20 + 30 + 4 < 80);
});

test("applyNotices 不改傳入的設施物件", () => {
  const idx = buildIndex(DS, SYNC, null, DEC15);
  const before = JSON.stringify(idx);
  applyNotices(idx, file(), SYNC, DEC15);
  assert.equal(JSON.stringify(idx), before);
});
