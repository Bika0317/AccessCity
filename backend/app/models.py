import enum
from datetime import datetime
from typing import Any

from geoalchemy2 import Geography
from sqlalchemy import (
    Boolean,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class FacilityType(str, enum.Enum):
    public_toilet = "public_toilet"  # 公共廁所
    accessible_toilet = "accessible_toilet"  # 無障礙廁所
    drinking_fountain = "drinking_fountain"  # 公共飲水機
    mrt_station = "mrt_station"  # 捷運車站無障礙設施
    accessible_elevator = "accessible_elevator"  # 無障礙電梯
    accessible_parking = "accessible_parking"  # 無障礙停車位


class FacilityStatus(str, enum.Enum):
    normal = "normal"  # 正常
    abnormal = "abnormal"  # 異常
    maintenance = "maintenance"  # 維修中
    suspended = "suspended"  # 暫停使用
    unknown = "unknown"  # 狀態未知


class SyncStatus(str, enum.Enum):
    running = "running"
    success = "success"
    failed = "failed"


def _enum(e: type[enum.Enum], name: str) -> Enum:
    # 存英文代碼（值），避免日後改中文標籤要改資料
    return Enum(e, name=name, values_callable=lambda x: [m.value for m in x])


class DataSource(Base):
    __tablename__ = "data_sources"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    key: Mapped[str] = mapped_column(String(80), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    publisher: Mapped[str] = mapped_column(String(200))
    dataset_url: Mapped[str] = mapped_column(Text)
    resource_url: Mapped[str] = mapped_column(Text)
    data_format: Mapped[str] = mapped_column(String(20))
    license: Mapped[str] = mapped_column(String(200))
    update_frequency: Mapped[str | None] = mapped_column(String(50))
    is_test_data: Mapped[bool] = mapped_column(Boolean, default=False)
    last_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    facilities: Mapped[list["Facility"]] = relationship(back_populates="source")


class Facility(Base):
    __tablename__ = "facilities"
    __table_args__ = (
        UniqueConstraint("source_id", "source_record_id", name="uq_facility_source_record"),
        Index("ix_facilities_type_active", "type", "is_active"),
        Index("ix_facilities_district", "district"),
        Index("ix_facilities_location", "location", postgresql_using="gist"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("data_sources.id", ondelete="RESTRICT"))
    # 來源內唯一鍵；原始資料沒有 ID 時由正規化欄位雜湊而得，重新同步時保持不變
    source_record_id: Mapped[str] = mapped_column(String(120))
    type: Mapped[FacilityType] = mapped_column(_enum(FacilityType, "facility_type"))
    name: Mapped[str] = mapped_column(String(300))
    address: Mapped[str | None] = mapped_column(Text)
    district: Mapped[str | None] = mapped_column(String(20))
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    location: Mapped[Any] = mapped_column(Geography(geometry_type="POINT", srid=4326, spatial_index=False))
    opening_hours: Mapped[str | None] = mapped_column(Text)
    managing_unit: Mapped[str | None] = mapped_column(String(200))
    phone: Mapped[str | None] = mapped_column(String(100))
    # 無障礙屬性：值為 true / false / null（null = 資料未提供，不可當成符合）
    accessibility: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    extra: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    status: Mapped[FacilityStatus] = mapped_column(
        _enum(FacilityStatus, "facility_status"), default=FacilityStatus.unknown
    )
    status_note: Mapped[str | None] = mapped_column(Text)
    status_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    raw: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    source: Mapped[DataSource] = relationship(back_populates="facilities")


class FacilityStatusHistory(Base):
    __tablename__ = "facility_status_history"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    facility_id: Mapped[int] = mapped_column(ForeignKey("facilities.id", ondelete="CASCADE"), index=True)
    status: Mapped[FacilityStatus] = mapped_column(_enum(FacilityStatus, "facility_status"))
    note: Mapped[str | None] = mapped_column(Text)
    origin: Mapped[str] = mapped_column(String(30))  # official / sync / admin
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DataSyncLog(Base):
    __tablename__ = "data_sync_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("data_sources.id", ondelete="CASCADE"), index=True)
    status: Mapped[SyncStatus] = mapped_column(_enum(SyncStatus, "sync_status"))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    detected_encoding: Mapped[str | None] = mapped_column(String(30))
    raw_file: Mapped[str | None] = mapped_column(Text)
    rows_read: Mapped[int] = mapped_column(Integer, default=0)
    rows_valid: Mapped[int] = mapped_column(Integer, default=0)
    inserted: Mapped[int] = mapped_column(Integer, default=0)
    updated: Mapped[int] = mapped_column(Integer, default=0)
    deactivated: Mapped[int] = mapped_column(Integer, default=0)
    duplicates_merged: Mapped[int] = mapped_column(Integer, default=0)
    issues: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    error: Mapped[str | None] = mapped_column(Text)
