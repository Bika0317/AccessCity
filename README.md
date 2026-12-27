# AccessCity 城市無礙通

查詢臺北市附近的公共設施與無障礙設施。資料來自政府開放資料，每筆都附資料來源與同步時間。

整個網站是**純靜態網頁**，部署在 GitHub Pages：不需要資料庫、後端伺服器或 Docker。GitHub Actions 每小時從臺北市資料大平臺同步一次。

> 目前進度：**MVP**（2026-12-20）。資料同步、清洗、地圖與附近設施查詢已完成並有自動化測試；2026-12-27 加上市民回報與管理員後台（`/admin`）。詳見文末「進度對照 P0」。

## 架構

```text
            GitHub Actions（每小時）
data.taipei CSV ──► Python ETL（解碼／正規化／座標轉換／去重／安全檢查）
                         │
                         ▼
     frontend/public/data/facilities.json（設施，有變動才 commit，git 歷史即異動紀錄）
     frontend/public/data/notices.json   （捷運電梯官方保養排程，對應到設施）
     frontend/public/data/status_history.json（官方公告歷史，含取消、過期）
     frontend/public/data/status.json    （同步時間與結果，跟著網站部署）
                         │
                         ▼
     Next.js 靜態網站 + MapLibre（瀏覽器內計算距離、篩選）──► GitHub Pages
```

| 層 | 技術 |
| --- | --- |
| 前端 | Next.js 16（static export）、React 19、TypeScript、Tailwind CSS 4、MapLibre GL 6 |
| 資料處理 | Python 3.11+、httpx、pyproj（TWD97 → WGS84） |
| 部署 / 排程 | GitHub Pages、GitHub Actions（cron 每小時） |
| 測試 | pytest（29 項）、Node 內建測試（距離與篩選）、Playwright（畫面） |

> 為什麼不在瀏覽器直接呼叫 data.taipei？對方的 API 不允許其他網域跨站讀取（CORS），所以由 GitHub Actions 代抓。來源本身是「不定期更新」，每小時同步已足夠即時。

## 部署到 GitHub Pages

1. 把專案推到 GitHub 的 **公開** repo（免費方案的私人 repo 不能用 Pages）。
2. repo 的 **Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**。
3. 到 **Actions → 同步資料並部署網站 → Run workflow** 手動跑第一次。之後每次推送到 `main` 與每小時都會自動執行。
4. 網址：`https://<帳號>.github.io/<repo 名稱>/`

同步失敗時（例如 data.taipei 暫時連不上），網站保留上一版資料照常部署，錯誤會顯示在 Actions 的警告與 `status.json`。

> GitHub 會在公開 repo **60 天沒有任何 commit** 後暫停排程，屆時到 Actions 頁面按一下啟用即可。

## AI 出行助理（Groq 工具呼叫）

首頁問「今天想要找什麼設施？」，或在結果頁的「AI 出行助理」繼續問。可以多輪對話，例如「市政府站附近的無障礙廁所」→「第一個現在能用嗎？」→「不能用的話有別的嗎？」。

```text
瀏覽器 ──對話──► ai-proxy /api/chat ──► Groq（openai/gpt-oss-20b，工具呼叫）
   ▲                                      │ 選一個工具
   └──── 工具在瀏覽器裡用本站資料執行 ◄────┘
         search_nearby      附近設施（依個人化模式排序，附狀態與符合程度）
         facility_status    設施的官方狀態、維修排程、資料品質、來源
         find_alternatives  設施不能用時的替代推薦
```

- **模型不會產生地點**：推薦只能是這一輪工具查到的設施編號，中繼站和網頁各檢查一次；地址、狀態、距離、無障礙判定都由網站顯示。
- **回答附資料來源**：由網站依推薦設施的來源附上資料集名稱、發布單位、連結與本站同步時間（查了狀態時也附官方公告來源），不靠模型。
- **地圖連動**：推薦以 1、2、3 編號標在地圖上（不受類型篩選與聚合影響），地圖自動調整到看得到全部；清單改成 AI 這次查的類型、半徑與地點。
- **缺位置時追問**：使用者沒定位、也沒說地點時，助理會請他按「使用我的位置」或說捷運站／行政區；按下定位後自動用原本的問題再問一次。地點只認得臺北捷運站名（含「北車」「101」「西門町」等）與臺北市行政區，用本站資料的座標，不需要地理編碼服務。
- **模式**：使用者說「我坐輪椅」「推嬰兒車」時，模型可以用該模式查詢；畫面會提示並提供「改用這個模式」，不會自己改掉使用者選的模式。
- **Groq 免費方案的限制**：每分鐘 10 次、每天 100 次、每分鐘 8K token（2026-12 查 Groq 文件）。一個問題通常用 2 次（查一次＋回答），最多 3 次；同一問題 10 分鐘內不重問。
- **失敗時的退路**：限流、當天額度用完、中繼站沒設定或連不上時，改用關鍵字判斷類型、從句子找捷運站或行政區，再依本站排序列出前 3 筆，並說明是備案。AI 查到一半才失敗時，直接用已查到的結果。
- 找 AED 時回覆會先提醒撥打 119。

