from typing import Any, cast
from unittest.mock import Mock

from pymongo.collection import Collection

from cleaning_agent.audit import AuditRecorder
from cleaning_agent.main import (
    _ensure_audit_indexes,
    _finish_audit_run,
    _start_audit_run,
)


def test_audit_recorder_persists_detail_and_tracks_rule_and_source_totals() -> None:
    collection = Mock()
    recorder = AuditRecorder(cast(Collection[dict[str, Any]], collection), "run-1")

    recorder.record(
        rule_id="reviews.rating_imputed",
        entity="review",
        entity_id="review-1",
        field="rating",
        before=None,
        after=4,
        reason="Positive sentiment.",
        source="llm",
        llm_model="qwen2.5:1.5b",
    )
    recorder.flush()

    detail = collection.insert_many.call_args.args[0][0]
    assert detail["runId"] == "run-1"
    assert detail["before"] is None
    assert detail["after"] == 4
    assert detail["source"] == "llm"
    assert detail["llmModel"] == "qwen2.5:1.5b"
    assert recorder.metrics == {"reviews.rating_imputed": 1}
    assert recorder.sources == {"llm": 1}


def test_audit_run_stores_macro_metrics_and_sources() -> None:
    collection = Mock()
    collection.update_one.return_value.matched_count = 1

    _start_audit_run(
        cast(Collection[dict[str, Any]], collection),
        run_id="run-1",
        dataset_version="sha256:dataset",
    )
    inserted = collection.insert_one.call_args.args[0]
    assert inserted["status"] == "running"
    assert inserted["sources"] == {}

    _finish_audit_run(
        cast(Collection[dict[str, Any]], collection),
        run_id="run-1",
        status="completed",
        metrics={"reviews.rating_imputed": 2},
        sources={"llm": 1, "fallback": 1},
    )
    query, update = collection.update_one.call_args.args
    assert query == {"runId": "run-1", "status": "running"}
    assert update["$set"]["metrics"] == {"reviews.rating_imputed": 2}
    assert update["$set"]["sources"] == {"llm": 1, "fallback": 1}


def test_audit_indexes_cover_run_lookup_and_rule_filtering() -> None:
    audit_runs = Mock()
    audit_details = Mock()

    _ensure_audit_indexes(
        cast(Collection[dict[str, Any]], audit_runs),
        cast(Collection[dict[str, Any]], audit_details),
    )

    audit_runs.create_index.assert_called_once_with(
        "runId",
        unique=True,
        name="run_id_unique",
    )
    audit_details.create_index.assert_called_once_with(
        [("runId", 1), ("ruleId", 1)],
        name="run_rule",
    )
