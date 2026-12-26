"""捷運電梯官方公告：解析、對應設施、狀態歷史、同步失敗保留上一版。

測試資料是依官方欄位格式自行編寫的，不是真實排程。
"""
import json
from datetime import UTC, date, datetime

import pytest

from app.etl import notices, pipeline
from app.etl.notices import (
    DAYTIME_SLOT,
    NIGHT_SLOT,
    build_notices,
    merge_history,
    parse_construction,
    parse_roc_date,
    parse_schedule,
    resource_urls,
    run_notices,
)

HEADER = "民國年月日,線別,車站,電梯位置,編號,保養週期,保養時段"


def csv_bytes(*rows: str) -> bytes:
    return "\r\n".join([HEADER, *rows]).encode("cp950")  # 官方檔是 Big5


ROWS = (
    "1151215,Bannan Line(板南線),BL11(西門站),EX4(出口4),2,1M(月檢),D(日保)",
    "1151228,Bannan Line(板南線),BL11(西門站),EX6(出口6),3,1M(月檢),N(夜保)",
    "1151215,Bannan Line(板南線),BL11(西門站),P(月台),1,1M(月檢),N(夜保)",
    "1151201,Wenhu Line(文湖線),BR04(萬芳醫院站),EX(出口),3,1Y(年檢),A(日保)",
    "1151222,Songshan-Xindian Line(松山新店線),G10(中正紀念堂站),EX5(出口5),2,1M(月檢),N(夜保)",
    "1151225,Tamsui-Xinyi Line(淡水信義線),R10(台北車站),EX2(出口2),3,1M(月檢),P(日保)",
)


def fac(source_key, rid, type_, name, exit_number=None):
    f = {"source_key": source_key, "source_record_id": rid, "type": type_, "name": name, "lat": 25.04, "lng": 121.5}
    if exit_number:
        f["extra"] = {"exit_number": exit_number}
    return f


ST = "taipei_mrt_accessibility"
EX = "taipei_mrt_exit_accessible"
FACILITIES = [
    fac(ST, "BL11/G12", "mrt_station", "捷運西門站"),
    fac(ST, "BR04", "mrt_station", "捷運萬芳醫院站"),
    fac(ST, "G10/R08", "mrt_station", "捷運中正紀念堂站"),
    fac(ST, "BL12/R10", "mrt_station", "捷運台北車站"),
    fac(EX, "ximen1", "accessible_elevator", "捷運西門站出口電梯1", "出口4"),
    fac(EX, "ximen2", "accessible_elevator", "捷運西門站出口電梯2", "出口6"),
    fac(EX, "wanfang", "accessible_elevator", "捷運萬芳醫院站出口電梯", "單一出口"),
    fac(EX, "cks_a", "accessible_elevator", "捷運中正紀念堂站出口電梯1", "出口5"),
    fac(EX, "cks_b", "accessible_elevator", "捷運中正紀念堂站出口電梯2", "出口5"),
    fac(EX, "tms", "accessible_elevator", "捷運台北車站出口電梯2", "M2"),
    fac(EX, "ramp", "accessible_ramp", "捷運西門站無障礙坡道", "出口4"),
]


@pytest.fixture
def fixed_now(monkeypatch):
    clock = {"now": datetime(2026, 12, 20, 2, 0, tzinfo=UTC)}  # 臺北 12/20 10:00
    monkeypatch.setattr(pipeline, "_now", lambda: clock["now"])
    return clock


def test_parse_roc_date():
    assert parse_roc_date("1151201") == date(2026, 12, 1)
    assert parse_roc_date("115/12/01") == date(2026, 12, 1)
    assert parse_roc_date("991231") == date(2010, 12, 31)
    with pytest.raises(ValueError):
        parse_roc_date("2026")


def test_parse_schedule_big5_and_codes():
    rows, issues, enc = parse_schedule(csv_bytes(*ROWS, "1151301,X,BL11(西門站),P(月台),1,1M(月檢),N(夜保)"))
    assert enc == "cp950" and len(rows) == len(ROWS)
    assert [i.code for i in issues] == ["invalid_date"]  # 13 月
    first = rows[0]
    assert (first.station_code, first.station_name, first.line) == ("BL11", "西門站", "板南線")
    assert (first.location_kind, first.exit_no, first.location_label) == ("EX", "4", "出口4")
    assert first.slot == DAYTIME_SLOT and rows[1].slot == NIGHT_SLOT
    assert rows[3].exit_no is None and rows[3].slot == DAYTIME_SLOT  # A(日保)
    assert rows[2].location_kind == "P"


