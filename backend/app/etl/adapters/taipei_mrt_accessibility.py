"""臺北捷運車站無障礙設施資料（data.taipei，CSV，英文欄位名；2026-12 實際檔為 Big5/CP950）。

此資料集「沒有座標欄位」。同步時另外下載「臺北捷運車站出入口座標」，
以同站所有出口的平均位置當車站座標（coords_from_exits）；也可用 --station-coords
提供 CSV（station_code,lat,lng,source）。對不到座標的車站記成 issue 並略過，不猜位置。
"""
import csv
import io
import math
import re
import unicodedata
from pathlib import Path

from app.etl.common import (
    CoordinateError,
    Issue,
    NormalizedFacility,
    ParseResult,
    check_columns,
    clean_text,
    decode_bytes,
    fit,
    parse_presence,
    normalize_coordinates,
    parse_int,
    parse_tristate,
    read_csv_rows,
)
from app.models import FacilityType

SOURCE = {
    "key": "taipei_mrt_accessibility",
    "name": "臺北捷運車站無障礙設施資料",
    "publisher": "臺北大眾捷運股份有限公司（臺北市資料大平臺）",
    "dataset_url": "https://data.taipei/dataset/detail?id=3c799405-4e44-40dd-b747-daed09e88cdb",
    "resource_url": "https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=5d45ef49-d60d-4354-b634-8dcf7d28da07",
    "data_format": "CSV",
    "license": "政府資料開放授權條款－第1版",
    "update_frequency": "不定期更新",
    # 車站座標來源：臺北捷運車站出入口座標（項次,出入口名稱,出入口編號,經度,緯度,是否為無障礙用）
    "coords_url": "https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=307a7f61-e302-4108-a817-877ccbfca7c1",
}

REQUIRED = (
    "Line", "Station_Number", "Station_Name", "Station_Form", "Elevator_and_Wheelchair_Ramps",
    "Ticket_Gates_for_the_Disabled", "Toilet_Facilities_for_Disabled", "Reserved_Spaces_for_Wheelchairs",
    "Doors_Open_Side", "Elevator", "Anti_slip_Strips", "Train_Destination_Announcements",
    "Priority_Seats_for_Visually_Impaired_Passengers", "Tactile_Guide_Paths_quantity",
    "1999_Sign_Language_Service_quantity",
)


def load_station_coords(path: str | Path) -> dict[str, tuple[float, float]]:
    text, _ = decode_bytes(Path(path).read_bytes())
    coords: dict[str, tuple[float, float]] = {}
    for row in csv.DictReader(io.StringIO(text)):
        code = (row.get("station_code") or "").strip().upper()
        if not code:
            continue
        lat, lng, _ = normalize_coordinates(row.get("lat"), row.get("lng"))
        coords[code] = (lat, lng)
    return coords


def station_key(name: str) -> str:
    """站名比對用：全半形、臺/台、官方檔錯字「幸褔」統一，結尾補「站」。"""
    n = unicodedata.normalize("NFKC", name).strip().replace("臺", "台").replace("褔", "福")
    return n if n.endswith("站") else n + "站"


def coords_from_exits(content: bytes) -> dict[str, tuple[float, float]]:
    """出入口名稱如「頂埔站出口1」「台北車站M1」：取第一個「站」之前當站名，同站出口座標取平均。"""
    text, _ = decode_bytes(content)
    points: dict[str, list[tuple[float, float]]] = {}
    for row in read_csv_rows(text):
        m = re.match(r"(.+?站)", clean_text(row.get("出入口名稱")) or "")
        if not m:
            continue
        try:
            lat, lng, _ = normalize_coordinates(row.get("緯度"), row.get("經度"))
        except CoordinateError:
            continue
        points.setdefault(station_key(m.group(1)), []).append((lat, lng))
    # fsum：各 Python 版本 sum() 的浮點誤差不同，會讓本機與 Actions 算出的座標差最後一位、產生多餘 commit
    return {k: (math.fsum(p[0] for p in v) / len(v), math.fsum(p[1] for p in v) / len(v)) for k, v in points.items()}


def _tactile(value: object) -> bool | None:
    """導盲磚欄位多為數量，少數是路線文字。數量 > 0 或有文字 → 有；0 → 無；空白 → 資料不足。

    路線文字如「出口電梯--大廳無障礙閘門--月臺」含「無障礙」，不能用 parse_presence 的否定字判斷
    （會因「無」字誤判為沒有）；只有明確的有／無字樣才照字面，其餘文字都是路線描述 → 有。
    """
    n = parse_int(value)
    if n is not None:
        return n > 0
    if not clean_text(value):
        return None
    tri = parse_tristate(value)
    return True if tri is None else tri


