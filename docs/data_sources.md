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

## 4. 捷運電梯官方狀態公告（2026-12-27 加入）

程式在 `backend/app/etl/notices.py`，網站端在 `frontend/lib/notices.ts`。這兩個來源**不新增設施**，而是把公告對應到既有的捷運車站與出入口電梯。

### 臺北捷運車站電梯維修預排時程表

- 資料集：<https://data.gov.tw/dataset/128499>（提供單位：臺北大眾捷運股份有限公司；檔案放在 data.taipei）
- 更新頻率：每 1 月。內容是**最近 2 個月的預定保養**，**不含臨時性故障**，實際檢修時間以車站現場告示為準（官方說明）。
- 每個月的下載網址都會換，所以同步時先讀政府資料開放平臺的詮釋資料 API `https://data.gov.tw/api/v2/rest/dataset/128499`，取 `result.distribution[].resourceDownloadUrl`（只接受 data.taipei 的 https CSV），兩個月的檔合併。
- 格式：CSV、Big5，約 340 列／月。欄位：`民國年月日,線別,車站,電梯位置,編號,保養週期,保養時段`
  - 車站：`BR01(動物園站)`；電梯位置：`P(月台)`、`EX(出口)`、`EX1(出口1)`、`EX2A(出口2A)`、`T(轉乘通道)`、`K(停車場)`
  - 保養週期：`1M(月檢)`、`1Y(年檢)`；保養時段：`D(日保)`、`A(日保)`、`P(日保)`、`N(夜保)`。**官方沒有公布 D／A／P／N 的確切時間**，本站只依中文分日間、夜間。
- 對應規則（對不準就不猜）：
  - 車站：車站代碼對到捷運車站設施（轉乘站任一代碼皆可）。所有排程都列在車站資訊卡，不改車站狀態。
  - 出入口電梯：`EXn` 對到同站「出入口編號＝出口n」的電梯；`EX` 沒寫編號時，只有車站標示「單一出口」才對（出入口電梯資料不一定列齊，資料裡只有一部不代表車站只有一部）。出口編號統一格式後比對（`EX04`＝出口4、`EXM2`＝M2）。同一出口有兩個電梯點位、或編號對不上（例如台北車站資料寫 M2、排程寫出口2）就只掛在車站。月台、轉乘通道、停車場電梯沒有個別點位，只列在車站。
  - 以 2026 年 12 月排程前 56 列實測：15 列對到出入口電梯、41 列只掛車站、0 列對不到。
- 網站的狀態（依瀏覽器當下的**臺北日期**計算，凌晨換日不用等同步）：
  - 今天排「日保」、對到這部出入口電梯 → **維修中**，自動展開替代推薦；說明保養期間無法使用、確切時段未公布。
  - 今天排「夜保」→ 狀態不變（未知），加說明「晚間可能暫停使用」。
  - 有排程但今天沒排 → 仍是**狀態未知**，說明「今天沒有排定保養；臨時故障不在公告內」。不會因為沒有公告就顯示「正常」。
  - 臨時故障（異常）沒有任何公開資料，所以本站不會出現「異常」。
- 資料品質評分的「官方狀態公告」：今天由官方公告決定狀態 15 分；有排程涵蓋但今天沒排 4 分（狀態未知的資料最多 79 分，不到「高」）；沒有 0 分。

### 臺北捷運官網電梯施工公告

- 網頁：<https://www.metro.taipei/cp.aspx?n=D6B0BA338E694562>（電梯重置等長期施工）
- 沒有結構化格式。2026-12-27 頁面內容是「台北捷運路網，目前無電梯重置施工。」
- 同步時只判斷有沒有公告：有「無電梯重置施工」字樣 → 沒有；有電梯施工相關文字 → 在所有捷運車站與出入口電梯提醒「官網另有電梯施工公告，請查看官網」，不對應到個別電梯；兩者都沒有 → 當作頁面改版，同步失敗、保留上一版。頁面標題本身的「電梯施工公告」不算內容；看不懂時不會預設成「有公告」。

### 輸出與狀態歷史

- `frontend/public/data/notices.json`：目前官方排程對應到的公告。只有排程內容變了才會變。
- `frontend/public/data/status_history.json`：看過的每一筆公告，含已過期的（官方只留 2 個月）。每筆記 `first_seen_at`（本站第一次看到）；還沒到期就從排程消失記 `state: "removed"` 與 `removed_at`（取消或改期）；同一筆內容改了（例如對應的電梯換了）在 `changes` 記下舊值與時間。保留 400 天。只在排程變動時改內容，不會每小時多一筆 commit。
- 兩個檔都由 GitHub Actions commit 回 repo，git 歷史就是狀態變更紀錄；同步時間與結果寫在 `status.json`。
- 指令：`python -m app.etl notices`（`sync --all` 也會在設施同步完之後執行）。

### TDX

TDX 的捷運「營運通阻」是路線營運異常，不是電梯狀態，所以沒有接，也不需要申請金鑰。

## 雲端開發環境的限制

建立 MVP 的雲端環境網路政策封鎖 data.taipei 與 data.gov.tw，所以**這次沒有實際下載到真實檔案**。上面的欄位、編碼、筆數是從官方頁面確認的；轉換器用相同結構的測試資料驗證。第一次在自己電腦執行 `sync` 時，請檢查輸出的「問題」筆數與 `data_sync_logs.issues`。

## 尚待確認

- 捷運電梯臨時故障：目前沒有公開資料（預排保養與施工公告已接，見第 4 節）
- 捷運電梯保養時段代碼（D／A／P／N）的確切時間：官方沒有公布
- 路邊身障停車格（臺北市路邊停車格位，需篩 pktype）
