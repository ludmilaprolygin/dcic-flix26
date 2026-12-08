from __future__ import annotations

import logging
import math
from datetime import UTC, datetime
from typing import Any

import numpy as np
from pymongo.collection import Collection
from sklearn.feature_extraction.text import TfidfVectorizer
from surprise import Dataset, Reader, SVD

from recommender.artifacts import RecommenderArtifacts

logger = logging.getLogger(__name__)


def _id_str(value: Any) -> str:
    if isinstance(value, dict) and "$oid" in value:
        return str(value["$oid"])
    return str(value)


def _finite_float(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)) and math.isfinite(float(value)):
        return float(value)
    return None


def _int_or_none(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return None


def _str_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(item).strip() for item in value if isinstance(item, str) and item.strip()]


def _movie_entry(movie: dict[str, Any], score: float) -> dict[str, Any]:
    movie_id = _id_str(movie["_id"])
    imdb = movie.get("imdb") if isinstance(movie.get("imdb"), dict) else {}
    return {
        "movie_id": movie_id,
        "_id": movie_id,
        "movieId": movie_id,
        "title": str(movie.get("title") or ""),
        "poster": movie.get("poster") if isinstance(movie.get("poster"), str) else None,
        "genres": _str_list(movie.get("genres")),
        "year": _int_or_none(movie.get("year")),
        "imdb_rating": _finite_float(imdb.get("rating")),
        "score": round(float(score), 4),
    }


def _build_soup(movie: dict[str, Any]) -> str:
    title = str(movie.get("title") or "").strip()
    genres = _str_list(movie.get("genres"))
    directors = _str_list(movie.get("directors"))
    cast = _str_list(movie.get("cast"))
    plot = str(movie.get("fullplot") or movie.get("plot") or "").strip()
    parts = [
        title,
        " ".join(genres),
        " ".join(genres),
        " ".join(directors),
        " ".join(cast[:8]),
        plot,
    ]
    return " ".join(part for part in parts if part)


def _build_baselines(
    movies: list[dict[str, Any]],
    fallback_limit: int,
) -> tuple[list[dict[str, Any]], dict[str, list[dict[str, Any]]], dict[str, str]]:
    ratings: list[float] = []
    votes: list[float] = []
    parsed_imdb: list[tuple[float | None, float | None]] = []

    for movie in movies:
        imdb = movie.get("imdb") if isinstance(movie.get("imdb"), dict) else {}
        r = _finite_float(imdb.get("rating"))
        v = _finite_float(imdb.get("votes"))
        if r is not None and 0.0 <= r <= 10.0:
            ratings.append(r)
        else:
            r = None
        if v is not None and v >= 0.0:
            votes.append(v)
        else:
            v = None
        parsed_imdb.append((r, v))

    c_mean = float(np.mean(ratings)) if ratings else 6.0
    m_min_votes = float(np.quantile(votes, 0.75)) if votes else 100.0
    if m_min_votes <= 0.0:
        m_min_votes = 1.0

    scored_movies: list[tuple[float, str, dict[str, Any]]] = []
    genre_buckets: dict[str, list[tuple[float, str, dict[str, Any]]]] = {}
    movie_primary_genre: dict[str, str] = {}

    for movie, (r, v) in zip(movies, parsed_imdb, strict=True):
        if r is not None and v is not None:
            wr = (v / (v + m_min_votes)) * r + (m_min_votes / (v + m_min_votes)) * c_mean
        elif r is not None:
            wr = (1.0 / (1.0 + m_min_votes)) * r + (m_min_votes / (1.0 + m_min_votes)) * c_mean
        else:
            wr = (m_min_votes / (m_min_votes + 1000.0)) * c_mean

        entry = _movie_entry(movie, wr)
        title_key = entry["title"].casefold()
        scored_movies.append((wr, title_key, entry))

        genres = entry["genres"]
        if genres:
            movie_primary_genre[entry["movie_id"]] = genres[0]
            for genre in genres:
                genre_buckets.setdefault(genre, []).append((wr, title_key, entry))

    scored_movies.sort(key=lambda item: (-item[0], item[1]))
    fallback_popular = [item[2] for item in scored_movies[:fallback_limit]]

    genre_index: dict[str, list[dict[str, Any]]] = {}
    for genre, bucket in genre_buckets.items():
        bucket.sort(key=lambda item: (-item[0], item[1]))
        genre_index[genre] = [item[2] for item in bucket[:fallback_limit]]

    return fallback_popular, genre_index, movie_primary_genre


