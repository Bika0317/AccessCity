"""官方設施狀態公告：把臺北捷運公開的電梯公告對應到既有設施，不新增設施。

來源（2026-12 確認）：
1. 臺北捷運車站電梯維修預排時程表（政府資料開放平臺 128499，每月更新，CSV/Big5）
   最近 2 個月的預防保養排程，不含臨時性故障；實際檢修時間以車站現場告示為準。
   每月的下載網址都會換，所以先讀資料集詮釋資料 API 取得目前的資源清單。
2. 臺北捷運官網「電梯施工公告」頁（電梯重置等長期施工）。格式沒有結構，只判斷有沒有公告。

臨時故障（異常）目前沒有任何公開資料，所以不會產生「異常」狀態。

輸出（都在 frontend/public/data/，commit 進 repo）：
- notices.json：目前官方排程對應到的設施。網站依瀏覽器當下的臺北日期算出今天的狀態，
  所以凌晨換日不用等下一次同步。只有官方排程真的變了內容才會變。
- status_history.json：看過的每一筆公告（含已過期、從排程消失＝取消或改期），保存狀態變更歷史。
同步時間寫在 status.json（不 commit）。任何一步失敗，保留上一版。
"""
import json
import logging
import os
import re
from dataclasses import dataclass
from datetime import date, timedelta
from html import unescape
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from app.etl.adapters.taipei_mrt_accessibility import station_key
from app.etl import pipeline
from app.etl.common import Issue, check_columns, clean_text, decode_bytes, read_csv_rows, stable_id

log = logging.getLogger(__name__)

TAIPEI = ZoneInfo("Asia/Taipei")
HISTORY_KEEP_DAYS = 400  # 狀態歷史保留一年多
MAX_RESOURCES = 6  # 正常是 2 個（最近 2 個月）；多於這個數字視為來源異常
MAX_DOWNLOAD_BYTES = 5_000_000  # 排程檔約 20 KB、官網頁約 100 KB；超過視為異常

SCHEDULE_SOURCE: dict[str, Any] = {
    "key": "taipei_mrt_elevator_maintenance",
    "name": "臺北捷運車站電梯維修預排時程表",
    "publisher": "臺北大眾捷運股份有限公司（政府資料開放平臺）",
    "dataset_url": "https://data.gov.tw/dataset/128499",
    "metadata_url": "https://data.gov.tw/api/v2/rest/dataset/128499",
    "data_format": "CSV",
    "license": "政府資料開放授權條款－第1版",
    "update_frequency": "每1月",
    "note": "最近2個月的預定保養排程，不含臨時性故障；實際檢修時間以車站現場告示為準",
    "is_test_data": False,
}

CONSTRUCTION_SOURCE: dict[str, Any] = {
    "key": "metro_taipei_elevator_construction",
    "name": "臺北捷運電梯施工公告",
    "publisher": "臺北大眾捷運股份有限公司（臺北捷運官網）",
    "dataset_url": "https://www.metro.taipei/cp.aspx?n=D6B0BA338E694562",
    "data_format": "HTML",
    "license": "臺北捷運官網公開資訊",
    "update_frequency": "不定期更新",
    "is_test_data": False,
}

REQUIRED = ("民國年月日", "線別", "車站", "電梯位置", "編號", "保養週期", "保養時段")
ALLOWED_DOWNLOAD_HOSTS = {"data.taipei"}

# 「保養時段」代碼：官方沒有寫確切時間，只有中文「日保／夜保」。
# 日保 → 白天保養，營運時間內可能不能用；夜保 → 夜間保養。其他代碼 → 不判斷。
DAYTIME_SLOT = "day"
NIGHT_SLOT = "night"

