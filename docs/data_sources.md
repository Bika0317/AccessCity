# 資料來源

確認日期：2026-12-19（從資料集頁面取得）。

## 1. 臺北市公共場所飲水機資訊（已串接）

- 資料集：<https://data.taipei/dataset/detail?id=f158e1bc-8400-44c2-a93a-e09361ddb7f5>
- 下載：`https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=52538305-ed23-490c-8f67-3efff2d777c3`
- 格式：CSV，約 200 列，**Big5／CP950 編碼**，約 20 KB
- 更新頻率：不定期；資源更新時間 2025-09-17，詮釋資料更新 2026-07-23
- 欄位：`行政區,場所名稱,場所地址,管理單位,連絡電話,場所開放時間,飲水台數,設置地點,緯度,經度`
  - 標題列是從官方檔的 Big5 位元組逐字還原的（例如「緯度」= `BD6E ABD7`）。
- 座標：WGS84 十進位度數（例：25.0893, 121.5215）
- 沒有設施 ID：本系統以「名稱＋地址＋設置地點＋座標（小數 5 位）」雜湊成穩定 ID。
- 沒有即時狀態：一律為「狀態未知」，資訊卡會說明。

## 2. 臺北捷運車站無障礙設施資料（轉換器完成，缺座標）

- 資料集：<https://data.taipei/dataset/detail?id=3c799405-4e44-40dd-b747-daed09e88cdb>
- 下載：`https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=5d45ef49-d60d-4354-b634-8dcf7d28da07`
- 格式：CSV，119 列，UTF-8，英文欄位名；資源更新 2026-08-31
- 欄位：Line, Station_Number, Station_Name, Station_Form, PAO, Elevator_and_Wheelchair_Ramps, Ticket_Gates_for_the_Disabled, Toilet_Facilities_for_Disabled, Reserved_Spaces_for_Wheelchairs, Doors_Open_Side, Elevator, Anti_slip_Strips, Train_Destination_Announcements, Public_Address_System, Priority_Seats_for_Visually_Impaired_Passengers, Tactile_Guide_Paths_quantity, Passenger_Information_Display_Systems_count, door_indicator_light_count, Train_Passenger_Information_Systems_quantity, 1999_Sign_Language_Service_quantity
- **沒有座標欄位**。需要另一份車站座標（建議 TDX 捷運車站資料或 data.taipei 的捷運出入口座標），整理成 `station_code,lat,lng,source` 後用 `--station-coords` 匯入。對不到座標的車站會記成問題並略過，不會用猜的位置。
- 部分列的第 12–16 欄是文字而非「有／無」，轉換規則見 `backend/app/etl/common.py` 的 `parse_tristate`、`parse_presence`。

## 雲端開發環境的限制

建立 MVP 的雲端環境網路政策封鎖 data.taipei 與 data.gov.tw，所以**這次沒有實際下載到真實檔案**。上面的欄位、編碼、筆數是從官方頁面確認的；轉換器用相同結構的測試資料驗證。第一次在自己電腦執行 `sync` 時，請檢查輸出的「問題」筆數與 `data_sync_logs.issues`。

## 尚待確認

- 捷運電梯異常公告的取得方式（臺北捷運官網或 TDX）與授權
- 公共廁所、無障礙廁所、無障礙停車位資料集的實際欄位與座標系統
- 車站座標檔的來源與 Station_Number 對應方式（轉乘站代碼格式）