def test_parse_schedule_exit_with_letter_and_bad_rows():
    rows, issues, _ = parse_schedule(csv_bytes(
        "1151201,Bannan Line(板南線),BL05(亞東醫院站),EX2A(出口2A),1,1M(月檢),D(日保)",
        "1151201,Bannan Line(板南線),亞東醫院,EX1(出口1),1,1M(月檢),D(日保)",
        "1151201,Bannan Line(板南線),BL05(亞東醫院站),出口,1,1M(月檢),D(日保)",
        "1151201,Bannan Line(板南線),BL05(亞東醫院站),EX1(出口1),,1M(月檢),D(日保)",
        "1151201,Bannan Line(板南線),BL05(亞東醫院站),EX1(出口1),1,1M(月檢),X(看不懂)",
    ))
    assert rows[0].exit_no == "2A"
    assert [i.code for i in issues] == ["invalid_station", "invalid_location", "missing_elevator_no"]
    assert rows[1].slot is None  # 看不懂的時段不判斷日夜


def test_parse_schedule_rejects_changed_columns():
    with pytest.raises(ValueError, match="欄位結構已變更"):
        parse_schedule("日期,車站\r\n1151201,BL11(西門站)".encode("cp950"))


def test_build_notices_matching_rules():
    rows, _, _ = parse_schedule(csv_bytes(*ROWS))
    items, counts, issues = build_notices(rows, FACILITIES)
    by = {(n["station_code"], n["location"], n["elevator_no"]): n for n in items}
    # 出口編號相同 → 對到那一部出入口電梯，也掛在車站
    n = by[("BL11", "出口4", "2")]
    assert n["elevator_key"] == f"{EX}:ximen1" and n["station_key"] == f"{ST}:BL11/G12"
    assert by[("BL11", "出口6", "3")]["elevator_key"] == f"{EX}:ximen2"
    # 月台電梯沒有個別點位 → 只掛在車站
    assert by[("BL11", "月台", "1")]["elevator_key"] is None
    # 沒寫出口編號、車站標示單一出口 → 對到
    assert by[("BR04", "出口", "3")]["elevator_key"] == f"{EX}:wanfang"
    # 同一出口有兩個電梯點位 → 不猜
    assert by[("G10", "出口5", "2")]["elevator_key"] is None
    assert "無法確定" in by[("G10", "出口5", "2")]["match_basis"]
    # 台北車站出口編號是 M2，排程寫 EX2 → 不硬配
    assert by[("R10", "出口2", "3")]["elevator_key"] is None
    assert counts == {"rows": 6, "elevator_matched": 3, "station_only": 3, "unmatched": 0, "duplicates": 0}
    assert issues == []
    assert all(n["kind"] == "scheduled_maintenance" and n["status"] == "maintenance" for n in items)


def test_build_notices_unmatched_and_duplicates():
    rows, _, _ = parse_schedule(csv_bytes(ROWS[0], ROWS[0], "1151201,X(某線),US01(西門地下街站),EX1(出口1),1,1M(月檢),D(日保)"))
    items, counts, issues = build_notices(rows, FACILITIES)
    assert len(items) == 1 and counts["duplicates"] == 1 and counts["unmatched"] == 1
    assert issues[0].code == "unmatched_station"


def test_build_notices_ignores_fixture_stations():
    test_station = fac(ST + pipeline.FIXTURE_SUFFIX, "BL11", "mrt_station", "捷運測試西門站")
    rows, _, _ = parse_schedule(csv_bytes(ROWS[2]))
    items, counts, _ = build_notices(rows, [test_station])
    assert items == [] and counts["unmatched"] == 1