_CODE_LABEL = re.compile(r"^\s*([A-Za-z0-9]+)\s*[（(]\s*([^)）]*)\s*[)）]\s*$")
_STATION_CODE = re.compile(r"^[A-Z]{1,3}\d{1,3}[A-Z]?$")
_EXIT_LOCATION = re.compile(r"^EX([A-Z0-9]*)$")  # EX、EX1、EX2A、EXM4
_OTHER_LOCATION = re.compile(r"^([A-Z]+)\d*$")  # P、T、K…（站內電梯）
_EXIT_TOKEN = re.compile(r"^0*(\d+)([A-Z]?)$")
_LINE = re.compile(r"[（(]([^)）]+)[)）]")
_EXIT_NO = re.compile(r"^出口\s*([0-9A-Za-z]+)$")
_STATION_IN_NAME = re.compile(r"^捷運(.+?站)")
_TAG = re.compile(r"<[^>]+>")
_SCRIPT = re.compile(r"<(script|style|noscript)\b.*?</\1\s*>", re.S | re.I)

# 官網施工公告頁：標題與導覽本身就有「電梯施工公告」，判斷前先拿掉
_PAGE_TITLE = "電梯施工公告"
_NO_CONSTRUCTION = re.compile(r"(目前|暫|尚)無[^。]{0,10}施工|沒有[^。]{0,10}施工")
_HAS_CONSTRUCTION = re.compile(r"電梯[^。]{0,20}(重置|汰換|更新工程|施工|暫停使用|停止使用)|(重置|汰換|施工)[^。]{0,20}電梯")


@dataclass(frozen=True)
class ScheduleRow:
    row: int
    day: date
    line: str | None
    station_code: str
    station_name: str
    location_kind: str  # EX 出口、P 月台、T 轉乘通道、K 停車場…
    exit_no: str | None  # 出口編號（EX2A → "2A"）；沒寫編號 → None
    location_label: str
    elevator_no: str
    cycle: str | None
    slot: str | None  # DAYTIME_SLOT / NIGHT_SLOT / None（看不懂）
    slot_label: str | None


def taipei_today(now: Any = None) -> date:
    return (now or pipeline._now()).astimezone(TAIPEI).date()


def _split_code(value: Any) -> tuple[str, str] | None:
    """「BR01(動物園站)」→ ("BR01", "動物園站")；全形括號也可。"""
    v = clean_text(value)
    m = _CODE_LABEL.match(v or "")
    return (m.group(1).upper(), m.group(2).strip()) if m else None


def parse_roc_date(value: Any) -> date:
    """民國年月日「1151201」→ 2026-12-01（也接受 115/12/01、115-12-01）。"""
    v = re.sub(r"\D", "", clean_text(value) or "")
    if len(v) not in (6, 7):
        raise ValueError(f"日期格式不對：{value!r}")
    return date(int(v[:-4]) + 1911, int(v[-4:-2]), int(v[-2:]))


def _slot(label: str | None) -> str | None:
    text = label or ""
    if "夜" in text:
        return NIGHT_SLOT
    if "日" in text:
        return DAYTIME_SLOT
    return None


def normalize_exit(token: str | None) -> str | None:
    """出口編號統一：01 → 1、2a → 2A、M4 → M4。"""
    if not token:
        return None
    t = token.strip().upper()
    m = _EXIT_TOKEN.match(t)
    return f"{int(m.group(1))}{m.group(2)}" if m else t


def _location(code: str) -> tuple[str, str | None] | None:
    """EX2A → ("EX", "2A")、EXM4 → ("EX", "M4")、EX → ("EX", None)、P → ("P", None)。"""
    m = _EXIT_LOCATION.match(code)
    if m:
        return "EX", normalize_exit(m.group(1))
    m = _OTHER_LOCATION.match(code)
    return (m.group(1), None) if m else None


