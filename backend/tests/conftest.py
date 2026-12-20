from pathlib import Path

import pytest

from app.etl.adapters.taipei_mrt_accessibility import load_station_coords

FIXTURES = Path(__file__).resolve().parents[2] / "data" / "fixtures"


@pytest.fixture
def store():
    """空的輸出（facilities.json、status.json 的內容），run_sync 原地更新它。"""
    return {"sources": [], "facilities": []}, {"sources": {}}


@pytest.fixture
def fountain_bytes() -> bytes:
    return (FIXTURES / "drinking_fountain_sample_big5.csv").read_bytes()


@pytest.fixture
def mrt_bytes() -> bytes:
    return (FIXTURES / "mrt_accessibility_sample.csv").read_bytes()


@pytest.fixture
def station_coords():
    return load_station_coords(FIXTURES / "mrt_station_coords_sample.csv")
