from unittest.mock import Mock

import pytest

from cleaning_agent.cleaning_runs import (
    CLEANING_PIPELINE_VERSION,
    complete_cleaning_run,
    ensure_cleaning_run_indexes,
    find_completed_run,
    start_cleaning_run,
)


def test_completed_run_is_matched_by_dataset_fingerprint() -> None:
    collection = Mock()
    completed = {"runId": "run-1", "status": "completed"}
    collection.find_one.return_value = completed

    result = find_completed_run(collection, "sha256:dataset-a")

    assert result is completed
    collection.find_one.assert_called_once_with(
        {
            "datasetVersion": "sha256:dataset-a",
            "pipelineVersion": CLEANING_PIPELINE_VERSION,
            "status": "completed",
        },
        sort=[("finishedAt", -1)],
    )


def test_start_and_complete_cleaning_run() -> None:
    collection = Mock()
    collection.update_one.return_value.matched_count = 1

    run_id = start_cleaning_run(collection, "sha256:dataset-a")
    inserted_run = collection.insert_one.call_args.args[0]
    assert inserted_run["runId"] == run_id
    assert inserted_run["pipelineVersion"] == CLEANING_PIPELINE_VERSION
    assert inserted_run["status"] == "running"

    complete_cleaning_run(collection, run_id, {"normalized_years": 2})

    update_filter, update = collection.update_one.call_args.args
    assert update_filter == {"runId": run_id, "status": "running"}
    assert update["$set"]["status"] == "completed"
    assert update["$set"]["metrics"] == {"normalized_years": 2}


def test_completion_fails_if_run_is_not_running() -> None:
    collection = Mock()
    collection.update_one.return_value.matched_count = 0

    with pytest.raises(RuntimeError, match="not found in running state"):
        complete_cleaning_run(collection, "run-1", {})


def test_cleaning_run_index_is_created() -> None:
    collection = Mock()

    ensure_cleaning_run_indexes(collection)

    collection.create_index.assert_called_once_with(
        [
            ("datasetVersion", 1),
            ("pipelineVersion", 1),
            ("status", 1),
            ("finishedAt", -1),
        ],
        name="dataset_pipeline_status_finished",
    )
