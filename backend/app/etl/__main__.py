"""資料同步指令。

  python -m app.etl sync --source taipei_drinking_fountain
  python -m app.etl sync --source taipei_mrt_accessibility --station-coords ../data/mrt_station_coords.csv
  python -m app.etl sync --source taipei_drinking_fountain --file 已下載的檔案.csv
  python -m app.etl load-fixtures        # 載入「測試資料」（地圖上會標示，非真實）
  python -m app.etl purge-fixtures       # 刪除所有測試資料
"""
import argparse
import logging
import sys
from pathlib import Path

from sqlalchemy import delete, select

from app.db import SessionLocal
from app.etl.adapters.registry import ADAPTERS
from app.etl.adapters.taipei_mrt_accessibility import load_station_coords
from app.etl.pipeline import FIXTURE_SUFFIX, run_sync
from app.models import DataSource, DataSyncLog, Facility, SyncStatus

FIXTURE_DIR = Path(__file__).resolve().parents[3] / "data" / "fixtures"
FIXTURES = {
    "taipei_drinking_fountain": "drinking_fountain_sample_big5.csv",
    "taipei_mrt_accessibility": "mrt_accessibility_sample.csv",
}


def _print(sync: DataSyncLog, key: str) -> None:
    mark = "成功" if sync.status == SyncStatus.success else "失敗"
    print(f"[{mark}] {key}: 讀取 {sync.rows_read} 列、有效 {sync.rows_valid}、新增 {sync.inserted}、"
          f"更新 {sync.updated}、停用 {sync.deactivated}、合併重複 {sync.duplicates_merged}、"
          f"問題 {len(sync.issues or [])} 筆")
    if sync.error:
        print(f"  錯誤：{sync.error}")


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    p = argparse.ArgumentParser(prog="python -m app.etl")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("sync")
    g = s.add_mutually_exclusive_group(required=True)
    g.add_argument("--source", choices=sorted(ADAPTERS))
    g.add_argument("--all", action="store_true")
    s.add_argument("--file", type=Path, help="改用本機檔案，不下載")
    s.add_argument("--station-coords", type=Path, help="捷運車站座標 CSV")
    s.add_argument("--force", action="store_true", help="略過「筆數驟降／大量停用」安全檢查")
    sub.add_parser("load-fixtures")
    sub.add_parser("purge-fixtures")
    args = p.parse_args()
    if args.cmd == "sync" and args.file and args.all:
        p.error("--file 只能搭配 --source 使用")

    ok = True
    with SessionLocal() as db:
        if args.cmd == "sync":
            coords = load_station_coords(args.station_coords) if args.station_coords else None
            keys = sorted(ADAPTERS) if args.all else [args.source]
            for key in keys:
                if key == "taipei_mrt_accessibility" and coords is None:
                    print(f"[略過] {key}：需要 --station-coords（此資料集沒有座標）")
                    ok = ok and args.all  # 指定單一來源卻被略過，回傳失敗
                    continue
                content = args.file.read_bytes() if args.file else None
                sync = run_sync(db, key, content=content, station_coords=coords, force=args.force)
                _print(sync, key)
                ok &= sync.status == SyncStatus.success
        elif args.cmd == "load-fixtures":
            coords = load_station_coords(FIXTURE_DIR / "mrt_station_coords_sample.csv")
            for key, fname in FIXTURES.items():
                sync = run_sync(db, key, content=(FIXTURE_DIR / fname).read_bytes(),
                                as_fixture=True, station_coords=coords)
                _print(sync, key + FIXTURE_SUFFIX)
                ok &= sync.status == SyncStatus.success
        elif args.cmd == "purge-fixtures":
            ids = list(db.scalars(select(DataSource.id).where(DataSource.is_test_data.is_(True))))
            if ids:
                db.execute(delete(Facility).where(Facility.source_id.in_(ids)))
                db.execute(delete(DataSource).where(DataSource.id.in_(ids)))
                db.commit()
            print(f"已刪除 {len(ids)} 個測試資料來源")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
