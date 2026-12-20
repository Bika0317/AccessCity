# API

完整互動文件：啟動後端後開 `http://localhost:8000/docs`（Swagger）。

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| GET | `/api/health` | 健康檢查（含資料庫） |
| GET | `/api/facilities` | 列表；`type`（可重複）、`status`、`district`、`q`、`include_test_data`、`limit`≤500、`offset` |
| GET | `/api/facilities/nearby` | 附近設施，依距離排序；`lat`、`lng`、`radius_m`（50–5000）、`type`、`limit`≤200 |
| GET | `/api/facilities/geojson` | 地圖用 FeatureCollection |
| GET | `/api/facilities/{id}` | 詳細資訊；可帶 `lat`+`lng` 算距離 |
| GET | `/api/sources` | 資料來源、筆數、最後同步狀態 |
| GET | `/api/sources/{id}` | 單一來源 |
| GET | `/api/analytics/overview` | 各類型、各狀態數量，是否含測試資料，最後更新時間 |
| POST | `/api/ai/chat` | 預留；目前回 503「尚未啟用」 |

規則：

- 距離（`distance_m`）由 PostGIS `ST_Distance`（geography，公尺）計算，是直線距離。
- 狀態一律附中文標籤；沒有資料時是 `unknown`／「狀態未知」，不會當成正常。
- 測試資料的 `is_test_data` 為 true。
