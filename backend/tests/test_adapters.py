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


def _adapter(key):
    from app.etl.adapters.registry import ADAPTERS
    return ADAPTERS[key]


def test_toilet_split_by_accessible_seats():
    csv = ("行政區,公廁類別,公廁名稱,公廁地址,經度,緯度,管理單位,座數,特優級,優等級,普通級,改善級 ,無障礙廁座數,親子廁座數,其他設施,照護床位置,污物盆位置\n"
           "士林區,公園,甲公園,臺北市士林區雨聲街120號,121.532685,25.104036,甲,8,0,8,0,0,2,0,,,\n"
           "士林區,公園,乙公園,臺北市士林區福林路,121.53547,25.098298,乙,3,0,3,0,0,0,0,,,\n")
    r = _adapter("taipei_public_toilet").parse(csv.encode("utf-8-sig"))
    assert {x.name: x.type.value for x in r.records} == {"甲公園": "accessible_toilet", "乙公園": "public_toilet"}


def test_twd97_and_missing_coords_parking():
    csv = ("編號,行政區,停車場名稱,地址,身心障礙汽車格位統計數值,身心障礙機車格位統計數值,無障礙電梯,無障礙廁所,無障礙樓梯扶手,TMPX,TMPY,QUERYSERVICECODE\n"
           "1,士林區,甲停車場,臺北市士林區承德路4段175號,5,,,v,v,,,\n"
           "2,士林區,乙停車場,臺北市士林區前港街45號,11,,v,v,v,302485.636,2775299.133,X\n")
    r = _adapter("taipei_parking_accessible").parse(csv.encode("utf-8-sig"))
    assert [x.name for x in r.records] == ["乙停車場"]
    assert 25.0 < r.records[0].lat < 25.2 and 121.4 < r.records[0].lng < 121.6
    assert r.records[0].accessibility["elevator"] is True
    assert [i.code for i in r.issues] == ["missing_coordinates"]


def test_sidewalk_ramp_skips_car_ramps():
    import json
    feat = lambda name, x: {"type": "Feature", "properties": {"Name": name, "Town_N": "中正區"},
                            "geometry": {"type": "Point", "coordinates": [x, 2768790.87]}}
    gj = {"type": "FeatureCollection", "features": [feat("無障礙斜坡道", 301238.2), feat("汽車斜坡道", 301262.4)]}
    r = _adapter("taipei_sidewalk_ramp").parse(json.dumps(gj).encode())
    assert len(r.records) == 1 and r.records[0].district == "中正區" and not r.issues


def test_mrt_station_coords_from_exits(mrt_bytes):
    exits = ("項次,出入口名稱,出入口編號,經度,緯度,是否為無障礙用\n"
             "1,測試一站出口1,1,121.50,25.04,是\n1,測試一站出口2,2,121.52,25.06,否\n").encode("cp950")
    coords = mrt.coords_from_exits(exits)
    assert coords["測試一站"] == pytest.approx((25.05, 121.51))
    r = mrt.parse(mrt_bytes, station_coords=coords)
    assert "T01" in {x.source_record_id for x in r.records}  # 代碼對不到時用站名


def test_mrt_tactile_path_text_is_not_negative():
    """路線文字含「無障礙」不能因「無」字被判為沒有導盲磚（回歸：119 站曾全部變成「無」）。"""
    from app.etl.adapters.taipei_mrt_accessibility import _tactile

    assert _tactile("出口電梯--大廳無障礙閘門--月臺電梯--月臺") is True
    assert _tactile("出口--大廳無障礙閘門--月臺電梯--月臺(註：出口2無導盲磚設施)") is True
    assert _tactile("0") is False
    assert _tactile("3") is True
    assert _tactile("無") is False
    assert _tactile("") is None
