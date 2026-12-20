# 架構與設計決定

## 資料流

1. `backend/app/etl/adapters/*.py`：每個資料來源一個檔案，只負責把原始位元組轉成 `NormalizedFacility` 清單與問題清單。
2. `backend/app/etl/pipeline.py`：下載、保存原始檔、呼叫 adapter、安全檢查，寫出兩個靜態檔到 `frontend/public/data/`。
3. `frontend/lib/data.ts`：瀏覽器讀這兩個檔，計算距離、附近、篩選與統計。`frontend/lib/api.ts` 對畫面元件保持原本的函式介面。
4. `.github/workflows/pages.yml`：每小時同步 → 資料有變才 commit → 建置靜態網站 → 部署 GitHub Pages。

## 資料檔格式

- `facilities.json`：`{"sources": [...], "facilities": [...]}`。每筆設施有 `source_key`、`source_record_id`、類型、名稱、地址、座標、無障礙屬性、狀態等。依 `(source_key, source_record_id)` 排序、每筆一行，資料沒變時內容逐字相同，不會產生多餘的 commit。
- `status.json`：`{"generated_at", "sources": {key: {status, last_success_at, last_attempt_at, rows_read, rows_valid, inserted, updated, removed, issues, error}}}`。不進 git，部署時先從線上取回上一版，失敗時才能保留「上次成功時間」。

## 為什麼這樣設計

- **不用資料庫**：資料只有數百筆，整份 JSON 約 80 KB，瀏覽器載入後在記憶體篩選即可；換來免費、免維運、網址永久可用的部署。
- **不在瀏覽器直接抓 data.taipei**：對方 API 不允許其他網域跨站讀取（CORS），而且來源異常時會讓網站直接空白。由 Actions 代抓並做安全檢查較穩。
- **距離用球面公式**：與 PostGIS 橢球距離相差不到 0.5%，對「附近幾百公尺」足夠。
- **穩定的來源內 ID（source_record_id）**：重新同步時同一設施的識別不變，git diff 可以看出哪幾筆新增／移除／修改。
- **來源移除的設施直接從檔案移除**：歷史版本留在 git。
- **無障礙屬性三態**：true／false／null，null 代表「資料未提供」，不可當成符合需求（規格第 03 節）。
- **測試資料獨立來源**：`is_test_data=true`，畫面明確標示，可用 `purge-fixtures` 一鍵清除。
