from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import FacilityStatus, FacilityType
from app.schemas import FacilityDetail, FacilityPage, NearbyResult
from app.services import facilities as svc

router = APIRouter(prefix="/api/facilities", tags=["facilities"])
DB = Annotated[Session, Depends(get_db)]
Types = Annotated[list[FacilityType] | None, Query(alias="type", description="可重複，如 type=a&type=b")]
Statuses = Annotated[list[FacilityStatus] | None, Query(alias="status")]
IncludeTest = Annotated[bool, Query(description="是否包含標示為測試資料的設施")]
Lat = Annotated[float, Query(ge=21.8, le=25.4, description="緯度 WGS84")]
Lng = Annotated[float, Query(ge=119.3, le=122.1, description="經度 WGS84")]
FacilityId = Annotated[int, Path(ge=1, le=2_147_483_647)]


@router.get("", response_model=FacilityPage, summary="設施列表與篩選")
def list_facilities(
    db: DB,
    types: Types = None,
    statuses: Statuses = None,
    district: Annotated[str | None, Query(max_length=10, description="行政區，如 大安區")] = None,
    q: Annotated[str | None, Query(max_length=100, description="名稱或地址關鍵字")] = None,
    include_test_data: IncludeTest = True,
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
):
    total, items = svc.list_facilities(
        db, types=types, district=district, q=q, statuses=statuses,
        include_test_data=include_test_data, limit=limit, offset=offset,
    )
    return FacilityPage(total=total, limit=limit, offset=offset, items=items)


@router.get("/nearby", response_model=NearbyResult, summary="附近設施（依距離排序）")
def nearby(
    db: DB,
    lat: Lat,
    lng: Lng,
    radius_m: Annotated[int, Query(ge=50, le=svc.MAX_RADIUS_M)] = 1000,
    types: Types = None,
    statuses: Statuses = None,
    include_test_data: IncludeTest = True,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
):
    items = svc.nearby_facilities(
        db, lat=lat, lng=lng, radius_m=radius_m, types=types, statuses=statuses,
        include_test_data=include_test_data, limit=limit,
    )
    return NearbyResult(center={"lat": lat, "lng": lng}, radius_m=radius_m, count=len(items), items=items)


@router.get("/geojson", summary="地圖用 GeoJSON（僅啟用中的設施）")
def geojson(db: DB, types: Types = None, include_test_data: IncludeTest = True):
    return svc.facilities_geojson(db, types=types, include_test_data=include_test_data)


@router.get("/{facility_id}", response_model=FacilityDetail, summary="設施詳細資訊")
def detail(
    db: DB,
    facility_id: FacilityId,
    lat: Annotated[float | None, Query(ge=21.8, le=25.4)] = None,
    lng: Annotated[float | None, Query(ge=119.3, le=122.1)] = None,
):
    if (lat is None) != (lng is None):
        raise HTTPException(status_code=422, detail="lat 與 lng 必須同時提供")
    f = svc.get_facility(db, facility_id, lat, lng)
    if f is None:
        raise HTTPException(status_code=404, detail="找不到這個設施")
    return f
