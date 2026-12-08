from __future__ import annotations

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from typing import Any

from pymongo.collection import Collection

from cleaning_agent.audit import AuditRecorder
from cleaning_agent.cleaning_rules import (
    comparable_values_equal,
    is_spam_comment,
    normalize_genres,
    normalize_imdb_rating,
    normalize_review_date,
    normalize_review_rating,
    normalize_runtime,
    normalize_title,
    normalize_year,
)
from cleaning_agent.sentiment import BatchRatingInferer, RatingInferer, SentimentAssessment

_MOVIE_COMPLETENESS_FIELDS = (
    "plot",
    "fullplot",
    "runtime",
    "genres",
    "directors",
    "cast",
    "poster",
)


def _id_string(value: Any) -> str:
    if isinstance(value, dict) and "$oid" in value:
        return str(value["$oid"])
    return str(value)


def _movie_richness(movie: dict[str, Any]) -> int:
    score = sum(bool(movie.get(field)) for field in _MOVIE_COMPLETENESS_FIELDS)
    imdb = movie.get("imdb")
    if isinstance(imdb, dict) and imdb.get("rating") is not None:
        score += 1
    return score


def _review_date(review: dict[str, Any]) -> datetime | None:
    return normalize_review_date(review.get("createdAt", review.get("date")))