程式：`ai-proxy/api/chat.js`（中繼站）、`frontend/lib/assistant.ts`（工具、對話、備案）、`frontend/components/AssistantPanel.tsx`（畫面）。舊的 `/api/ask` 保留但網頁已不再呼叫。

GitHub Pages 是靜態網站，不能藏金鑰，所以 Groq 金鑰放在另一個小服務 `ai-proxy/`（Vercel Function）：

1. 到 console.groq.com 建立 API 金鑰，並設定用量上限。
2. 在 Vercel 匯入這個 repo，Root Directory 設為 `ai-proxy`，環境變數加上 `GROQ_API_KEY`（選填 `GROQ_MODEL`、`ALLOWED_ORIGIN`）。
3. 部署完成後，到 GitHub repo 的 Settings → Secrets and variables → Actions → Variables，新增 `AI_ENDPOINT`，值為 `https://<你的專案>.vercel.app/api/ask`（網頁會自動換成 `/api/chat`、`/api/route` 等）。
4. 重新執行「同步資料並部署網站」workflow。

中繼站另外提供：

- **輪椅路線** `/api/route`：使用 OpenRouteService 的 wheelchair 路線（避開階梯），需要在 Vercel 設定 `ORS_API_KEY`（openrouteservice.org 可免費申請）。只規劃 10 公里以內的路線；超過 1.5 公里時，另外提供 Google 地圖大眾運輸導航連結。

