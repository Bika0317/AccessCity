# AccessCity 城市無礙通

查詢臺北市附近的公共設施與無障礙設施。資料來自政府開放資料，每筆都附資料來源與同步時間；距離與狀態一律由後端計算。

> 目前進度：**MVP 基礎架構**（2026-12-19）。後端 API、資料同步流程、PostGIS 地理查詢、最簡地圖頁已完成並有自動化測試；生成式 AI 助理、市民回報、後台尚未實作。詳見文末「進度對照 P0」。

## 架構

```text
data.taipei CSV ──► ETL（解碼／正規化／座標轉換／去重／安全檢查）──► PostgreSQL + PostGIS
                                                                    │
                                             FastAPI（/api/...，Swagger 在 /docs）
                                                                    │
                                         Next.js + MapLibre（清單 + 地圖 + 設施資訊卡）
```

| 層 | 技術 |
| --- | --- |
| 前端 | Next.js 16、React 19、TypeScript、Tailwind CSS 4、MapLibre GL 6 |
| 後端 | Python 3.13、FastAPI、SQLAlchemy 2.1、GeoAlchemy2、Pydantic 2、Alembic |
| 資料庫 | PostgreSQL 16 + PostGIS 3.4（geography 欄位 + GiST 索引） |
| 資料處理 | httpx、pyproj（TWD97 → WGS84） |
| 測試 / CI | pytest（37 項，跑真的 PostGIS）、Playwright 腳本、GitHub Actions |

## 快速開始（Docker）

```bash
cp .env.example .env            # 修改 POSTGRES_PASSWORD 與 DATABASE_URL 內的密碼
docker compose up --build -d    # db、backend、frontend 三個服務

# 匯入真實資料（需要能連到 data.taipei）
docker compose exec backend python -m app.etl sync --source taipei_drinking_fountain

# 沒有網路時，可先載入標示清楚的測試資料
docker compose exec backend python -m app.etl load-fixtures
docker compose exec backend python -m app.etl purge-fixtures   # 有真實資料後刪掉測試資料
```

- 網站：<http://localhost:3000>
- API 文件（Swagger）：<http://localhost:8000/docs>

## 不用 Docker 的開發方式

```bash
# 後端（需本機 PostgreSQL + PostGIS）
cd backend
python -m venv .venv && source .venv/bin/activate      # Windows：.venv\Scripts\activate
pip install -r requirements-dev.txt
export DATABASE_URL=postgresql+psycopg://accesscity:密碼@localhost:5432/accesscity
alembic upgrade head
python -m app.etl load-fixtures
uvicorn app.main:app --reload

# 前端
cd frontend
npm install
npm run dev
```

## 資料同步指令

```bash
python -m app.etl sync --source taipei_drinking_fountain            # 下載並同步
python -m app.etl sync --source taipei_drinking_fountain --file x.csv  # 用已下載的檔案
python -m app.etl sync --source taipei_mrt_accessibility --station-coords 車站座標.csv
python -m app.etl sync --source ... --force   # 確認資料無誤時，略過「筆數驟降／大量停用」保護
```

同步的保護機制：

- 整批在同一個交易內寫入，任何錯誤都回滾，**保留上一次成功的資料**。
- 新資料筆數少於上次一半、或一次要停用超過一半，視為來源異常並中止。
- 來源不再提供的設施改為「停用」而不刪除，保留日後市民回報的關聯。
- 每次同步都寫入 `data_sync_logs`（讀取列數、有效列數、新增／更新／停用、問題清單、原始檔路徑）。
- 原始下載檔保存在 `data/raw/<來源>/`。

> 捷運無障礙設施資料**沒有座標欄位**，要另外提供車站座標檔（欄位 `station_code,lat,lng,source`）才能上地圖，詳見 `docs/data_sources.md`。

## 測試

```bash
cd backend
export TEST_DATABASE_URL=postgresql+psycopg://accesscity:密碼@localhost:5432/accesscity_test
python -m pytest -q          # 需要一個已啟用 PostGIS 的測試資料庫

cd frontend
npm run typecheck && npm run build
npx playwright install chromium && npm run test:e2e   # 需先啟動前後端並 load-fixtures
```

## 目錄

```text
AccessCity/
├── backend/
│   ├── app/
│   │   ├── api/            # 路由：facilities.py、meta.py（health、sources、analytics、ai stub）
│   │   ├── services/       # 查詢邏輯（API 與日後 AI Tool Calling 共用）
│   │   ├── etl/            # 同步流程與各資料來源轉換器（adapters/）
│   │   ├── models.py       # SQLAlchemy 模型
│   │   ├── schemas.py      # Pydantic 回應格式
│   │   └── main.py
│   ├── migrations/         # Alembic
│   └── tests/
├── frontend/               # Next.js：app/、components/、lib/、e2e/
├── data/
│   ├── raw/                # 同步時下載的原始檔（不進版控）
│   └── fixtures/           # 測試資料（虛構，名稱都含「測試」）
├── docs/                   # 架構、資料來源、API、測試、審核紀錄
├── .github/workflows/ci.yml
├── docker-compose.yml
└── .env.example
```

## 進度對照 P0

| P0 項目 | 狀態 |
| --- | --- |
| 真實 Open Data 串接 | 轉換器完成並依官方欄位結構測試；**尚未在能上網的環境實際下載驗證** |
| 資料清理與統一格式 | 完成（編碼、臺／台、全形、行政區、座標反填、TWD97、去重、欄位改名偵測） |
| PostgreSQL 資料庫 | 完成（PostGIS、Alembic migration） |
| Facility API | 完成：列表、附近、詳細、GeoJSON、來源、統計 |
| 互動式地圖 | 完成：聚合、類型顏色＋文字、選取標示、定位、拖曳後搜尋該區 |
| 設施搜尋 | API 完成；前端尚無關鍵字搜尋框 |
| 設施資訊卡 | 完成（狀態、來源、無障礙三態「有／無／資料未提供」） |
| 個人化篩選 | 未做（目前只有類型與半徑） |
| 設施狀態與來源 | 來源完成；狀態欄位與歷史表已建，尚未接捷運異常公告 |
| 替代設施推薦 | 未做 |
| 生成式 AI 出行問答 / Tool Calling / 來源驗證 | 未做（`/api/ai/chat` 誠實回 503） |
| 市民回報 | 未做 |
| 響應式網頁 | 完成（手機地圖在上、清單在下、篩選可收合） |
