"""臺北市資料大平臺上「一列一個點」的資料集（欄位於 2026-12-20 依實際下載檔確認）。"""
from typing import Any

from app.etl.adapters.points import PointSource
from app.etl.common import clean_text, fit, normalize_address, normalize_district, parse_int, parse_tristate
from app.models import FacilityType as T

_LICENSE = "政府資料開放授權條款－第1版"
_DL = "https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid="


def _source(key: str, name: str, publisher: str, dataset_id: str, rid: str, fmt: str = "CSV") -> dict[str, Any]:
    return {
        "key": key,
        "name": name,
        "publisher": f"{publisher}（臺北市資料大平臺）",
        "dataset_url": f"https://data.taipei/dataset/detail?id={dataset_id}",
        "resource_url": _DL + rid,
        "data_format": fmt,
        "license": _LICENSE,
        "update_frequency": "不定期更新",
    }


def _t(row: dict[str, Any], col: str, n: int = 300) -> str | None:
    return fit(clean_text(row.get(col)), n)


def _toilet(r: dict[str, Any]) -> dict[str, Any] | str:
    name = _t(r, "公廁名稱")
    if not name:
        return "缺少公廁名稱"
    address = normalize_address(r.get("公廁地址"))
    accessible = parse_int(r.get("無障礙廁座數"))
    return {
        "id": (name, address),
        "type": T.accessible_toilet if accessible else T.public_toilet,
        "name": name,
        "address": address,
        "district": normalize_district(r.get("行政區"), address),
        "managing_unit": _t(r, "管理單位", 200),
        "accessibility": {"accessible_toilet": None if accessible is None else accessible > 0},
        "extra": {
            "toilet_category": _t(r, "公廁類別"),
            "seat_count": parse_int(r.get("座數")),
            "accessible_seats": accessible,
            "family_seats": parse_int(r.get("親子廁座數")),
            "other_facilities": _t(r, "其他設施"),
            "care_bed": _t(r, "照護床位置"),
            "slop_sink": _t(r, "污物盆位置"),
        },
    }


def _family_toilet(r: dict[str, Any]) -> dict[str, Any] | str:
    name = _t(r, "公廁名稱")
    if not name:
        return "缺少公廁名稱"
    address = normalize_address(r.get("公廁地址"))
    place = _t(r, "公廁位置")
    return {
        "id": (r.get("公廁編號"), name, place),
        "type": T.family_toilet,
        "name": f"{name}（{place}）" if place else name,
        "address": address,
        "district": normalize_district(r.get("行政區"), address),
        "managing_unit": _t(r, "管理單位", 200),
        "extra": {
            "toilet_category": _t(r, "公廁類別"),
            "toilet_grade": _t(r, "公廁等級"),
            "diaper_tables": parse_int(r.get("尿布臺設置數量")),
            "child_seats": parse_int(r.get("兒童座椅設置數量")),
            "award": _t(r, "親子友善評鑑獲獎"),
        },
    }


def _mrt_exit(r: dict[str, Any]) -> dict[str, Any] | str:
    name = _t(r, "出入口電梯/無障礙坡道名稱")
    if not name:
        return "缺少出入口名稱"
    return {
        "id": (name,),
        "type": T.accessible_elevator if "電梯" in name else T.accessible_ramp,
        "name": f"捷運{name}",
        "managing_unit": "臺北大眾捷運股份有限公司",
        "extra": {"exit_number": _t(r, "出入口編號")},
    }


def _yes(v: Any) -> bool | None:
    # 這份資料「有」打 v，沒有就空白；空白無法區分「沒有」或「未填」，當成資料不足
    return True if parse_tristate(v) else None