def test_resource_urls_only_accepts_data_taipei_csv():
    meta = {"result": {"distribution": [
        {"resourceFormat": "CSV", "resourceDownloadUrl": "https://data.taipei/api/dataset/a/resource/b/download"},
        {"resourceFormat": "CSV", "resourceDownloadUrl": "https://evil.example.com/x.csv"},
        {"resourceFormat": "CSV", "resourceDownloadUrl": "http://data.taipei/insecure"},
        {"resourceFormat": "JSON", "resourceDownloadUrl": "https://data.taipei/api/x.json"},
    ]}}
    assert resource_urls(json.dumps(meta).encode()) == ["https://data.taipei/api/dataset/a/resource/b/download"]
    with pytest.raises(ValueError):
        resource_urls(json.dumps({"result": {"distribution": []}}).encode())
    with pytest.raises(ValueError):
        resource_urls(b'{"result": {}}')


def test_parse_construction():
    none = "<html><body><h2>電梯施工公告</h2><p>台北捷運路網，目前無電梯重置施工。</p></body></html>"
    assert parse_construction(none.encode()) is False
    some = "<html><body><h2>電梯施工公告</h2><p>測試站出口2電梯重置施工，期間暫停使用。</p></body></html>"
    assert parse_construction(some.encode()) is True
    # 字被標籤拆開、全形空白也要認得
    split = "<p>目前無<span>電梯</span>重置　施工</p>"
    assert parse_construction(split.encode()) is False
    with pytest.raises(ValueError, match="格式已變更"):
        parse_construction("<html><body>系統維護中</body></html>".encode())


def _n(nid, day, **more):
    return {"id": nid, "date": day, "station_code": "BL11", "location": "出口4", "elevator_no": "2", **more}


def test_merge_history_tracks_first_seen_cancellations_and_past():
    today = date(2026, 12, 20)
    h1 = merge_history([], [_n("past", "2026-12-01"), _n("future", "2026-12-28"), _n("gone", "2026-12-25")], "T1", today)
    assert {h["id"]: h["first_seen_at"] for h in h1} == {"past": "T1", "future": "T1", "gone": "T1"}
    # 下一次：已過期的不在排程裡（官方只留 2 個月）→ 保留；未到期就消失 → 取消或改期
    h2 = merge_history(h1, [_n("future", "2026-12-28")], "T2", today)
    by = {h["id"]: h for h in h2}
    assert by["past"]["state"] == "scheduled" and "removed_at" not in by["past"]
    assert by["gone"]["state"] == "removed" and by["gone"]["removed_at"] == "T2"
    assert by["future"]["first_seen_at"] == "T1"  # 第一次看到的時間不會被蓋掉
    # 又出現 → 恢復
    h3 = merge_history(h2, [_n("future", "2026-12-28"), _n("gone", "2026-12-25")], "T3", today)
    gone = {h["id"]: h for h in h3}["gone"]
    assert gone["state"] == "scheduled" and "removed_at" not in gone and gone["first_seen_at"] == "T1"
    # 超過保留期限的刪除
    h4 = merge_history(h3, [], "T4", date(2028, 3, 1))
    assert h4 == []


def test_run_notices_writes_files_and_is_stable(tmp_path, fixed_now):
    data = {"facilities": FACILITIES}
    status = {"sources": {}}
    none_html = "<p>目前無電梯重置施工</p>".encode()
    res = run_notices(data, status, tmp_path, schedule_files=[csv_bytes(*ROWS)], construction_html=none_html)
    assert [r["status"] for r in res] == ["success", "success"], [r["error"] for r in res]
    out = json.loads((tmp_path / "notices.json").read_text(encoding="utf-8"))
    assert len(out["schedule"]["items"]) == 6 and out["construction"] == {"has_notice": False}
    assert {s["key"] for s in out["sources"]} == {"taipei_mrt_elevator_maintenance", "metro_taipei_elevator_construction"}
    assert all("metadata_url" not in s for s in out["sources"])
    hist = json.loads((tmp_path / "status_history.json").read_text(encoding="utf-8"))
    assert len(hist["items"]) == 6
    assert status["sources"]["taipei_mrt_elevator_maintenance"]["elevator_matched"] == 3
    first = {p: (tmp_path / p).read_bytes() for p in ("notices.json", "status_history.json")}
    # 一小時後再同步、資料沒變 → 兩個檔一個字都不變（不會多一筆 commit）
    fixed_now["now"] = datetime(2026, 12, 20, 3, 0, tzinfo=UTC)
    run_notices(data, status, tmp_path, schedule_files=[csv_bytes(*ROWS)], construction_html=none_html)
    assert {p: (tmp_path / p).read_bytes() for p in first} == first
    assert b"\r" not in first["notices.json"]


