from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from pymongo import ReturnDocument
from pymongo.collection import Collection

STATUS_ID = "lifecycle"


def transition_to_ready(
    collection: Collection[dict[str, Any]],
    *,
    dataset_version: str | None = None,
) -> dict[str, Any] | None:
    """Transition `system_status` from INDEXING (or create if missing) to READY."""
    now = datetime.now(UTC)
    update_fields: dict[str, Any] = {
        "phase": "READY",
        "progress": None,
        "updatedAt": now,
    }
    if dataset_version is not None:
        update_fields["datasetVersion"] = dataset_version

    updated = collection.find_one_and_update(
        {"_id": STATUS_ID, "phase": "INDEXING"},
        {"$set": update_fields},
        return_document=ReturnDocument.AFTER,
    )
    if updated is not None:
        return updated

    current = collection.find_one({"_id": STATUS_ID})
    if current is None:
        collection.update_one(
            {"_id": STATUS_ID},
            {"$setOnInsert": update_fields},
            upsert=True,
        )
        return collection.find_one({"_id": STATUS_ID})
    return current


def update_indexing_progress(
    collection: Collection[dict[str, Any]],
    *,
    stage: str,
    completed: int = 0,
    total: int | None = None,
) -> None:
    collection.update_one(
        {"_id": STATUS_ID, "phase": "INDEXING"},
        {
            "$set": {
                "progress": {"stage": stage, "completed": completed, "total": total},
                "updatedAt": datetime.now(UTC),
            }
        },
    )