def _parking(r: dict[str, Any]) -> dict[str, Any] | str:
    name = _t(r, "停車場名稱")
    if not name:
        return "缺少停車場名稱"
    address = normalize_address(r.get("地址"))
    return {
        "id": (name, address),
        "type": T.accessible_parking,
        "name": name,
        "address": address,
        "district": normalize_district(r.get("行政區"), address),
        "accessibility": {
            "elevator": _yes(r.get("無障礙電梯")),
            "accessible_toilet": _yes(r.get("無障礙廁所")),
            "stair_handrail": _yes(r.get("無障礙樓梯扶手")),
        },
        "extra": {
            "disabled_car_spaces": parse_int(r.get("身心障礙汽車格位統計數值")),
            "disabled_motorcycle_spaces": parse_int(r.get("身心障礙機車格位統計數值")),
        },
    }


# 內政部行政區代碼（臺北市 63000xx0），AED 資料只給代碼、地址也沒寫區
_DISTRICT_CODES = dict(zip(
    (f"63000{n:02d}0" for n in range(1, 13)),
    ("松山區", "信義區", "大安區", "中山區", "中正區", "大同區", "萬華區", "文山區", "南港區", "內湖區", "士林區", "北投區"),
))


def _aed(r: dict[str, Any]) -> dict[str, Any] | str:
    name = _t(r, "場所名稱")
    if not name:
        return "缺少場所名稱"
    address = normalize_address(r.get("場所地址"))
    placement = _t(r, "AED放置地點")
    return {
        "id": (name, placement, r.get("AED地點描述")),
        "type": T.aed,
        "name": name,
        "address": address,
        "district": _DISTRICT_CODES.get(clean_text(r.get("區域代碼")) or "") or normalize_district(None, address),
        "extra": {
            "venue_category": _t(r, "場所分類"),
            "venue_type": _t(r, "場所類型"),
            "aed_placement": placement,
            "aed_description": _t(r, "AED地點描述"),
        },
    }


def _park_entrance(r: dict[str, Any]) -> dict[str, Any] | str:
    park = _t(r, "公園名稱")
    entrance = _t(r, "無障礙出入口名稱")
    if not park:
        return "缺少公園名稱"
    return {
        "id": (park, entrance),
        "type": T.park_entrance,
        "name": f"{park} {entrance}" if entrance else park,
        "district": normalize_district(r.get("行政區")),
        "managing_unit": "臺北市政府工務局公園路燈工程管理處",
        "extra": {"sidewalk_width": _t(r, "人行道寬度"), "slope": _t(r, "坡度")},
    }


def _sidewalk_ramp(r: dict[str, Any]) -> dict[str, Any] | None:
    if clean_text(r.get("Name")) != "無障礙斜坡道":
        return None  # 同一檔還有汽車斜坡道，不是無障礙設施
    return {
        "id": (),
        "type": T.accessible_ramp,
        "name": "人行道無障礙斜坡道",
        "district": normalize_district(r.get("Town_N")),
        "managing_unit": "臺北市政府工務局",
    }


def _market(r: dict[str, Any]) -> dict[str, Any] | str:
    name = _t(r, "場地名稱")
    if not name:
        return "缺少場地名稱"
    address = normalize_address(r.get("地址"))
    note = _t(r, "備註")
    return {
        "id": (name, address),
        "type": T.market_accessible,
        "name": name,
        "address": address,
        "district": normalize_district(None, address),
        "managing_unit": "臺北市市場處",
        "extra": {"facilities": _t(r, "無障礙設施內容"), "note": None if note == "無" else note},
    }


def _water_shop(r: dict[str, Any]) -> dict[str, Any] | str:
    name = _t(r, "友善店家名稱")
    if not name:
        return "缺少店家名稱"
    address = normalize_address(r.get("地址"))
    return {
        "id": (name, address),
        "type": T.water_refill,
        "name": name,
        "address": address,
        "district": normalize_district(r.get("區域"), address),
        "phone": _t(r, "電話", 100),
        "extra": {"intro": _t(r, "簡介", 200)},
        "status_note": "店家自願提供補水，建議先詢問",
    }