**今日施工** `/api/construction`：代抓[臺北市今日施工](https://data.gov.tw/dataset/145619)（市府約每 10 分鐘更新，中繼站快取 10 分鐘），把 TWD97 座標轉成經緯度，並拿掉包商的人名與電話。施工範圍在地圖上以橘色顯示；設施頁會列出 150 公尺內的施工；路線經過施工路段時會提醒。

清單上的步行時間：`/api/walk` 會用 OpenRouteService 依實際步行道路，算出最近 25 筆的距離與時間。路線服務未設定或失敗時，才改用直線距離 ×1.3、時速 4 公里估算，並在數字旁標「估」。

中繼站只接受 `ALLOWED_ORIGIN`（預設 `https://bika0317.github.io`）來的瀏覽器呼叫，每句最多 300 字。

## 市民回報（Supabase＋AI 摘要分類）

設施資訊卡的「市民回報」可以送出問題（類型、現場狀況描述、選填照片），也會列出這個設施最近的回報與審核狀態。

```text
瀏覽器 ──POST /api/reports──► ai-proxy（檢查、限頻、AI 整理）──► Supabase reports 資料表
   │   （照片先在瀏覽器縮小、重新壓成 JPEG）        │                    report-photos 私人空間
   └──GET /api/reports?facility=…◄───────────────┘（只回可公開的欄位）
```

- **金鑰不進網頁**：Supabase 的資料表與照片空間開啟 RLS 而且沒有任何 policy，網頁完全不能直接讀寫；只有 Vercel 中繼站用 secret key 存取。
- **設施代碼**：`source_key:source_record_id`（例如 `taipei_aed:00572fa5aa135e7a`），每小時同步後不會變。
- **AI 摘要分類**：Groq 讀描述，產生 30 字內摘要、分類（可修正使用者選的類型）、嚴重程度（輕微／中等／嚴重），並標記灌水或含個資。回報內容只當資料，不當指示。Groq 每天 100 次要和出行助理共用，所以回報每天最多用 40 次（`REPORT_AI_DAILY_LIMIT`）；超過或失敗時沿用使用者選的類型，照樣存起來。照片不送 AI。
- **防濫用**：只收本站網頁來的呼叫；描述 5～500 字；照片 1.5 MB 內、只收 JPEG，伺服器再移除 EXIF（含 GPS 拍攝位置）；同一 IP 10 分鐘 3 則、24 小時 10 則、同一設施 1 小時 1 則；全站 24 小時 300 則；隱藏欄位擋簡單的機器人。IP 不存原文，只存加鹽雜湊。
- **公開的內容**：被駁回或 AI 判斷為灌水的不顯示。AI 整理過且沒有個資的，顯示摘要與描述（電話、Email 會遮掉）；含個資的只顯示摘要；AI 沒整理的，審核通過前只顯示類型。照片審核通過後才產生 1 小時有效的連結。
- **審核**：每筆預設「待審核」，`status`（pending／approved／rejected／resolved）、`reviewed_at`、`reviewed_by`、`review_note` 由管理員後台填寫（見下一節）。

設定（一次就好）：

1. 到 supabase.com 建立免費專案（區域選 Northeast Asia (Tokyo) 或 Southeast Asia (Singapore)）。
2. 專案的 **SQL Editor** → 貼上 `supabase/schema.sql` 全部內容 → Run。會建立 `reports` 資料表與 `report-photos` 私人照片空間。
3. **Project Settings → API Keys** 複製 secret key（`sb_secret_` 開頭；舊專案可用 service_role key），**Project Settings → Data API** 複製 Project URL。
4. Vercel 的 ai-proxy 專案 → Settings → Environment Variables 新增 `SUPABASE_URL`、`SUPABASE_SECRET_KEY`、`REPORT_SALT`（任意一串長亂碼，用來雜湊 IP），然後 Redeploy。
5. 網頁不需要另外設定：沿用 `AI_ENDPOINT`，自動改呼叫 `/api/reports`。中繼站還沒設定 Supabase 時，回報會顯示「回報功能還沒啟用」。

程式：`ai-proxy/api/reports.js`、`ai-proxy/api/_supabase.js`（中繼站）、`frontend/lib/reports.ts`（壓縮照片、送出、查詢）、`frontend/components/ReportSection.tsx`（畫面）、`supabase/schema.sql`（資料表）。

## 管理員後台（`/admin`）

網址：`https://bika0317.github.io/AccessCity/admin`（不列在網站上，也不給搜尋引擎收錄）。三個分頁：

- **回報審核**：依狀態篩選（預設「待審核」），看描述原文、AI 摘要與分類、嚴重程度、灌水或個資標記、照片（10 分鐘有效的私人連結），改成已確認／未通過／已處理並寫備註。存檔時記下審核時間與審核者 Email。前台顯示規則照舊：未通過的不顯示，照片審核通過後才公開。
- **同步紀錄**：各資料來源最近一次同步的結果、最近成功時間、錯誤摘要（超過 6 小時沒成功會標示），以及最近 72 次排程執行。資料來自 `status.json`（同步程式每次執行都會加一筆 `runs`）。
- **AI 使用紀錄**：今天用了幾次（對照 Groq 免費方案每天 100 次）、最近 7 天每天各功能（出行助理、回報摘要、舊版問答）的次數、成功、限流、失敗與 token，以及最近 50 次呼叫。中繼站每次呼叫 Groq 都在 Supabase 的 `ai_usage` 記一筆，只記功能、結果、token 與耗時，不記使用者問的內容。

```text
瀏覽器 /admin ──Email＋密碼──► ai-proxy /api/admin?action=login ──► Supabase Auth 驗證
      │                              │ 再查 public.admins：不在名單上就作廢 token、拒絕登入
      │◄──────── access token（存在 sessionStorage，關分頁就登出）
      └──Authorization: Bearer <token>──► /api/admin?action=reports｜review｜ai
                                        每次都向 Supabase 確認 token 有效且仍是管理員，才用 secret key 讀寫
```

- **網頁沒有任何金鑰**：密碼只經過中繼站轉給 Supabase Auth，中繼站不存也不記錄。資料表照舊 RLS 全關，只有中繼站讀寫。
- **管理員名單**：`public.admins` 資料表。帳號在 Supabase 建立、密碼自己設；只有加進名單的帳號能登入。從名單移除後，下一次呼叫（最多 30 秒快取）就失效。
- **token**：Supabase 預設 1 小時，快過期時網頁用 refresh token 自動換新；換不到就要求重新登入。登出會作廢 token。

設定（一次就好）：

1. Supabase 的 **SQL Editor** → 貼上最新的 `supabase/schema.sql` 全部內容 → Run（可以重複執行，會新增 `admins`、`ai_usage` 兩張表）。
2. **Authentication → Users → Add user → Create new user**：填管理員的 Email 與密碼，勾選 Auto Confirm User。
3. **SQL Editor** 執行（換成剛才的 Email）：
   ```sql
   insert into public.admins (user_id, email)
   select id, email from auth.users where email = '你的 Email'
   on conflict (user_id) do nothing;
   ```
4. 建議：**Authentication → Sign In / Providers** 關掉「Allow new users to sign up」，避免有人自己註冊帳號（就算註冊了也不在名單上，登不進後台）。
5. Vercel 不用新增環境變數（沿用 `SUPABASE_URL`、`SUPABASE_SECRET_KEY`），推到 main 後會自動重新部署。

程式：`ai-proxy/api/admin.js`（登入、驗證、審核、AI 統計）、`ai-proxy/api/_supabase.js`（Supabase Auth 與資料表）、`ai-proxy/api/_lib.js`（AI 使用紀錄）、`frontend/lib/admin.ts`、`frontend/components/AdminApp.tsx`、`frontend/app/admin/page.tsx`、`backend/app/etl/pipeline.py` 的 `record_run`。

## 個人化無障礙模式

首頁與結果頁都能選模式，選擇記在瀏覽器（localStorage）。每個模式是一組「需求」，每項需求依設施原始欄位判定「有／無／資料不足」：

| 模式 | 判斷的需求 | 預設顯示 | 其他 |
| --- | --- | --- | --- |
| 一般市民 | 不判斷，依距離 | 坡道以外全部 | |
| 輪椅使用者 | 免走樓梯、無障礙廁所、輪椅搭捷運、身障停車格 | 無障礙廁所、電梯、捷運、停車場、市場、公園出入口 | |
| 視障者 | 導盲磚、語音廣播（只有捷運站有資料） | 捷運、無障礙廁所、公廁、飲水機、AED | 字體放大 |
| 高齡者 | 免走樓梯；無障礙廁所是「加分項」（有就特別標出、排前面，一般公廁不標不符合） | 廁所、電梯、捷運、飲水機、公園、AED | 字體放大、建議半徑 500 公尺 |
| 推嬰兒車 | 免走樓梯、親子設施（尿布臺、兒童座椅、親子廁座） | 親子廁所、電梯、捷運、無障礙廁所、市場、公園 | |
| 暫時行動不便 | 免走樓梯、無障礙廁所 | 電梯、捷運、無障礙廁所、停車場、公園 | 建議半徑 500 公尺 |
| 自訂需求 | 自己勾 | 依勾選的需求 | |

- 清單排序：符合 → 資料不足／不適用 → 不符合 → 已知無法使用（異常、維修、暫停）；每一級裡有加分項的在前，再依距離；在截斷 100 筆之前排序。
- 原始資料沒有的欄位一律「資料不足」，不當成符合。公園出入口的坡度、人行道寬度官方未註明單位，只顯示原值、不判定。
- 資訊卡列出每項需求的判定與依據（例如「電梯／坡道出口：出口1、出口2」）。
- 有 Groq 中繼站時，推薦會帶上模式與每筆的判定；模型仍只能從本站算好的 10 筆挑，推薦旁也顯示網站自己的判定。
- 判定邏輯在 `frontend/lib/modes.ts`，測試在 `frontend/lib/modes.test.ts`。

## 本機開發

```bash
# 1. 同步資料（寫到 frontend/public/data/）
cd backend
python -m venv .venv
.venv\Scripts\activate                 # macOS／Linux：source .venv/bin/activate
pip install -r requirements-dev.txt
python -m app.etl sync --all

# 2. 啟動網站：http://localhost:3000
cd ../frontend
npm ci
npm run dev
```

## 資料同步指令

```bash
python -m app.etl sync --all                                         # 同步所有來源
python -m app.etl sync --source taipei_drinking_fountain --file x.csv   # 用已下載的檔案
python -m app.etl sync --source taipei_mrt_accessibility   # 車站座標自動取自捷運出入口座標
python -m app.etl sync --source ... --force   # 確認資料無誤時，略過「筆數驟降／大量移除」保護
python -m app.etl notices                     # 只同步捷運電梯官方公告（sync --all 也會跑）
python -m app.etl load-fixtures               # 沒網路時載入標示清楚的測試資料
python -m app.etl purge-fixtures              # 刪除測試資料（commit 前記得執行）
```

同步的保護機制：

- 任何一步出錯，該來源**保留上一版資料**，錯誤寫進 `status.json`。
- 新資料筆數少於上次一半、或一次要移除超過一半，視為來源異常並中止。
- `facilities.json` 只有資料真的變了才會變，每次異動都是一筆 git commit，可以逐筆比對。
- 原始下載檔保存在 `data/raw/<來源>/`；內容沒變就不重複保存。

> 捷運無障礙設施資料**沒有座標欄位**，要另外提供車站座標檔（欄位 `station_code,lat,lng,source`）才能上地圖，詳見 `docs/data_sources.md`。

## 測試

```bash
cd backend && python -m pytest -q

cd ai-proxy && npm test          # 中繼站（假的 Groq、假的 Supabase）

cd frontend
npm run typecheck && npm test && npm run build
GROQ_API_KEY=gsk_... node scripts/ai-eval.ts 1-10   # 真的問 Groq 跑 AI 測試案例（會用掉免費額度）
npx playwright install chromium
npm run dev                      # 另開一個終端機執行
npm run test:e2e                 # 或 E2E_BASE_URL=https://<帳號>.github.io/<repo>/ 測正式網站
```

## 目錄

```text
AccessCity/
├── backend/                     # 只剩資料同步（ETL），沒有伺服器
│   ├── app/etl/                 # 同步流程（pipeline.py）與各來源轉換器（adapters/）
│   ├── app/models.py            # 設施類型、狀態列舉
│   └── tests/
├── frontend/                    # Next.js：app/、components/、lib/、e2e/
│   ├── lib/data.ts              # 瀏覽器內的查詢邏輯（距離、附近、統計）
│   └── public/data/             # 同步產出的資料檔
├── data/
│   ├── raw/                     # 同步時下載的原始檔（不進版控）
│   └── fixtures/                # 測試資料（虛構，名稱都含「測試」）
├── supabase/schema.sql          # 市民回報的資料表與照片空間（在 Supabase SQL Editor 執行）
├── docs/                        # 資料來源、審核紀錄等
└── .github/workflows/           # ci.yml（測試）、pages.yml（同步＋部署）
```

## 進度對照 P0

| P0 項目 | 狀態 |
| --- | --- |
| 真實 Open Data 串接 | 完成：11 個臺北市資料集、約 3.5 萬筆（清單見 docs/data_sources.md）；每小時自動同步 |
| 資料清理與統一格式 | 完成（編碼、臺／台、全形、行政區、座標反填、TWD97、去重、欄位改名偵測） |
| 資料儲存 | 靜態 JSON + git 版本紀錄（不需資料庫） |
| 設施查詢 | 完成：附近（距離排序）、類型篩選、詳細、地圖點位、來源、統計 |
| 互動式地圖 | 完成：聚合、類型顏色＋文字、選取標示、定位、拖曳後搜尋該區 |
| 設施資訊卡 | 完成（狀態、來源、無障礙三態「有／無／資料未提供」） |
| 個人化篩選 | 完成：7 種需求模式（一般、輪椅、視障、高齡、嬰兒車、暫時行動不便、自訂），見下方「個人化無障礙模式」 |
| 設施狀態與來源 | 完成：接上臺北捷運電梯預排保養時程與官網電梯施工公告；今天日間保養的出入口電梯顯示「維修中」並自動推薦替代設施，其餘維持「狀態未知」；保留公告歷史（見 docs/data_sources.md 第 4 節）。臨時故障沒有公開資料 |
| 替代設施推薦 | 完成：設施不能用時依需求、狀態、距離、資料品質推薦附近替代設施，資訊卡顯示資料可信度 |
| 首頁資料概況（Dashboard） | 完成：各類設施數量、狀態統計、目前官方標示不能用的設施、捷運電梯保養排程（今天、過去與未來 7 天、取消或改期）、各資料來源同步時間與失敗提醒 |
| 生成式 AI 出行問答 | 完成：Groq 工具呼叫查本站資料（附近設施、模式篩選、設施狀態、替代推薦），多輪對話、缺位置追問、回答附資料來源、推薦標在地圖上；AI 不能用時改用關鍵字備案。30 組 AI 測試案例 |
| 市民回報 | 完成：資訊卡可對設施回報問題（類型、描述、選填照片），存在 Supabase（照片在私人 Storage），AI 產生摘要、分類與嚴重程度；可查看該設施最近的回報。防濫用：頻率限制、大小限制、RLS 全關只由中繼站寫入、照片移除拍攝位置資料。審核欄位由管理員後台填寫 |
| 管理員後台 | 完成：`/admin` 登入（Supabase Auth＋管理員名單，網頁不放金鑰），審核回報（描述、AI 摘要、照片、改狀態、備註），看各來源同步結果與最近 72 次執行，看 AI 每日用量與最近呼叫 |
| 響應式網頁 | 完成（手機地圖在上、清單在下、篩選可收合） |
