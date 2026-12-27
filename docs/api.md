# API 文件

> 整理日期：2026-12-27，依 `main`（2190766）的程式碼整理。程式碼與本文件不一致時，以程式碼為準。

AccessCity 的資料讀取與寫入分成兩條路：

| 路 | 給誰用 | 位置 | 說明 |
| --- | --- | --- | --- |
| 靜態資料檔（唯讀） | 網站前端 | GitHub Pages `/AccessCity/data/*.json` | ETL 每小時產生，前端下載後在瀏覽器計算距離、篩選、排序 |
| 中繼站 API（RESTful） | 網站前端、管理員後台 | Vercel Function（`ai-proxy/api/*.js`） | 需要金鑰或要寫入的功能：AI、市民回報、後台、路線、施工 |

```text
瀏覽器（GitHub Pages 靜態網站）
  ├─ GET  /AccessCity/data/facilities.json ……… 設施與資料來源
  ├─ GET  /AccessCity/data/notices.json ………… 捷運電梯官方保養排程
  ├─ GET  /AccessCity/data/status_history.json … 官方公告歷史
  ├─ GET  /AccessCity/data/status.json ………… 同步結果與最近 72 次執行
  │
  └─ https://<vercel 專案>.vercel.app
       ├─ POST /api/chat ………… AI 出行助理（Groq 工具呼叫）
       ├─ GET|POST /api/reports … 市民回報 ──► Supabase（reports、report-photos）
       ├─ GET|POST /api/admin …… 管理員後台 ─► Supabase Auth、admins、reports、ai_usage
       ├─ POST /api/route ……… 輪椅路線 ───► OpenRouteService
       ├─ POST /api/walk ………… 實際步行時間 ► OpenRouteService
       ├─ GET  /api/construction 今日施工 ──► 臺北市政府今日施工 JSON
       └─ POST /api/ask ………… 舊版問答（網頁已不再呼叫）
```

---

## 1. 共通規則

### 1.1 來源限制與 CORS

- 所有端點只接受 `ALLOWED_ORIGIN`（預設 `https://bika0317.github.io`）的瀏覽器呼叫。
  - POST：`Origin` 標頭不是這個網站就回 `403 {"error":"forbidden"}`（`_lib.js` 的 `readBody`）。
  - 回應一律帶 `Access-Control-Allow-Origin: <ALLOWED_ORIGIN>`，其他網站的瀏覽器讀不到回應。
- 預檢請求 `OPTIONS` 回 `204`，允許方法 `GET, POST, OPTIONS`，允許標頭 `Content-Type, Authorization`。
- 非瀏覽器仍可偽造 `Origin`，所以 Groq 與 OpenRouteService 另外在服務端設用量上限，市民回報另有頻率限制。

### 1.2 格式

- 請求與回應都是 JSON（`Content-Type: application/json; charset=utf-8`）。
- 錯誤一律是 `{"error": "<代碼>", ...}`，代碼見各端點。
- 後台端點回應都帶 `Cache-Control: no-store`。

### 1.3 環境變數（只存在 Vercel，不進 GitHub）

| 變數 | 必填 | 用途 |
| --- | --- | --- |
| `GROQ_API_KEY`（或 `groq`） | AI 功能 | Groq 金鑰 |
| `GROQ_MODEL` | 否 | 預設 `openai/gpt-oss-20b` |
| `ALLOWED_ORIGIN` | 否 | 預設 `https://bika0317.github.io` |
| `ORS_API_KEY` | 路線、步行時間 | OpenRouteService 金鑰 |
| `SUPABASE_URL` | 回報、後台 | Supabase 專案網址 |
| `SUPABASE_SECRET_KEY`（或 `SUPABASE_SERVICE_ROLE_KEY`） | 回報、後台 | 伺服器端金鑰，不受 RLS 限制 |
| `REPORT_SALT` | 建議 | 雜湊 IP 用的祕密鹽 |
| `REPORT_AI_DAILY_LIMIT` | 否 | 回報每天最多用幾次 AI，預設 40 |

### 1.4 共用錯誤代碼

