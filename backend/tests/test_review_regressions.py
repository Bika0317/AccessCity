"""審核 agent 找到的問題的回歸測試（見 docs/review_log.md）。"""
from app.etl.adapters import taipei_drinking_fountain as fountain
from app.etl.adapters import taipei_mrt_accessibility as mrt
from app.etl.common import parse_presence, parse_tristate
from app.etl.pipeline import run_sync
from app.models import DataSyncLog, SyncStatus

HEADER = "行政區,場所名稱,場所地址,管理單位,連絡電話,場所開放時間,飲水台數,設置地點,緯度,經度"


def _csv(*rows: str) -> bytes:
    return "\n".join((HEADER, *rows)).encode("cp950")


def test_weird_district_and_long_values_do_not_abort(db):
    long_unit = "單位" * 200
    content = _csv(
        f"不存在的行政區名稱很長很長很長很長很長很長,測試站,臺北市中正區某路,{long_unit},,,1,,25.04,121.51",
        "中正區,測試站二,臺北市中正區某路2號,,,,1,,25.05,121.52",
    )
    s = run_sync(db, "taipei_drinking_fountain", content=content, as_fixture=True)
    assert s.status == SyncStatus.success, s.error
    rec = fountain.parse(content).records[0]
    assert rec.district == "中正區"  # 怪值改用地址判斷
    assert len(rec.managing_unit) == 200


def test_same_site_different_coordinates_are_not_merged():
    r = fountain.parse(_csv(
        "大安區,測試公園,臺北市大安區某路,,,,1,,25.030,121.530",
        "大安區,測試公園,臺北市大安區某路,,,,1,,25.031,121.532",
    ))
    assert len(r.records) == 2 and r.duplicates_merged == 0


def test_point_outside_taipei_is_rejected_for_taipei_source():
    r = fountain.parse(_csv("中正區,測試,臺北市中正區,,,,1,,24.1477,120.6736"))
    assert not r.records and r.issues[0].code == "invalid_coordinates"


def test_column_shift_is_reported():
    r = fountain.parse(_csv("中正區,測試,臺北市,中正區,多一欄,,,,1,,25.04,121.51"))
    assert not r.records and r.issues[0].code == "column_shift"


def test_failed_sync_keeps_diagnostics(db):
    content = _csv("中正區,測試,臺北市中正區,,,,1,,0,0")
    s = run_sync(db, "taipei_drinking_fountain", content=content, as_fixture=True)
    s = db.get(DataSyncLog, s.id)
    assert s.status == SyncStatus.failed
    assert s.rows_read == 1 and s.issues and s.issues[0]["code"] == "invalid_coordinates"


def test_mass_id_churn_is_aborted_unless_forced(db, fountain_bytes):
    run_sync(db, "taipei_drinking_fountain", content=fountain_bytes, as_fixture=True)
    moved = fountain_bytes.decode("cp950").replace("25.0478", "25.0479").replace("25.0300", "25.0301")
    moved = moved.replace("121.5670,25.0330", "121.5671,25.0331").replace("25.0010", "25.0011").replace("2773500", "2773510")
    s = run_sync(db, "taipei_drinking_fountain", content=moved.encode("cp950"), as_fixture=True)
    assert s.status == SyncStatus.failed and "--force" in s.error
    s = run_sync(db, "taipei_drinking_fountain", content=moved.encode("cp950"), as_fixture=True, force=True)
    assert s.status == SyncStatus.success


def test_tristate_and_presence_handle_real_world_text():
    assert parse_tristate("有（2部）") is True and parse_tristate("Ｖ") is True
    for neg in ("暫無", "無（施工中）", "本站無", "未設置", "不適用", "×"):
        assert parse_presence(neg) is False, neg
    assert parse_presence("1號出口旁") is True
    assert parse_presence("請洽服務台") is None


def test_mrt_tactile_comes_from_tactile_column(mrt_bytes, station_coords):
    recs = {r.source_record_id: r for r in mrt.parse(mrt_bytes, station_coords=station_coords).records}
    assert recs["T01"].accessibility["tactile_paving"] is False  # 數量 0
    assert recs["T01"].accessibility["priority_seats_visually_impaired"] is True


def test_transfer_station_code_order_does_not_matter(station_coords):
    import pathlib
    fixture = pathlib.Path(__file__).resolve().parents[2] / "data" / "fixtures" / "mrt_accessibility_sample.csv"
    text = fixture.read_text(encoding="utf-8-sig").replace("T02/U05", "U05/T02")
    ids = {r.source_record_id for r in mrt.parse(text.encode("utf-8"), station_coords=station_coords).records}
    assert "T02/U05" in ids


def test_api_input_hardening(client):
    assert client.get("/api/facilities/99999999999").status_code == 422
    assert client.get("/api/facilities", params={"offset": 10**12}).status_code == 422
    assert client.get("/api/facilities", params={"q": "%"}).json()["total"] == 0
    assert client.get("/api/facilities", params={"q": "_"}).json()["total"] == 0
    assert client.get("/api/facilities", params={"district": "大安"}).json()["total"] == 1
    assert client.get("/api/facilities/1", params={"lat": 25.04}).status_code == 422
    assert client.post("/api/ai/chat", json={"message": ""}).status_code == 422


def test_search_finds_both_tai_spellings(client):
    assert client.get("/api/facilities", params={"q": "臺北市大安"}).json()["total"] == 1
    assert client.get("/api/facilities", params={"q": "台北市大安"}).json()["total"] == 1
