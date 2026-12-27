"""同步流程：下載 → 保存原始檔 → 解析正規化 → 安全檢查 → 寫出靜態 JSON（網站直接讀）。

輸出兩個檔：
- facilities.json：來源與設施。只有資料真的變了內容才會變，commit 進 repo，git 歷史就是資料異動紀錄。
- status.json：每次同步的時間與結果。每次都會變，不 commit，跟著網站一起部署。
任何一步失敗，該來源保留上一版資料。
"""
import json
import logging
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from app.etl.adapters.registry import ADAPTERS
from app.etl.common import NormalizedFacility, ParseResult

log = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parents[3]
DATA_RAW_DIR = ROOT / "data" / "raw"
OUT_DIR = ROOT / "frontend" / "public" / "data"
HTTP_TIMEOUT_SECONDS = 60.0
# 新資料筆數低於上次筆數的這個比例，視為來源異常，不覆蓋舊資料
MIN_KEEP_RATIO = 0.5
# 一次移除超過上次筆數的這個比例（通常是欄位改名造成 ID 全換），也視為異常
MAX_REMOVE_RATIO = 0.5
MAX_ISSUES = 200
# status.json 保留最近幾次同步紀錄（每小時一次，約 3 天），給管理員後台看
MAX_RUNS = 72
FIXTURE_SUFFIX = "__fixture"

Data = dict[str, Any]


class SyncAborted(RuntimeError):
    pass


def _now() -> datetime:
    return datetime.now(UTC)


