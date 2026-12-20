"""同步流程：下載 → 保存原始檔 → 解析正規化 → 安全檢查 → 單一交易寫入 → 同步紀錄。

任何一步失敗都會整批回滾，資料庫保留上一次成功同步的資料。
"""
import logging
from datetime import UTC, datetime
from pathlib import Path

import httpx
from geoalchemy2.elements import WKTElement
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.etl.adapters.registry import ADAPTERS
from app.etl.common import NormalizedFacility, ParseResult
from app.models import DataSource, DataSyncLog, Facility, FacilityStatusHistory, SyncStatus

log = logging.getLogger(__name__)

# 新資料筆數低於上次有效筆數的這個比例，視為來源異常，不覆蓋舊資料
MIN_KEEP_RATIO = 0.5
# 一次停用超過上次有效筆數的這個比例（通常是欄位改名造成 ID 全換），也視為異常
MAX_DEACTIVATE_RATIO = 0.5
FIXTURE_SUFFIX = "__fixture"


class SyncAborted(RuntimeError):
    pass


def _now() -> datetime:
    return datetime.now(UTC)


def ensure_source(db: Session, key: str, as_fixture: bool = False) -> DataSource:
    meta = dict(ADAPTERS[key].SOURCE)
    if as_fixture:
        meta["key"] = key + FIXTURE_SUFFIX
        meta["name"] = "【測試資料，非真實設施】" + meta["name"]
    src = db.scalar(select(DataSource).where(DataSource.key == meta["key"]))
    if src is None:
        src = DataSource(**meta, is_test_data=as_fixture)
        db.add(src)
    else:
        for k, v in meta.items():
            setattr(src, k, v)
        src.is_test_data = as_fixture
    db.flush()
    return src


def download(url: str) -> bytes:
    settings = get_settings()
    with httpx.Client(timeout=settings.http_timeout_seconds, follow_redirects=True) as client:
        resp = client.get(url, headers={"User-Agent": "AccessCity-ETL/0.1"})
        resp.raise_for_status()
        if not resp.content:
            raise SyncAborted("下載內容為空")
        return resp.content


def save_raw(key: str, content: bytes, suffix: str = ".csv") -> Path:
    folder = Path(get_settings().data_raw_dir) / key
    folder.mkdir(parents=True, exist_ok=True)
    # 定期同步時內容多半沒變，沿用上一份，避免原始檔無限累積（檔名是時間戳，排序即新舊）
    latest = max(folder.glob(f"*{suffix}"), default=None)
    if latest is not None and latest.read_bytes() == content:
        return latest
    path = folder / f"{_now().strftime('%Y%m%dT%H%M%SZ')}{suffix}"
    path.write_bytes(content)
    return path


def _apply(fac: Facility, rec: NormalizedFacility, now: datetime) -> None:
    fac.type = rec.type
    fac.name = rec.name
    fac.address = rec.address
    fac.district = rec.district
    fac.lat = rec.lat
    fac.lng = rec.lng
    fac.location = WKTElement(f"POINT({rec.lng} {rec.lat})", srid=4326)
    fac.opening_hours = rec.opening_hours
    fac.managing_unit = rec.managing_unit
    fac.phone = rec.phone
    fac.accessibility = rec.accessibility
    fac.extra = rec.extra
    fac.raw = rec.raw
    fac.is_active = True
    fac.last_seen_at = now


