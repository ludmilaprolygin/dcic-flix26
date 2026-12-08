from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from recommender.app import app, asgi_app
from recommender.artifacts import RecommenderArtifacts
from recommender.config import Settings
from recommender.service import RecommenderService


def _make_item(movie_id: str, title: str, genres: list[str], score: float) -> dict:
    return {
        "movie_id": movie_id,
        "_id": movie_id,
        "movieId": movie_id,
        "title": title,
        "poster": None,
        "genres": genres,
        "year": 2020,
        "imdb_rating": 7.5,
        "score": score,
    }


def _configure_ready_service(tmp_path: Path) -> RecommenderService:
    service = RecommenderService(Settings(artifacts_dir=tmp_path))
    artifacts = RecommenderArtifacts(
        user_recs={
            "usr_0001": [_make_item("m2", "Personal Pick", ["Drama"], 4.8)],
        },
        similar_movies={
            "m1": [_make_item("m2", "Similar Drama", ["Drama"], 0.91)],
        },
        fallback_popular=[
            _make_item("m1", "Popular One", ["Drama"], 8.5),
            _make_item("m3", "Popular Two", ["Comedy"], 8.0),
        ],
        genre_index={
            "Drama": [
                _make_item("m4", "Top Drama", ["Drama"], 8.2),
                _make_item("m5", "No Neighbor Drama", ["Drama"], 7.0),
            ]
        },
        movie_primary_genre={"m1": "Drama", "m5": "Drama"},
        dataset_version="sha256:test",
        trained_at="2026-12-08T12:00:00Z",
        movies_count=5,
        reviews_count=1,
    )
    service._artifacts = artifacts
    service._source = "trained"
    return service


def test_endpoints_return_503_before_ready(tmp_path: Path) -> None:
    app.state.service = RecommenderService(Settings(artifacts_dir=tmp_path))
    client = TestClient(asgi_app, raise_server_exceptions=False)

    assert client.get("/healthz").status_code == 200
    assert client.get("/recommendations/usr_0001").status_code == 503
    assert client.get("/similar/m1").status_code == 503


def test_personalized_similar_and_fallbacks(tmp_path: Path) -> None:
    app.state.service = _configure_ready_service(tmp_path)
    client = TestClient(asgi_app)

    # Personalized user
    r_user = client.get("/recommendations/usr_0001?limit=5")
    assert r_user.status_code == 200
    body_user = r_user.json()
    assert body_user["personalized"] is True
    assert body_user["is_fallback"] is False
    assert body_user["items"][0]["movie_id"] == "m2"

    # Unknown user -> fallback popular (never 404/500)
    r_unknown_user = client.get("/recommendations/usr_9999?limit=2")
    assert r_unknown_user.status_code == 200
    body_unknown = r_unknown_user.json()
    assert body_unknown["personalized"] is False
    assert body_unknown["is_fallback"] is True
    assert len(body_unknown["items"]) == 2

    # Movie with TF-IDF neighbors
    r_sim = client.get("/similar/m1?limit=5")
    assert r_sim.status_code == 200
    assert r_sim.json()["is_fallback"] is False
    assert r_sim.json()["items"][0]["movie_id"] == "m2"

    # Movie without TF-IDF neighbors -> primary genre fallback (excluding self)
    r_no_neighbors = client.get("/similar/m5?limit=5")
    assert r_no_neighbors.status_code == 200
    body_no_neighbors = r_no_neighbors.json()
    assert body_no_neighbors["is_fallback"] is True
    assert [i["movie_id"] for i in body_no_neighbors["items"]] == ["m4"]

    # Unknown movie -> global popular fallback
    r_unknown_movie = client.get("/similar/000000000000000000000000?limit=2")
    assert r_unknown_movie.status_code == 200
    assert r_unknown_movie.json()["is_fallback"] is True
    assert len(r_unknown_movie.json()["items"]) == 2
