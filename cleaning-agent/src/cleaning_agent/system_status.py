from __future__ import annotations

from datetime import UTC, datetime
from enum import StrEnum
from typing import Any

from pymongo import ReturnDocument
from pymongo.collection import Collection

STATUS_ID = "lifecycle"


class SystemPhase(StrEnum):
    BOOTSTRAPPING = "BOOTSTRAPPING"
    CLEANING = "CLEANING"
    INDEXING = "INDEXING"
    READY = "READY"


_ALLOWED_TRANSITIONS = {
    SystemPhase.BOOTSTRAPPING: SystemPhase.CLEANING,
    SystemPhase.CLEANING: SystemPhase.INDEXING,
    SystemPhase.INDEXING: SystemPhase.READY,
}


class InvalidStatusTransition(ValueError):
    pass


def initialize_system_status(
    collection: Collection[dict[str, Any]],
    dataset_version: str,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    collection.update_one(
        {"_id": STATUS_ID},
        {
            "$setOnInsert": {
                "phase": SystemPhase.BOOTSTRAPPING.value,
                "datasetVersion": dataset_version,
                "updatedAt": now,
                "progress": {"stage": "bootstrap", "completed": 0, "total": None},
            }
        },
        upsert=True,
    )
    status = collection.find_one({"_id": STATUS_ID})
    if status is None:
        raise RuntimeError("MongoDB did not return the initialized system status")
    return status


def reset_system_status(
    collection: Collection[dict[str, Any]],
    *,
    dataset_version: str,
    phase: SystemPhase,
    progress: dict[str, Any],
) -> dict[str, Any]:
    if phase not in {SystemPhase.BOOTSTRAPPING, SystemPhase.INDEXING}:
        raise InvalidStatusTransition(f"Cannot reset system status directly to {phase.value}")

    collection.update_one(
        {"_id": STATUS_ID},
        {
            "$set": {
                "phase": phase.value,
                "datasetVersion": dataset_version,
                "updatedAt": datetime.now(UTC),
                "progress": progress,
            }
        },
        upsert=True,
    )
    status = collection.find_one({"_id": STATUS_ID})
    if status is None:
        raise RuntimeError("MongoDB did not return the reset system status")
    return status


def transition_system_status(
    collection: Collection[dict[str, Any]],
    *,
    expected_phase: SystemPhase,
    next_phase: SystemPhase,
    dataset_version: str,
    progress: dict[str, Any],
) -> dict[str, Any]:
    if _ALLOWED_TRANSITIONS.get(expected_phase) != next_phase:
        raise InvalidStatusTransition(
            f"Transition {expected_phase.value} -> {next_phase.value} is not allowed"
        )

    updated = collection.find_one_and_update(
        {"_id": STATUS_ID, "phase": expected_phase.value},
        {
            "$set": {
                "phase": next_phase.value,
                "datasetVersion": dataset_version,
                "updatedAt": datetime.now(UTC),
                "progress": progress,
            }
        },
        return_document=ReturnDocument.AFTER,
    )
    if updated is not None:
        return updated

    current = collection.find_one({"_id": STATUS_ID})
    if current is not None and current.get("phase") == next_phase.value:
        return current
    current_phase = current.get("phase") if current is not None else "missing"
    raise InvalidStatusTransition(
        f"Expected phase {expected_phase.value}, found {current_phase}"
    )