| HTTP | `error` | 意思 |
| --- | --- | --- |
| 400 | `bad request`／`invalid`（附 `field`） | 參數格式不對 |
| 401 | `unauthorized`／`login_failed` | 沒登入、token 無效、帳密錯 |
| 403 | `forbidden` | 不是本站網頁來的呼叫 |
| 403 | `not_admin` | 帳號不在管理員名單 |
| 404 | `unknown_action`／`not_found`／`no route` | 動作不存在、找不到資料、找不到路 |
| 413 | `photo_too_large` | 照片超過 1.5 MB |
| 429 | `rate_limited`（附 `reason`、`retryAfter`） | 超過頻率限制 |
| 502 | `upstream`／`storage` | Groq、OpenRouteService、市府或 Supabase 出錯 |
| 503 | `busy`（附 `retry_after`） | Groq 限流或當天額度用完 |
| 503 | `not configured`／`not_configured` | 中繼站沒設定該服務的環境變數 |

---

## 2. AI 出行助理 `POST /api/chat`

程式：`ai-proxy/api/chat.js`（中繼站）、`frontend/lib/assistant.ts`（工具執行）。

### 2.1 運作方式（LLM Tool Calling）

中繼站不保存對話，每次由網頁送完整的對話。工具在**瀏覽器**用本站資料執行，模型只決定要查什麼、怎麼說。

```text
網頁 ──{messages, context}──► /api/chat ──► Groq（附系統提示＋4 個工具）
  ▲                                           │
  │   ◄── {type:"tool", call:{...}} ──────────┘  模型選一個工具
  │   網頁用本站資料執行工具，把結果當 role:"tool" 加進 messages 再送
  │   ◄── {type:"answer", reply, picks, need_location}  模型呼叫 answer
```

- 每個問題最多查 2 次工具（`MAX_TOOL_ROUNDS = 2`），第 3 次強制呼叫 `answer`。
- `picks` 只留「這一輪工具結果裡出現過的設施編號」，模型不能推薦沒查到的地點（中繼站與網頁各檢查一次）。
- 回覆語言由程式判斷使用者的文字（繁中、英、日、韓）後明確告訴模型。

### 2.2 請求

```json
{
  "messages": [
    { "role": "user", "content": "市政府站附近的無障礙廁所" },
    { "role": "assistant", "content": null, "tool_calls": [
      { "id": "call_0", "type": "function",
        "function": { "name": "search_nearby", "arguments": "{\"types\":[\"accessible_toilet\"],\"place\":\"市政府\"}" } } ] },
    { "role": "tool", "tool_call_id": "call_0", "content": "{\"items\":[{\"id\":123,...}]}" }
  ],
  "context": { "mode": "wheelchair", "location_known": true, "location_label": "市政府站" },
  "final": false
}
```

| 欄位 | 型別 | 限制 |
| --- | --- | --- |
| `messages` | 陣列 | 1～30 則，第一則必須是 `user`，最後一則必須是 `user` 或 `tool`；總長 ≤ 20,000 字元 |
| `messages[].role=user` | `content` 字串 | 1～300 字 |
| `messages[].role=assistant` | `content`、`tool_calls` | 每則最多 1 個工具呼叫；`id` 符合 `^[A-Za-z0-9_-]{1,64}$`；`arguments` ≤ 600 字元；不可是 `answer` |
| `messages[].role=tool` | `tool_call_id`、`content` | 必須對應前面的工具呼叫；`content` ≤ 4,000 字元；每個呼叫都要有結果 |
| `context.mode` | 字串 | `general`、`wheelchair`、`visual`、`elderly`、`stroller`、`temporary`、`custom` |
| `context.location_known` | 布林 | 使用者有沒有提供位置（預設的臺北車站不算） |
| `context.location_label` | 字串 | ≤ 40 字 |
| `final` | 布林 | `true` 時強制回答 |

### 2.3 回應

查工具：

```json
{ "type": "tool", "call": { "id": "call_0", "name": "search_nearby",
  "arguments": { "types": ["accessible_toilet"], "place": "市政府", "mode": "wheelchair" } } }
```

