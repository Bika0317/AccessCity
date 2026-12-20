import json
from datetime import UTC, datetime, timedelta

from app.etl import pipeline
from app.etl.pipeline import load, run_sync, save

KEY = "taipei_drinking_fountain"


def _count(data):
    return len(data["facilities"])


def test_first_sync_and_resync(store, fountain_bytes):
    data, status = store
    s1 = run_sync(data, status, KEY, content=fountain_bytes, as_fixture=True)
    assert s1["status"] == "success" and s1["inserted"] == 6, s1["error"]
    ids = {f["source_record_id"] for f in data["facilities"]}
    s2 = run_sync(data, status, KEY, content=fountain_bytes, as_fixture=True)
    assert s2["status"] == "success" and s2["inserted"] == 0 and s2["updated"] == 6
    assert {f["source_record_id"] for f in data["facilities"]} == ids
    (src,) = data["sources"]
    assert src["is_test_data"] and src["name"].startswith("【測試資料")


def test_broken_file_keeps_previous_data(store, fountain_bytes):
    data, status = store
    ok = run_sync(data, status, KEY, content=fountain_bytes, as_fixture=True)
    bad = run_sync(data, status, KEY, content=b"\xff\xfe\x00garbage", as_fixture=True)
    assert bad["status"] == "failed" and bad["error"]
    assert bad["last_success_at"] == ok["last_success_at"]  # 失敗不會蓋掉上次成功時間
    assert _count(data) == 6


def test_sharp_drop_is_aborted(store, fountain_bytes):
    data, status = store
    run_sync(data, status, KEY, content=fountain_bytes, as_fixture=True)
    text = fountain_bytes.decode("cp950").splitlines()
    tiny = "\n".join(text[:2]).encode("cp950")  # 只剩 1 筆
    s = run_sync(data, status, KEY, content=tiny, as_fixture=True)
    assert s["status"] == "failed" and "保留舊資料" in s["error"]
    assert _count(data) == 6


def test_removed_rows_disappear(store, fountain_bytes):
    data, status = store
    run_sync(data, status, KEY, content=fountain_bytes, as_fixture=True)
    lines = fountain_bytes.decode("cp950").splitlines()
    smaller = "\n".join(l for l in lines if "測試乙公園" not in l).encode("cp950")
    s = run_sync(data, status, KEY, content=smaller, as_fixture=True)
    assert s["status"] == "success" and s["removed"] == 1
    assert _count(data) == 5


def test_other_sources_are_kept(store, fountain_bytes, mrt_bytes, station_coords):
    data, status = store
    run_sync(data, status, "taipei_mrt_accessibility", content=mrt_bytes, as_fixture=True, station_coords=station_coords)
    mrt = _count(data)
    run_sync(data, status, KEY, content=fountain_bytes, as_fixture=True)
    assert _count(data) == mrt + 6 and len(data["sources"]) == 2


def test_save_and_load_roundtrip_is_stable(tmp_path, store, fountain_bytes):
    data, status = store
    run_sync(data, status, KEY, content=fountain_bytes, as_fixture=True)
    save(data, status, tmp_path)
    first = (tmp_path / "facilities.json").read_text(encoding="utf-8")
    json.loads(first)  # 手寫的外層格式仍是合法 JSON
    assert b"\r" not in (tmp_path / "facilities.json").read_bytes()  # Windows 與 GitHub 產出要逐字相同
    data2, status2 = load(tmp_path)
    run_sync(data2, status2, KEY, content=fountain_bytes, as_fixture=True)
    save(data2, status2, tmp_path)
    # 資料沒變 → facilities.json 一個字都不變，git 不會多一筆 commit
    assert (tmp_path / "facilities.json").read_text(encoding="utf-8") == first
    assert status2["sources"][KEY + "__fixture"]["status"] == "success"


def test_save_raw_skips_unchanged_download(tmp_path, monkeypatch):
    ticks = iter(datetime(2026, 1, 1, tzinfo=UTC) + timedelta(hours=h) for h in range(3))
    monkeypatch.setattr(pipeline, "_now", lambda: next(ticks))
    monkeypatch.setattr(pipeline, "DATA_RAW_DIR", tmp_path)
    first = pipeline.save_raw("k", b"a")
    assert pipeline.save_raw("k", b"a") == first  # 內容沒變：不多存
    assert pipeline.save_raw("k", b"b") != first  # 內容變了：存新檔
    assert len(list((tmp_path / "k").iterdir())) == 2
