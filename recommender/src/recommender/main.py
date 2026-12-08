from __future__ import annotations

import logging
import os

import uvicorn

from recommender.config import get_settings


def main() -> None:
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    settings = get_settings()
    uvicorn.run(
        "recommender.app:asgi_app",
        host=settings.host,
        port=settings.port,
        log_level=os.getenv("LOG_LEVEL", "info").lower(),
        access_log=os.getenv("UVICORN_ACCESS_LOG", "false").lower() == "true",
    )


if __name__ == "__main__":
    main()