def _lookup(codes: str, name: str, coords: dict[str, tuple[float, float]]) -> tuple[float, float] | None:
    # 轉乘站代碼可能是 "BR11/G16"；代碼對不到再用站名
    for code in codes.replace("、", "/").split("/"):
        hit = coords.get(code.strip().upper())
        if hit:
            return hit
    return coords.get(station_key(name))


def parse(content: bytes, station_coords: dict[str, tuple[float, float]] | None = None, **_: object) -> ParseResult:
    text, encoding = decode_bytes(content)
    rows = read_csv_rows(text)
    check_columns(rows, REQUIRED)
    coords = station_coords or {}
    if not coords:
        raise ValueError("捷運無障礙資料沒有座標，請用 --station-coords 提供車站座標檔")

    issues: list[Issue] = []
    by_id: dict[str, NormalizedFacility] = {}
    duplicates = 0

    for i, row in enumerate(rows, start=2):
        code = clean_text(row.get("Station_Number"))
        name = clean_text(row.get("Station_Name"))
        if not code or not name:
            issues.append(Issue(i, "missing_station", "缺少車站代碼或站名，略過"))
            continue
        hit = _lookup(code, name, coords)
        if hit is None:
            issues.append(Issue(i, "missing_coordinates", f"{name}（{code}）：座標檔沒有這個車站，略過"))
            continue
        try:
            lat, lng, _ = normalize_coordinates(*hit)
        except CoordinateError as exc:
            issues.append(Issue(i, "invalid_coordinates", f"{name}：{exc}"))
            continue
        # 轉乘站代碼排序後當 ID，"BL15/BR10" 與 "BR10/BL15" 視為同一站
        rid = "/".join(sorted(c.strip().upper() for c in code.replace("、", "/").split("/") if c.strip()))
        if rid in by_id:
            duplicates += 1
            issues.append(Issue(i, "duplicate", f"{name}（{code}）：重複車站，已合併"))
            continue

        elevator = parse_tristate(row.get("Elevator"))
        elevator_exits = clean_text(row.get("Elevator_and_Wheelchair_Ramps"))
        by_id[rid] = NormalizedFacility(
            source_record_id=rid,
            type=FacilityType.mrt_station,
            name=fit(f"捷運{name}站" if not name.endswith("站") else f"捷運{name}", 300),
            lat=lat,
            lng=lng,
            managing_unit="臺北大眾捷運股份有限公司",
            accessibility={
                "elevator": elevator,
                "wheelchair_ramp_or_elevator_exit": parse_presence(row.get("Elevator_and_Wheelchair_Ramps")),
                "accessible_ticket_gate": parse_presence(row.get("Ticket_Gates_for_the_Disabled")),
                "accessible_toilet": parse_presence(row.get("Toilet_Facilities_for_Disabled")),
                "anti_slip_strips": parse_tristate(row.get("Anti_slip_Strips")),
                "tactile_paving": _tactile(row.get("Tactile_Guide_Paths_quantity")),
                "priority_seats_visually_impaired": parse_tristate(row.get("Priority_Seats_for_Visually_Impaired_Passengers")),
                "audio_announcement": parse_tristate(row.get("Train_Destination_Announcements")),
            },
            extra={
                "line": clean_text(row.get("Line")),
                "station_code": code,
                "station_form": clean_text(row.get("Station_Form")),
                "elevator_exits": elevator_exits,
                "accessible_ticket_gate": clean_text(row.get("Ticket_Gates_for_the_Disabled")),
                "accessible_toilet_location": clean_text(row.get("Toilet_Facilities_for_Disabled")),
                "wheelchair_spaces": clean_text(row.get("Reserved_Spaces_for_Wheelchairs")),
                "doors_open_side": clean_text(row.get("Doors_Open_Side")),
                "tactile_guide_paths": clean_text(row.get("Tactile_Guide_Paths_quantity")),
                "sign_language_service": parse_int(row.get("1999_Sign_Language_Service_quantity")),
            },
            status_note="此資料集為靜態設施清單；電梯即時狀態需另接捷運異常公告",
            raw={k: v for k, v in row.items() if k},
        )

    return ParseResult(list(by_id.values()), issues, len(rows), duplicates, encoding)
