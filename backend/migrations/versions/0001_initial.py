"""initial schema: data_sources, facilities, status history, sync logs

Revision ID: 0001
Revises:
"""
import geoalchemy2
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

facility_type = postgresql.ENUM(
    "public_toilet", "accessible_toilet", "drinking_fountain", "mrt_station",
    "accessible_elevator", "accessible_parking", name="facility_type", create_type=False,
)
facility_status = postgresql.ENUM(
    "normal", "abnormal", "maintenance", "suspended", "unknown", name="facility_status", create_type=False,
)
sync_status = postgresql.ENUM("running", "success", "failed", name="sync_status", create_type=False)
TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")
    bind = op.get_bind()
    for e in (facility_type, facility_status, sync_status):
        e.create(bind, checkfirst=True)

    op.create_table(
        "data_sources",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("key", sa.String(80), nullable=False, unique=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("publisher", sa.String(200), nullable=False),
        sa.Column("dataset_url", sa.Text, nullable=False),
        sa.Column("resource_url", sa.Text, nullable=False),
        sa.Column("data_format", sa.String(20), nullable=False),
        sa.Column("license", sa.String(200), nullable=False),
        sa.Column("update_frequency", sa.String(50)),
        sa.Column("is_test_data", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("last_attempt_at", TS),
        sa.Column("last_success_at", TS),
        sa.Column("created_at", TS, nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "facilities",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("source_id", sa.Integer, sa.ForeignKey("data_sources.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("source_record_id", sa.String(120), nullable=False),
        sa.Column("type", facility_type, nullable=False),
        sa.Column("name", sa.String(300), nullable=False),
        sa.Column("address", sa.Text),
        sa.Column("district", sa.String(20)),
        sa.Column("lat", sa.Float, nullable=False),
        sa.Column("lng", sa.Float, nullable=False),
        sa.Column("location", geoalchemy2.Geography(geometry_type="POINT", srid=4326, spatial_index=False), nullable=False),
        sa.Column("opening_hours", sa.Text),
        sa.Column("managing_unit", sa.String(200)),
        sa.Column("phone", sa.String(100)),
        sa.Column("accessibility", postgresql.JSONB, nullable=False, server_default="{}"),
        sa.Column("extra", postgresql.JSONB, nullable=False, server_default="{}"),
        sa.Column("status", facility_status, nullable=False, server_default="unknown"),
        sa.Column("status_note", sa.Text),
        sa.Column("status_checked_at", TS),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("raw", postgresql.JSONB, nullable=False, server_default="{}"),
        sa.Column("first_seen_at", TS, nullable=False, server_default=sa.func.now()),
        sa.Column("last_seen_at", TS, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", TS, nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("source_id", "source_record_id", name="uq_facility_source_record"),
    )
    op.create_index("ix_facilities_type_active", "facilities", ["type", "is_active"])
    op.create_index("ix_facilities_district", "facilities", ["district"])
    op.create_index("ix_facilities_location", "facilities", ["location"], postgresql_using="gist")

    op.create_table(
        "facility_status_history",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("facility_id", sa.Integer, sa.ForeignKey("facilities.id", ondelete="CASCADE"), nullable=False),
        sa.Column("status", facility_status, nullable=False),
        sa.Column("note", sa.Text),
        sa.Column("origin", sa.String(30), nullable=False),
        sa.Column("changed_at", TS, nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_facility_status_history_facility_id", "facility_status_history", ["facility_id"])

    op.create_table(
        "data_sync_logs",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("source_id", sa.Integer, sa.ForeignKey("data_sources.id", ondelete="CASCADE"), nullable=False),
        sa.Column("status", sync_status, nullable=False),
        sa.Column("started_at", TS, nullable=False, server_default=sa.func.now()),
        sa.Column("finished_at", TS),
        sa.Column("detected_encoding", sa.String(30)),
        sa.Column("raw_file", sa.Text),
        sa.Column("rows_read", sa.Integer, nullable=False, server_default="0"),
        sa.Column("rows_valid", sa.Integer, nullable=False, server_default="0"),
        sa.Column("inserted", sa.Integer, nullable=False, server_default="0"),
        sa.Column("updated", sa.Integer, nullable=False, server_default="0"),
        sa.Column("deactivated", sa.Integer, nullable=False, server_default="0"),
        sa.Column("duplicates_merged", sa.Integer, nullable=False, server_default="0"),
        sa.Column("issues", postgresql.JSONB, nullable=False, server_default="[]"),
        sa.Column("error", sa.Text),
    )
    op.create_index("ix_data_sync_logs_source_id", "data_sync_logs", ["source_id"])


def downgrade() -> None:
    op.drop_table("data_sync_logs")
    op.drop_table("facility_status_history")
    op.drop_table("facilities")
    op.drop_table("data_sources")
    bind = op.get_bind()
    for e in (sync_status, facility_status, facility_type):
        e.drop(bind, checkfirst=True)
