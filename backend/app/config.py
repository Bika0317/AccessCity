from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../.env"), extra="ignore")

    # 必填：沒設定就啟動失敗，避免意外用到預設帳密
    database_url: str
    cors_origins: str = "http://localhost:3000"
    data_raw_dir: Path = BACKEND_DIR.parent / "data" / "raw"
    http_timeout_seconds: float = 60.0

    # 生成式 AI：留空代表未啟用
    ai_provider: str = ""
    ai_model: str = ""
    ai_api_key: str = ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def ai_enabled(self) -> bool:
        return bool(self.ai_provider and self.ai_api_key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