回答：

```json
{ "type": "answer",
  "reply": "市政府站附近有 3 間無障礙廁所，狀態未知，請以現場為準。",
  "picks": [ { "id": 123, "reason": "距離最近，有無障礙廁座" } ],
  "need_location": false }
```

### 2.4 工具定義（送給模型的 schema）

| 工具 | 參數 | 在網頁做什麼 |
| --- | --- | --- |
| `search_nearby` | `types`（1～3 個設施類型代碼，必填）、`place`（捷運站名或臺北市行政區）、`radius_m`（300／500／1000／2000）、`mode`、`only_fit` | 依位置與個人化模式排序附近設施，附狀態與符合程度 |
| `facility_status` | `id`（整數） | 官方狀態、今天與之後的維修排程、資料品質、資料來源 |
| `find_alternatives` | `id`（整數） | 替代推薦（需求 35／狀態 30／距離 20／品質 15） |
| `answer` | `reply`（1～3 句）、`picks`（≤3，`{id, reason}`）、`need_location` | 回覆使用者 |

中繼站會清掉不合法的參數（類型、模式、半徑不在清單內的值丟掉，`place` 截到 30 字），網頁執行前再檢查一次。

### 2.5 錯誤與退路

| HTTP | `error` | 網頁的處理 |
| --- | --- | --- |
| 400 | `bad request` | 對話格式不對 |
| 403 | `forbidden` | — |
| 502 | `upstream` | 改用關鍵字判斷類型、從句子找捷運站或行政區，依本站排序列前 3 筆並標明是備案 |
| 503 | `busy`（`retry_after`） | 同上 |
| 503 | `not configured` | 同上 |

Groq 被限流（429）且要等 8 秒內時，中繼站等完重試一次；要等更久就回 503。模型不接受指定工具（400 且訊息含 `tool_choice`）時改成 `auto` 再試一次。

---

## 3. 市民回報 `/api/reports`

程式：`ai-proxy/api/reports.js`、`ai-proxy/api/_supabase.js`、`frontend/lib/reports.ts`。

### 3.1 `POST /api/reports` 送出回報

```json
{
  "facility": { "key": "taipei_aed:00572fa5aa135e7a", "name": "中飛科技股份有限公司", "type": "aed" },
  "issue_type": "broken",
  "description": "AED 箱子打不開，警示燈一直閃",
  "photo": "data:image/jpeg;base64,/9j/4AAQ...",
  "website": ""
}
```

| 欄位 | 限制 |
| --- | --- |
| `facility.key` | 必填，`source_key:source_record_id`，符合 `^[a-z0-9_]{2,40}:[A-Za-z0-9_/-]{1,64}$`。每小時同步後不變，所以不用網站內的數字 id |
| `facility.name` | 選填，≤ 120 字 |
| `facility.type` | 選填，必須是設施類型代碼，否則存 null |
| `issue_type` | 必填：`broken` 故障或無法使用、`blocked` 被占用或擋住、`dirty` 髒亂、`wrong_info` 資料有誤、`missing` 現場找不到、`safety` 安全疑慮、`other` 其他 |
| `description` | 必填，5～500 字，移除控制字元 |
| `photo` | 選填，只收 `data:image/jpeg;base64,...`，解碼後 ≤ 1.5 MB；伺服器移除 EXIF、GPS、XMP、縮圖與註解後才存 |
| `website` | 隱藏欄位，人不會填；有值就回假的成功、不存 |

成功 `201`：

```json
{ "ok": true, "report": { "id": "uuid", "created_at": "...", "issue_type": "broken",
  "category": "broken", "summary": "AED 箱無法開啟、警示燈閃爍", "severity": "high",
  "description": "AED 箱子打不開，警示燈一直閃", "has_photo": true, "photo_url": null,
  "status": "pending", "ai": "done" } }
```

處理順序：檢查格式 → 解照片 → 機器人欄位 → 頻率限制 → AI 摘要分類 → 上傳照片 → 寫入資料表（寫入失敗時刪掉剛上傳的照片）。