def _train_svd_recommendations(
    movies_by_id: dict[str, dict[str, Any]],
    reviews: list[dict[str, Any]],
    fallback_popular: list[dict[str, Any]],
    *,
    top_n: int,
    n_factors: int,
    n_epochs: int,
    seed: int,
) -> dict[str, list[dict[str, Any]]]:
    raw_ratings: list[tuple[str, str, float, None]] = []
    rated_by_user: dict[str, set[str]] = {}

    for review in reviews:
        user_id = review.get("userId", review.get("user_id"))
        movie_val = review.get("movieId", review.get("movie_id"))
        rating = _finite_float(review.get("rating"))
        if not isinstance(user_id, str) or not user_id.strip() or movie_val is None:
            continue
        if rating is None or not (1.0 <= rating <= 5.0):
            continue
        uid = user_id.strip()
        mid = _id_str(movie_val)
        if mid not in movies_by_id:
            continue
        raw_ratings.append((uid, mid, rating, None))
        rated_by_user.setdefault(uid, set()).add(mid)

    if not raw_ratings:
        logger.warning("No valid ratings found for SVD training; user_recs will be empty")
        return {}

    dataset = Dataset(Reader(rating_scale=(1.0, 5.0)))
    trainset = dataset.construct_trainset(raw_ratings)
    algo = SVD(n_factors=n_factors, n_epochs=n_epochs, random_state=seed)
    algo.fit(trainset)

    mu = float(trainset.global_mean)
    bu = np.asarray(algo.bu, dtype=np.float32)
    bi = np.asarray(algo.bi, dtype=np.float32)
    pu = np.asarray(algo.pu, dtype=np.float32)
    qi = np.asarray(algo.qi, dtype=np.float32)

    n_items = trainset.n_items
    item_ids = [trainset.to_raw_iid(inner_iid) for inner_iid in range(n_items)]
    item_to_inner = {mid: inner_iid for inner_iid, mid in enumerate(item_ids)}
    item_entries = [movies_by_id[mid] for mid in item_ids]

    user_recs: dict[str, list[dict[str, Any]]] = {}
    n_users = trainset.n_users
    batch_size = 256
    k = min(top_n, n_items)

    for start in range(0, n_users, batch_size):
        end = min(start + batch_size, n_users)
        scores_batch = (mu + bu[start:end, None]) + bi[None, :] + (pu[start:end] @ qi.T)
        np.clip(scores_batch, 1.0, 5.0, out=scores_batch)

        for offset, inner_uid in enumerate(range(start, end)):
            uid = trainset.to_raw_uid(inner_uid)
            row = scores_batch[offset]
            seen = rated_by_user.get(uid, set())
            for mid in seen:
                inner_iid = item_to_inner.get(mid)
                if inner_iid is not None:
                    row[inner_iid] = -np.inf

            if k == 0:
                recs: list[dict[str, Any]] = []
            elif k < n_items:
                top_idx = np.argpartition(row, -k)[-k:]
                top_idx = top_idx[np.argsort(-row[top_idx])]
                recs = [
                    _movie_entry(item_entries[int(idx)], float(row[int(idx)]))
                    for idx in top_idx
                    if np.isfinite(row[int(idx)])
                ]
            else:
                top_idx = np.argsort(-row)
                recs = [
                    _movie_entry(item_entries[int(idx)], float(row[int(idx)]))
                    for idx in top_idx
                    if np.isfinite(row[int(idx)])
                ]

            if len(recs) < top_n:
                rec_ids = {item["movie_id"] for item in recs}
                for fb in fallback_popular:
                    fid = fb["movie_id"]
                    if fid not in seen and fid not in rec_ids:
                        recs.append(fb)
                        rec_ids.add(fid)
                        if len(recs) >= top_n:
                            break

            user_recs[uid] = recs

    return user_recs