def test_run_notices_failure_keeps_previous(tmp_path, fixed_now):
    data = {"facilities": FACILITIES}
    status = {"sources": {}}
    run_notices(data, status, tmp_path, schedule_files=[csv_bytes(*ROWS)], construction_html=b"<p>\xe7\x9b\xae\xe5\x89\x8d\xe7\x84\xa1\xe9\x9b\xbb\xe6\xa2\xaf\xe9\x87\x8d\xe7\xbd\xae\xe6\x96\xbd\xe5\xb7\xa5</p>")
    ok_time = status["sources"]["taipei_mrt_elevator_maintenance"]["last_success_at"]
    before = (tmp_path / "notices.json").read_text(encoding="utf-8")
    fixed_now["now"] = datetime(2026, 12, 20, 3, 0, tzinfo=UTC)
    res = run_notices(data, status, tmp_path, schedule_files=[b"\xff\xfe garbage"], construction_html=b"<html>maintenance</html>")
    assert [r["status"] for r in res] == ["failed", "failed"]
    assert res[0]["last_success_at"] == ok_time  # 失敗不會蓋掉上次成功時間
    assert (tmp_path / "notices.json").read_text(encoding="utf-8") == before


def test_run_notices_sharp_drop_is_aborted(tmp_path, fixed_now):
    data = {"facilities": FACILITIES}
    status = {"sources": {}}
    run_notices(data, status, tmp_path, schedule_files=[csv_bytes(*ROWS)], skip_construction=True)
    res = run_notices(data, status, tmp_path, schedule_files=[csv_bytes(ROWS[0])], skip_construction=True)
    assert res[0]["status"] == "failed" and "保留上一版" in res[0]["error"]
    assert len(json.loads((tmp_path / "notices.json").read_text(encoding="utf-8"))["schedule"]["items"]) == 6


def test_run_notices_downloads_via_metadata(tmp_path, fixed_now, monkeypatch):
    meta = {"result": {"distribution": [
        {"resourceFormat": "CSV", "resourceDownloadUrl": "https://data.taipei/api/dataset/a/resource/nov/download"},
        {"resourceFormat": "CSV", "resourceDownloadUrl": "https://data.taipei/api/dataset/a/resource/dec/download"},
    ]}}
    files = {
        notices.SCHEDULE_SOURCE["metadata_url"]: json.dumps(meta).encode(),
        "https://data.taipei/api/dataset/a/resource/nov/download": csv_bytes(ROWS[3]),
        "https://data.taipei/api/dataset/a/resource/dec/download": csv_bytes(*ROWS[:3]),
        notices.CONSTRUCTION_SOURCE["dataset_url"]: "<p>目前無電梯重置施工</p>".encode(),
    }
    monkeypatch.setattr(pipeline, "download", lambda url: files[url])
    res = run_notices({"facilities": FACILITIES}, {"sources": {}}, tmp_path)
    assert [r["status"] for r in res] == ["success", "success"]
    assert res[0]["rows"] == 4  # 兩個月的檔合併


def test_exit_codes_with_letters_and_leading_zeros():
    rows, issues, _ = parse_schedule(csv_bytes(
        "1151201,Bannan Line(板南線),BL12(台北車站),EXM2(出口M2),1,1M(月檢),D(日保)",
        "1151201,Bannan Line(板南線),BL11(西門站),EX04(出口04),2,1M(月檢),D(日保)",
    ))
    assert issues == []
    assert (rows[0].location_kind, rows[0].exit_no) == ("EX", "M2")
    assert rows[1].exit_no == "4"
    items, _, _ = build_notices(rows, FACILITIES)
    assert {n["station_code"]: n["elevator_key"] for n in items} == {"BL12": f"{EX}:tms", "BL11": f"{EX}:ximen1"}


