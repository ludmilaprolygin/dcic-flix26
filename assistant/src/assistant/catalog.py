"""Acceso de sólo lectura al catálogo (`movies`) en MongoDB."""

import logging
import re
import threading
import time
from typing import Any

from bson import ObjectId
from pymongo import MongoClient
from pymongo.collection import Collection
from pymongo.errors import OperationFailure, PyMongoError

from assistant.criteria import Criteria, TitleEntry, TitleIndex, name_pattern

log = logging.getLogger(__name__)

TEXT_INDEX_NAME = "assistant_text"

_PROJECTION = {
    "title": 1,
    "year": 1,
    "genres": 1,
    "directors": 1,
    "cast": {"$slice": 4},
    "plot": 1,
    "poster": 1,
    "imdb.rating": 1,
}
# Igual que _PROJECTION, en sintaxis de aggregate (cast puede venir roto).
_AGG_PROJECTION = {
    **_PROJECTION,
    "cast": {"$cond": [{"$isArray": "$cast"}, {"$slice": ["$cast", 4]}, []]},
}


class CatalogUnavailable(Exception):
    pass


def _clean_genres(value: Any) -> list[str]:
    # Antes del saneamiento hay géneros rotos (letras sueltas, espacios).
    if not isinstance(value, list):
        return []
    return [g for g in value if isinstance(g, str) and len(g.strip()) > 2]


def _as_int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def serialize(doc: dict[str, Any]) -> dict[str, Any]:
    imdb = doc.get("imdb") if isinstance(doc.get("imdb"), dict) else {}
    rating = imdb.get("rating")
    return {
        "id": str(doc["_id"]),
        "title": doc.get("title"),
        "year": _as_int(doc.get("year")),
        "genres": _clean_genres(doc.get("genres")),
        "directors": [d for d in doc.get("directors") or [] if isinstance(d, str)],
        "cast": [c for c in doc.get("cast") or [] if isinstance(c, str)],
        "plot": doc.get("fullplot") or doc.get("plot"),
        "poster": doc.get("poster") if isinstance(doc.get("poster"), str) else None,
        "rating": rating if isinstance(rating, (int, float)) else None,
    }