def _build_tfidf_similarities(
    movies: list[dict[str, Any]],
    *,
    top_k: int,
) -> dict[str, list[dict[str, Any]]]:
    n_movies = len(movies)
    if n_movies <= 1:
        return {}

    soups = [_build_soup(movie) for movie in movies]
    min_df = 2 if n_movies >= 10 else 1
    vectorizer = TfidfVectorizer(
        stop_words="english",
        max_features=20_000,
        ngram_range=(1, 2),
        min_df=min_df,
        dtype=np.float32,
    )
    try:
        matrix = vectorizer.fit_transform(soups)
    except ValueError:
        logger.warning("TF-IDF vocabulary is empty; similar_movies will be empty")
        return {}

    row_norms = np.asarray(matrix.multiply(matrix).sum(axis=1)).ravel()
    similar_movies: dict[str, list[dict[str, Any]]] = {}
    batch_size = 512
    k = min(top_k, n_movies - 1)

    for start in range(0, n_movies, batch_size):
        end = min(start + batch_size, n_movies)
        sims_batch = (matrix[start:end] @ matrix.T).toarray()

        for offset, global_idx in enumerate(range(start, end)):
            movie_id = _id_str(movies[global_idx]["_id"])
            if row_norms[global_idx] <= 0.0:
                continue
            row = sims_batch[offset]
            row[global_idx] = -1.0

            if k < n_movies - 1:
                top_idx = np.argpartition(row, -k)[-k:]
                top_idx = top_idx[np.argsort(-row[top_idx])]
            else:
                top_idx = np.argsort(-row)

            neighbors = [
                _movie_entry(movies[int(idx)], float(row[int(idx)]))
                for idx in top_idx
                if row[int(idx)] > 0.0
            ]
            if neighbors:
                similar_movies[movie_id] = neighbors

    return similar_movies


def build_artifacts_from_collections(
    *,
    movies_collection: Collection[dict[str, Any]],
    reviews_collection: Collection[dict[str, Any]],
    dataset_version: str,
    top_n_user_recs: int = 50,
    top_k_similar: int = 50,
    fallback_limit: int = 100,
    svd_factors: int = 50,
    svd_epochs: int = 20,
    svd_seed: int = 42,
) -> RecommenderArtifacts:
    movie_projection = {
        "title": 1,
        "poster": 1,
        "genres": 1,
        "year": 1,
        "imdb": 1,
        "directors": 1,
        "cast": 1,
        "plot": 1,
        "fullplot": 1,
    }
    review_projection = {
        "userId": 1,
        "user_id": 1,
        "movieId": 1,
        "movie_id": 1,
        "rating": 1,
    }

    movies = list(movies_collection.find({}, movie_projection))
    reviews = list(reviews_collection.find({}, review_projection))
    logger.info("Loaded %d movies and %d reviews from MongoDB", len(movies), len(reviews))

    movies_by_id = {_id_str(movie["_id"]): movie for movie in movies}

    fallback_popular, genre_index, movie_primary_genre = _build_baselines(
        movies, fallback_limit=fallback_limit
    )
    user_recs = _train_svd_recommendations(
        movies_by_id,
        reviews,
        fallback_popular,
        top_n=top_n_user_recs,
        n_factors=svd_factors,
        n_epochs=svd_epochs,
        seed=svd_seed,
    )
    similar_movies = _build_tfidf_similarities(movies, top_k=top_k_similar)

    logger.info(
        "Built recommender artifacts: users=%d, similar=%d, popular=%d, genres=%d",
        len(user_recs),
        len(similar_movies),
        len(fallback_popular),
        len(genre_index),
    )

    return RecommenderArtifacts(
        user_recs=user_recs,
        similar_movies=similar_movies,
        fallback_popular=fallback_popular,
        genre_index=genre_index,
        movie_primary_genre=movie_primary_genre,
        dataset_version=dataset_version,
        trained_at=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        movies_count=len(movies),
        reviews_count=len(reviews),
    )
