from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict

from app.models import FacilityStatus, FacilityType

TYPE_LABELS: dict[FacilityType, str] = {
    FacilityType.public_toilet: "公共廁所",
    FacilityType.accessible_toilet: "無障礙廁所",
    FacilityType.drinking_fountain: "公共飲水機",
    FacilityType.mrt_station: "捷運車站無障礙設施",
    FacilityType.accessible_elevator: "無障礙電梯",
    FacilityType.accessible_parking: "無障礙停車位",
}
STATUS_LABELS: dict[FacilityStatus, str] = {
    FacilityStatus.normal: "正常",
    FacilityStatus.abnormal: "異常",
    FacilityStatus.maintenance: "維修中",
    FacilityStatus.suspended: "暫停使用",
    FacilityStatus.unknown: "狀態未知",
}


class SourceBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    key: str
    name: str
    publisher: str
    dataset_url: str
    license: str
    is_test_data: bool
    last_success_at: datetime | None


class SourceOut(SourceBrief):
    resource_url: str
    data_format: str
    update_frequency: str | None
    last_attempt_at: datetime | None
    facility_count: int = 0
    last_sync_status: str | None = None
    last_sync_error: str | None = None


class FacilitySummary(BaseModel):
    id: int
    type: FacilityType
    type_label: str
    name: str
    address: str | None
    district: str | None
    lat: float
    lng: float
    status: FacilityStatus
    status_label: str
    distance_m: float | None = None
    is_test_data: bool


class FacilityDetail(FacilitySummary):
    opening_hours: str | None
    managing_unit: str | None
    phone: str | None
    accessibility: dict[str, Any]
    extra: dict[str, Any]
    status_note: str | None
    status_checked_at: datetime | None
    is_active: bool
    last_seen_at: datetime
    source: SourceBrief


class FacilityPage(BaseModel):
    total: int
    limit: int
    offset: int
    items: list[FacilitySummary]


class NearbyResult(BaseModel):
    center: dict[str, float]
    radius_m: int
    count: int
    items: list[FacilitySummary]


class CountItem(BaseModel):
    key: str
    label: str
    count: int


class Overview(BaseModel):
    total_active: int
    by_type: list[CountItem]
    by_status: list[CountItem]
    has_test_data: bool
    last_data_update: datetime | None
