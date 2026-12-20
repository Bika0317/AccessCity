"""ETL 共用：編碼偵測、文字正規化、座標處理。"""
import csv
import hashlib
import io
import re
import unicodedata
from dataclasses import dataclass, field
from typing import Any

from pyproj import Transformer

from app.models import FacilityStatus, FacilityType

TAIPEI_DISTRICTS = (
    "中正區", "大同區", "中山區", "松山區", "大安區", "萬華區",
    "信義區", "士林區", "北投區", "內湖區", "南港區", "文山區",
)
_EMPTY_TOKENS = {"", "-", "--", "—", "無資料", "未提供", "N/A", "n/a", "NA", "null", "NULL"}
_TWD97_TO_WGS84 = Transformer.from_crs("EPSG:3826", "EPSG:4326", always_xy=True)

# 臺灣本島與離島的寬鬆範圍，超出即視為無效座標
TW_LAT = (21.8, 25.4)
TW_LNG = (119.3, 122.1)
# 臺北市範圍（略放寬），超出只記警告
TPE_LAT = (24.95, 25.22)
TPE_LNG = (121.45, 121.67)


@dataclass
class NormalizedFacility:
    source_record_id: str
    type: FacilityType
    name: str
    lat: float
    lng: float
    address: str | None = None
    district: str | None = None
    opening_hours: str | None = None
    managing_unit: str | None = None
    phone: str | None = None
    accessibility: dict[str, Any] = field(default_factory=dict)
    extra: dict[str, Any] = field(default_factory=dict)
    status: FacilityStatus = FacilityStatus.unknown
    status_note: str | None = None
    raw: dict[str, Any] = field(default_factory=dict)


@dataclass
class Issue:
    row: int | None
    code: str
    message: str

    def as_dict(self) -> dict[str, Any]:
        return {"row": self.row, "code": self.code, "message": self.message}


@dataclass
class ParseResult:
    records: list[NormalizedFacility]
    issues: list[Issue]
    rows_read: int
    duplicates_merged: int
    encoding: str


class CoordinateError(ValueError):
    pass


def decode_bytes(content: bytes) -> tuple[str, str]:
    """政府 CSV 常見 UTF-8（含 BOM）或 Big5/CP950，依序嘗試嚴格解碼。"""
    for enc in ("utf-8-sig", "cp950", "big5hkscs"):
        try:
            return content.decode(enc), enc
        except UnicodeDecodeError:
            continue
    raise ValueError("無法辨識檔案編碼（已嘗試 UTF-8、CP950、Big5-HKSCS）")


def read_csv_rows(text: str) -> list[dict[str, str]]:
    reader = csv.DictReader(io.StringIO(text))
    if reader.fieldnames is None:
        raise ValueError("CSV 沒有標題列")
    reader.fieldnames = [clean_header(h) for h in reader.fieldnames]
    # 多出來的欄位（通常是地址裡有未加引號的逗號）放在 None 鍵，交給 adapter 判斷
    return [dict(row) for row in reader]


def check_columns(rows: list[dict[str, str]], required: tuple[str, ...]) -> None:
    if rows:
        missing = [c for c in required if c not in rows[0]]
        if missing:
            raise ValueError(f"欄位結構已變更，缺少：{', '.join(missing)}")


def clean_header(h: str | None) -> str:
    return (h or "").strip().lstrip("\ufeff")


def clean_text(value: Any) -> str | None:
    if value is None:
        return None
    s = str(value).replace("\u3000", " ").replace("\xa0", " ").strip()
    s = re.sub(r"\s+", " ", s)
    return None if s in _EMPTY_TOKENS else s


def normalize_address(addr: str | None) -> str | None:
    addr = clean_text(addr)
    if addr is None:
        return None
    addr = addr.replace("台北市", "臺北市")
    # 全形數字轉半形，方便比對
    return addr.translate(str.maketrans("０１２３４５６７８９", "0123456789"))


def normalize_district(value: str | None, address: str | None = None) -> str | None:
    v = clean_text(value)
    if v:
        v = v.replace("臺北市", "").replace("台北市", "").strip()
        if not v.endswith("區"):
            v += "區"
        if v in TAIPEI_DISTRICTS:
            return v
    if address:
        for d in TAIPEI_DISTRICTS:
            if d in address:
                return d
    # 不在臺北市 12 區清單內就當成未知，避免怪值寫進資料庫
    return None