def parse_schedule(content: bytes) -> tuple[list[ScheduleRow], list[Issue], str]:
    text, encoding = decode_bytes(content)
    rows = read_csv_rows(text)
    if not rows:
        raise ValueError("排程檔沒有資料列")
    check_columns(rows, REQUIRED)
    out: list[ScheduleRow] = []
    issues: list[Issue] = []
    for i, r in enumerate(rows, start=2):
        try:
            day = parse_roc_date(r.get("民國年月日"))
        except ValueError as exc:
            issues.append(Issue(i, "invalid_date", str(exc)))
            continue
        station = _split_code(r.get("車站"))
        if not station or not _STATION_CODE.match(station[0]):
            issues.append(Issue(i, "invalid_station", f"看不懂車站欄：{clean_text(r.get('車站'))!r}"))
            continue
        loc = _split_code(r.get("電梯位置"))
        parsed = _location(loc[0]) if loc else None
        if not loc or not parsed:
            issues.append(Issue(i, "invalid_location", f"看不懂電梯位置欄：{clean_text(r.get('電梯位置'))!r}"))
            continue
        elevator_no = clean_text(r.get("編號"))
        if not elevator_no:
            issues.append(Issue(i, "missing_elevator_no", "缺少電梯編號"))
            continue
        cycle = _split_code(r.get("保養週期"))
        slot = _split_code(r.get("保養時段"))
        slot_label = slot[1] if slot else clean_text(r.get("保養時段"))
        line_m = _LINE.search(clean_text(r.get("線別")) or "")
        out.append(
            ScheduleRow(
                row=i,
                day=day,
                line=line_m.group(1) if line_m else clean_text(r.get("線別")),
                station_code=station[0],
                station_name=station[1],
                location_kind=parsed[0],
                exit_no=parsed[1],
                location_label=loc[1] or loc[0],
                elevator_no=elevator_no,
                cycle=cycle[1] if cycle else clean_text(r.get("保養週期")),
                slot=_slot(slot_label),
                slot_label=slot_label,
            )
        )
    return out, issues, encoding


def _key(f: dict[str, Any]) -> str:
    return f"{f['source_key']}:{f['source_record_id']}"


def _exit_no_of(f: dict[str, Any]) -> str | None:
    """出入口電梯的「出入口編號」：出口2A → "2A"；單一出口 → "single"；M4 這類保留原樣。"""
    v = clean_text((f.get("extra") or {}).get("exit_number"))
    if not v:
        return None
    if v == "單一出口":
        return "single"
    m = _EXIT_NO.match(v)
    return normalize_exit(m.group(1) if m else v)


class FacilityLookup:
    """排程列 → 設施。只用明確對得上的規則，對不準就只掛在車站層級、不改電梯狀態。"""

    def __init__(self, facilities: list[dict[str, Any]]):
        self.stations: dict[str, str] = {}
        self.exits: dict[str, list[dict[str, Any]]] = {}
        for f in facilities:
            if f.get("type") == "mrt_station" and not str(f["source_key"]).endswith(pipeline.FIXTURE_SUFFIX):
                for code in str(f["source_record_id"]).split("/"):
                    self.stations[code.strip().upper()] = _key(f)
            elif f.get("type") == "accessible_elevator" and f["source_key"] == "taipei_mrt_exit_accessible":
                m = _STATION_IN_NAME.match(f.get("name") or "")
                if m:
                    self.exits.setdefault(station_key(m.group(1)), []).append(f)

    def station(self, row: ScheduleRow) -> str | None:
        return self.stations.get(row.station_code)

    def elevator(self, row: ScheduleRow) -> tuple[str | None, str]:
        """回傳 (出入口電梯設施 key 或 None, 對應方式或對不上的原因)。"""
        if row.location_kind != "EX":
            return None, f"{row.location_label}電梯在站內，沒有個別設施點位"
        exits = self.exits.get(station_key(row.station_name), [])
        if row.exit_no:
            hits = [f for f in exits if _exit_no_of(f) == row.exit_no]
            if len(hits) == 1:
                return _key(hits[0]), f"出口編號相同（出口{row.exit_no}）"
            if not hits:
                return None, f"出入口電梯資料沒有出口{row.exit_no}"
            return None, f"出口{row.exit_no}有 {len(hits)} 部電梯點位，無法確定是哪一部"
        # 只信「單一出口」：出入口電梯資料不一定列齊，「資料裡只有一部」不代表車站真的只有一部
        single = [f for f in exits if _exit_no_of(f) == "single"]
        if len(single) == 1:
            return _key(single[0]), "排程未寫出口編號，車站標示為單一出口"
        return None, "排程未寫出口編號，無法確定是哪一部出口電梯"


