"""臺北捷運車站無障礙設施資料（data.taipei，CSV，UTF-8，英文欄位名）。

此資料集「沒有座標欄位」，必須以車站代碼對應另一份車站座標檔
（CSV 欄位：station_code,lat,lng,source）才能上地圖。沒有對應到座標的
車站會被記成 issue 並略過，不會用猜的位置。
"""
import csv
import io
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


def _tactile(value: object) -> bool | None:
    """導盲磚欄位多為數量，少數是路線文字。數量 > 0 或有文字 → 有；0 → 無；空白 → 資料不足。"""
    n = parse_int(value)
    if n is not None:
        return n > 0
    return parse_presence(value) if clean_text(value) else None


def _lookup(codes: str, coords: dict[str, tuple[float, float]]) -> tuple[float, float] | None:
    # 轉乘站代碼可能是 "BR11/G16"
    for code in codes.replace("、", "/").split("/"):
        hit = coords.get(code.strip().upper())
        if hit:
            return hit
    return None


def parse(content: bytes, station_coords: dict[str, tuple[float, float]] | None = None, **_: object) -> ParseResult:
    try:
        text, encoding = content.decode("utf-8-sig"), "utf-8-sig"  # 官方檔為 UTF-8，不做猜測
    except UnicodeDecodeError as exc:
        raise ValueError("捷運無障礙資料應為 UTF-8，檔案編碼不符") from exc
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
        hit = _lookup(code, coords)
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
