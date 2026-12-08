from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(case_sensitive=False, extra="ignore")

    host: str = "0.0.0.0"
    port: int = 8000
    mongodb_uri: str = (
        "mongodb://dcicflix:local-dev-mongo@mongodb:27017/peliculas-proyectos?authSource=admin"
    )
    rabbitmq_url: str = "amqp://dcicflix:local-dev-rabbitmq@rabbitmq:5672"
    artifacts_dir: Path = Path("/app/artifacts")

    top_n_user_recs: int = 50
    top_k_similar: int = 50
    fallback_limit: int = 100
    svd_factors: int = 50
    svd_epochs: int = 20
    svd_seed: int = 42


@lru_cache
def get_settings() -> Settings:
    return Settings()
