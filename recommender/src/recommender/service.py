from __future__ import annotations

import logging
import threading
from typing import Any, Literal

from pymongo import MongoClient

from recommender.artifacts import RecommenderArtifacts, load_artifacts, save_artifacts
from recommender.config import Settings
from recommender.indexer import build_artifacts_from_collections
from recommender.system_status import transition_to_ready, update_indexing_progress

logger = logging.getLogger(__name__)


class RecommenderService:
    """Thread-safe holder for precomputed in-memory recommendation indexes."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._lock = threading.Lock()
        self._artifacts: RecommenderArtifacts | None = None
        self._source: Literal["trained", "artifacts"] | None = None

    @property
    def ready(self) -> bool:
        return self._artifacts is not None

    @property
    def source(self) -> Literal["trained", "artifacts"] | None:
        return self._source

    @property
    def dataset_version(self) -> str | None:
        artifacts = self._artifacts
        return artifacts.dataset_version if artifacts is not None else None

    def status_snapshot(self) -> dict[str, Any]:
        artifacts = self._artifacts
        return {
            "ready": artifacts is not None,
            "source": self._source,
            "datasetVersion": artifacts.dataset_version if artifacts else None,
            "trainedAt": artifacts.trained_at if artifacts else None,
            "usersCount": len(artifacts.user_recs) if artifacts else 0,
            "moviesCount": artifacts.movies_count if artifacts else 0,
        }

    def try_warm_load(self) -> RecommenderArtifacts | None:
        """Load persisted artifacts from disk if valid, marking service ready."""
        with self._lock:
            loaded = load_artifacts(self._settings.artifacts_dir)
            if loaded is None:
                return None
            self._artifacts = loaded
            self._source = "artifacts"
            logger.info(
                "Loaded recommender artifacts from %s (datasetVersion=%s, users=%d, similar=%d)",
                self._settings.artifacts_dir,
                loaded.dataset_version,
                len(loaded.user_recs),
                len(loaded.similar_movies),
            )
            return loaded

    def mark_system_ready(self, dataset_version: str | None = None) -> None:
        client = MongoClient(self._settings.mongodb_uri, serverSelectionTimeoutMS=5_000)
        try:
            db = client.get_default_database()
            if db is not None:
                transition_to_ready(db["system_status"], dataset_version=dataset_version)
        finally:
            client.close()

    def handle_clean_ready(self, dataset_version: str) -> Literal["trained", "artifacts"]:
        """Build or reuse artifacts for `dataset_version`, persist them, and mark READY."""
        with self._lock:
            current = self._artifacts
            if current is not None and (
                current.dataset_version == dataset_version or dataset_version == "unknown"
            ):
                logger.info(
                    "Artifacts already loaded for datasetVersion=%s; skipping retrain",
                    current.dataset_version,
                )
                self.mark_system_ready(current.dataset_version)
                self._source = "artifacts"
                return "artifacts"

            client = MongoClient(self._settings.mongodb_uri, serverSelectionTimeoutMS=10_000)
            try:
                db = client.get_default_database()
                if db is None:
                    raise RuntimeError("MONGODB_URI must include a database name")
                status_col = db["system_status"]
                update_indexing_progress(status_col, stage="training_recommender", completed=0)

                artifacts = build_artifacts_from_collections(
                    movies_collection=db["movies"],
                    reviews_collection=db["reviews"],
                    dataset_version=dataset_version,
                    top_n_user_recs=self._settings.top_n_user_recs,
                    top_k_similar=self._settings.top_k_similar,
                    fallback_limit=self._settings.fallback_limit,
                    svd_factors=self._settings.svd_factors,
                    svd_epochs=self._settings.svd_epochs,
                    svd_seed=self._settings.svd_seed,
                )
                save_artifacts(self._settings.artifacts_dir, artifacts)
                self._artifacts = artifacts
                self._source = "trained"
                transition_to_ready(status_col, dataset_version=dataset_version)
                return "trained"
            finally:
                client.close()

    def recommend_for_user(self, user_id: str, limit: int) -> dict[str, Any] | None:
        artifacts = self._artifacts
        if artifacts is None:
            return None

        recs = artifacts.user_recs.get(user_id)
        if recs:
            return {
                "items": recs[:limit],
                "personalized": True,
                "is_fallback": False,
            }
        return {
            "items": artifacts.fallback_popular[:limit],
            "personalized": False,
            "is_fallback": True,
        }

    def similar_to_movie(self, movie_id: str, limit: int) -> dict[str, Any] | None:
        artifacts = self._artifacts
        if artifacts is None:
            return None

        neighbors = artifacts.similar_movies.get(movie_id)
        if neighbors:
            return {
                "items": neighbors[:limit],
                "is_fallback": False,
            }

        primary_genre = artifacts.movie_primary_genre.get(movie_id)
        if primary_genre:
            candidates = artifacts.genre_index.get(primary_genre, [])
            items = [item for item in candidates if item["movie_id"] != movie_id][:limit]
            if items:
                return {
                    "items": items,
                    "is_fallback": True,
                }

        items = [item for item in artifacts.fallback_popular if item["movie_id"] != movie_id][:limit]
        return {
            "items": items,
            "is_fallback": True,
        }
