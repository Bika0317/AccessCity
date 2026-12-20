from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path
from pydantic import BaseModel, Field
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.models import DataSource, DataSyncLog, Facility, FacilityStatus, FacilityType
from app.schemas import STATUS_LABELS, TYPE_LABELS, CountItem, Overview, SourceOut

router = APIRouter(prefix="/api", tags=["meta"])
DB = Annotated[Session, Depends(get_db)]


@router.get("/health", summary="健康檢查（含資料庫連線）")
def health(db: DB):
    db.execute(text("SELECT 1"))
    return {"status": "ok", "ai_enabled": get_settings().ai_enabled}


def _source_out(db: Session, s: DataSource) -> SourceOut:
    count = db.scalar(select(func.count()).where(Facility.source_id == s.id, Facility.is_active.is_(True))) or 0
    last = db.scalar(select(DataSyncLog).where(DataSyncLog.source_id == s.id).order_by(DataSyncLog.id.desc()).limit(1))
    out = SourceOut.model_validate(s)
    out.facility_count = count
    if last:
        out.last_sync_status = last.status.value
        out.last_sync_error = last.error
    return out


@router.get("/sources", response_model=list[SourceOut], summary="資料來源與同步狀態")
def sources(db: DB):
    return [_source_out(db, s) for s in db.scalars(select(DataSource).order_by(DataSource.id))]


@router.get("/sources/{source_id}", response_model=SourceOut, summary="單一資料來源")
def source(db: DB, source_id: Annotated[int, Path(ge=1, le=2_147_483_647)]):
    s = db.get(DataSource, source_id)
    if s is None:
        raise HTTPException(status_code=404, detail="找不到這個資料來源")
    return _source_out(db, s)


@router.get("/analytics/overview", response_model=Overview, summary="首頁統計")
def overview(db: DB):
    active = Facility.is_active.is_(True)
    by_type = dict(db.execute(select(Facility.type, func.count()).where(active).group_by(Facility.type)).all())
    by_status = dict(db.execute(select(Facility.status, func.count()).where(active).group_by(Facility.status)).all())
    return Overview(
        total_active=sum(by_type.values()),
        by_type=[CountItem(key=t.value, label=TYPE_LABELS[t], count=by_type.get(t, 0)) for t in FacilityType],
        by_status=[CountItem(key=s.value, label=STATUS_LABELS[s], count=by_status.get(s, 0)) for s in FacilityStatus],
        has_test_data=bool(db.scalar(select(func.count()).select_from(DataSource).where(DataSource.is_test_data.is_(True)))),
        last_data_update=db.scalar(select(func.max(DataSource.last_success_at))),
    )


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)


@router.post("/ai/chat", summary="AI 出行助理（尚未啟用）", status_code=200)
def ai_chat(_: ChatRequest):
    # MVP 先保留介面；啟用前回 503，前端據此顯示「尚未啟用」而不是假回答
    raise HTTPException(status_code=503, detail="AI 出行助理尚未啟用：需要在 .env 設定 AI_PROVIDER 與 AI_API_KEY")
