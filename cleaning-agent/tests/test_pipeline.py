from datetime import UTC, datetime
from typing import Any, cast
from unittest.mock import Mock

from bson import ObjectId
from pymongo.collection import Collection

from cleaning_agent.audit import AuditRecorder
from cleaning_agent.pipeline import CleaningPipeline
from cleaning_agent.sentiment import SentimentAssessment, lexical_fallback


def test_pipeline_deduplicates_movies_votes_and_removes_spam_and_orphans() -> None:
    canonical_movie_id = ObjectId("65a000000000000000000001")
    duplicate_movie_id = ObjectId("65a000000000000000000002")
    missing_movie_id = ObjectId("65a000000000000000000003")
    movie_collection = Mock()
    movie_collection.find.return_value = [
        {
            "_id": canonical_movie_id,
            "title": "  A Movie ",
            "year": 2000,
            "plot": "A plot",
            "genres": ["Drama"],
            "imdb": {"rating": 8},
        },
        {
            "_id": duplicate_movie_id,
            "title": "A Movie",
            "year": "2000",
            "genres": ["Drama"],
            "imdb": {"rating": 8.0},
        },
    ]

    review_collection = Mock()
    review_collection.find.return_value = [
        {
            "_id": ObjectId("65a000000000000000000011"),
            "movie_id": duplicate_movie_id,
            "user_id": "usr_1",
            "date": datetime(2024, 1, 1, tzinfo=UTC),
            "comment": "Older review",
        },
        {
            "_id": ObjectId("65a000000000000000000012"),
            "movie_id": duplicate_movie_id,
            "user_id": "usr_1",
            "date": "2025-01-01T00:00:00Z",
            "comment": "Newer review",
            "rating": None,
        },
        {
            "_id": ObjectId("65a000000000000000000013"),
            "movie_id": missing_movie_id,
            "user_id": "usr_2",
            "comment": "Orphan",
        },
        {
            "_id": ObjectId("65a000000000000000000014"),
            "movie_id": canonical_movie_id,
            "user_id": "usr_3",
            "comment": "...",
        },
        {
            "_id": ObjectId("65a000000000000000000015"),
            "movie_id": canonical_movie_id,
            "user_id": " ",
            "comment": "Review with no user",
        },
    ]
    audit_collection = Mock()
    recorder = AuditRecorder(cast(Collection[dict[str, Any]], audit_collection), "run-1")

    CleaningPipeline(
        movies=cast(Collection[dict[str, Any]], movie_collection),
        reviews=cast(Collection[dict[str, Any]], review_collection),
        audit=recorder,
        rating_inferer=lambda comment: SentimentAssessment(
            rating=4,
            reason=f"Sentiment inferred from: {comment}",
            source="llm",
            llm_model="qwen2.5:1.5b",
        ),
    ).run()

    movie_collection.delete_one.assert_called_once_with({"_id": duplicate_movie_id})
    removed_review_ids = {
        call.args[0]["_id"] for call in review_collection.delete_one.call_args_list
    }
    assert removed_review_ids == {
        ObjectId("65a000000000000000000011"),
        ObjectId("65a000000000000000000013"),
        ObjectId("65a000000000000000000014"),
        ObjectId("65a000000000000000000015"),
    }
    review_collection.update_one.assert_called_once()
    review_update = review_collection.update_one.call_args.args[1]
    assert "date" not in review_update["$set"]
    assert "date" in review_update["$unset"]
    assert review_update["$set"]["createdAt"] == datetime(2025, 1, 1, tzinfo=UTC)
    assert review_update["$set"]["rating"] == 4
    assert recorder.metrics["movies.dedupe"] == 1
    assert recorder.metrics["reviews.duplicate_vote"] == 1
    assert recorder.metrics["reviews.orphan"] == 1
    assert recorder.metrics["reviews.spam"] == 1
    assert recorder.metrics["reviews.schema"] == 1
    assert recorder.metrics["reviews.invalid"] == 1
    assert recorder.metrics["reviews.rating_imputed"] == 1
    assert recorder.sources["llm"] == 1

    audit_entries = [
        entry
        for insert_call in audit_collection.insert_many.call_args_list
        for entry in insert_call.args[0]
    ]
    assert {entry["ruleId"] for entry in audit_entries} >= {
        "movies.dedupe",
        "reviews.duplicate_vote",
        "reviews.orphan",
        "reviews.spam",
        "reviews.invalid",
        "reviews.rating_imputed",
    }
    imputation = next(entry for entry in audit_entries if entry["ruleId"] == "reviews.rating_imputed")
    assert imputation["source"] == "llm"
    assert imputation["llmModel"] == "qwen2.5:1.5b"
    assert imputation["before"] is None
    assert imputation["after"] == 4


def test_pipeline_uses_deterministic_fallback_for_null_rating() -> None:
    movie_id = ObjectId("65a000000000000000000021")
    movie_collection = Mock()
    movie_collection.find.return_value = [{"_id": movie_id, "title": "A Movie", "year": 2000}]
    review_collection = Mock()
    review_collection.find.return_value = [
        {
            "_id": ObjectId("65a000000000000000000022"),
            "movieId": str(movie_id),
            "userId": "usr_1",
            "comment": "A wonderful movie",
            "rating": None,
        }
    ]
    audit_collection = Mock()
    recorder = AuditRecorder(cast(Collection[dict[str, Any]], audit_collection), "run-2")

    CleaningPipeline(
        movies=cast(Collection[dict[str, Any]], movie_collection),
        reviews=cast(Collection[dict[str, Any]], review_collection),
        audit=recorder,
        rating_inferer=lexical_fallback,
    ).run()

    persisted_rating = review_collection.update_one.call_args.args[1]["$set"]["rating"]
    assert persisted_rating == 4
    assert 1 <= persisted_rating <= 5
    assert recorder.sources["fallback"] == 1