class Catalog:
    def __init__(self, mongodb_uri: str, titles_ttl_seconds: int):
        self._client: MongoClient = MongoClient(
            mongodb_uri, serverSelectionTimeoutMS=3000, appname="assistant"
        )
        self._movies = self._client.get_default_database()["movies"]
        self._ttl = titles_ttl_seconds
        self._lock = threading.Lock()
        self._titles: TitleIndex | None = None
        self._loaded_at = 0.0
        self._text_search = False

    def close(self) -> None:
        self._client.close()

    def collection(self, name: str) -> Collection:
        """Otra colección de la misma base (p. ej. la caché `translations`)."""
        return self._client.get_default_database()[name]

    @property
    def size(self) -> int:
        return len(self._titles) if self._titles else 0

    def titles(self) -> TitleIndex:
        """Índice de títulos; se recarga cada `ttl` segundos."""
        if self._titles is not None and time.monotonic() - self._loaded_at < self._ttl:
            return self._titles
        with self._lock:
            if self._titles is not None and time.monotonic() - self._loaded_at < self._ttl:
                return self._titles
            try:
                self._ensure_text_index()
                entries = [
                    TitleEntry(
                        id=str(doc["_id"]),
                        title=doc["title"],
                        year=_as_int(doc.get("year")),
                        votes=_as_int((doc.get("imdb") or {}).get("votes")) or 0,
                    )
                    for doc in self._movies.find(
                        {"title": {"$type": "string"}}, {"title": 1, "year": 1, "imdb.votes": 1}
                    )
                ]
            except PyMongoError as exc:
                if self._titles is not None:
                    log.warning("No se pudo recargar el índice de títulos: %s", exc)
                    self._loaded_at = time.monotonic()
                    return self._titles
                raise CatalogUnavailable(str(exc)) from exc
            self._titles = TitleIndex(entries)
            self._loaded_at = time.monotonic()
            log.info("Índice de títulos cargado: %d títulos", len(self._titles))
            return self._titles

    def _ensure_text_index(self) -> None:
        if self._text_search:
            return
        try:
            self._movies.create_index(
                [("title", "text"), ("plot", "text")],
                weights={"title": 3, "plot": 1},
                default_language="english",
                name=TEXT_INDEX_NAME,
            )
            self._text_search = True
        except OperationFailure as exc:
            # Mongo admite un solo índice de texto por colección: si otro
            # servicio ya creó uno, $text lo usa igual.
            if any(ix.get("textIndexVersion") for ix in self._movies.list_indexes()):
                self._text_search = True
            else:
                log.warning("Sin búsqueda de texto (no se pudo crear el índice): %s", exc)

    def get_movies(self, ids: list[str]) -> list[dict[str, Any]]:
        if not ids:
            return []
        projection = {**_PROJECTION, "fullplot": 1}
        try:
            docs = {
                str(d["_id"]): d
                for d in self._movies.find({"_id": {"$in": [ObjectId(i) for i in ids]}}, projection)
            }
        except PyMongoError as exc:
            raise CatalogUnavailable(str(exc)) from exc
        return [serialize(docs[i]) for i in ids if i in docs]

    def find_by_names(
        self, names: list[str], exclude_ids: list[str], limit: int
    ) -> list[dict[str, Any]]:
        """Películas cuya sinopsis, reparto o dirección nombran a esas personas
        o personajes ("Yoda", "Tom Hanks"); las que nombran más, primero."""
        patterns = [re.compile(name_pattern(n), re.IGNORECASE) for n in names]
        fields = ("plot", "fullplot", "cast", "directors")
        filt: dict[str, Any] = {
            "title": {"$type": "string"},
            "$or": [{f: {"$regex": p.pattern, "$options": "i"}} for p in patterns for f in fields],
        }
        if exclude_ids:
            filt["_id"] = {"$nin": [ObjectId(i) for i in exclude_ids]}
        try:
            docs = list(
                self._movies.find(filt, {**_PROJECTION, "fullplot": 1, "cast": 1}).limit(60)
            )
        except PyMongoError as exc:
            raise CatalogUnavailable(str(exc)) from exc

        def score(doc: dict[str, Any]) -> tuple[int, int]:
            text = " ".join(
                str(v) if not isinstance(v, list) else " ".join(map(str, v))
                for v in (doc.get(f) for f in fields)
                if v
            )
            votes = (doc.get("imdb") or {}).get("votes")
            return (
                sum(1 for p in patterns if p.search(text)),
                votes if isinstance(votes, int) else 0,
            )

        docs.sort(key=score, reverse=True)
        return [serialize(d) for d in docs[:limit]]

    def find_candidates(
        self, criteria: Criteria, exclude_ids: list[str], limit: int
    ) -> list[dict[str, Any]]:
        """Películas del catálogo que encajan con los criterios.

        Primero por texto (palabras clave) y después, para completar, populares
        al azar dentro de los mismos filtros. Si pedir todos los géneros a la
        vez da muy pocas, se relaja a cualquiera de ellos.
        """
        base: dict[str, Any] = {"title": {"$type": "string"}}
        if exclude_ids:
            base["_id"] = {"$nin": [ObjectId(i) for i in exclude_ids]}
        if criteria.year_from or criteria.year_to:
            years: dict[str, int] = {}
            if criteria.year_from:
                years["$gte"] = criteria.year_from
            if criteria.year_to:
                years["$lte"] = criteria.year_to
            base["year"] = years

        genre_filters: list[dict[str, Any]] = [{}]
        if len(criteria.genres) == 1:
            genre_filters = [{"genres": criteria.genres[0]}]
        elif criteria.genres:
            genre_filters = [
                {"genres": {"$all": criteria.genres}},
                {"genres": {"$in": criteria.genres}},
            ]

        results: list[dict[str, Any]] = []
        try:
            for genre_filter in genre_filters:
                results = self._search({**base, **genre_filter}, criteria.keywords, limit)
                if len(results) >= min(3, limit):
                    break
        except PyMongoError as exc:
            raise CatalogUnavailable(str(exc)) from exc
        return [serialize(d) for d in results]

    def _search(
        self, filt: dict[str, Any], keywords: list[str], limit: int
    ) -> list[dict[str, Any]]:
        found: list[dict[str, Any]] = []
        if keywords and self._text_search:
            found = list(
                self._movies.find(
                    {**filt, "$text": {"$search": " ".join(keywords)}},
                    {**_PROJECTION, "score": {"$meta": "textScore"}},
                )
                .sort([("score", {"$meta": "textScore"})])
                .limit(limit)
            )
        missing = limit - len(found)
        if missing > 0:
            match = {**filt, "imdb.votes": {"$type": "number"}}
            if found:
                excluded = filt.get("_id", {}).get("$nin", [])
                match["_id"] = {"$nin": [*excluded, *(d["_id"] for d in found)]}
            found += list(
                self._movies.aggregate(
                    [
                        {"$match": match},
                        {"$sort": {"imdb.votes": -1}},
                        {"$limit": 60},
                        {"$sample": {"size": missing}},
                        {"$project": _AGG_PROJECTION},
                    ]
                )
            )
        return found
