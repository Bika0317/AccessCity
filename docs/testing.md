# 測試紀錄（2026-12-19）

## 有實際執行並通過

| 項目 | 方式 | 結果 |
| --- | --- | --- |
| 後端單元＋整合測試 | `pytest`，連真的 PostgreSQL 16 + PostGIS 3.4，每回合從空資料庫跑一次 Alembic migration | 37 passed |
| 前端型別檢查與建置 | `tsc --noEmit`、`next build` | 通過 |
| Docker Compose 整套 | 建置 backend、frontend 映像，`docker compose up`；db、backend 健康檢查通過，frontend 回 200 | 通過 |
| 容器內同步流程 | `load-fixtures` 成功；真實來源 `sync` 因容器無網路失敗，錯誤被記錄且不影響既有資料 | 符合預期 |
| API 抽查 | nearby 依距離排序、422 驗證、404、CORS、安全標頭、`q=%` 不再回傳全部 | 通過 |

## 沒有執行（環境限制）

- **真實資料下載**：雲端環境封鎖 data.taipei，真實檔案沒下載過。
- **瀏覽器實測**：雲端環境無法安裝 Chromium，`frontend/e2e/home.spec.ts` 已寫好但沒跑過，地圖畫面也沒有實際看過。
- **GitHub Actions**：`.github/workflows/ci.yml` 已寫好，尚未推到 GitHub 執行。

## 測試涵蓋的資料邊界情況

Big5 與 UTF-8（含 BOM）解碼、經緯度填反、TWD97 座標（兩種欄位順序）、0,0 與非數字座標、超出臺灣／臺北範圍、完全重複列、同場所不同樓層、同名不同座標、缺名稱、欄位位移、欄位改名、怪異行政區、超長欄位、「有（2部）」「暫無」「本站無」等文字、轉乘站代碼順序、同步失敗保留舊資料、筆數驟降、ID 大量變動、來源移除的資料改為停用。
