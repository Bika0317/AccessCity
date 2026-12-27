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


def test_record_run_keeps_recent_history_of_touched_sources(store):
    status = {"sources": {
        "old_source": {"last_attempt_at": "2026-12-27T05:00:00Z", "status": "success"},
        "a": {"last_attempt_at": "2026-12-27T06:00:01Z", "status": "success", "inserted": 2, "updated": 5,
              "removed": 0, "rows_valid": 7, "error": None, "issues": [{"x": 1}]},
        "b": {"last_attempt_at": "2026-12-27T06:00:02Z", "status": "failed", "error": "下載失敗：ConnectError"},
    }}
    run = pipeline.record_run(status, "2026-12-27T06:00:00Z", "sync --all", True)
    assert [s["key"] for s in run["sources"]] == ["a", "b"]  # 這次沒跑的來源不列
    assert run["ok"] is False  # 有來源失敗
    assert run["sources"][0] == {"key": "a", "status": "success", "inserted": 2, "updated": 5, "removed": 0,
                                 "rows_valid": 7, "error": None}  # 不帶 issues 明細
    assert status["runs"][0] is run
    for i in range(pipeline.MAX_RUNS + 5):
        pipeline.record_run(status, "2099-01-01T00:00:00Z", "notices", True)
    assert len(status["runs"]) == pipeline.MAX_RUNS
    assert status["runs"][0]["ok"] is True and status["runs"][0]["sources"] == []


def test_sync_command_writes_run_history(tmp_path, monkeypatch, fountain_bytes):
    import sys
    from app.etl import __main__ as cli
    f = tmp_path / "fountain.csv"
    f.write_bytes(fountain_bytes)
    out = tmp_path / "out"
    monkeypatch.setattr(sys, "argv", ["etl", "--out", str(out), "sync", "--source", "taipei_drinking_fountain", "--file", str(f)])
    monkeypatch.setattr(pipeline, "DATA_RAW_DIR", tmp_path / "raw")
    assert cli.main() == 0
    status = json.loads((out / "status.json").read_text(encoding="utf-8"))
    assert status["runs"][0]["command"] == "sync --source taipei_drinking_fountain"
    assert status["runs"][0]["ok"] is True
    assert status["runs"][0]["sources"][0]["key"] == "taipei_drinking_fountain"
