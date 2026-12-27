# 資料庫與資料關聯設計（ER 圖）

> 整理日期：2026-12-27，依 `supabase/schema.sql` 與 ETL 輸出（`backend/app/etl/`）整理。

AccessCity 的資料分兩層：

| 層 | 存放 | 內容 | 誰寫入 |
| --- | --- | --- | --- |
| 交易資料（會被使用者寫入） | Supabase PostgreSQL＋Storage | 市民回報、回報照片、管理員名單、AI 使用紀錄 | 只有 Vercel 中繼站（secret key） |
| 參考資料（政府開放資料） | 靜態 JSON（git 版本控制） | 資料來源、設施、官方保養排程、公告歷史、同步紀錄 | 只有 GitHub Actions 的 ETL |

兩層之間用**自然鍵** `facility_key = source_key:source_record_id` 關聯（例如 `taipei_aed:00572fa5aa135e7a`）。這個鍵由 ETL 依來源內容產生，每小時重新同步也不會變，所以回報不會因為資料更新而對錯設施。

---

## 1. Supabase（PostgreSQL）ER 圖

```mermaid
erDiagram
    AUTH_USERS ||--o| ADMINS : "名單上的帳號"
    REPORTS }o--o| STORAGE_OBJECTS : "photo_path 對到照片"
    ADMINS ||--o{ REPORTS : "審核（reviewed_by 記 Email）"

    AUTH_USERS {
        uuid id PK "Supabase Auth 內建"
        text email
    }
    ADMINS {
        uuid user_id PK,FK "references auth.users(id) on delete cascade"
        text email
        timestamptz created_at
    }
    REPORTS {
        uuid id PK "gen_random_uuid()"
        timestamptz created_at
        timestamptz updated_at "trigger 自動更新"
        text facility_key "source_key:source_record_id，regex check"
        text facility_name "<=120"
        text facility_type "<=40"
        text issue_type "check 7 種"
        text description "5~500 字"
        text photo_path "<=200，私人 bucket 內的路徑"
        text ai_status "done / fallback"
        text ai_category "check 7 種"
        text ai_summary "<=120"
        text ai_severity "low / medium / high"
        boolean ai_spam
        boolean ai_personal_info
        text status "pending / approved / rejected / resolved"
        timestamptz reviewed_at
        text reviewed_by "審核者 Email"
        text review_note "<=500"
        text ip_hash "sha256，長度 64"
    }
    AI_USAGE {
        bigint id PK "identity"
        timestamptz created_at
        text feature "chat / ask / reports / other"
        text outcome "ok / busy / upstream / no_key / error"
        int http_status
        text model "<=80"
        int prompt_tokens
        int completion_tokens
        int total_tokens
        int latency_ms
        boolean retried
    }
    STORAGE_OBJECTS {
        text bucket_id "report-photos（私人、2 MB、只收 JPEG）"
        text name "YYYY-MM/uuid.jpg"
    }
```

- 實線外鍵只有 `admins.user_id → auth.users.id`（刪除帳號時名單一併刪除）。
- `reports.photo_path` 對 `storage.objects.name`、`reports.reviewed_by` 對 `admins.email` 是**邏輯關聯**：照片要先上傳成功才寫資料表（寫入失敗會刪掉照片）；審核者記 Email 而不是外鍵，管理員離職被移出名單後，舊的審核紀錄仍保留是誰審的。
- `ai_usage` 刻意不和其他表關聯，也不記使用者問的內容，只記功能、結果、token 與耗時。

### 1.1 約束（CHECK）

| 欄位 | 約束 |
| --- | --- |
| `reports.facility_key` | `~ '^[a-z0-9_]{2,40}:[A-Za-z0-9_/-]{1,64}$'` |
| `reports.issue_type`、`ai_category` | `in ('broken','blocked','dirty','wrong_info','missing','safety','other')` |
| `reports.description` | `char_length between 5 and 500` |
| `reports.ai_status` | `in ('done','fallback')`，預設 `fallback` |
| `reports.ai_severity` | `in ('low','medium','high')` |
| `reports.status` | `in ('pending','approved','rejected','resolved')`，預設 `pending` |
| `reports.ip_hash` | `char_length = 64` |
| `reports.facility_name`／`facility_type`／`photo_path`／`ai_summary`／`review_note` | 長度上限 120／40／200／120／500 |
| `ai_usage.feature` | `in ('chat','ask','reports','other')` |
| `ai_usage.outcome` | `in ('ok','busy','upstream','no_key','error')` |

中繼站在寫入前也做同樣的檢查（`ai-proxy/api/reports.js` 的 `validate`、`admin.js` 的 `validateReview`），資料庫的 CHECK 是第二道防線。

### 1.2 索引

