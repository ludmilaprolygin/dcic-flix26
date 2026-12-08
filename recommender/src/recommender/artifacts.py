from __future__ import annotations

import logging
import os
import pickle
from dataclasses import dataclass
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

ARTIFACTS_FILENAME = "recommender_artifacts.pkl"
METADATA_FILENAME = "metadata.json"
ARTIFACT_SCHEMA_VERSION = 1


@dataclass(slots=True)
class RecommenderArtifacts:
    user_recs: dict[str, list[dict[str, Any]]]
    similar_movies: dict[str, list[dict[str, Any]]]
    fallback_popular: list[dict[str, Any]]
    genre_index: dict[str, list[dict[str, Any]]]
    movie_primary_genre: dict[str, str]
    dataset_version: str
    trained_at: str
    movies_count: int
    reviews_count: int
    schema_version: int = ARTIFACT_SCHEMA_VERSION


def _fsync_and_replace(tmp_path: Path, target_path: Path) -> None:
    with tmp_path.open("rb") as fh:
        os.fsync(fh.fileno())
    os.replace(tmp_path, target_path)


def save_artifacts(artifacts_dir: Path, artifacts: RecommenderArtifacts) -> Path:
    """Persist precomputed dictionaries atomically to `artifacts_dir`."""
    artifacts_dir.mkdir(parents=True, exist_ok=True)
    target = artifacts_dir / ARTIFACTS_FILENAME
    tmp = artifacts_dir / f".{ARTIFACTS_FILENAME}.tmp.{os.getpid()}"
    payload = {
        "schema_version": artifacts.schema_version,
        "dataset_version": artifacts.dataset_version,
        "trained_at": artifacts.trained_at,
        "movies_count": artifacts.movies_count,
        "reviews_count": artifacts.reviews_count,
        "user_recs": artifacts.user_recs,
        "similar_movies": artifacts.similar_movies,
        "fallback_popular": artifacts.fallback_popular,
        "genre_index": artifacts.genre_index,
        "movie_primary_genre": artifacts.movie_primary_genre,
    }
    try:
        with tmp.open("wb") as fh:
            pickle.dump(payload, fh, protocol=pickle.HIGHEST_PROTOCOL)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, target)
    except Exception:
        if tmp.exists():
            tmp.unlink(missing_ok=True)
        raise

    meta_target = artifacts_dir / METADATA_FILENAME
    meta_tmp = artifacts_dir / f".{METADATA_FILENAME}.tmp.{os.getpid()}"
    import json

    meta_payload = {
        "schema_version": artifacts.schema_version,
        "dataset_version": artifacts.dataset_version,
        "trained_at": artifacts.trained_at,
        "movies_count": artifacts.movies_count,
        "reviews_count": artifacts.reviews_count,
        "users_indexed": len(artifacts.user_recs),
        "similar_indexed": len(artifacts.similar_movies),
        "fallback_count": len(artifacts.fallback_popular),
    }
    try:
        meta_tmp.write_text(json.dumps(meta_payload, indent=2), encoding="utf-8")
        _fsync_and_replace(meta_tmp, meta_target)
    except Exception:
        if meta_tmp.exists():
            meta_tmp.unlink(missing_ok=True)
        raise

    return target


def load_artifacts(artifacts_dir: Path) -> RecommenderArtifacts | None:
    """Load and validate persisted artifacts from `artifacts_dir` if present."""
    target = artifacts_dir / ARTIFACTS_FILENAME
    if not target.is_file():
        return None
    try:
        with target.open("rb") as fh:
            data = pickle.load(fh)
        if not isinstance(data, dict):
            logger.warning("Invalid artifact container type in %s", target)
            return None
        if data.get("schema_version") != ARTIFACT_SCHEMA_VERSION:
            logger.warning("Incompatible artifact schema version in %s", target)
            return None
        required = (
            "user_recs",
            "similar_movies",
            "fallback_popular",
            "genre_index",
            "movie_primary_genre",
            "dataset_version",
            "trained_at",
        )
        if not all(key in data for key in required):
            logger.warning("Incomplete artifact keys in %s", target)
            return None
        if not isinstance(data["user_recs"], dict) or not isinstance(data["similar_movies"], dict):
            return None
        if not isinstance(data["fallback_popular"], list) or not isinstance(
            data["genre_index"], dict
        ):
            return None
        return RecommenderArtifacts(
            user_recs=data["user_recs"],
            similar_movies=data["similar_movies"],
            fallback_popular=data["fallback_popular"],
            genre_index=data["genre_index"],
            movie_primary_genre=data["movie_primary_genre"],
            dataset_version=str(data["dataset_version"]),
            trained_at=str(data["trained_at"]),
            movies_count=int(data.get("movies_count", len(data["similar_movies"]))),
            reviews_count=int(data.get("reviews_count", 0)),
            schema_version=ARTIFACT_SCHEMA_VERSION,
        )
    except Exception as exc:
        logger.warning("Failed to load recommender artifacts from %s: %s", target, exc)
        return None
