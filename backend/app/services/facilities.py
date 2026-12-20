"""設施查詢。API 路由和之後的 AI Tool Calling 共用這一層，確保距離與狀態都由後端計算。"""
from geoalchemy2 import Geography
from sqlalchemy import Select, cast, func, or_, select
from sqlalchemy.orm import Session, contains_eager, joinedload

from app.models import DataSource, Facility, FacilityStatus, FacilityType
from app.schemas import STATUS_LABELS, TYPE_LABELS, FacilityDetail, FacilitySummary, SourceBrief

MAX_RADIUS_M = 5000


def _point(lat: float, lng: float):
    return cast(func.ST_SetSRID(func.ST_MakePoint(lng, lat), 4326), Geography(srid=4326))


def _summary(f: Facility, distance_m: float | None = None) -> FacilitySummary:
    return FacilitySummary(
        id=f.id, type=f.type, type_label=TYPE_LABELS[f.type], name=f.name, address=f.address,
        district=f.district, lat=f.lat, lng=f.lng, status=f.status,
        status_label=STATUS_LABELS[f.status],
        distance_m=round(distance_m, 1) if distance_m is not None else None,
        is_test_data=f.source.is_test_data,
    )


def _filtered(
    types: list[FacilityType] | None,
    district: str | None,
    q: str | None,
    statuses: list[FacilityStatus] | None,
    include_test_data: bool,
) -> Select:
    stmt = select(Facility).join(Facility.source).where(Facility.is_active.is_(True))
    if types:
        stmt = stmt.where(Facility.type.in_(types))
    if district:
        d = district.strip().replace("臺北市", "").replace("台北市", "")
        stmt = stmt.where(Facility.district == (d if d.endswith("區") else d + "區"))
    if statuses:
        stmt = stmt.where(Facility.status.in_(statuses))
    if not include_test_data:
        stmt = stmt.where(DataSource.is_test_data.is_(False))
    if q and q.strip():
        # 臺/台 兩種寫法都要找得到；跳脫 LIKE 萬用字元，避免「%」「_」變成全部符合
        term = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        variants = {term, term.replace("台", "臺"), term.replace("臺", "台")}
        stmt = stmt.where(or_(*(
            col.ilike(f"%{v}%", escape="\\") for v in variants for col in (Facility.name, Facility.address)
        )))
    return stmt.options(contains_eager(Facility.source))


def list_facilities(
    db: Session, *, types=None, district=None, q=None, statuses=None,
    include_test_data=True, limit=50, offset=0,
) -> tuple[int, list[FacilitySummary]]:
    base = _filtered(types, district, q, statuses, include_test_data)
    total = db.scalar(select(func.count()).select_from(base.subquery())) or 0
    rows = db.scalars(
        base.order_by(Facility.id).limit(limit).offset(offset)
    ).all()
    return total, [_summary(f) for f in rows]


def nearby_facilities(
    db: Session, *, lat: float, lng: float, radius_m: int, types=None, statuses=None,
    include_test_data=True, limit=50,
) -> list[FacilitySummary]:
    pt = _point(lat, lng)
    dist = func.ST_Distance(Facility.location, pt).label("distance_m")
    stmt = (
        _filtered(types, None, None, statuses, include_test_data)
        .add_columns(dist)
        .where(func.ST_DWithin(Facility.location, pt, radius_m))
        .order_by(dist, Facility.id)
        .limit(limit)
    )
    return [_summary(f, d) for f, d in db.execute(stmt).all()]


def get_facility(db: Session, facility_id: int, lat: float | None = None, lng: float | None = None) -> FacilityDetail | None:
    f = db.scalar(select(Facility).options(joinedload(Facility.source)).where(Facility.id == facility_id))
    if f is None:
        return None
    distance = None
    if lat is not None and lng is not None:
        distance = db.scalar(select(func.ST_Distance(Facility.location, _point(lat, lng))).where(Facility.id == f.id))
    s = _summary(f, distance)
    return FacilityDetail(
        **s.model_dump(),
        opening_hours=f.opening_hours, managing_unit=f.managing_unit, phone=f.phone,
        accessibility=f.accessibility or {}, extra=f.extra or {}, status_note=f.status_note,
        status_checked_at=f.status_checked_at, is_active=f.is_active, last_seen_at=f.last_seen_at,
        source=SourceBrief.model_validate(f.source),
    )


def facilities_geojson(db: Session, *, types=None, include_test_data=True) -> dict:
    stmt = _filtered(types, None, None, None, include_test_data)
    features = [
        {
            "type": "Feature",
            "id": f.id,
            "geometry": {"type": "Point", "coordinates": [f.lng, f.lat]},
            "properties": {
                "id": f.id, "name": f.name, "type": f.type.value, "status": f.status.value,
                "is_test_data": f.source.is_test_data,
            },
        }
        for f in db.scalars(stmt).all()
    ]
    return {"type": "FeatureCollection", "features": features}