def _iso(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds").replace("+00:00", "Z")


def load(out_dir: Path = OUT_DIR) -> tuple[Data, Data]:
    """讀上一版輸出；沒有就從空的開始。"""
    def read(name: str, default: Data) -> Data:
        p = out_dir / name
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default
    return read("facilities.json", {"sources": [], "facilities": []}), read("status.json", {"sources": {}})


def save(data: Data, status: Data, out_dir: Path = OUT_DIR) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    data["sources"].sort(key=lambda s: s["key"])
    data["facilities"].sort(key=lambda f: (f["source_key"], f["source_record_id"]))
    status["generated_at"] = _iso(_now())
    # 每筆設施一行：git diff 一眼看得出哪幾筆變了
    rows = ",\n".join(json.dumps(f, ensure_ascii=False, sort_keys=True) for f in data["facilities"])
    sources = json.dumps(data["sources"], ensure_ascii=False, sort_keys=True, indent=1)
    (out_dir / "facilities.json").write_text(
        f'{{"sources": {sources},\n"facilities": [\n{rows}\n]}}\n', encoding="utf-8", newline="\n"
    )
    (out_dir / "status.json").write_text(
        json.dumps(status, ensure_ascii=False, sort_keys=True, indent=1) + "\n", encoding="utf-8", newline="\n"
    )


def record_run(status: Data, started_at: str, command: str, ok: bool) -> Data:
    """把這次同步跑過的來源（last_attempt_at 不早於開始時間）整理成一筆紀錄，加到 status["runs"] 最前面。
    只留數量與公開的錯誤摘要；status.json 會跟著網站公開。"""
    fields = ("status", "inserted", "updated", "removed", "rows_valid", "error")
    sources = [
        {"key": key, **{f: entry.get(f) for f in fields}}
        for key, entry in sorted(status.get("sources", {}).items())
        if (entry.get("last_attempt_at") or "") >= started_at
    ]
    run = {
        "started_at": started_at,
        "finished_at": _iso(_now()),
        "command": command,
        "ok": ok and all(s["status"] == "success" for s in sources),
        "sources": sources,
    }
    status["runs"] = [run, *status.get("runs", [])][:MAX_RUNS]
    return run


def source_meta(key: str, as_fixture: bool = False) -> Data:
    meta = dict(ADAPTERS[key].SOURCE)
    if as_fixture:
        meta["key"] = key + FIXTURE_SUFFIX
        meta["name"] = "【測試資料，非真實設施】" + meta["name"]
    meta["is_test_data"] = as_fixture
    return meta


def download(url: str) -> bytes:
    with httpx.Client(timeout=HTTP_TIMEOUT_SECONDS, follow_redirects=True) as client:
        resp = client.get(url, headers={"User-Agent": "AccessCity-ETL/0.1"})
        resp.raise_for_status()
        if not resp.content:
            raise SyncAborted("下載內容為空")
        return resp.content


def save_raw(key: str, content: bytes, suffix: str = ".csv") -> Path:
    folder = DATA_RAW_DIR / key
    folder.mkdir(parents=True, exist_ok=True)
    # 定期同步時內容多半沒變，沿用上一份，避免原始檔無限累積（檔名是時間戳，排序即新舊）
    latest = max(folder.glob(f"*{suffix}"), default=None)
    if latest is not None and latest.read_bytes() == content:
        return latest
    path = folder / f"{_now().strftime('%Y%m%dT%H%M%SZ')}{suffix}"
    path.write_bytes(content)
    return path


def _record(source_key: str, rec: NormalizedFacility) -> Data:
    """空值與空物件不寫出（網站端補回預設值）：人行道斜坡道近三萬筆，檔案大小差一倍。"""
    extra = {k: v for k, v in rec.extra.items() if v not in (None, "")}
    rec = replace(rec, extra=extra)
    full = {
        "source_key": source_key,
        "source_record_id": rec.source_record_id,
        "type": rec.type.value,
        "name": rec.name,
        "address": rec.address,
        "district": rec.district,
        "lat": rec.lat,
        "lng": rec.lng,
        "opening_hours": rec.opening_hours,
        "managing_unit": rec.managing_unit,
        "phone": rec.phone,
        "accessibility": rec.accessibility,
        "extra": rec.extra,
        "status": rec.status.value,
        "status_note": rec.status_note,
    }
    return {k: v for k, v in full.items() if v is not None and v != {}}


def merge(previous: list[Data], source_key: str, result: ParseResult, force: bool = False) -> tuple[list[Data], Data]:
    """回傳新的設施清單與異動筆數；疑似來源異常時丟 SyncAborted，呼叫端保留舊資料。"""
    old_ids = {f["source_record_id"] for f in previous}
    new_ids = {r.source_record_id for r in result.records}
    if not force and old_ids and len(new_ids) < len(old_ids) * MIN_KEEP_RATIO:
        raise SyncAborted(
            f"新資料只有 {len(new_ids)} 筆，少於上次 {len(old_ids)} 筆的一半，"
            "疑似來源異常，保留舊資料（確認無誤可加 --force）"
        )
    removed = len(old_ids - new_ids)
    if not force and old_ids and removed > len(old_ids) * MAX_REMOVE_RATIO:
        raise SyncAborted(
            f"這次會移除 {removed} 筆（上次 {len(old_ids)} 筆），"
            "可能是欄位格式改變導致識別碼全部變動，保留舊資料（確認無誤可加 --force）"
        )
    counts = {"inserted": len(new_ids - old_ids), "updated": len(new_ids & old_ids), "removed": removed}
    return [_record(source_key, r) for r in result.records], counts


def _public_error(exc: Exception) -> str:
    """寫進 status.json（會公開）的錯誤只留摘要，完整內容在執行日誌。"""
    if isinstance(exc, (SyncAborted, ValueError, KeyError)):
        return str(exc)[:500]
    if isinstance(exc, httpx.HTTPError):
        return f"下載失敗：{type(exc).__name__}"
    return f"未預期的錯誤：{type(exc).__name__}（詳見執行日誌）"


def run_sync(
    data: Data,
    status: Data,
    key: str,
    *,
    content: bytes | None = None,
    as_fixture: bool = False,
    station_coords: dict[str, tuple[float, float]] | None = None,
    force: bool = False,
) -> Data:
    """同步一個來源，原地更新 data 與 status，回傳這次的同步結果。"""
    if key not in ADAPTERS:
        raise KeyError(f"未知的資料來源：{key}（可用：{', '.join(ADAPTERS)}）")
    meta = source_meta(key, as_fixture)
    skey = meta["key"]
    entry: Data = {
        "last_success_at": status["sources"].get(skey, {}).get("last_success_at"),
        "last_attempt_at": _iso(_now()),
        "rows_read": 0, "rows_valid": 0, "duplicates_merged": 0,
        "inserted": 0, "updated": 0, "removed": 0, "issues": [], "error": None,
    }
    try:
        if content is None:
            content = download(meta["resource_url"])
            entry["raw_file"] = save_raw(key, content).name
        if station_coords is None and meta.get("coords_url"):
            station_coords = ADAPTERS[key].coords_from_exits(download(meta["coords_url"]))
        result = ADAPTERS[key].parse(content, station_coords=station_coords)
        entry.update(
            detected_encoding=result.encoding,
            rows_read=result.rows_read,
            rows_valid=len(result.records),
            duplicates_merged=result.duplicates_merged,
            issues=[i.as_dict() for i in result.issues[:MAX_ISSUES]],
            issues_count=len(result.issues),
        )
        if not result.records:
            raise SyncAborted("解析後沒有任何有效資料，保留舊資料")
        previous = [f for f in data["facilities"] if f["source_key"] == skey]
        records, counts = merge(previous, skey, result, force=force)
        data["facilities"] = [f for f in data["facilities"] if f["source_key"] != skey] + records
        data["sources"] = [s for s in data["sources"] if s["key"] != skey] + [meta]
        entry.update(counts, status="success", last_success_at=entry["last_attempt_at"])
        log.info("sync %s ok: %s inserted, %s updated, %s removed", skey, *counts.values())
    except Exception as exc:
        entry.update(status="failed", error=_public_error(exc))
        log.error("sync %s failed", skey, exc_info=exc)
    status["sources"][skey] = entry
    return entry
