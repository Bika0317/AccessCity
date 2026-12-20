from types import ModuleType

from app.etl.adapters import taipei_drinking_fountain, taipei_mrt_accessibility

ADAPTERS: dict[str, ModuleType] = {
    m.SOURCE["key"]: m for m in (taipei_drinking_fountain, taipei_mrt_accessibility)
}
