# 架構與設計決定

## 資料流

1. `app/etl/adapters/*.py`：每個資料來源一個檔案，只負責把原始位元組轉成 `NormalizedFacility` 清單與問題清單，不碰資料庫。
2. `app/etl/pipeline.py`：下載、保存原始檔、呼叫 adapter、安全檢查、在單一交易內 upsert、寫同步紀錄。
3. `app/services/facilities.py`：所有查詢。API 路由與之後的 AI Tool Calling 會呼叫同一層，確保 LLM 拿到的距離和狀態都是後端算的。

## 為什麼這樣設計

- **geography(Point, 4326) + GiST 索引**：`ST_DWithin`／`ST_Distance` 直接得到公尺，不必自己換算投影。
- **lat/lng 另存浮點數欄位**：回應時不必每次從幾何欄位解出來；寫入只在 `_apply` 一處，兩者不會不同步。
- **穩定的來源內 ID（source_id + source_record_id 唯一）**：重新同步時設施主鍵不變，日後市民回報、狀態歷史才不會斷掉。
- **停用而非刪除**：來源移除的設施 `is_active=false`。
- **無障礙屬性三態**：true／false／null，null 代表「資料未提供」，不可當成符合需求（規格第 03 節）。
- **測試資料獨立來源**：`is_test_data=true`，畫面明確標示，可一鍵清除。

## 和規格目錄的差異

- ETL 放在 `backend/app/etl/` 而不是頂層 `data/adapters`，因為它要用後端的模型與設定；`data/` 只放檔案（raw、processed、fixtures）。
- Migration 放在 `backend/migrations/`（Alembic 慣例），沒有另外的 `database/schema.sql`。
- 規格中的 `repositories/`、`schemas/` 等資料夾先合併成 `services/facilities.py`、`schemas.py`，等功能變多再拆。
