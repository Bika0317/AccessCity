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

## 2. 臺北捷運車站無障礙設施資料（已串接）

- 資料集：<https://data.taipei/dataset/detail?id=3c799405-4e44-40dd-b747-daed09e88cdb>
- 下載：`https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=5d45ef49-d60d-4354-b634-8dcf7d28da07`
- 格式：CSV，119 列，英文欄位名；資源更新 2026-08-31。頁面寫 UTF-8，**2026-12-20 實際下載是 Big5/CP950**，轉換器兩種都收
- 欄位：Line, Station_Number, Station_Name, Station_Form, PAO, Elevator_and_Wheelchair_Ramps, Ticket_Gates_for_the_Disabled, Toilet_Facilities_for_Disabled, Reserved_Spaces_for_Wheelchairs, Doors_Open_Side, Elevator, Anti_slip_Strips, Train_Destination_Announcements, Public_Address_System, Priority_Seats_for_Visually_Impaired_Passengers, Tactile_Guide_Paths_quantity, Passenger_Information_Display_Systems_count, door_indicator_light_count, Train_Passenger_Information_Systems_quantity, 1999_Sign_Language_Service_quantity
- **沒有座標欄位**。同步時另外下載「臺北捷運車站出入口座標」（rid=307a7f61-e302-4108-a817-877ccbfca7c1），同站所有出口座標取平均當車站位置，用站名對應（臺/台、官方錯字「幸褔」已統一）。2026-12-20 共 119 站全部對到。也可用 `--station-coords` 自備座標檔。
- 部分列的第 12–16 欄是文字而非「有／無」，轉換規則見 `backend/app/etl/common.py` 的 `parse_tristate`、`parse_presence`。

## 3. 其他已串接資料集（2026-12-20 加入，欄位依實際下載檔確認）

程式在 `backend/app/etl/adapters/taipei_points.py`，共用 `points.py` 的解析流程。

| 來源 key | 資料集 | 地圖類型 | 有效筆數 | 備註 |
|---|---|---|---|---|
| taipei_public_toilet | [臺北市公廁點位資訊](https://data.taipei/dataset/detail?id=ca205b54-a06f-4d84-894c-d6ab5079ce79) | 無障礙廁所／公共廁所 | 642／862 | 無障礙廁座數 > 0 歸為無障礙廁所；同名同址重複 32 列合併 |
| taipei_family_toilet | [臺北市親子友善廁所點位資訊](https://data.taipei/dataset/detail?id=9d7488f5-0f19-45c3-adf9-badf686dda18) | 親子廁所 | 393 | Big5 |
| taipei_mrt_exit_accessible | [捷運出入口無障礙電梯、坡道 GPS 座標](https://data.taipei/dataset/detail?id=0a3bb422-9eb5-459b-a9d4-138456516183) | 無障礙電梯／無障礙坡道 | 148／44 | 名稱含「電梯」歸電梯；圓山站坡道 2 座標錯誤略過 |
| taipei_parking_accessible | [公有路外停車場無障礙設施設置情形](https://data.taipei/dataset/detail?id=08f9bc00-b1e9-4f6e-9199-0da74d8ad930) | 無障礙停車場 | 86 | TWD97；27 處沒有座標略過。設施欄只有 v 或空白，空白當「資料未提供」 |
| taipei_aed | [臺北市 AED 設置地點](https://data.taipei/dataset/detail?id=cd050577-115f-4299-b37a-012ff490a632) | AED | 2705 | 行政區由「區域代碼」對應 |
| taipei_park_accessible_entrance | [臺北市公園無障礙出入口點位](https://data.taipei/dataset/detail?id=5a7258c2-5ded-4149-8664-ae10903fe372) | 公園無障礙出入口 | 739 | TWD97；人行道寬度、坡度單位官方未註明，原值顯示 |
| taipei_sidewalk_ramp | [人行道固定設施物_無障礙斜坡道](https://data.taipei/dataset/detail?id=8ab0c662-b560-4310-a825-001ae7fdc524) | 無障礙坡道 | 28297 | GeoJSON、TWD97、約 9 MB；同檔的「汽車斜坡道」不收。網站預設不勾選 |
| taipei_market_accessible | [臺北市市場處無障礙設施](https://data.taipei/dataset/detail?id=f8a625d2-6529-4c6a-8852-0122d8bb740e) | 市場無障礙設施 | 87 | |
| taipei_water_refill | [臺北市提供飲水店家清冊](https://data.taipei/dataset/detail?id=3e5d3f27-90f1-45e7-8c04-73ac593922a4) | 友善補水店家 | 519 | |

沒收的：捷運車站出入口資料服務、捷運車站點位圖（只用來比對，已由出入口座標取代）、路邊停車格位（身障格要另外篩、檔案大）、停車場資訊 XML（找不到下載點）。都沒有即時狀態，網站一律顯示「狀態未知」。

## 雲端開發環境的限制

建立 MVP 的雲端環境網路政策封鎖 data.taipei 與 data.gov.tw，所以**這次沒有實際下載到真實檔案**。上面的欄位、編碼、筆數是從官方頁面確認的；轉換器用相同結構的測試資料驗證。第一次在自己電腦執行 `sync` 時，請檢查輸出的「問題」筆數與 `data_sync_logs.issues`。

## 尚待確認

- 捷運電梯異常公告的取得方式（臺北捷運官網或 TDX）與授權
- 路邊身障停車格（臺北市路邊停車格位，需篩 pktype）