def upsert(db: Session, source: DataSource, result: ParseResult, sync: DataSyncLog, force: bool = False) -> None:
    now = _now()
    existing = {
        f.source_record_id: f
        for f in db.scalars(select(Facility).where(Facility.source_id == source.id))
    }
    previous_active = sum(1 for f in existing.values() if f.is_active)
    if not force and previous_active and len(result.records) < previous_active * MIN_KEEP_RATIO:
        raise SyncAborted(
            f"新資料只有 {len(result.records)} 筆，少於上次 {previous_active} 筆的一半，"
            "疑似來源異常，保留舊資料（確認無誤可加 --force）"
        )

    seen: set[str] = set()
    for rec in result.records:
        seen.add(rec.source_record_id)
        fac = existing.get(rec.source_record_id)
        if fac is None:
            fac = Facility(
                source_id=source.id,
                source_record_id=rec.source_record_id,
                status=rec.status,
                status_note=rec.status_note,
            )
            _apply(fac, rec, now)
            db.add(fac)
            db.flush()
            db.add(FacilityStatusHistory(facility_id=fac.id, status=rec.status, note="首次匯入", origin="sync"))
            sync.inserted += 1
        else:
            _apply(fac, rec, now)
            sync.updated += 1

    for rid, fac in existing.items():
        if rid not in seen and fac.is_active:
            # 來源不再提供：停用而非刪除，保留回報與歷史關聯
            fac.is_active = False
            sync.deactivated += 1
    if not force and previous_active and sync.deactivated > previous_active * MAX_DEACTIVATE_RATIO:
        raise SyncAborted(
            f"這次會停用 {sync.deactivated} 筆（上次有效 {previous_active} 筆），"
            "可能是欄位格式改變導致識別碼全部變動，保留舊資料（確認無誤可加 --force）"
        )


def _public_error(exc: Exception) -> str:
    """寫進同步紀錄（會經 API 公開）的錯誤只留摘要，完整內容在伺服器日誌。"""
    if isinstance(exc, (SyncAborted, ValueError, KeyError)):
        return str(exc)[:500]
    if isinstance(exc, httpx.HTTPError):
        return f"下載失敗：{type(exc).__name__}"
    if isinstance(exc, SQLAlchemyError):
        return "資料庫寫入失敗（詳見伺服器日誌）"
    return f"未預期的錯誤：{type(exc).__name__}（詳見伺服器日誌）"


def run_sync(
    db: Session,
    key: str,
    *,
    content: bytes | None = None,
    as_fixture: bool = False,
    station_coords: dict[str, tuple[float, float]] | None = None,
    force: bool = False,
) -> DataSyncLog:
    if key not in ADAPTERS:
        raise KeyError(f"未知的資料來源：{key}（可用：{', '.join(ADAPTERS)}）")
    adapter = ADAPTERS[key]

    source = ensure_source(db, key, as_fixture)
    source.last_attempt_at = _now()
    sync = DataSyncLog(source_id=source.id, status=SyncStatus.running, inserted=0, updated=0,
                       deactivated=0, duplicates_merged=0, rows_read=0, rows_valid=0, issues=[])
    db.add(sync)
    db.commit()  # 先記下「開始同步」，失敗也查得到
    sync_id, source_id = sync.id, source.id
    diag: dict = {}

    try:
        # 同一來源同時只允許一個同步，交易結束自動釋放
        db.execute(select(func.pg_advisory_xact_lock(func.hashtext(source.key))))
        if content is None:
            content = download(source.resource_url)
            diag["raw_file"] = str(save_raw(key, content))
        result: ParseResult = adapter.parse(content, station_coords=station_coords)
        diag.update(
            detected_encoding=result.encoding,
            rows_read=result.rows_read,
            rows_valid=len(result.records),
            duplicates_merged=result.duplicates_merged,
            issues=[i.as_dict() for i in result.issues[:500]],
        )
        for k, v in diag.items():
            setattr(sync, k, v)
        if not result.records:
            raise SyncAborted("解析後沒有任何有效資料，保留舊資料")
        upsert(db, source, result, sync, force=force)
        sync.status = SyncStatus.success
        sync.finished_at = _now()
        source.last_success_at = sync.finished_at
        db.commit()
        log.info("sync %s ok: %s inserted, %s updated", key, sync.inserted, sync.updated)
        return sync
    except Exception as exc:
        db.rollback()
        sync = db.get(DataSyncLog, sync_id)
        source = db.get(DataSource, source_id)
        for k, v in diag.items():  # 回滾會清掉解析結果，失敗紀錄仍要保留供排查
            setattr(sync, k, v)
        sync.status = SyncStatus.failed
        sync.finished_at = _now()
        sync.error = _public_error(exc)
        source.last_attempt_at = sync.finished_at
        db.commit()
        log.error("sync %s failed", key, exc_info=exc)
        return sync
