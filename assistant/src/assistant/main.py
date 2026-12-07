import logging

import uvicorn

from assistant.config import get_settings


def main() -> None:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    settings = get_settings()
    uvicorn.run("assistant.app:app", host=settings.host, port=settings.port, log_level="info")


if __name__ == "__main__":
    main()