| 索引 | 欄位 | 用途（對應的查詢） |
| --- | --- | --- |
| `reports_facility_idx` | `(facility_key, created_at desc)` | 資訊卡列出某設施最近 20 筆回報 |
| `reports_ip_idx` | `(ip_hash, created_at desc)` | 頻率限制：同一 IP 最近 24 小時的回報 |
| `reports_created_idx` | `(created_at desc)` | 全站 24 小時筆數、AI 每日用量 |
| `reports_status_idx` | `(status, created_at desc)` | 後台依狀態篩選、各狀態筆數 |
| `ai_usage_created_idx` | `(created_at desc)` | 後台近 N 天 AI 使用統計 |

### 1.3 觸發器

`reports_touch`：`before update` 時把 `updated_at` 設成 `now()`（審核時用到）。函式設 `search_path = ''`，避免被同名物件劫持。

### 1.4 權限與 RLS（Row Level Security）

| 表／空間 | RLS | policy | anon、authenticated | service_role（中繼站） |
| --- | --- | --- | --- | --- |
| `reports` | 開 | 無 | `revoke all` | `select, insert, update, delete` |
| `admins` | 開 | 無 | `revoke all` | `select`（新增或移除管理員只在 SQL Editor 做） |
| `ai_usage` | 開 | 無 | `revoke all` | `select, insert, delete`＋序號 `usage` |
| `storage` bucket `report-photos` | 開（預設） | 無 | 無法讀寫 | 上傳、刪除、產生短期簽名連結 |

設計重點：

- **RLS 開、不給任何 policy**：就算有人拿到網頁端的 publishable key，也讀寫不到任何資料。所有讀寫都經過中繼站，由中繼站檢查格式、大小、頻率。
- **最小權限**：中繼站對 `admins` 只能讀；`ai_usage` 不給 `update`。
- **不存原始 IP**：只存 `sha256(REPORT_SALT | IP)`，夠做頻率限制但還原不回 IP。
- **照片私人**：bucket 不公開，前台只在審核通過後拿到 1 小時有效的簽名連結，後台是 10 分鐘。上傳前伺服器移除 EXIF／GPS。
- **個資分級顯示**：AI 判斷含個資的回報，前台只顯示摘要。

---

## 2. 靜態參考資料的關聯結構

ETL 輸出的 JSON 雖然不在資料庫裡，但欄位之間有明確的鍵與關聯，等同下面這個邏輯模型：

```mermaid
erDiagram
    DATA_SOURCES ||--o{ FACILITIES : "source_key"
    DATA_SOURCES ||--|| SYNC_STATUS : "key"
    SYNC_RUNS ||--o{ SYNC_STATUS : "每次執行涵蓋多個來源"
    NOTICE_SOURCES ||--o{ SCHEDULE_ITEMS : "source_key"
    FACILITIES ||--o{ SCHEDULE_ITEMS : "station_key（車站）"
    FACILITIES |o--o{ SCHEDULE_ITEMS : "elevator_key（出口電梯，可為空）"
    SCHEDULE_ITEMS ||--|| STATUS_HISTORY : "id"
    FACILITIES ||--o{ REPORTS : "facility_key（存在 Supabase）"

    DATA_SOURCES {
        text key PK "例：taipei_aed"
        text name
        text publisher
        text dataset_url
        text resource_url
        text data_format "CSV / JSON / GeoJSON"
        text license
        text update_frequency
        boolean is_test_data
    }
    FACILITIES {
        text source_key PK,FK
        text source_record_id PK "來源內穩定 ID"
        text type "12 種"
        text name
        text address
        text district
        float lat "WGS84"
        float lng "WGS84"
        text opening_hours
        text managing_unit
        text phone
        json accessibility "三態 true/false/null"
        json extra
        text status "5 種，ETL 一律 unknown"
        text status_note
    }
    SYNC_STATUS {
        text key PK,FK
        text status "success / failed"
        timestamptz last_success_at
        timestamptz last_attempt_at
        int rows_read
        int rows_valid
        int duplicates_merged
        int inserted
        int updated
        int removed
        json issues "前 200 筆資料問題"
        text error "公開摘要"
    }
    SYNC_RUNS {
        timestamptz started_at PK
        timestamptz finished_at
        text command
        boolean ok
    }
    NOTICE_SOURCES {
        text key PK "捷運保養排程、官網施工公告"
        text name
        text dataset_url
        text update_frequency
    }
    SCHEDULE_ITEMS {
        text id PK "含日期、時段、週期的雜湊"
        text source_key FK
        date date "臺北日期"
        text slot "day / night"
        text cycle "月檢、年檢"
        text line
        text station_code
        text station_key FK "taipei_mrt_accessibility:BR04"
        text elevator_key FK "taipei_mrt_exit_accessible:…，可為空"
        text location
        text elevator_no
        text match_basis "對應依據"
        text status "maintenance"
    }
    STATUS_HISTORY {
        text id PK,FK
        timestamptz first_seen_at
        text state "scheduled / removed"
        timestamptz removed_at
        json changes "內容變更的舊值"
    }
```

