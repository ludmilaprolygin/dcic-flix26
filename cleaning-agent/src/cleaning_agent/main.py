from __future__ import annotations

import asyncio
import logging
import os
import signal
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic_settings import BaseSettings, SettingsConfigDict
from pymongo import MongoClient
from pymongo.collection import Collection

from cleaning_agent.audit import AuditRecorder
from cleaning_agent.cleaning_runs import (
    complete_cleaning_run,
    ensure_cleaning_run_indexes,
    find_completed_run,
    start_cleaning_run,
)
from cleaning_agent.dataset_fingerprint import compute_dataset_fingerprint
from cleaning_agent.events import publish_clean_ready
from cleaning_agent.pipeline import CleaningPipeline
from cleaning_agent.sentiment import (
    BatchRatingInferer,
    OllamaSentimentClient,
    RatingInferer,
    lexical_fallback,
)
from cleaning_agent.system_status import (
    SystemPhase,
    initialize_system_status,
    reset_system_status,
    transition_system_status,
)

logger = logging.getLogger("cleaning_agent")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(case_sensitive=False, extra="ignore")

    mongodb_uri: str = "mongodb://dcicflix:local-dev-mongo@mongodb:27017/peliculas-proyectos?authSource=admin"
    rabbitmq_url: str = "amqp://dcicflix:local-dev-rabbitmq@rabbitmq:5672"
    ollama_url: str = "http://llm:11434"
    ollama_model: str = "qwen2.5:1.5b"
    llm_wait_timeout: int = 20
    rating_batch_size: int = 2
    rating_concurrency: int = 4
    rating_request_timeout: float = 60
    dataset_dir: Path = Path("/dataset")
    heartbeat_file: Path = Path("/tmp/heartbeat")
    heartbeat_interval: int = 10


def _ensure_audit_indexes(
    audit_runs: Collection[dict[str, Any]],
    audit_details: Collection[dict[str, Any]],
) -> None:
    audit_runs.create_index("runId", unique=True, name="run_id_unique")
    audit_details.create_index(
        [("runId", 1), ("ruleId", 1)],
        name="run_rule",
    )


def _start_audit_run(
    audit_runs: Collection[dict[str, Any]],
    *,
    run_id: str,
    dataset_version: str,
) -> None:
    audit_runs.insert_one(
        {
            "runId": run_id,
            "datasetVersion": dataset_version,
            "status": "running",
            "startedAt": datetime.now(UTC),
            "metrics": {},
            "sources": {},
        }
    )


def _finish_audit_run(
    audit_runs: Collection[dict[str, Any]],
    *,
    run_id: str,
    status: str,
    metrics: dict[str, int],
    sources: dict[str, int],
    error: str | None = None,
) -> None:
    update: dict[str, Any] = {
        "status": status,
        "finishedAt": datetime.now(UTC),
        "metrics": metrics,
        "sources": sources,
    }
    if error is not None:
        update["error"] = error
    result = audit_runs.update_one(
        {"runId": run_id, "status": "running"},
        {"$set": update},
    )
    if result.matched_count != 1:
        raise RuntimeError(f"Audit run {run_id} was not found in running state")


