import logging

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.api import facilities, meta
from app.config import get_settings

log = logging.getLogger("accesscity")
settings = get_settings()

app = FastAPI(
    title="AccessCity 城市無礙通 API",
    version="0.1.0",
    description="臺北市公共與無障礙設施查詢。所有距離、狀態由後端計算，資料皆附來源與更新時間。",
)


async def catch_unhandled(request: Request, call_next):
    # 放在 CORS 內層：500 回應也帶 CORS 標頭，前端才看得到中文錯誤訊息
    try:
        return await call_next(request)
    except Exception:
        log.exception("unhandled error on %s", request.url.path)
        return JSONResponse(status_code=500, content={"detail": "伺服器發生錯誤，請稍後再試"})


# add_middleware 後加的在外層：先加錯誤攔截、再加 CORS
app.add_middleware(BaseHTTPMiddleware, dispatch=catch_unhandled)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)

app.include_router(meta.router)
app.include_router(facilities.router)