def build_notices(rows: list[ScheduleRow], facilities: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, int], list[Issue]]:
    lookup = FacilityLookup(facilities)
    notices: dict[str, dict[str, Any]] = {}
    issues: list[Issue] = []
    counts = {"rows": len(rows), "elevator_matched": 0, "station_only": 0, "unmatched": 0, "duplicates": 0}
    for r in rows:
        nid = stable_id("elevator_maintenance", r.station_code, r.location_kind, r.exit_no, r.elevator_no,
                        r.day.isoformat(), r.slot or r.slot_label, r.cycle)
        if nid in notices:
            counts["duplicates"] += 1
            continue
        station = lookup.station(r)
        elevator, basis = lookup.elevator(r)
        if station is None and elevator is None:
            counts["unmatched"] += 1
            issues.append(Issue(r.row, "unmatched_station", f"{r.station_name}（{r.station_code}）：找不到對應的捷運車站設施"))
            continue
        counts["elevator_matched" if elevator else "station_only"] += 1
        notices[nid] = {
            "id": nid,
            "kind": "scheduled_maintenance",
            "status": "maintenance",
            "date": r.day.isoformat(),
            "slot": r.slot,
            "slot_label": r.slot_label,
            "cycle": r.cycle,
            "line": r.line,
            "station_code": r.station_code,
            "station_name": r.station_name,
            "location": r.location_label,
            "elevator_no": r.elevator_no,
            "station_key": station,
            "elevator_key": elevator,
            "match_basis": basis,
            "source_key": SCHEDULE_SOURCE["key"],
        }
    ordered = sorted(notices.values(), key=lambda n: (n["date"], n["station_code"], n["location"], n["elevator_no"]))
    return ordered, counts, issues


def _download(url: str) -> bytes:
    # data.taipei 的下載網址可能轉址到它自己的檔案服務，轉址由 data.taipei 決定，這裡只限制大小
    content = pipeline.download(url)
    if len(content) > MAX_DOWNLOAD_BYTES:
        raise pipeline.SyncAborted(f"下載內容過大（{len(content)} bytes），保留上一版")
    return content


def resource_urls(metadata: bytes) -> list[str]:
    """data.gov.tw 詮釋資料 API → 目前的 CSV 下載網址（只接受 data.taipei 的 https 網址）。"""
    doc = json.loads(metadata.decode("utf-8"))
    dist = (doc.get("result") or {}).get("distribution")
    if not isinstance(dist, list):
        raise ValueError("詮釋資料格式已變更，找不到 distribution")
    urls: list[str] = []
    for d in dist:
        url = str((d or {}).get("resourceDownloadUrl") or "").strip()
        fmt = str((d or {}).get("resourceFormat") or "").upper()
        parsed = urlparse(url)
        if fmt == "CSV" and parsed.scheme == "https" and parsed.hostname in ALLOWED_DOWNLOAD_HOSTS:
            urls.append(url)
    if not urls:
        raise ValueError("詮釋資料裡沒有可下載的 CSV 資源")
    if len(urls) > MAX_RESOURCES:
        raise ValueError(f"資源數量異常（{len(urls)} 個），保留上一版")
    return urls


def parse_construction(content: bytes) -> bool:
    """官網電梯施工公告頁：明寫沒有施工 → False；有具體的電梯施工文字 → True；都看不懂 → 丟錯（保留上一版）。

    頁面標題「電梯施工公告」本身不算公告內容，先拿掉；看不懂時不預設成「有」，避免所有捷運設施都跳出提醒。
    """
    html = content.decode("utf-8", errors="replace")
    text = re.sub(r"\s+", "", unescape(_TAG.sub(" ", _SCRIPT.sub(" ", html)))).replace(_PAGE_TITLE, "")
    if _NO_CONSTRUCTION.search(text):
        return False
    if _HAS_CONSTRUCTION.search(text):
        return True
    raise ValueError("頁面格式已變更，看不懂電梯施工公告內容，保留上一版")