頻率限制（`429 rate_limited`）：

| `reason` | 條件 |
| --- | --- |
| `duplicate` | 同一 IP、同一設施 1 小時內已回報 1 則 |
| `too_many` | 同一 IP 10 分鐘 3 則，或 24 小時 10 則 |
| `site_busy` | 全站 24 小時已有 300 則 |

IP 不存原文，只存 `sha256(REPORT_SALT | IP)`。

AI 摘要分類：Groq 產生 `summary`（30 字內）、`category`（可修正使用者選的類型）、`severity`（low／medium／high）、`spam`、`personal_info`。每天最多 `REPORT_AI_DAILY_LIMIT` 次；超過或失敗時 `ai_status="fallback"`，沿用使用者選的類型照樣存。照片不送 AI。

其他錯誤：`400 invalid`（`field` 指出哪一欄）、`413 photo_too_large`、`502 storage`、`503 not_configured`。

### 3.2 `GET /api/reports?facility=<key>` 查設施最近的回報

- 回最近 20 筆，不含 `rejected` 與 AI 判斷為灌水（`ai_spam=true`）的。
- 回應帶 `Cache-Control: public, max-age=30`。

```json
{ "facility": "taipei_aed:00572fa5aa135e7a", "items": [ { "id": "...", "status": "pending", "...": "..." } ] }
```

公開欄位規則（`publicView`）：

| 情況 | 摘要 | 描述 | 照片 |
| --- | --- | --- | --- |
| AI 整理過、沒有個資 | 有 | 有（電話、Email 遮掉） | 審核通過後才給 1 小時有效連結 |
| AI 整理過、含個資 | 有 | 不給 | 同上 |
| AI 沒整理（fallback） | 不給 | 審核通過後才給 | 同上 |

---

## 4. 管理員後台 `/api/admin?action=…`

程式：`ai-proxy/api/admin.js`、`frontend/lib/admin.ts`、`frontend/components/AdminApp.tsx`。同一個檔案處理全部動作（Vercel 免費方案的函式數量有限）。

### 4.1 驗證流程

```text
POST action=login {email,password}
  └─► Supabase Auth 驗證帳密 ─► 查 public.admins
        ├─ 在名單上：回 access_token、refresh_token
        └─ 不在名單：立刻作廢剛拿到的 token，回 403 not_admin
之後每次：Authorization: Bearer <access_token>
  └─► 向 Supabase Auth 確認 token 有效 ─► 再查 admins（同一個 token 30 秒內不重查）
```

網頁沒有任何 Supabase 金鑰；密碼只經過中繼站轉給 Supabase Auth，不存、不記錄。

### 4.2 動作一覽

| 方法 | action | 需登入 | 請求 | 回應 |
| --- | --- | --- | --- | --- |
| POST | `login` | 否 | `{email, password}`（密碼 6～200 字） | `{access_token, refresh_token, expires_at, email}` |
| POST | `refresh` | 否 | `{refresh_token}` | 同上 |
| POST | `logout` | 是 | — | `{ok: true}`，同時作廢 token |
| GET | `me` | 是 | — | `{email}` |
| GET | `reports` | 是 | `status`（pending／approved／rejected／resolved，不給＝全部）、`offset`（0～10000） | `{items, total, offset, page_size: 30, counts: {pending, approved, rejected, resolved}}`；`items` 不含 `ip_hash`，照片附 10 分鐘連結 |
| POST | `review` | 是 | `{id: uuid, status, review_note}`（備註 ≤ 500 字） | `{ok: true, report}`；同時寫 `reviewed_at`、`reviewed_by`（審核者 Email） |
| GET | `ai` | 是 | `days`（1～30，預設 7） | `{days: [{day, total, ok, busy, failed, tokens, by_feature}], recent: 最近 50 筆, quota_per_day: 100, truncated}`，日期以臺北時間切 |

錯誤：`401 login_failed／unauthorized`、`403 not_admin`、`400 invalid`、`404 not_found／unknown_action`、`429 rate_limited`（Supabase Auth 限流）、`502 storage`、`503 not_configured`。