def test_exit_without_number_only_trusts_single_exit_label():
    only_one = [fac(ST, "BR06", "mrt_station", "捷運麟光站"), fac(EX, "lg", "accessible_elevator", "捷運麟光站出口電梯", "出口1")]
    rows, _, _ = parse_schedule(csv_bytes("1151216,Wenhu Line(文湖線),BR06(麟光站),EX(出口),3,1M(月檢),D(日保)"))
    (n,), _, _ = build_notices(rows, only_one)
    assert n["elevator_key"] is None and n["station_key"] == f"{ST}:BR06"  # 資料裡只有一部不代表真的只有一部


def test_day_and_night_on_same_day_are_both_kept():
    same = csv_bytes(
        "1151215,Bannan Line(板南線),BL11(西門站),EX4(出口4),2,1M(月檢),N(夜保)",
        "1151215,Bannan Line(板南線),BL11(西門站),EX4(出口4),2,1M(月檢),D(日保)",
    )
    rows, _, _ = parse_schedule(same)
    items, counts, _ = build_notices(rows, FACILITIES)
    assert sorted(n["slot"] for n in items) == [DAYTIME_SLOT, NIGHT_SLOT] and counts["duplicates"] == 0


def test_parse_construction_is_strict():
    title_only = "<html><title>電梯施工公告</title><nav>電梯施工公告</nav><p>目前暫無施工</p></html>"
    assert parse_construction(title_only.encode()) is False
    accessible = "<h2>電梯施工公告</h2><p>測試站出口1無障礙電梯重置施工，期間請改走出口2。</p>"
    assert parse_construction(accessible.encode()) is True
    with pytest.raises(ValueError):
        parse_construction("<title>電梯施工公告</title><p>本頁更新中，敬請見諒</p>".encode())


def test_merge_history_records_changes():
    today = date(2026, 12, 20)
    h1 = merge_history([], [_n("x", "2026-12-28", slot="night", elevator_key=None)], "T1", today)
    h2 = merge_history(h1, [_n("x", "2026-12-28", slot="night", elevator_key="e1")], "T2", today)
    assert h2[0]["changes"] == [{"changed_at": "T2", "before": {"elevator_key": None}}]
    h3 = merge_history(h2, [_n("x", "2026-12-28", slot="night", elevator_key="e1")], "T3", today)
    assert h3 == h2  # 沒變就不多記


def test_run_notices_stable_across_days(tmp_path, fixed_now):
    data = {"facilities": FACILITIES}
    status = {"sources": {}}
    run_notices(data, status, tmp_path, schedule_files=[csv_bytes(*ROWS)], skip_construction=True)
    first = {p: (tmp_path / p).read_bytes() for p in ("notices.json", "status_history.json")}
    fixed_now["now"] = datetime(2027, 1, 10, 2, 0, tzinfo=UTC)  # 排程日期都過了，官方檔還沒換
    run_notices(data, status, tmp_path, schedule_files=[csv_bytes(*ROWS)], skip_construction=True)
    assert {p: (tmp_path / p).read_bytes() for p in first} == first


def test_corrupt_previous_file_does_not_crash_or_overwrite(tmp_path, fixed_now):
    (tmp_path / "status_history.json").write_text('{"items": [', encoding="utf-8")  # 上次寫到一半
    status = {"sources": {}}
    res = run_notices({"facilities": FACILITIES}, status, tmp_path, schedule_files=[csv_bytes(*ROWS)], skip_construction=True)
    assert all(r["status"] == "failed" for r in res)
    assert (tmp_path / "status_history.json").read_text(encoding="utf-8") == '{"items": ['  # 歷史不會被蓋掉
    assert not (tmp_path / "notices.json").exists()


def test_oversized_download_is_rejected(tmp_path, fixed_now, monkeypatch):
    monkeypatch.setattr(pipeline, "download", lambda url: b"x" * (notices.MAX_DOWNLOAD_BYTES + 1))
    res = run_notices({"facilities": FACILITIES}, {"sources": {}}, tmp_path)
    assert [r["status"] for r in res] == ["failed", "failed"] and "過大" in res[0]["error"]
