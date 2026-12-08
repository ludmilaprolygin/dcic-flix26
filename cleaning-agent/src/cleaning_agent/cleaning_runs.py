from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from pymongo import DESCENDING
from pymongo.collection import Collection

CLEANING_PIPELINE_VERSION = "5"


def ensure_cleaning_run_indexes(collection: Collection[dict[str, Any]]) -> None:
    collection.create_index(
        [
            ("datasetVersion", 1),
            ("pipelineVersion", 1),
            ("status", 1),
            ("finishedAt", DESCENDING),
        ],
        name="dataset_pipeline_status_finished",
    )


def find_completed_run(
    collection: Collection[dict[str, Any]],
    dataset_version: str,
    pipeline_version: str = CLEANING_PIPELINE_VERSION,
) -> dict[str, Any] | None:
    return collection.find_one(
        {
            "datasetVersion": dataset_version,
            "pipelineVersion": pipeline_version,
            "status": "completed",
        },
        sort=[("finishedAt", DESCENDING)],
    )


def start_cleaning_run(
    collection: Collection[dict[str, Any]],
    dataset_version: str,
    pipeline_version: str = CLEANING_PIPELINE_VERSION,
) -> str:
    run_id = str(uuid4())
    collection.insert_one(
        {
            "runId": run_id,
            "datasetVersion": dataset_version,
            "pipelineVersion": pipeline_version,
            "status": "running",
            "startedAt": datetime.now(UTC),
            "metrics": {},
        }
    )
    return run_id


def complete_cleaning_run(
    collection: Collection[dict[str, Any]],
    run_id: str,
    metrics: dict[str, int],
) -> None:
    result = collection.update_one(
        {"runId": run_id, "status": "running"},
        {
            "$set": {
                "status": "completed",
                "finishedAt": datetime.now(UTC),
                "metrics": metrics,
            }
        },
    )
    if result.matched_count != 1:
        raise RuntimeError(f"Cleaning run {run_id} was not found in running state")