> 後台的「同步紀錄」分頁不經過中繼站，直接讀靜態檔 `status.json`（見第 7 節）。

---

## 5. 路線與步行時間

### 5.1 `POST /api/route` 輪椅路線

```json
{ "from": { "lat": 25.0408, "lng": 121.5677 }, "to": { "lat": 25.0423, "lng": 121.5650 } }
```

- 座標必須在臺灣本島範圍（緯度 21.8～25.4、經度 119.9～122.1），兩點直線距離 ≤ 10 公里。
- 先試 OpenRouteService 的 `wheelchair`，找不到路再改 `foot-walking`。
- 每種走法同時算「繞開起終點附近今日施工」與「不繞」，繞路多走超過原路線一半或 400 公尺（取大者）就不繞，改為提醒。
- 路線指引由簡體轉繁體。

回應：

```json
{ "geometry": { "type": "LineString", "coordinates": [[121.5677, 25.0408], "..."] },
  "distance_m": 420, "duration_s": 380,
  "steps": [ { "instruction": "向西前進", "distance_m": 120 } ],
  "wheelchair": true, "avoided": 2, "detour_m": 60, "skipped_detour_m": null }
```

錯誤：`400 bad request／too far`、`404 no route`、`502 upstream`、`503 not configured`。

### 5.2 `POST /api/walk` 實際步行時間

```json
{ "from": { "lat": 25.04, "lng": 121.56 }, "to": [ { "lat": 25.041, "lng": 121.561 } ] }
```

- `to` 1～25 個點，用 OpenRouteService matrix（foot-walking）。
- 回應 `{"items": [{"distance_m": 180, "duration_s": 150}, null]}`，`null` 代表找不到可走的路。
- 失敗時網頁改用「直線距離 × 1.3、時速 4 公里」估算並標「估」。

---

## 6. 今日施工 `GET /api/construction`

- 代抓臺北市今日施工（市府約每 10 分鐘更新），TWD97 TM2 座標換成 WGS84，拿掉包商人名與電話。
- 回應帶 `Cache-Control: public, s-maxage=600, stale-while-revalidate=300`（Vercel 快取 10 分鐘）。

```json
{ "type": "FeatureCollection", "fetched_at": "2026-12-27T08:00:00Z",
  "features": [ { "type": "Feature", "geometry": { "type": "MultiLineString", "coordinates": ["..."] },
    "properties": { "id": "...", "kind": "施工", "purpose": "...", "item": "...", "district": "大安區",
      "addr": "...", "start": "2026-12-11", "end": "2026-12-31", "hours": "...", "agency": "...", "blocks": "..." } } ] }
```

錯誤：`502 upstream`（市府檔案抓不到或格式壞掉）。

## 6.1 舊版問答 `POST /api/ask`（保留、網頁不再呼叫）

- `{message}` → `{types, reply}`：一句話轉成設施類型。
- `{message, candidates, mode}` → `{picks: [{id, reason}]}`：從網頁算好的 ≤10 筆候選挑 1～3 筆。
- 已由 `/api/chat` 取代，保留給舊版網頁相容。

---

## 7. 靜態資料檔（前端讀取的資料格式）

由 `backend/app/etl/`（GitHub Actions 每小時 `17 * * * *`）產生，放在 `frontend/public/data/`，部署後網址是 `https://bika0317.github.io/AccessCity/data/<檔名>`。

| 檔案 | 進 git | 內容 | 目前大小（2026-12-27） |
| --- | --- | --- | --- |
| `facilities.json` | 是（有變才 commit，git 歷史＝異動紀錄） | 11 個資料來源、34,849 筆設施 | 約 12.8 MB |
| `notices.json` | 是 | 捷運電梯保養排程 648 筆、官網施工公告有無 | 約 316 KB |
| `status_history.json` | 是 | 官方公告歷史（含取消、改期、內容變更） | 約 356 KB |
| `status.json` | 否（每次都變，跟著網站部署） | 各來源同步結果、最近 72 次執行 | — |

