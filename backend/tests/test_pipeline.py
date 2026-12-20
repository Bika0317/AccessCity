from sqlalchemy import func, select

from app.etl.pipeline import run_sync
from app.models import DataSource, Facility, FacilityStatusHistory, SyncStatus


def _active(db):
    return db.scalar(select(func.count()).select_from(Facility).where(Facility.is_active.is_(True)))


def test_first_sync_and_resync_keep_ids(db, fountain_bytes):
    s1 = run_sync(db, "taipei_drinking_fountain", content=fountain_bytes, as_fixture=True)
    assert s1.status == SyncStatus.success and s1.inserted == 6, s1.error
    ids = set(db.scalars(select(Facility.id)))
    s2 = run_sync(db, "taipei_drinking_fountain", content=fountain_bytes, as_fixture=True)
    assert s2.status == SyncStatus.success and s2.inserted == 0 and s2.updated == 6
    assert set(db.scalars(select(Facility.id))) == ids
    assert db.scalar(select(func.count()).select_from(FacilityStatusHistory)) == 6
    src = db.scalar(select(DataSource))
    assert src.is_test_data and src.name.startswith("【測試資料")


def test_broken_file_keeps_previous_data(db, fountain_bytes):
    run_sync(db, "taipei_drinking_fountain", content=fountain_bytes, as_fixture=True)
    bad = run_sync(db, "taipei_drinking_fountain", content=b"\xff\xfe\x00garbage", as_fixture=True)
    assert bad.status == SyncStatus.failed and bad.error
    assert _active(db) == 6


def test_sharp_drop_is_aborted(db, fountain_bytes):
    run_sync(db, "taipei_drinking_fountain", content=fountain_bytes, as_fixture=True)
    text = fountain_bytes.decode("cp950").splitlines()
    tiny = "\n".join(text[:2]).encode("cp950")  # 只剩 1 筆
    s = run_sync(db, "taipei_drinking_fountain", content=tiny, as_fixture=True)
    assert s.status == SyncStatus.failed and "保留舊資料" in s.error
    assert _active(db) == 6


def test_removed_rows_are_deactivated_not_deleted(db, fountain_bytes):
    run_sync(db, "taipei_drinking_fountain", content=fountain_bytes, as_fixture=True)
    lines = fountain_bytes.decode("cp950").splitlines()
    smaller = "\n".join(l for l in lines if "測試乙公園" not in l).encode("cp950")
    s = run_sync(db, "taipei_drinking_fountain", content=smaller, as_fixture=True)
    assert s.status == SyncStatus.success and s.deactivated == 1
    assert _active(db) == 5
    assert db.scalar(select(func.count()).select_from(Facility)) == 6


def test_save_raw_skips_unchanged_download(tmp_path, monkeypatch):
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace

    from app.etl import pipeline

    ticks = iter(datetime(2026, 1, 1, tzinfo=UTC) + timedelta(hours=h) for h in range(3))
    monkeypatch.setattr(pipeline, "_now", lambda: next(ticks))
    monkeypatch.setattr(pipeline, "get_settings", lambda: SimpleNamespace(data_raw_dir=tmp_path))
    first = pipeline.save_raw("k", b"a")
    assert pipeline.save_raw("k", b"a") == first  # 內容沒變：不多存
    assert pipeline.save_raw("k", b"b") != first  # 內容變了：存新檔
    assert len(list((tmp_path / "k").iterdir())) == 2