ALL = (
    PointSource(
        _source("taipei_public_toilet", "臺北市公廁點位資訊", "臺北市政府環保局",
                "ca205b54-a06f-4d84-894c-d6ab5079ce79", "9e0e6ad4-b9f9-4810-8551-0cffd1b915b3"),
        ("行政區", "公廁類別", "公廁名稱", "公廁地址", "經度", "緯度", "管理單位", "座數", "無障礙廁座數", "親子廁座數"),
        "緯度", "經度", _toilet,
    ),
    PointSource(
        _source("taipei_family_toilet", "臺北市親子友善廁所點位資訊", "臺北市政府環保局",
                "9d7488f5-0f19-45c3-adf9-badf686dda18", "f1beebb2-b172-4e9f-8f6f-181b5f1625d5"),
        ("行政區", "公廁編號", "公廁名稱", "公廁位置", "公廁地址", "經度", "緯度", "尿布臺設置數量", "兒童座椅設置數量"),
        "緯度", "經度", _family_toilet,
    ),
    PointSource(
        _source("taipei_mrt_exit_accessible", "臺北捷運車站出入口無障礙電梯、無障礙坡道GPS座標", "臺北大眾捷運股份有限公司",
                "0a3bb422-9eb5-459b-a9d4-138456516183", "61792c82-6609-41b2-9775-3a346934826d"),
        ("出入口電梯/無障礙坡道名稱", "出入口編號", "經度", "緯度"),
        "緯度", "經度", _mrt_exit, strict_taipei=False,
    ),
    PointSource(
        _source("taipei_parking_accessible", "臺北市公有路外停車場無障礙設施設置情形", "臺北市政府交通局",
                "08f9bc00-b1e9-4f6e-9199-0da74d8ad930", "936e3be6-e029-4bdf-9199-a8b8fb482df6"),
        ("行政區", "停車場名稱", "地址", "身心障礙汽車格位統計數值", "身心障礙機車格位統計數值",
         "無障礙電梯", "無障礙廁所", "無障礙樓梯扶手", "TMPX", "TMPY"),
        "TMPY", "TMPX", _parking,
    ),
    PointSource(
        _source("taipei_aed", "臺北市AED自動體外心臟去顫器設置地點", "臺北市政府衛生局",
                "cd050577-115f-4299-b37a-012ff490a632", "438c61ad-24f6-4e54-a1cc-e2cfe0e7051e"),
        ("場所名稱", "場所地址", "緯度", "經度", "場所分類", "場所類型", "AED放置地點", "AED地點描述"),
        "緯度", "經度", _aed,
    ),
    PointSource(
        _source("taipei_park_accessible_entrance", "臺北市公園無障礙出入口點位", "臺北市政府工務局",
                "5a7258c2-5ded-4149-8664-ae10903fe372", "70defec1-fd51-471b-89fa-5c7636150e6a"),
        ("行政區", "公園名稱", "無障礙出入口名稱", "TW97座標X", "TW97座標Y", "人行道寬度", "坡度"),
        "TW97座標Y", "TW97座標X", _park_entrance,
    ),
    PointSource(
        _source("taipei_sidewalk_ramp", "臺北市人行道固定設施物_無障礙斜坡道", "臺北市政府工務局",
                "8ab0c662-b560-4310-a825-001ae7fdc524", "ee522d94-daa7-4118-b52a-4bf144af2744", "GeoJSON"),
        ("Name", "Town_N", "_x", "_y"),
        "_y", "_x", _sidewalk_ramp, geojson=True,
    ),
    PointSource(
        _source("taipei_market_accessible", "臺北市市場處無障礙設施", "臺北市政府產業發展局",
                "f8a625d2-6529-4c6a-8852-0122d8bb740e", "b9281f44-8eda-4cc2-bf97-745667ed03cd"),
        ("GTag_longitude", "GTag_latitude", "場地名稱", "地址", "無障礙設施內容"),
        "GTag_latitude", "GTag_longitude", _market,
    ),
    PointSource(
        _source("taipei_water_refill", "臺北市提供飲水店家清冊", "臺北市政府產業發展局",
                "3e5d3f27-90f1-45e7-8c04-73ac593922a4", "0cf29b84-56d7-4d19-8cc8-7edf4183984d"),
        ("友善店家名稱", "地址", "區域", "經度", "緯度", "電話"),
        "緯度", "經度", _water_shop,
    ),
)