### 7.1 `facilities.json`

```json
{
  "sources": [
    { "key": "taipei_aed", "name": "臺北市AED自動體外心臟去顫器設置地點",
      "publisher": "臺北市政府衛生局（臺北市資料大平臺）",
      "dataset_url": "https://data.taipei/dataset/detail?id=...", "resource_url": "https://data.taipei/api/...",
      "data_format": "CSV", "license": "政府資料開放授權條款－第1版",
      "update_frequency": "不定期更新", "is_test_data": false }
  ],
  "facilities": [
    { "source_key": "taipei_public_toilet", "source_record_id": "0001b358cea8b3c7", "type": "accessible_toilet",
      "name": "聯合醫院士林門診部", "address": "臺北市士林區中正路439號", "district": "士林區",
      "lat": 25.092808, "lng": 121.51967, "managing_unit": "臺北市立聯合醫院士林門診部",
      "accessibility": { "accessible_toilet": true },
      "extra": { "accessible_seats": 1, "family_seats": 0, "seat_count": 2, "toilet_category": "醫院" },
      "status": "unknown", "status_note": "此資料集未提供即時設備狀態" }
  ]
}
```

- 設施的唯一識別是 `(source_key, source_record_id)`，重新同步不會變；網頁載入後另外依陣列位置給數字 `id`（只在當次頁面有效，回報不用它）。
- 設施依 `(source_key, source_record_id)` 排序、每筆一行，資料沒變時檔案逐字相同。
- 空值不寫出，網頁補回預設。`accessibility` 是三態：`true` 有、`false` 無、沒有這個鍵或 `null`＝資料未提供（不可當成符合）。目前出現的鍵：`accessible_toilet`、`elevator`、`accessible_ticket_gate`、`anti_slip_strips`、`audio_announcement`、`priority_seats_visually_impaired`、`tactile_paving`、`wheelchair_ramp_or_elevator_exit`、`stair_handrail`。
- `type`：`public_toilet`、`accessible_toilet`、`drinking_fountain`、`mrt_station`、`accessible_elevator`、`accessible_parking`、`family_toilet`、`accessible_ramp`、`park_entrance`、`market_accessible`、`aed`、`water_refill`。
- `status`：`normal`、`abnormal`、`maintenance`、`suspended`、`unknown`（目前來源都沒有即時狀態，ETL 一律寫 `unknown`；網頁再依 `notices.json` 算今天的狀態）。

### 7.2 `notices.json`

```json
{
  "sources": [ { "key": "taipei_mrt_elevator_maintenance", "name": "臺北捷運車站電梯維修預排時程表", "...": "..." },
               { "key": "metro_taipei_elevator_construction", "name": "臺北捷運電梯施工公告", "...": "..." } ],
  "construction": { "has_notice": false },
  "schedule": { "items": [
    { "id": "e47c392114de1d6f", "kind": "scheduled_maintenance", "source_key": "taipei_mrt_elevator_maintenance",
      "date": "2026-11-01", "slot": "night", "slot_label": "夜保", "cycle": "月檢", "line": "文湖線",
      "station_code": "BR04", "station_name": "萬芳醫院站", "location": "出口", "elevator_no": "3",
      "station_key": "taipei_mrt_accessibility:BR04",
      "elevator_key": "taipei_mrt_exit_accessible:ca73d0e07739ed51",
      "match_basis": "排程未寫出口編號，車站標示為單一出口", "status": "maintenance" } ] }
}
```

- `station_key`、`elevator_key` 是 `source_key:source_record_id`，對到 `facilities.json` 的設施（`elevator_key` 為 null 代表只對到車站）。
- 網頁規則：今天（臺北日期）日間保養且對到出口電梯 → 該設施顯示「維修中」並自動推薦替代；其餘維持「狀態未知」。

### 7.3 `status_history.json`

```json
{ "items": [ { "...notices.json 的欄位...": "",
  "first_seen_at": "2026-12-27T06:10:57Z", "state": "scheduled",
  "removed_at": "（state=removed 時）", "changes": [ { "changed_at": "...", "before": { } } ] } ] }
```

