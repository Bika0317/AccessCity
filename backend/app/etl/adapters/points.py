"""通用「一列一個點」的轉換器：大多數資料集只差在欄位名稱，共用解碼、座標、去重流程。

每個資料集提供 build(row)：
- 回傳 dict：NormalizedFacility 的欄位（不含座標與 ID），外加 "id"（組成穩定 ID 的欄位值）
- 回傳 None：這列不屬於本資料（例如汽車斜坡道），安靜略過
- 回傳 str：這列有問題，記成 issue 後略過
"""
import json
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from app.etl.common import (
    CoordinateError,
    Issue,
    NormalizedFacility,
    ParseResult,
    check_columns,
    clean_text,
    decode_bytes,
    normalize_coordinates,
    read_csv_rows,
    stable_id,
)

Build = Callable[[dict[str, Any]], dict[str, Any] | str | None]


@dataclass
class PointSource:
    SOURCE: dict[str, Any]
    required: tuple[str, ...]
    lat: str  # 緯度欄（TWD97 時填 Y 欄；欄位順序填反也會自動判斷）
    lng: str
    build: Build
    strict_taipei: bool = True  # 捷運等跨縣市資料設 False
    geojson: bool = False  # 檔案是 GeoJSON Point，座標放進 _x/_y 欄

    def rows(self, content: bytes) -> tuple[list[dict[str, Any]], str]:
        text, encoding = decode_bytes(content)
        if self.geojson:
            feats = json.loads(text)["features"]
            return [{**f["properties"], "_x": f["geometry"]["coordinates"][0],
                     "_y": f["geometry"]["coordinates"][1]} for f in feats], encoding
        return read_csv_rows(text), encoding

    def parse(self, content: bytes, **_: object) -> ParseResult:
        rows, encoding = self.rows(content)
        check_columns(rows, self.required)
        issues: list[Issue] = []
        by_id: dict[str, NormalizedFacility] = {}
        duplicates = 0
        for i, row in enumerate(rows, start=2):
            row = {k: v for k, v in row.items() if k}  # 多出的欄（None 鍵）丟掉
            fields = self.build(row)
            if fields is None:
                continue
            if isinstance(fields, str):
                issues.append(Issue(i, "invalid_row", fields))
                continue
            name = fields["name"]
            if not clean_text(row.get(self.lat)) or not clean_text(row.get(self.lng)):
                issues.append(Issue(i, "missing_coordinates", f"{name}：沒有座標，略過"))
                continue
            try:
                lat, lng, notes = normalize_coordinates(row[self.lat], row[self.lng], strict_taipei=self.strict_taipei)
            except CoordinateError as exc:
                issues.append(Issue(i, "invalid_coordinates", f"{name}：{exc}"))
                continue
            issues += [Issue(i, n, f"{name}：座標已處理（{n}）") for n in notes if n not in ("outside_taipei", "converted_from_twd97")]  # 預期內的處理不算問題
            rid = stable_id(*(str(p or "") for p in fields.pop("id")), f"{lat:.5f},{lng:.5f}")
            if rid in by_id:
                duplicates += 1
                issues.append(Issue(i, "duplicate", f"{name}：與前面某列相同，已合併"))
                continue
            fields.setdefault("status_note", "此資料集未提供即時設備狀態")
            by_id[rid] = NormalizedFacility(source_record_id=rid, lat=lat, lng=lng, raw=row, **fields)
        return ParseResult(list(by_id.values()), issues, len(rows), duplicates, encoding)
