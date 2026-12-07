from unittest.mock import Mock

import pytest

from cleaning_agent.system_status import (
    InvalidStatusTransition,
    SystemPhase,
    initialize_system_status,
    reset_system_status,
    transition_system_status,
)


def test_initialize_status_uses_insert_only_defaults() -> None:
    collection = Mock()
    collection.find_one.return_value = {"_id": "lifecycle", "phase": "READY"}

    status = initialize_system_status(collection, "dataset-v1")

    assert status["phase"] == "READY"
    collection.update_one.assert_called_once()
    args, kwargs = collection.update_one.call_args
    assert kwargs["upsert"] is True
    assert args[1]["$setOnInsert"]["phase"] == SystemPhase.BOOTSTRAPPING.value
    assert args[1]["$setOnInsert"]["datasetVersion"] == "dataset-v1"


def test_system_lifecycle_allows_every_sequential_phase_transition() -> None:
    collection = Mock()
    collection.find_one_and_update.side_effect = [
        {"_id": "lifecycle", "phase": SystemPhase.CLEANING.value},
        {"_id": "lifecycle", "phase": SystemPhase.INDEXING.value},
        {"_id": "lifecycle", "phase": SystemPhase.READY.value},
    ]

    for expected_phase, next_phase in (
        (SystemPhase.BOOTSTRAPPING, SystemPhase.CLEANING),
        (SystemPhase.CLEANING, SystemPhase.INDEXING),
        (SystemPhase.INDEXING, SystemPhase.READY),
    ):
        status = transition_system_status(
            collection,
            expected_phase=expected_phase,
            next_phase=next_phase,
            dataset_version="dataset-v1",
            progress={"stage": next_phase.value.lower()},
        )
        assert status["phase"] == next_phase.value


def test_transition_updates_only_expected_phase() -> None:
    collection = Mock()
    collection.find_one_and_update.return_value = {
        "_id": "lifecycle",
        "phase": "CLEANING",
    }

    result = transition_system_status(
        collection,
        expected_phase=SystemPhase.BOOTSTRAPPING,
        next_phase=SystemPhase.CLEANING,
        dataset_version="dataset-v1",
        progress={"stage": "cleaning", "completed": 0, "total": 10},
    )

    assert result["phase"] == "CLEANING"
    assert collection.find_one_and_update.call_args.args[0] == {
        "_id": "lifecycle",
        "phase": "BOOTSTRAPPING",
    }


def test_transition_rejects_skipping_a_phase() -> None:
    collection = Mock()

    with pytest.raises(InvalidStatusTransition, match="not allowed"):
        transition_system_status(
            collection,
            expected_phase=SystemPhase.BOOTSTRAPPING,
            next_phase=SystemPhase.INDEXING,
            dataset_version="dataset-v1",
            progress={},
        )

    collection.find_one_and_update.assert_not_called()


def test_transition_rejects_stale_phase() -> None:
    collection = Mock()
    collection.find_one_and_update.return_value = None
    collection.find_one.return_value = {"_id": "lifecycle", "phase": "INDEXING"}

    with pytest.raises(InvalidStatusTransition, match="found INDEXING"):
        transition_system_status(
            collection,
            expected_phase=SystemPhase.BOOTSTRAPPING,
            next_phase=SystemPhase.CLEANING,
            dataset_version="dataset-v1",
            progress={},
        )


def test_reset_status_can_return_a_previous_ready_run_to_indexing() -> None:
    collection = Mock()
    collection.find_one.return_value = {
        "_id": "lifecycle",
        "phase": SystemPhase.INDEXING.value,
    }

    status = reset_system_status(
        collection,
        dataset_version="dataset-v2",
        phase=SystemPhase.INDEXING,
        progress={"stage": "recommender_loading"},
    )

    assert status["phase"] == SystemPhase.INDEXING.value
    args, kwargs = collection.update_one.call_args
    assert args[1]["$set"]["datasetVersion"] == "dataset-v2"
    assert kwargs["upsert"] is True


def test_reset_status_rejects_cleaning_or_ready_phase() -> None:
    collection = Mock()

    with pytest.raises(InvalidStatusTransition, match="Cannot reset"):
        reset_system_status(
            collection,
            dataset_version="dataset-v1",
            phase=SystemPhase.READY,
            progress={},
        )

    collection.update_one.assert_not_called()
