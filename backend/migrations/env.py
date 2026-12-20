from alembic import context
from sqlalchemy import create_engine

from app import models  # noqa: F401  確保模型已註冊
from app.config import get_settings
from app.db import Base

target_metadata = Base.metadata


POSTGIS_TABLES = {"spatial_ref_sys", "topology", "layer"}


def include_object(obj, name, type_, reflected, compare_to):
    # 不讓 autogenerate 產生刪除 PostGIS 內建表的 migration
    if type_ == "table" and reflected and compare_to is None:
        return not (name in POSTGIS_TABLES or name.startswith(("tiger", "pagc")))
    return True


def run_migrations_online() -> None:
    url = context.config.attributes.get("database_url") or get_settings().database_url
    engine = create_engine(url)
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata, include_object=include_object)
        with context.begin_transaction():
            context.run_migrations()


run_migrations_online()
