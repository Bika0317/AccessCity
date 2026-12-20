import os

# 必須在匯入 app 之前設定，測試永遠不碰正式資料庫
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg://accesscity:accesscity@localhost:5432/accesscity_test"
)

from pathlib import Path  # noqa: E402

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.db import SessionLocal, engine  # noqa: E402
from app.etl.adapters.taipei_mrt_accessibility import load_station_coords  # noqa: E402
from app.etl.pipeline import run_sync  # noqa: E402
from app.main import app  # noqa: E402

BACKEND = Path(__file__).resolve().parents[1]
FIXTURES = BACKEND.parent / "data" / "fixtures"


def _reset_schema() -> None:
    with engine.begin() as conn:
        conn.execute(text("DROP TABLE IF EXISTS data_sync_logs, facility_status_history, facilities, data_sources, alembic_version CASCADE"))
        conn.execute(text("DROP TYPE IF EXISTS facility_type, facility_status, sync_status"))
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "migrations"))
    cfg.attributes["database_url"] = os.environ["DATABASE_URL"]
    command.upgrade(cfg, "head")


@pytest.fixture(scope="session", autouse=True)
def _schema():
    # 每次測試回合都從空資料庫跑一次完整 migration，順便驗證 migration 本身
    _reset_schema()
    engine.dispose()  # 丟掉快取了舊型別 OID 的連線


@pytest.fixture
def db():
    with engine.begin() as conn:
        conn.execute(text("TRUNCATE data_sync_logs, facility_status_history, facilities, data_sources RESTART IDENTITY CASCADE"))
    with SessionLocal() as session:
        yield session


@pytest.fixture
def fountain_bytes() -> bytes:
    return (FIXTURES / "drinking_fountain_sample_big5.csv").read_bytes()


@pytest.fixture
def mrt_bytes() -> bytes:
    return (FIXTURES / "mrt_accessibility_sample.csv").read_bytes()


@pytest.fixture
def station_coords():
    return load_station_coords(FIXTURES / "mrt_station_coords_sample.csv")


@pytest.fixture
def loaded(db, fountain_bytes, mrt_bytes, station_coords):
    run_sync(db, "taipei_drinking_fountain", content=fountain_bytes, as_fixture=True)
    run_sync(db, "taipei_mrt_accessibility", content=mrt_bytes, as_fixture=True, station_coords=station_coords)
    return db


@pytest.fixture
def client(loaded):
    with TestClient(app) as c:
        yield c
