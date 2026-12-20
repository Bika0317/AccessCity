import pytest

from app.etl.adapters import taipei_drinking_fountain as fountain
from app.etl.adapters import taipei_mrt_accessibility as mrt


def test_fountain_fixture(fountain_bytes):
    r = fountain.parse(fountain_bytes)
    assert r.encoding == "cp950"
    assert r.rows_read == 9
    assert len(r.records) == 6
    assert r.duplicates_merged == 1
    codes = {i.code for i in r.issues}
    assert {"missing_name", "invalid_coordinates", "swapped_lat_lng", "converted_from_twd97", "duplicate"} <= codes
    by_name = {}
    for rec in r.records:
        by_name.setdefault(rec.name, []).append(rec)
    # 同場所不同樓層的飲水機是兩筆，不可被當成重複
    assert len(by_name["測試甲運動中心"]) == 2
    assert all(rec.address.startswith("臺北市") for rec in r.records)
    assert by_name["測試甲運動中心"][0].district == "中正區"
    assert by_name["測試己捷運站"][0].opening_hours is None  # "-" 視為未提供


def test_fountain_ids_are_stable(fountain_bytes):
    a = {x.source_record_id for x in fountain.parse(fountain_bytes).records}
    b = {x.source_record_id for x in fountain.parse(fountain_bytes).records}
    assert a == b


def test_fountain_schema_change_is_rejected():
    with pytest.raises(ValueError, match="欄位結構已變更"):
        fountain.parse("名稱,地址\nA,B\n".encode("utf-8"))


def test_mrt_requires_coordinates(mrt_bytes):
    with pytest.raises(ValueError, match="station-coords"):
        mrt.parse(mrt_bytes)


def test_mrt_fixture(mrt_bytes, station_coords):
    r = mrt.parse(mrt_bytes, station_coords=station_coords)
    assert r.encoding == "utf-8-sig"
    assert {x.source_record_id for x in r.records} == {"T01", "T02/U05", "T03"}  # T02 靠轉乘代碼 U05 對到座標
    assert [i.code for i in r.issues] == ["missing_coordinates"]
    t03 = next(x for x in r.records if x.source_record_id == "T03")
    assert t03.accessibility["elevator"] is False
    assert t03.accessibility["accessible_toilet"] is None  # 空白 = 資料不足，不是「沒有」
    t01 = next(x for x in r.records if x.source_record_id == "T01")
    assert t01.accessibility["accessible_toilet"] is True
    assert t01.name == "捷運測試一站"