class CleaningPipeline:
    def __init__(
        self,
        *,
        movies: Collection[dict[str, Any]],
        reviews: Collection[dict[str, Any]],
        audit: AuditRecorder,
        rating_inferer: RatingInferer,
        rating_batch_inferer: BatchRatingInferer | None = None,
        rating_batch_size: int = 2,
        rating_concurrency: int = 1,
    ) -> None:
        if rating_batch_size < 1:
            raise ValueError("rating_batch_size must be greater than zero")
        if rating_concurrency < 1:
            raise ValueError("rating_concurrency must be greater than zero")
        self._movies = movies
        self._reviews = reviews
        self._audit = audit
        self._rating_inferer = rating_inferer
        self._rating_batch_inferer = rating_batch_inferer
        self._rating_batch_size = rating_batch_size
        self._rating_concurrency = rating_concurrency

    def run(self) -> None:
        canonical_movie_ids, duplicate_movie_ids = self._normalize_and_deduplicate_movies()
        self._clean_reviews(canonical_movie_ids, duplicate_movie_ids)
        self._audit.flush()

    def _normalize_and_deduplicate_movies(self) -> tuple[dict[str, Any], dict[str, Any]]:
        normalized_movies: list[dict[str, Any]] = []
        current_year = datetime.now(UTC).year + 1

        for movie in self._movies.find({}):
            updates: dict[str, Any] = {}
            title = normalize_title(movie.get("title"))
            if not comparable_values_equal(movie.get("title"), title):
                updates["title"] = title
                self._record(
                    "movies.title",
                    "movie",
                    movie["_id"],
                    "title",
                    movie.get("title"),
                    title,
                    "Trimmed leading, trailing, and repeated whitespace.",
                )

            for field, normalizer, rule_id, reason in (
                (
                    "year",
                    lambda value: normalize_year(value, current_year=current_year),
                    "movies.year",
                    "Converted the year to a valid integer or null.",
                ),
                (
                    "runtime",
                    normalize_runtime,
                    "movies.runtime",
                    "Converted runtime to a positive integer or null.",
                ),
                (
                    "genres",
                    normalize_genres,
                    "movies.genres",
                    "Converted genres to a trimmed, deduplicated string list.",
                ),
            ):
                before = movie.get(field)
                after = normalizer(before)
                if not comparable_values_equal(before, after):
                    updates[field] = after
                    self._record(
                        rule_id,
                        "movie",
                        movie["_id"],
                        field,
                        before,
                        after,
                        reason,
                    )

            imdb = movie.get("imdb")
            before_rating = imdb.get("rating") if isinstance(imdb, dict) else None
            after_rating = normalize_imdb_rating(before_rating)
            if not comparable_values_equal(before_rating, after_rating):
                if isinstance(imdb, dict):
                    updates["imdb.rating"] = after_rating
                else:
                    updates["imdb"] = {"rating": after_rating}
                self._record(
                    "movies.imdb",
                    "movie",
                    movie["_id"],
                    "imdb.rating",
                    before_rating,
                    after_rating,
                    "Converted the IMDb rating to a number in the 0..10 range or null.",
                )

            if updates:
                self._movies.update_one({"_id": movie["_id"]}, {"$set": updates})
                normalized_movie = dict(movie)
                for field, value in updates.items():
                    if field == "imdb.rating":
                        normalized_movie.setdefault("imdb", {})["rating"] = value
                    elif field == "imdb":
                        normalized_movie["imdb"] = value
                    else:
                        normalized_movie[field] = value
                normalized_movies.append(normalized_movie)
            else:
                normalized_movies.append(movie)

        duplicate_groups: dict[tuple[str, int], list[dict[str, Any]]] = defaultdict(list)
        for movie in normalized_movies:
            title = movie.get("title")
            year = movie.get("year")
            if isinstance(title, str) and isinstance(year, int) and not isinstance(year, bool):
                duplicate_groups[(title.casefold(), year)].append(movie)

        duplicate_movie_ids: dict[str, Any] = {}
        retained_ids: dict[str, Any] = {}
        for group in duplicate_groups.values():
            canonical = min(
                group,
                key=lambda movie: (-_movie_richness(movie), _id_string(movie["_id"])),
            )
            retained_ids[_id_string(canonical["_id"])] = canonical["_id"]
            for redundant in group:
                if redundant["_id"] == canonical["_id"]:
                    continue
                duplicate_movie_ids[_id_string(redundant["_id"])] = canonical["_id"]
                self._record(
                    "movies.dedupe",
                    "movie",
                    redundant["_id"],
                    "document",
                    redundant,
                    None,
                    "Kept the most complete record; ties use the lexicographically smallest _id.",
                )
                self._movies.delete_one({"_id": redundant["_id"]})

        # Movies without a usable title/year are retained and cannot be safely
        # classified as duplicates.
        for movie in normalized_movies:
            if _id_string(movie["_id"]) not in duplicate_movie_ids:
                retained_ids[_id_string(movie["_id"])] = movie["_id"]
        self._audit.flush()
        return retained_ids, duplicate_movie_ids

    def _clean_reviews(
        self,
        canonical_movie_ids: dict[str, Any],
        duplicate_movie_ids: dict[str, Any],
    ) -> None:
        grouped_reviews: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
        valid_reviews: list[tuple[dict[str, Any], dict[str, Any]]] = []
        rating_normalizations: dict[str, tuple[Any, Any]] = {}

        for review in self._reviews.find({}):
            if is_spam_comment(review.get("comment")):
                self._record(
                    "reviews.spam",
                    "review",
                    review["_id"],
                    "document",
                    review,
                    None,
                    "Comment is empty, placeholder text, or punctuation without useful content.",
                )
                self._reviews.delete_one({"_id": review["_id"]})
                continue

            user_value = review.get("userId", review.get("user_id"))
            if user_value is None or not str(user_value).strip():
                self._record(
                    "reviews.invalid",
                    "review",
                    review["_id"],
                    "userId",
                    user_value,
                    None,
                    "A review without a usable user identifier cannot represent a vote.",
                )
                self._reviews.delete_one({"_id": review["_id"]})
                continue

            updates: dict[str, Any] = {}
            review_key = _id_string(review["_id"])
            before_rating = review.get("rating")
            normalized_rating = normalize_review_rating(before_rating)
            if not comparable_values_equal(before_rating, normalized_rating):
                review["rating"] = normalized_rating
                updates["rating"] = normalized_rating
                rating_normalizations[review_key] = (before_rating, normalized_rating)
            original_date = review.get("createdAt", review.get("date"))
            parsed_date = normalize_review_date(original_date)
            if original_date is not None and not isinstance(original_date, datetime):
                date_field = "createdAt" if "createdAt" in review else "date"
                updates[date_field] = parsed_date
                self._record(
                    "reviews.date",
                    "review",
                    review["_id"],
                    date_field,
                    original_date,
                    parsed_date,
                    "Parsed the stored date as UTC or marked it invalid with null.",
                )
            elif original_date is None and "createdAt" in review:
                updates["createdAt"] = None
                if "date" in review:
                    self._record(
                        "reviews.date",
                        "review",
                        review["_id"],
                        "createdAt",
                        None,
                        None,
                        "No usable review date was present.",
                    )

            movie_field = "movieId" if "movieId" in review else "movie_id"
            movie_value = review.get(movie_field)
            movie_key = _id_string(movie_value) if movie_value is not None else ""
            canonical_movie_id = duplicate_movie_ids.get(movie_key, movie_value)
            canonical_key = (
                _id_string(canonical_movie_id) if canonical_movie_id is not None else ""
            )
            if movie_key in duplicate_movie_ids:
                normalized_reference = (
                    _id_string(canonical_movie_id)
                    if movie_field == "movieId"
                    else canonical_movie_id
                )
                self._record(
                    "reviews.movie_reference",
                    "review",
                    review["_id"],
                    movie_field,
                    movie_value,
                    normalized_reference,
                    "Redirected a reference from a duplicate movie to its canonical record.",
                )

            if canonical_key not in canonical_movie_ids:
                self._record(
                    "reviews.orphan",
                    "review",
                    review["_id"],
                    movie_field,
                    movie_value,
                    None,
                    "Referenced movie does not exist after movie deduplication.",
                )
                self._reviews.delete_one({"_id": review["_id"]})
                continue

            grouped_reviews[(str(user_value).strip(), canonical_key)].append(review)
            valid_reviews.append((review, updates))

        duplicate_review_ids: set[str] = set()
        for group in grouped_reviews.values():
            if len(group) < 2:
                continue
            winner = min(
                group,
                key=lambda review: (
                    -(_review_date(review).timestamp() if _review_date(review) else float("-inf")),
                    _id_string(review["_id"]),
                ),
            )
            for review in group:
                if review["_id"] == winner["_id"]:
                    continue
                duplicate_review_ids.add(_id_string(review["_id"]))
                self._record(
                    "reviews.duplicate_vote",
                    "review",
                    review["_id"],
                    "document",
                    review,
                    None,
                    "Kept the latest dated vote; ties use the lexicographically smallest _id.",
                )
                self._reviews.delete_one({"_id": review["_id"]})

        rating_assessments: dict[str, SentimentAssessment] = {}
        if self._rating_batch_inferer is not None:
            pending_comments: list[str] = []
            seen_comments: set[str] = set()
            for review, _ in valid_reviews:
                if _id_string(review["_id"]) in duplicate_review_ids:
                    continue
                if review.get("rating") is not None:
                    continue
                comment = str(review.get("comment", ""))
                if comment in seen_comments:
                    continue
                seen_comments.add(comment)
                pending_comments.append(comment)
            rating_assessments = self._infer_comment_batches(pending_comments)

        for review, updates in valid_reviews:
            if _id_string(review["_id"]) in duplicate_review_ids:
                continue
            review_key = _id_string(review["_id"])
            if review_key in rating_normalizations:
                before_rating, coerced_rating = rating_normalizations[review_key]
                self._record(
                    "reviews.rating",
                    "review",
                    review["_id"],
                    "rating",
                    before_rating,
                    coerced_rating,
                    "Coerced the review rating to an integer from 1 to 5 or null when unrecoverable.",
                )
            rating = review.get("rating")
            if rating is None:
                assessment = rating_assessments.get(str(review.get("comment", "")))
                if assessment is None:
                    assessment = self._rating_inferer(str(review.get("comment", "")))
                if type(assessment.rating) is not int or not 1 <= assessment.rating <= 5:
                    raise ValueError("Inferred review rating must be an integer from 1 to 5")
                updates["rating"] = assessment.rating
                self._record(
                    "reviews.rating_imputed",
                    "review",
                    review["_id"],
                    "rating",
                    None,
                    assessment.rating,
                    assessment.reason,
                    source=assessment.source,
                    llm_model=assessment.llm_model,
                    confidence=assessment.confidence,
                )
            canonical_key = (
                _id_string(
                    duplicate_movie_ids.get(
                        _id_string(review.get("movieId", review.get("movie_id"))),
                        review.get("movieId", review.get("movie_id")),
                    )
                )
                if review.get("movieId", review.get("movie_id")) is not None
                else ""
            )
            user_value = review.get("userId", review.get("user_id"))
            before_schema = {
                field: review[field]
                for field in ("user_id", "movie_id", "date")
                if field in review
            }
            if user_value is not None and str(user_value).strip():
                updates["userId"] = str(user_value).strip()
            updates["movieId"] = canonical_key
            updates["createdAt"] = normalize_review_date(
                review.get("createdAt", review.get("date"))
            )
            unset_fields = {
                field: ""
                for field in ("user_id", "movie_id", "date")
                if field in review
            }
            for field in unset_fields:
                updates.pop(field, None)
            after_schema = {
                "userId": updates.get("userId", review.get("userId")),
                "movieId": updates["movieId"],
                "createdAt": updates["createdAt"],
            }
            if before_schema:
                self._record(
                    "reviews.schema",
                    "review",
                    review["_id"],
                    "schema",
                    before_schema,
                    after_schema,
                    "Migrated the seed review aliases to the canonical review schema.",
                )
            if updates or unset_fields:
                update: dict[str, Any] = {}
                if updates:
                    update["$set"] = updates
                if unset_fields:
                    update["$unset"] = unset_fields
                self._reviews.update_one({"_id": review["_id"]}, update)
        self._audit.flush()

    def _infer_comment_batches(
        self, comments: list[str]
    ) -> dict[str, SentimentAssessment]:
        assessments: dict[str, SentimentAssessment] = {}
        if not comments or self._rating_batch_inferer is None:
            return assessments

        batches = [
            comments[start : start + self._rating_batch_size]
            for start in range(0, len(comments), self._rating_batch_size)
        ]

        def infer(batch: list[str]) -> tuple[list[str], list[SentimentAssessment]]:
            assert self._rating_batch_inferer is not None
            return batch, self._rating_batch_inferer(batch)

        if self._rating_concurrency > 1 and len(batches) > 1:
            with ThreadPoolExecutor(max_workers=self._rating_concurrency) as executor:
                results = list(executor.map(infer, batches))
        else:
            results = [infer(batch) for batch in batches]

        for batch, batch_assessments in results:
            if len(batch_assessments) != len(batch):
                raise ValueError("Batch rating inferer must return one assessment per comment")
            for comment, assessment in zip(batch, batch_assessments, strict=True):
                if not isinstance(assessment, SentimentAssessment):
                    raise TypeError("Batch rating inferer returned an invalid assessment")
                assessments[comment] = assessment
        return assessments

    def _record(
        self,
        rule_id: str,
        entity: str,
        entity_id: Any,
        field: str,
        before: Any,
        after: Any,
        reason: str,
        *,
        source: str = "rule",
        llm_model: str | None = None,
        confidence: float | None = None,
    ) -> None:
        self._audit.record(
            rule_id=rule_id,
            entity=entity,
            entity_id=_id_string(entity_id),
            field=field,
            before=before,
            after=after,
            reason=reason,
            source=source,
            llm_model=llm_model,
            confidence=confidence,
        )