_TRUE_TOKENS = {"有", "是", "Y", "YES", "TRUE", "1", "V", "○", "●", "✓", "✔"}
_FALSE_TOKENS = {"無", "否", "N", "NO", "FALSE", "0", "X", "×", "✗"}
_NEGATIVE_HINTS = ("無", "未設", "不適用", "暫停", "停用", "沒有")


def nfkc(value: Any) -> str | None:
    v = clean_text(value)
    return unicodedata.normalize("NFKC", v) if v else None


def parse_tristate(value: Any) -> bool | None:
    """有/無/是/否（含「有（2部）」這類開頭）→ True/False；其他 → None，代表資料不足。"""
    v = nfkc(value)
    if v is None:
        return None
    if v.upper() in _TRUE_TOKENS:
        return True
    if v.upper() in _FALSE_TOKENS:
        return False
    if v[0] in "有是":
        return True
    if v[0] in "無否":
        return False
    return None


def parse_presence(value: Any) -> bool | None:
    """位置說明欄（如「1號出口旁」）：有否定字樣 → False，像位置描述 → True，看不懂 → None。"""
    tri = parse_tristate(value)
    if tri is not None:
        return tri
    v = nfkc(value)
    if v is None:
        return None
    if any(h in v for h in _NEGATIVE_HINTS):
        return False
    if any(h in v for h in ("出口", "層", "號", "側", "旁", "區", "月台", "大廳", "車")):
        return True
    return None


def parse_int(value: Any) -> int | None:
    v = clean_text(value)
    if v is None:
        return None
    try:
        return int(float(v))
    except ValueError:
        return None


def normalize_coordinates(a: Any, b: Any, *, strict_taipei: bool = False) -> tuple[float, float, list[str]]:
    """把 (緯度, 經度) 欄位轉成 WGS84 (lat, lng)。

    自動處理：TWD97 二度分帶（EPSG:3826）座標、緯經度欄位填反。
    回傳 (lat, lng, notes)；無法使用時丟出 CoordinateError。
    """
    notes: list[str] = []
    try:
        x = float(str(a).strip())
        y = float(str(b).strip())
    except (TypeError, ValueError) as exc:
        raise CoordinateError(f"座標不是數字：{a!r}, {b!r}") from exc

    # TWD97 TM2：E 約 150000~350000、N 約 2400000~2800000（欄位順序不確定，兩種都試）
    def is_twd97(e: float, n: float) -> bool:
        return 150_000 <= e <= 360_000 and 2_400_000 <= n <= 2_800_000

    if is_twd97(x, y) or is_twd97(y, x):
        e, n = (x, y) if is_twd97(x, y) else (y, x)
        lng, lat = _TWD97_TO_WGS84.transform(e, n)
        notes.append("converted_from_twd97")
    else:
        lat, lng = x, y
        if TW_LAT[0] <= lng <= TW_LAT[1] and TW_LNG[0] <= lat <= TW_LNG[1]:
            lat, lng = lng, lat
            notes.append("swapped_lat_lng")

    if not (TW_LAT[0] <= lat <= TW_LAT[1] and TW_LNG[0] <= lng <= TW_LNG[1]):
        raise CoordinateError(f"座標不在臺灣範圍內：lat={lat}, lng={lng}")
    if not (TPE_LAT[0] <= lat <= TPE_LAT[1] and TPE_LNG[0] <= lng <= TPE_LNG[1]):
        if strict_taipei:
            raise CoordinateError(f"座標不在臺北市範圍內：lat={lat}, lng={lng}")
        notes.append("outside_taipei")
    return round(lat, 7), round(lng, 7), notes


def fit(value: str | None, max_len: int) -> str | None:
    """超過資料庫欄位長度就截斷，避免單列壞資料讓整批同步失敗。"""
    if value is None or len(value) <= max_len:
        return value
    return value[: max_len - 1] + "…"


def stable_id(*parts: str | None) -> str:
    key = "|".join(p or "" for p in parts)
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:16]
