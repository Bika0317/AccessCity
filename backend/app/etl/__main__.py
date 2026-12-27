"""資料同步指令：結果寫到 frontend/public/data/，網站直接讀。

  python -m app.etl sync --all
  python -m app.etl sync --source taipei_drinking_fountain
  python -m app.etl sync --source taipei_mrt_accessibility   # 車站座標自動取自捷運出入口座標資料集
  python -m app.etl sync --source taipei_drinking_fountain --file 已下載的檔案.csv
  python -m app.etl load-fixtures        # 載入「測試資料」（地圖上會標示，非真實）
  python -m app.etl purge-fixtures       # 刪除所有測試資料
  python -m app.etl notices              # 只同步捷運電梯官方公告（sync --all 也會跑）
"""
import argparse
import logging
import sys
from pathlib import Path

from app.etl.adapters.registry import ADAPTERS
from app.etl.adapters.taipei_mrt_accessibility import load_station_coords
from app.etl.notices import run_notices
from app.etl.pipeline import FIXTURE_SUFFIX, OUT_DIR, _iso, _now, load, record_run, run_sync, save

FIXTURE_DIR = Path(__file__).resolve().parents[3] / "data" / "fixtures"
FIXTURES = {
    "taipei_drinking_fountain": "drinking_fountain_sample_big5.csv",
    "taipei_mrt_accessibility": "mrt_accessibility_sample.csv",
}


def _print(entry: dict, key: str) -> None:
    mark = "成功" if entry["status"] == "success" else "失敗"
    print(f"[{mark}] {key}: 讀取 {entry['rows_read']} 列、有效 {entry['rows_valid']}、新增 {entry['inserted']}、"
          f"更新 {entry['updated']}、移除 {entry['removed']}、合併重複 {entry['duplicates_merged']}、"
          f"問題 {entry.get('issues_count', 0)} 筆")
    if entry["error"]:
        print(f"  錯誤：{entry['error']}")


def _notices(data: dict, status: dict, out: Path) -> bool:
    """公告要對應到設施，所以在設施來源同步完之後跑。"""
    ok = True
    try:
        entries = run_notices(data, status, out)
    except Exception as exc:  # 公告出錯不能拖累設施資料存檔
        logging.getLogger(__name__).error("官方公告同步失敗", exc_info=exc)
        print(f"[失敗] 官方公告：{type(exc).__name__}（詳見日誌）")
        return False
    for entry in entries:
        mark = "成功" if entry["status"] == "success" else "失敗"
        counts = "、".join(f"{k} {entry[k]}" for k in ("rows", "elevator_matched", "station_only", "unmatched") if k in entry)
        print(f"[{mark}] 官方公告 {counts}".rstrip())
        if entry["error"]:
            print(f"  錯誤：{entry['error']}")
        ok &= entry["status"] == "success"
    return ok


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    p = argparse.ArgumentParser(prog="python -m app.etl")
    p.add_argument("--out", type=Path, default=OUT_DIR, help="輸出資料夾（預設 frontend/public/data）")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("sync")
    g = s.add_mutually_exclusive_group(required=True)
    g.add_argument("--source", choices=sorted(ADAPTERS))
    g.add_argument("--all", action="store_true")
    s.add_argument("--file", type=Path, help="改用本機檔案，不下載")
    s.add_argument("--station-coords", type=Path, help="捷運車站座標 CSV")
    s.add_argument("--force", action="store_true", help="略過「筆數驟降／大量移除」安全檢查")
    sub.add_parser("notices", help="同步捷運電梯預排保養與施工公告，對應到現有設施")
    sub.add_parser("load-fixtures")
    sub.add_parser("purge-fixtures")
    args = p.parse_args()
    if args.cmd == "sync" and args.file and args.all:
        p.error("--file 只能搭配 --source 使用")

    data, status = load(args.out)
    started_at = _iso(_now())
    ok = True
    if args.cmd == "sync":
        coords = load_station_coords(args.station_coords) if args.station_coords else None
        keys = sorted(ADAPTERS) if args.all else [args.source]
        for key in keys:
            if key == "taipei_mrt_accessibility" and coords is None and args.file:
                print(f"[略過] {key}：用 --file 時需要 --station-coords（此資料集沒有座標）")
                ok = ok and args.all  # 指定單一來源卻被略過，回傳失敗
                continue
            content = args.file.read_bytes() if args.file else None
            entry = run_sync(data, status, key, content=content, station_coords=coords, force=args.force)
            _print(entry, key)
            ok &= entry["status"] == "success"
        if args.all:
            ok &= _notices(data, status, args.out)
    elif args.cmd == "notices":
        ok = _notices(data, status, args.out)
    elif args.cmd == "load-fixtures":
        coords = load_station_coords(FIXTURE_DIR / "mrt_station_coords_sample.csv")
        for key, fname in FIXTURES.items():
            entry = run_sync(data, status, key, content=(FIXTURE_DIR / fname).read_bytes(),
                             as_fixture=True, station_coords=coords)
            _print(entry, key + FIXTURE_SUFFIX)
            ok &= entry["status"] == "success"
    elif args.cmd == "purge-fixtures":
        test_keys = {s["key"] for s in data["sources"] if s["is_test_data"]}
        data["sources"] = [s for s in data["sources"] if s["key"] not in test_keys]
        data["facilities"] = [f for f in data["facilities"] if f["source_key"] not in test_keys]
        for k in test_keys:
            status["sources"].pop(k, None)
        print(f"已刪除 {len(test_keys)} 個測試資料來源")
    if args.cmd in ("sync", "notices"):
        cmd = "sync --all" if args.cmd == "sync" and args.all else ("notices" if args.cmd == "notices" else f"sync --source {args.source}")
        record_run(status, started_at, cmd, ok)
    save(data, status, args.out)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