| 邏輯實體 | 實際位置 |
| --- | --- |
| `DATA_SOURCES` | `facilities.json` 的 `sources` |
| `FACILITIES` | `facilities.json` 的 `facilities`（34,849 筆，12 類） |
| `SYNC_STATUS`、`SYNC_RUNS` | `status.json` 的 `sources`、`runs`（最近 72 次） |
| `NOTICE_SOURCES`、`SCHEDULE_ITEMS` | `notices.json` 的 `sources`、`schedule.items`（648 筆） |
| `STATUS_HISTORY` | `status_history.json` 的 `items` |
| `REPORTS` | Supabase `public.reports` |

### 2.1 鍵的設計

- **設施主鍵 `(source_key, source_record_id)`**：`source_record_id` 由 ETL 用來源欄位算 SHA-1 取前 16 碼（`common.py` 的 `stable_id`；各來源用的欄位不同，例如飲水機用名稱、地址、設置地點與座標到小數 5 位，捷運車站直接用車站代碼）。同一筆設施每次同步都得到同一個 ID，git diff 可以看出哪幾筆新增、移除、修改。
- **網頁內的數字 id**：載入後依陣列位置編號，只給當次頁面的地圖、AI 工具、清單互相對照用，不存進任何地方。
- **保養排程對設施**：ETL 用車站代碼與出口編號比對（例：`EX04`＝出口 4；排程沒寫出口編號時，只在車站標示為單一出口才對到電梯），對應依據寫在 `match_basis`。對不到個別電梯的只掛在車站（`elevator_key` 為空）。
- **歷史表**：排程從官方檔消失但日期還沒到，記為 `removed`（取消或改期）；同一筆內容改了，舊值寫進 `changes`。

### 2.2 為什麼參考資料不放資料庫

- 資料只在同步時改，每小時一次，網站其他時間都是唯讀。
- 放成靜態檔，網站不需要伺服器就能查詢，GitHub Pages 免費、不會睡眠，demo 時不怕冷啟動。
- 每次資料異動都是一筆 git commit，原規格要的「資料來源追蹤及更新紀錄」直接由 git 歷史提供，可以逐筆比對。
- 距離用球面公式在瀏覽器計算，與 PostGIS 橢球距離相差不到 0.5%，對「附近幾百公尺」足夠。

代價：沒有 PostGIS 空間索引，34,849 筆每次查詢都掃一遍（瀏覽器內約數十毫秒）；`facilities.json` 約 12.8 MB，第一次載入較慢。

---

## 3. 與原規格資料表的對照

原規格（第六節）建議 16 張表。對照如下：

| 原規格資料表 | 現在 | 說明 |
| --- | --- | --- |
| `facilities` | 靜態 `facilities.json` | 主鍵改為 `(source_key, source_record_id)` |
| `facility_types` | 程式常數 | `backend/app/models.py`、`frontend/lib/data.ts` 的 `TYPE_LABELS` |
| `facility_accessibility` | `facilities.accessibility`（JSON 三態） | 沒有拆表 |
| `facility_status` | `notices.json`＋網頁依日期計算 | |
| `facility_status_history` | `status_history.json` | 只有官方排程的歷史 |
| `data_sources` | `facilities.json`、`notices.json` 的 `sources` | |
| `data_sync_logs` | `status.json` 的 `sources`、`runs` | 只留最近 72 次 |
| `user_preferences` | 瀏覽器 `localStorage`（`accesscity.mode.v1`） | 沒有使用者帳號，存在使用者自己的瀏覽器 |
| `citizen_reports` | Supabase `reports` | |
| `report_images` | Supabase Storage `report-photos`＋`reports.photo_path` | 每則最多 1 張，沒有獨立的表 |
| `report_reviews` | `reports.status`、`reviewed_at`、`reviewed_by`、`review_note` | 只留最後一次審核，沒有審核歷程 |
| `ai_conversations`、`ai_messages` | 無 | 對話只存在瀏覽器記憶體，中繼站不保存 |
| `ai_tool_calls` | 無；`ai_usage` 記每次 Groq 呼叫的結果與 token | 不記內容 |
| `recommendation_logs` | 無 | |
| `admin_users` | Supabase `admins`（外鍵到 `auth.users`） | 密碼由 Supabase Auth 管理 |

> 12/19 的第一版 MVP（commit `b561734`）有用 PostgreSQL＋PostGIS 建 `data_sources`、`facilities`（geography POINT 欄位）、`facility_status_history`、`data_sync_logs` 四張表與 Alembic migration，12/20 改成靜態網站時拿掉。程式碼仍在 git 歷史可查。
