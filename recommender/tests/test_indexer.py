from __future__ import annotations

from typing import Any
from unittest.mock import MagicMock

from bson import ObjectId

from recommender.indexer import build_artifacts_from_collections


def _sample_movies() -> list[dict[str, Any]]:
    return [
        {
            "_id": ObjectId("573a1390f29313caabcd0001"),
            "title": "Space Odyssey One",
            "year": 2010,
            "genres": ["Sci-Fi", "Adventure"],
            "directors": ["Jane Doe"],
            "cast": ["Actor A", "Actor B"],
            "plot": "Astronauts explore deep space anomalies near Jupiter.",
            "poster": "https://example.com/1.jpg",
            "imdb": {"rating": 8.5, "votes": 12000},
        },
        {
            "_id": ObjectId("573a1390f29313caabcd0002"),
            "title": "Deep Space Horizon",
            "year": 2014,
            "genres": ["Sci-Fi", "Adventure"],
            "directors": ["Jane Doe"],
            "cast": ["Actor A", "Actor C"],
            "plot": "A crew travels through deep space beyond Jupiter.",
            "poster": "https://example.com/2.jpg",
            "imdb": {"rating": 8.0, "votes": 9000},
        },
        {
            "_id": ObjectId("573a1390f29313caabcd0003"),
            "title": "Romantic Paris",
            "year": 2018,
            "genres": ["Romance", "Comedy"],
            "directors": ["John Smith"],
            "cast": ["Actor D", "Actor E"],
            "plot": "Two strangers fall in love in a Paris bakery.",
            "poster": "https://example.com/3.jpg",
            "imdb": {"rating": 7.2, "votes": 4000},
        },
        {
            "_id": ObjectId("573a1390f29313caabcd0004"),
            "title": "",
            "year": 2020,
            "genres": [],
            "directors": [],
            "cast": [],
            "plot": "",
            "poster": None,
            "imdb": {"rating": None, "votes": None},
        },
    ]


def _sample_reviews() -> list[dict[str, Any]]:
    return [
        {
            "userId": "usr_0001",
            "movieId": "573a1390f29313caabcd0001",
            "rating": 5,
        },
        {
            "userId": "usr_0002",
            "movieId": "573a1390f29313caabcd0001",
            "rating": 4,
        },
        {
            "userId": "usr_0002",
            "movieId": "573a1390f29313caabcd0002",
            "rating": 5,
        },
        {
            "userId": "usr_0003",
            "movieId": "573a1390f29313caabcd0003",
            "rating": 3,
        },
    ]


def test_build_artifacts_trains_svd_tfidf_and_baselines() -> None:
    movies_col = MagicMock()
    movies_col.find.return_value = _sample_movies()
    reviews_col = MagicMock()
    reviews_col.find.return_value = _sample_reviews()

    artifacts = build_artifacts_from_collections(
        movies_collection=movies_col,
        reviews_collection=reviews_col,
        dataset_version="sha256:test",
        top_n_user_recs=10,
        top_k_similar=5,
        svd_factors=10,
        svd_epochs=5,
    )

    assert artifacts.dataset_version == "sha256:test"
    assert artifacts.movies_count == 4
    assert artifacts.reviews_count == 4

    # usr_0001 rated movie ...0001, so it must be excluded from recommendations
    recs = artifacts.user_recs["usr_0001"]
    assert recs
    assert all(item["movie_id"] != "573a1390f29313caabcd0001" for item in recs)
    assert {"movie_id", "_id", "title", "poster", "genres", "year", "imdb_rating", "score"} <= set(
        recs[0].keys()
    )

    # Space Odyssey One should be most similar to Deep Space Horizon
    sim_1 = artifacts.similar_movies["573a1390f29313caabcd0001"]
    assert sim_1
    assert sim_1[0]["movie_id"] == "573a1390f29313caabcd0002"

    # Movie with empty metadata has no TF-IDF neighbors
    assert "573a1390f29313caabcd0004" not in artifacts.similar_movies

    # Baseline popular ranks Space Odyssey One first (highest rating and votes)
    assert artifacts.fallback_popular[0]["movie_id"] == "573a1390f29313caabcd0001"
    assert "Sci-Fi" in artifacts.genre_index
    assert artifacts.movie_primary_genre["573a1390f29313caabcd0001"] == "Sci-Fi"