def run_once(settings: Settings | None = None) -> dict[str, Any]:
    settings = settings or Settings()
    dataset_version = compute_dataset_fingerprint(settings.dataset_dir)
    client = MongoClient(settings.mongodb_uri, serverSelectionTimeoutMS=10_000)
    try:
        client.admin.command("ping")
        database = client.get_default_database()
        if database is None:
            raise RuntimeError("MONGODB_URI must include a database name")

        status = database["system_status"]
        cleaning_runs = database["cleaning_runs"]
        audit_runs = database["audit_runs"]
        audit_details = database["audit_details"]
        ensure_cleaning_run_indexes(cleaning_runs)
        _ensure_audit_indexes(audit_runs, audit_details)
        initialize_system_status(status, dataset_version)

        completed_run = find_completed_run(cleaning_runs, dataset_version)
        if completed_run is not None:
            run_id = completed_run.get("runId")
            if not isinstance(run_id, str) or not run_id:
                raise RuntimeError("Completed cleaning run has no valid runId")
            reset_system_status(
                status,
                dataset_version=dataset_version,
                phase=SystemPhase.INDEXING,
                progress={"stage": "recommender_loading", "completed": 0, "total": None},
            )
            skipped = True
        else:
            reset_system_status(
                status,
                dataset_version=dataset_version,
                phase=SystemPhase.BOOTSTRAPPING,
                progress={"stage": "bootstrap", "completed": 0, "total": None},
            )
            transition_system_status(
                status,
                expected_phase=SystemPhase.BOOTSTRAPPING,
                next_phase=SystemPhase.CLEANING,
                dataset_version=dataset_version,
                progress={"stage": "cleaning_movies", "completed": 0, "total": None},
            )
            run_id = start_cleaning_run(cleaning_runs, dataset_version)
            _start_audit_run(audit_runs, run_id=run_id, dataset_version=dataset_version)
            recorder = AuditRecorder(audit_details, run_id)
            try:
                reviews = database["reviews"]
                rating_inferer: RatingInferer = lexical_fallback
                rating_batch_inferer: BatchRatingInferer | None = None
                missing_rating_count = reviews.count_documents({"rating": None})
                with OllamaSentimentClient(
                    settings.ollama_url,
                    settings.ollama_model,
                    request_timeout=settings.rating_request_timeout,
                ) as ollama:
                    if missing_rating_count:
                        if ollama.wait_until_available(settings.llm_wait_timeout):
                            rating_inferer = ollama.infer_with_fallback
                            rating_batch_inferer = ollama.infer_batch_with_fallback
                            logger.info(
                                "Ollama model %s ready; imputing in batches of %d with "
                                "concurrency %d",
                                settings.ollama_model,
                                settings.rating_batch_size,
                                settings.rating_concurrency,
                            )
                        else:
                            logger.warning(
                                "Ollama model %s unavailable after %s seconds; "
                                "using lexical fallback for missing ratings",
                                settings.ollama_model,
                                settings.llm_wait_timeout,
                            )
                    CleaningPipeline(
                        movies=database["movies"],
                        reviews=reviews,
                        audit=recorder,
                        rating_inferer=rating_inferer,
                        rating_batch_inferer=rating_batch_inferer,
                        rating_batch_size=settings.rating_batch_size,
                        rating_concurrency=settings.rating_concurrency,
                    ).run()
                _finish_audit_run(
                    audit_runs,
                    run_id=run_id,
                    status="completed",
                    metrics=dict(recorder.metrics),
                    sources=dict(recorder.sources),
                )
                transition_system_status(
                    status,
                    expected_phase=SystemPhase.CLEANING,
                    next_phase=SystemPhase.INDEXING,
                    dataset_version=dataset_version,
                    progress={
                        "stage": "recommender_loading",
                        "completed": 0,
                        "total": None,
                    },
                )
                complete_cleaning_run(cleaning_runs, run_id, dict(recorder.metrics))
            except Exception as error:
                recorder.flush()
                try:
                    _finish_audit_run(
                        audit_runs,
                        run_id=run_id,
                        status="failed",
                        metrics=dict(recorder.metrics),
                        sources=dict(recorder.sources),
                        error=str(error),
                    )
                except Exception:
                    logger.exception("Could not mark audit run %s as failed", run_id)
                cleaning_runs.update_one(
                    {"runId": run_id, "status": "running"},
                    {
                        "$set": {
                            "status": "failed",
                            "finishedAt": datetime.now(UTC),
                            "metrics": dict(recorder.metrics),
                            "error": str(error),
                        }
                    },
                )
                raise
            skipped = False

        event = asyncio.run(
            publish_clean_ready(
                settings.rabbitmq_url,
                run_id=run_id,
                dataset_version=dataset_version,
                skipped=skipped,
            )
        )
        logger.info(
            "Published %s for run %s (dataset %s, skipped=%s)",
            event["type"],
            run_id,
            dataset_version,
            skipped,
        )
        return event
    finally:
        client.close()


def _write_heartbeat(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(datetime.now(UTC).isoformat(), encoding="utf-8")


def _heartbeat_loop(path: Path, stop_event: threading.Event, interval: int) -> None:
    while not stop_event.is_set():
        _write_heartbeat(path)
        stop_event.wait(interval)


def main() -> None:
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    settings = Settings()
    stop_event = threading.Event()

    def request_stop(signum: int, frame: Any) -> None:
        del signum, frame
        stop_event.set()

    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)
    heartbeat = threading.Thread(
        target=_heartbeat_loop,
        args=(settings.heartbeat_file, stop_event, settings.heartbeat_interval),
        daemon=True,
    )
    heartbeat.start()
    try:
        run_once(settings)
        logger.info("Cleaning completed; keeping the worker heartbeat alive")
        stop_event.wait()
    finally:
        stop_event.set()
        heartbeat.join()


if __name__ == "__main__":
    main()