TRACKED_FIELDS = ("slot", "slot_label", "station_key", "elevator_key", "location", "match_basis")


def merge_history(history: list[dict[str, Any]], current: list[dict[str, Any]], now_iso: str, today: date) -> list[dict[str, Any]]:
    """累積狀態歷史。只在排程真的變動時改內容（不寫「最後看到時間」），避免每小時多一筆 commit。

    - 第一次出現：記 first_seen_at
    - 還沒到期就從官方排程消失：state=removed（取消或改期），記 removed_at
    - 消失後又出現：恢復 scheduled
    - 同一筆的內容改了（例如對應的設施換了）：在 changes 記下舊值與時間
    - 已過期又不在排程裡（官方只留最近 2 個月）：原樣保留，當作過去的紀錄
    """
    by_id = {h["id"]: dict(h) for h in history}
    current_ids = set()
    for n in current:
        current_ids.add(n["id"])
        old = by_id.get(n["id"])
        entry = {**n, "first_seen_at": old["first_seen_at"] if old else now_iso, "state": "scheduled"}
        if old:
            changed = {k: old.get(k) for k in TRACKED_FIELDS if old.get(k) != n.get(k)}
            changes = list(old.get("changes") or [])
            if changed:
                changes.append({"changed_at": now_iso, "before": changed})
            if changes:
                entry["changes"] = changes
        by_id[n["id"]] = entry
    for h in by_id.values():
        if h["id"] not in current_ids and h.get("state") == "scheduled" and h["date"] >= today.isoformat():
            h["state"] = "removed"
            h["removed_at"] = now_iso
    cutoff = (today - timedelta(days=HISTORY_KEEP_DAYS)).isoformat()
    kept = [h for h in by_id.values() if h["date"] >= cutoff]
    return sorted(kept, key=lambda h: (h["date"], h["station_code"], h["location"], h["elevator_no"], h["id"]))


def _write_atomic(path: Path, text: str) -> None:
    """先寫暫存檔再換名：寫到一半中斷也不會留下壞掉的 JSON。"""
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def _history_text(items: list[dict[str, Any]]) -> str:
    # 每筆一行：git diff 看得出哪幾筆變了
    rows = ",\n".join(json.dumps(x, ensure_ascii=False, sort_keys=True) for x in items)
    return f'{{"items": [\n{rows}\n]}}\n'


def load_notices(out_dir: Path) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    def read(name: str) -> dict[str, Any] | None:
        p = out_dir / name
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None
    notices = read("notices.json") or {}
    history = (read("status_history.json") or {}).get("items", [])
    return notices, history


def _new_entry(status: dict[str, Any], key: str) -> dict[str, Any]:
    return {
        "last_success_at": status["sources"].get(key, {}).get("last_success_at"),
        "last_attempt_at": pipeline._iso(pipeline._now()),
        "issues": [],
        "error": None,
    }


