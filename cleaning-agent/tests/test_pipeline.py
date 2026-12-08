from datetime import UTC, datetime
from typing import Any, cast
from unittest.mock import Mock

import pytest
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


def test_pipeline_batches_missing_rating_inference_and_maps_results_by_review() -> None:
    movie_id = ObjectId("65a000000000000000000031")
    positive_id = ObjectId("65a000000000000000000032")
    negative_id = ObjectId("65a000000000000000000033")
    movie_collection = Mock()
    movie_collection.find.return_value = [{"_id": movie_id, "title": "A Movie", "year": 2000}]
    review_collection = Mock()
    review_collection.find.return_value = [
        {
            "_id": positive_id,
            "movieId": str(movie_id),
            "userId": "usr_1",
            "comment": "A wonderful movie",
            "rating": None,
        },
        {
            "_id": negative_id,
            "movieId": str(movie_id),
            "userId": "usr_2",
            "comment": "A terrible movie",
            "rating": None,
        },
    ]
    audit_collection = Mock()
    recorder = AuditRecorder(cast(Collection[dict[str, Any]], audit_collection), "run-3")

    def infer_batch(comments: list[str]) -> list[SentimentAssessment]:
        assert comments == ["A wonderful movie", "A terrible movie"]
        return [
            SentimentAssessment(rating=5, reason="Positive", source="llm"),
            SentimentAssessment(rating=1, reason="Negative", source="llm"),
        ]

    CleaningPipeline(
        movies=cast(Collection[dict[str, Any]], movie_collection),
        reviews=cast(Collection[dict[str, Any]], review_collection),
        audit=recorder,
        rating_inferer=lexical_fallback,
        rating_batch_inferer=infer_batch,
    ).run()

    persisted_ratings = {
        call.args[0]["_id"]: call.args[1]["$set"]["rating"]
        for call in review_collection.update_one.call_args_list
    }
    assert persisted_ratings == {positive_id: 5, negative_id: 1}
    assert recorder.sources["llm"] == 2


def test_pipeline_caps_ollama_batch_size_at_two() -> None:
    movie_id = ObjectId("65a000000000000000000041")
    comments = [f"Review number {index}" for index in range(5)]
    movie_collection = Mock()
    movie_collection.find.return_value = [{"_id": movie_id, "title": "A Movie", "year": 2000}]
    review_collection = Mock()
    review_collection.find.return_value = [
        {
            "_id": ObjectId(f"65a0000000000000000000{index + 50:02d}"),
            "movieId": str(movie_id),
            "userId": f"usr_{index}",
            "comment": comment,
            "rating": None,
        }
        for index, comment in enumerate(comments)
    ]
    audit_collection = Mock()
    recorder = AuditRecorder(cast(Collection[dict[str, Any]], audit_collection), "run-4")
    batch_sizes: list[int] = []

    def infer_batch(batch_comments: list[str]) -> list[SentimentAssessment]:
        batch_sizes.append(len(batch_comments))
        return [
            SentimentAssessment(rating=3, reason="Neutral", source="llm")
            for _ in batch_comments
        ]

    CleaningPipeline(
        movies=cast(Collection[dict[str, Any]], movie_collection),
        reviews=cast(Collection[dict[str, Any]], review_collection),
        audit=recorder,
        rating_inferer=lexical_fallback,
        rating_batch_inferer=infer_batch,
    ).run()

    assert batch_sizes == [2, 2, 1]
    assert review_collection.update_one.call_count == len(comments)
    assert recorder.sources["llm"] == len(comments)


def test_pipeline_infers_identical_comments_only_once() -> None:
    movie_id = ObjectId("65a000000000000000000061")
    movie_collection = Mock()
    movie_collection.find.return_value = [{"_id": movie_id, "title": "A Movie", "year": 2000}]
    review_ids = [ObjectId(f"65a0000000000000000000{index:02d}") for index in range(62, 65)]
    review_collection = Mock()
    review_collection.find.return_value = [
        {
            "_id": review_id,
            "movieId": str(movie_id),
            "userId": f"usr_{index}",
            "comment": "A wonderful movie",
            "rating": None,
        }
        for index, review_id in enumerate(review_ids)
    ]
    audit_collection = Mock()
    recorder = AuditRecorder(cast(Collection[dict[str, Any]], audit_collection), "run-5")
    calls: list[list[str]] = []

    def infer_batch(comments: list[str]) -> list[SentimentAssessment]:
        calls.append(list(comments))
        return [SentimentAssessment(rating=5, reason="Positive", source="llm") for _ in comments]

    CleaningPipeline(
        movies=cast(Collection[dict[str, Any]], movie_collection),
        reviews=cast(Collection[dict[str, Any]], review_collection),
        audit=recorder,
        rating_inferer=lexical_fallback,
        rating_batch_inferer=infer_batch,
    ).run()

    assert calls == [["A wonderful movie"]]
    persisted_ratings = {
        call.args[0]["_id"]: call.args[1]["$set"]["rating"]
        for call in review_collection.update_one.call_args_list
    }
    assert persisted_ratings == {review_id: 5 for review_id in review_ids}
    assert recorder.metrics["reviews.rating_imputed"] == len(review_ids)


