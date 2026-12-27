# 測試紀錄（2026-12-20，改為 GitHub Pages 靜態架構後）

## 有實際執行並通過

| 項目 | 方式 | 結果 |
| --- | --- | --- |
| 資料同步與清洗 | `pytest`（Windows、Python 3.11） | 29 passed |
| 瀏覽器內查詢邏輯 | `node --test lib/data.test.ts`（距離、附近排序、篩選、統計、詳細） | 3 passed |
| 前端型別檢查與靜態建置 | `tsc --noEmit`、`next build`（`output: export`，basePath `/AccessCity`） | 通過 |
| 真實資料同步 | `python -m app.etl sync --all`：臺北市公共飲水機 | 144 筆，問題 0 筆 |
| 畫面測試 | Playwright，桌機＋手機，對 `/AccessCity/` 子路徑的靜態網站 | 6 passed |

## 已知限制

- 用 Python 的 `http.server` 在本機模擬 GitHub Pages 時，Windows 會把 `.mjs` 當成純文字回傳，而且 Playwright 兩個 worker 同時跑偶爾會卡在「資料載入中」；單一 worker 或改用 `next dev` 都穩定通過。
- 已修正：MapLibre 打包後自行推算的 worker 網址不存在，地圖會空白（原 Docker 版也有這個問題）。現在由 `setWorkerUrl` 指定正確網址。
- 部署流程已在 GitHub 上實際執行成功；正式網站 https://bika0317.github.io/AccessCity/ 地圖、點位、清單正常，主控台無錯誤。

## 測試涵蓋的資料邊界情況

Big5 與 UTF-8（含 BOM）解碼、經緯度填反、TWD97 座標（兩種欄位順序）、0,0 與非數字座標、超出臺灣／臺北範圍、完全重複列、同場所不同樓層、同名不同座標、缺名稱、欄位位移、欄位改名、怪異行政區、超長欄位、「有（2部）」「暫無」「本站無」等文字、轉乘站代碼順序、同步失敗保留舊資料與上次成功時間、筆數驟降、ID 大量變動、來源移除、多來源互不影響、資料沒變時輸出檔逐字相同、原始檔不重複保存。

## AI 出行助理（2026-12-27）

| 項目 | 方式 | 結果 |
| --- | --- | --- |
| 中繼站 `/api/chat` | `cd ai-proxy && npm test`（假的 Groq）：格式檢查、工具參數整理、推薦編號只留這一輪查到的、強制回答、限流 503、tool_choice 不支援時改 auto | 通過 |
| 工具、對話流程、備案 | `node --test lib/assistant.test.ts`（自編資料）：地點解析、缺位置、模式排序、狀態、替代、假模型的多輪對話、忙碌時備案 | 通過 |
| 30 組 AI 測試案例 | `lib/assistant.cases.ts`；CI 用真的設施資料跑「AI 不能用時」的備案（`lib/assistant.cases.test.ts`） | 通過 |
| 30 組案例問真的 Groq | `GROQ_API_KEY=... node scripts/ai-eval.ts` | 尚未執行（開發環境沒有金鑰；全部跑完約 70～90 次呼叫，會用掉大部分每日免費額度） |

## 管理員後台（2026-12-27）

| 項目 | 方式 | 結果 |
| --- | --- | --- |
| 中繼站 `/api/admin` | `cd ai-proxy && npm test`（`admin.test.mjs`，假的 Supabase Auth 與資料表）：登入、不是管理員時作廢 token、密碼錯、限流、更新 token、沒 token／假 token／非管理員一律 401／403、回報列表不給 ip_hash、照片 10 分鐘連結、審核只改審核欄位並記審核者、欄位檢查、登出、AI 每日統計（臺北日期）、Groq 每次呼叫記一筆且不記內容、記錄失敗不影響回答 | 通過（中繼站共 50 項） |
| 網頁端 `lib/admin.ts` | `node --test lib/admin.test.ts`：登入狀態存取、token 過期先換新、401 時換新重試、換不到就登出、同步紀錄整理與摘要 | 通過 |
| 同步紀錄 | `pytest`：`record_run` 只記這次跑過的來源、保留 72 次、CLI 寫入 `status.json` | 通過 |
| 網頁畫面 | `next build` 產生 `/admin` 靜態頁 | 通過；開發環境沒有瀏覽器，畫面尚未實際操作 |
| 真的 Supabase | 登入、審核、AI 紀錄寫入 | 尚未執行（需要先跑新版 schema.sql、建立管理員帳號） |
