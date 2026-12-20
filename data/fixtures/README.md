# 測試資料（fixtures）

這裡的檔案**都是虛構的測試資料**，只用於自動化測試與沒有網路時的介面展示。

- 欄位結構照官方檔：`drinking_fountain_sample_big5.csv` 用 CP950（Big5）編碼，與 data.taipei 下載檔相同；`mrt_accessibility_sample.csv` 用官方英文欄位名。
- 名稱都含「測試」，匯入後資料來源會標成「【測試資料，非真實設施】」，地圖上也會標示。
- 刻意放入：完全重複列、同場所不同樓層、經緯度填反、TWD97 座標、缺名稱、無效座標（0,0）、缺座標的捷運站。
- 真實資料請用 `python -m app.etl sync --source ...` 從官方下載，見根目錄 README。