- `state`：`scheduled`（目前排程中）、`removed`（還沒到期就從官方排程消失＝取消或改期）。
- 同一筆內容改了，舊值記在 `changes`。

### 7.4 `status.json`

```json
{
  "generated_at": "2026-12-27T08:17:40Z",
  "sources": {
    "taipei_aed": { "status": "success", "last_success_at": "...", "last_attempt_at": "...",
      "rows_read": 2770, "rows_valid": 2769, "duplicates_merged": 1,
      "inserted": 0, "updated": 2769, "removed": 0,
      "detected_encoding": "utf-8-sig", "raw_file": "20261227T081700Z.csv",
      "issues": [ { "...": "前 200 筆資料問題" } ], "issues_count": 3, "error": null }
  },
  "runs": [ { "started_at": "...", "finished_at": "...", "command": "sync --all", "ok": true,
    "sources": [ { "key": "taipei_aed", "status": "success", "inserted": 0, "updated": 2769,
      "removed": 0, "rows_valid": 2769, "error": null } ] } ]
}
```

- 上例數字為示意；欄位依 `backend/app/etl/pipeline.py` 的 `run_sync`、`record_run`。
- `error` 只留公開摘要，完整內容在 Actions 執行日誌。
- 部署時先取回線上上一版，同步失敗時才保得住「上次成功時間」。

---

## 8. 瀏覽器內的查詢函式（對應原規格的設施 API）

原規格的 `/api/facilities/*` 改成在瀏覽器執行，函式在 `frontend/lib/`：

| 原規格端點 | 現在的對應 | 位置 |
| --- | --- | --- |
| `GET /api/facilities` | `buildIndex` 建索引、`geojson` 依類型輸出地圖點位 | `lib/data.ts` |
| `GET /api/facilities/nearby` | `nearby`（球面距離、半徑、類型、模式排序） | `lib/data.ts`、`lib/modes.ts` |
| `GET /api/facilities/{id}` | `detail` | `lib/data.ts` |
| `GET /api/facilities/{id}/status` | `applyNotices`（官方排程 → 今天狀態） | `lib/notices.ts` |
| `GET /api/facilities/{id}/history` | 讀 `status_history.json` | `lib/api.ts`、`lib/dashboard.ts` |
| `GET /api/facilities/{id}/alternatives` | `recommendAlternatives` | `lib/alternatives.ts` |
| `GET /api/facilities/{id}/reports` | `GET /api/reports?facility=` | 中繼站 |
| `GET /api/sources`、`/api/sources/{id}` | `facilities.json` 的 `sources` | 靜態檔 |
| `GET /api/analytics/overview` | `overview`、`buildDashboard` | `lib/data.ts`、`lib/dashboard.ts` |
| `POST /api/ai/chat` | `POST /api/chat` | 中繼站 |
| `POST /api/reports` | `POST /api/reports` | 中繼站 |
| `GET /api/admin/reports`、`PATCH /api/admin/reports/{id}` | `GET /api/admin?action=reports`、`POST /api/admin?action=review` | 中繼站 |
| `GET /api/admin/sync/logs` | 讀 `status.json` 的 `runs` | 靜態檔 |
| `POST /api/admin/sync` | GitHub Actions「同步資料並部署網站」的 Run workflow（`workflow_dispatch`） | GitHub |

沒有對應的原規格端點見 `docs/plan_vs_actual.md`。

---

## 9. 測試

| 範圍 | 指令 | 2026-12-27 結果 |
| --- | --- | --- |
| 中繼站（假的 Groq、Supabase、OpenRouteService） | `cd ai-proxy && npm test` | 50 項通過 |
| 前端邏輯（查詢、模式、替代、品質、公告、助理、後台） | `cd frontend && npm test` | 147 項通過 |
| ETL | `cd backend && python -m pytest -q` | CI 通過（12/27 管理員後台那次紀錄為 58 項） |
| 畫面 | `cd frontend && npx playwright test` | CI 的 e2e-layout job：28 項通過 |
