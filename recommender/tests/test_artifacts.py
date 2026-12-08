from __future__ import annotations

from pathlib import Path

from recommender.artifacts import (
    ARTIFACTS_FILENAME,
    METADATA_FILENAME,
    RecommenderArtifacts,
    load_artifacts,
    save_artifacts,
)


def test_save_and_load_artifacts_roundtrip(tmp_path: Path) -> None:
    artifacts = RecommenderArtifacts(
        user_recs={"usr_0001": [{"movie_id": "m1", "title": "Movie 1", "score": 4.5}]},
        similar_movies={"m1": [{"movie_id": "m2", "title": "Movie 2", "score": 0.8}]},
        fallback_popular=[{"movie_id": "m1", "title": "Movie 1", "score": 8.1}],
        genre_index={"Drama": [{"movie_id": "m1", "title": "Movie 1", "score": 8.1}]},
        movie_primary_genre={"m1": "Drama"},
        dataset_version="sha256:abc",
        trained_at="2026-12-08T12:00:00Z",
        movies_count=2,
        reviews_count=1,
    )

    save_artifacts(tmp_path, artifacts)
    assert (tmp_path / ARTIFACTS_FILENAME).is_file()
    assert (tmp_path / METADATA_FILENAME).is_file()

    loaded = load_artifacts(tmp_path)
    assert loaded is not None
    assert loaded.dataset_version == "sha256:abc"
    assert loaded.user_recs == artifacts.user_recs
    assert loaded.similar_movies == artifacts.similar_movies
    assert loaded.fallback_popular == artifacts.fallback_popular
    assert loaded.genre_index == artifacts.genre_index
    assert loaded.movie_primary_genre == artifacts.movie_primary_genre


def test_load_artifacts_returns_none_for_missing_or_corrupt(tmp_path: Path) -> None:
    assert load_artifacts(tmp_path) is None
    (tmp_path / ARTIFACTS_FILENAME).write_bytes(b"not-a-pickle")
    assert load_artifacts(tmp_path) is None