def test_pipeline_maps_concurrent_batches_back_to_each_comment() -> None:
    movie_id = ObjectId("65a000000000000000000071")
    comments = [f"Review comment {index}" for index in range(6)]
    expected_ratings = {comment: (index % 5) + 1 for index, comment in enumerate(comments)}
    movie_collection = Mock()
    movie_collection.find.return_value = [{"_id": movie_id, "title": "A Movie", "year": 2000}]
    review_collection = Mock()
    review_collection.find.return_value = [
        {
            "_id": ObjectId(f"65a0000000000000000000{index + 80:02d}"),
            "movieId": str(movie_id),
            "userId": f"usr_{index}",
            "comment": comment,
            "rating": None,
        }
        for index, comment in enumerate(comments)
    ]
    audit_collection = Mock()
    recorder = AuditRecorder(cast(Collection[dict[str, Any]], audit_collection), "run-6")

    def infer_batch(batch: list[str]) -> list[SentimentAssessment]:
        return [
            SentimentAssessment(rating=expected_ratings[comment], reason="r", source="llm")
            for comment in batch
        ]

    CleaningPipeline(
        movies=cast(Collection[dict[str, Any]], movie_collection),
        reviews=cast(Collection[dict[str, Any]], review_collection),
        audit=recorder,
        rating_inferer=lexical_fallback,
        rating_batch_inferer=infer_batch,
        rating_batch_size=2,
        rating_concurrency=3,
    ).run()

    persisted_ratings = {
        call.args[0]["_id"]: call.args[1]["$set"]["rating"]
        for call in review_collection.update_one.call_args_list
    }
    expected = {
        ObjectId(f"65a0000000000000000000{index + 80:02d}"): expected_ratings[comment]
        for index, comment in enumerate(comments)
    }
    assert persisted_ratings == expected
    assert recorder.sources["llm"] == len(comments)


def test_pipeline_normalizes_review_rating_types_and_imputes_invalid_ones() -> None:
    movie_id = ObjectId("65a000000000000000000091")
    string_id = ObjectId("65a000000000000000000092")
    out_of_range_id = ObjectId("65a000000000000000000093")
    movie_collection = Mock()
    movie_collection.find.return_value = [{"_id": movie_id, "title": "A Movie", "year": 2000}]
    review_collection = Mock()
    review_collection.find.return_value = [
        {
            "_id": string_id,
            "movieId": str(movie_id),
            "userId": "usr_1",
            "comment": "A wonderful movie",
            "rating": "4",
        },
        {
            "_id": out_of_range_id,
            "movieId": str(movie_id),
            "userId": "usr_2",
            "comment": "A wonderful movie",
            "rating": 10,
        },
    ]
    audit_collection = Mock()
    recorder = AuditRecorder(cast(Collection[dict[str, Any]], audit_collection), "run-7")

    CleaningPipeline(
        movies=cast(Collection[dict[str, Any]], movie_collection),
        reviews=cast(Collection[dict[str, Any]], review_collection),
        audit=recorder,
        rating_inferer=lexical_fallback,
    ).run()

    persisted = {
        call.args[0]["_id"]: call.args[1]["$set"]["rating"]
        for call in review_collection.update_one.call_args_list
    }
    assert persisted[string_id] == 4
    assert persisted[out_of_range_id] == 4
    assert recorder.metrics["reviews.rating"] == 2
    assert recorder.metrics["reviews.rating_imputed"] == 1


def test_pipeline_rejects_invalid_rating_concurrency() -> None:
    with pytest.raises(ValueError):
        CleaningPipeline(
            movies=cast(Collection[dict[str, Any]], Mock()),
            reviews=cast(Collection[dict[str, Any]], Mock()),
            audit=cast(AuditRecorder, Mock()),
            rating_inferer=lexical_fallback,
            rating_concurrency=0,
        )
