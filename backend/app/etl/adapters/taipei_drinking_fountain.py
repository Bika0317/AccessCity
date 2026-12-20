"""臺北市公共場所飲水機資訊（data.taipei，CSV，Big5/CP950）。

標題列（2026-12-19 依官方下載檔位元組解析確認）：
行政區,場所名稱,場所地址,管理單位,連絡電話,場所開放時間,飲水台數,設置地點,緯度,經度
"""
from app.etl.common import (
    CoordinateError,
    Issue,
    NormalizedFacility,
    ParseResult,
    check_columns,
    clean_text,
    decode_bytes,
    fit,
    nfkc,
    normalize_address,
    normalize_coordinates,
    normalize_district,
    parse_int,
    read_csv_rows,
    stable_id,
)
from app.models import FacilityType

SOURCE = {
    "key": "taipei_drinking_fountain",
    "name": "臺北市公共場所飲水機資訊",
    "publisher": "臺北市政府（臺北市資料大平臺）",
    "dataset_url": "https://data.taipei/dataset/detail?id=f158e1bc-8400-44c2-a93a-e09361ddb7f5",
    "resource_url": "https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=52538305-ed23-490c-8f67-3efff2d777c3",
    "data_format": "CSV",
    "license": "政府資料開放授權條款－第1版",
    "update_frequency": "不定期更新",
}

# 所有用到的欄位都列為必要：欄位改名時要明確失敗，而不是默默變成空值或讓 ID 全部改變
REQUIRED = ("行政區", "場所名稱", "場所地址", "管理單位", "連絡電話", "場所開放時間", "飲水台數", "設置地點", "緯度", "經度")


def parse(content: bytes, **_: object) -> ParseResult:
    text, encoding = decode_bytes(content)
    rows = read_csv_rows(text)
    check_columns(rows, REQUIRED)

    issues: list[Issue] = []
    by_id: dict[str, NormalizedFacility] = {}
    duplicates = 0

    for i, row in enumerate(rows, start=2):  # 第 1 列是標題
        if row.get(None):
            issues.append(Issue(i, "column_shift", "這一列欄位數比標題多（可能地址含逗號），略過"))
            continue
        name = fit(clean_text(row.get("場所名稱")), 300)
        if not name:
            issues.append(Issue(i, "missing_name", "缺少場所名稱，略過"))
            continue
        try:
            lat, lng, notes = normalize_coordinates(row.get("緯度"), row.get("經度"), strict_taipei=True)
        except CoordinateError as exc:
            issues.append(Issue(i, "invalid_coordinates", f"{name}：{exc}"))
            continue
        for note in notes:
            issues.append(Issue(i, note, f"{name}：座標已處理（{note}）"))

        address = normalize_address(row.get("場所地址"))
        placement = clean_text(row.get("設置地點"))
        # 原始資料沒有 ID：用名稱、地址、設置地點、座標（約 1 公尺精度）組成穩定鍵
        placement_key = (nfkc(placement) or "").upper().replace("F", "樓")
        rid = stable_id(nfkc(name), address, placement_key, f"{lat:.5f},{lng:.5f}")
        if rid in by_id:
            duplicates += 1
            issues.append(Issue(i, "duplicate", f"{name}：名稱、地址、設置地點、座標都與前一列相同，已合併"))
            continue

        by_id[rid] = NormalizedFacility(
            source_record_id=rid,
            type=FacilityType.drinking_fountain,
            name=name,
            lat=lat,
            lng=lng,
            address=address,
            district=normalize_district(row.get("行政區"), address),
            opening_hours=clean_text(row.get("場所開放時間")),
            managing_unit=fit(clean_text(row.get("管理單位")), 200),
            phone=fit(clean_text(row.get("連絡電話")), 100),
            extra={"placement": placement, "unit_count": parse_int(row.get("飲水台數"))},
            status_note="此資料集未提供即時設備狀態",
            raw={k: v for k, v in row.items() if k},
        )

    return ParseResult(list(by_id.values()), issues, len(rows), duplicates, encoding)
