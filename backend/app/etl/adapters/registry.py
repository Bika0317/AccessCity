from typing import Any

from app.etl.adapters import taipei_drinking_fountain, taipei_mrt_accessibility, taipei_points

# 每個轉換器提供 SOURCE（來源說明）與 parse(content, **kw)
ADAPTERS: dict[str, Any] = {
    m.SOURCE["key"]: m for m in (taipei_drinking_fountain, taipei_mrt_accessibility, *taipei_points.ALL)
}
