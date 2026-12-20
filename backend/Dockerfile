FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app

COPY backend/requirements.txt ./requirements.txt
RUN pip install -r requirements.txt

COPY backend/ ./backend/
COPY data/fixtures/ ./data/fixtures/
RUN mkdir -p /app/data/raw && useradd --create-home --uid 1000 app && chown -R app /app/data
WORKDIR /app/backend
USER app

EXPOSE 8000
# 啟動前先跑 migration，確保資料表是最新的
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