def run_notices(
    data: dict[str, Any],
    status: dict[str, Any],
    out_dir: Path,
    *,
    metadata: bytes | None = None,
    schedule_files: list[bytes] | None = None,
    construction_html: bytes | None = None,
    skip_construction: bool = False,
) -> list[dict[str, Any]]:
    """同步兩個公告來源並寫出 notices.json、status_history.json。回傳各來源的同步結果。

    data 是目前的 facilities.json 內容（用來把公告對應到設施）。測試可直接傳入檔案內容不下載。
    """
    try:
        previous, history = load_notices(out_dir)
    except (OSError, ValueError) as exc:
        # 上一版壞掉：不能拿來合併，也不能覆寫掉（歷史會不見）。記錄錯誤後跳過這次，設施同步照常存檔
        log.error("notices: 上一版 notices.json／status_history.json 讀不到，略過這次公告同步", exc_info=exc)
        results = []
        for meta in (SCHEDULE_SOURCE, CONSTRUCTION_SOURCE):
            entry = _new_entry(status, meta["key"])
            entry.update(status="failed", error="上一版公告檔讀不到，這次沒有同步（請檢查 notices.json、status_history.json）")
            status["sources"][meta["key"]] = entry
            results.append(entry)
        return results
    prev_schedule = previous.get("schedule") or {}
    prev_construction = previous.get("construction") or {}
    results: list[dict[str, Any]] = []
    now_iso = pipeline._iso(pipeline._now())
    today = taipei_today()

    # ---- 1. 電梯維修預排時程表 ----
    key = SCHEDULE_SOURCE["key"]
    entry = _new_entry(status, key)
    schedule = prev_schedule
    try:
        if schedule_files is None:
            urls = resource_urls(metadata if metadata is not None else _download(SCHEDULE_SOURCE["metadata_url"]))
            schedule_files = [_download(u) for u in urls]
        rows: list[ScheduleRow] = []
        issues: list[Issue] = []
        for content in schedule_files:
            r, iss, enc = parse_schedule(content)
            rows += r
            issues += iss
            entry["detected_encoding"] = enc
        if not rows:
            raise pipeline.SyncAborted("排程解析後沒有任何有效資料，保留上一版")
        items, counts, match_issues = build_notices(rows, data["facilities"])
        issues += match_issues
        old_n = len(prev_schedule.get("items") or [])
        if old_n and len(items) < old_n * pipeline.MIN_KEEP_RATIO:
            raise pipeline.SyncAborted(f"這次只對應到 {len(items)} 筆，少於上次 {old_n} 筆的一半，疑似來源異常，保留上一版")
        schedule = {"items": items}
        history = merge_history(history, items, now_iso, today)
        entry.update(counts, status="success", last_success_at=entry["last_attempt_at"],
                     issues=[i.as_dict() for i in issues[: pipeline.MAX_ISSUES]], issues_count=len(issues))
        log.info("notices %s ok: %s", key, counts)
    except Exception as exc:
        entry.update(status="failed", error=pipeline._public_error(exc))
        log.error("notices %s failed", key, exc_info=exc)
    status["sources"][key] = entry
    results.append(entry)

    # ---- 2. 官網電梯施工公告 ----
    ckey = CONSTRUCTION_SOURCE["key"]
    construction = prev_construction
    if not skip_construction:
        centry = _new_entry(status, ckey)
        try:
            html = construction_html if construction_html is not None else _download(CONSTRUCTION_SOURCE["dataset_url"])
            construction = {"has_notice": parse_construction(html)}
            centry.update(status="success", last_success_at=centry["last_attempt_at"])
        except Exception as exc:
            centry.update(status="failed", error=pipeline._public_error(exc))
            log.error("notices %s failed", ckey, exc_info=exc)
        status["sources"][ckey] = centry
        results.append(centry)

    out = {
        "sources": [
            {k: v for k, v in SCHEDULE_SOURCE.items() if k != "metadata_url"},
            CONSTRUCTION_SOURCE,
        ],
        "schedule": schedule,
        "construction": construction,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    _write_atomic(out_dir / "notices.json", _dump_notices(out))
    _write_atomic(out_dir / "status_history.json", _history_text(history))
    return results


def _dump_notices(out: dict[str, Any]) -> str:
    items = (out.get("schedule") or {}).get("items") or []
    rows = ",\n".join(json.dumps(x, ensure_ascii=False, sort_keys=True) for x in items)
    sources = json.dumps(out["sources"], ensure_ascii=False, sort_keys=True, indent=1)
    construction = json.dumps(out.get("construction") or {}, ensure_ascii=False, sort_keys=True)
    return f'{{"sources": {sources},\n"construction": {construction},\n"schedule": {{"items": [\n{rows}\n]}}}}\n'
