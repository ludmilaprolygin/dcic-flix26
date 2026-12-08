from __future__ import annotations

import asyncio
import json
import logging
from contextlib import asynccontextmanager

from urllib.parse import parse_qs, unquote

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from recommender.config import get_settings
from recommender.events import consume_clean_ready_loop, publish_recommender_ready
from recommender.service import RecommenderService

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    service = RecommenderService(settings)
    app.state.service = service

    stop_event = asyncio.Event()

    loaded = await asyncio.to_thread(service.try_warm_load)
    if loaded is not None:
        try:
            await asyncio.to_thread(service.mark_system_ready, loaded.dataset_version)
        except Exception as exc:
            logger.warning("Could not update system_status on warm start: %s", exc)
        try:
            await publish_recommender_ready(
                settings.rabbitmq_url,
                dataset_version=loaded.dataset_version,
                source="artifacts",
            )
        except Exception as exc:
            logger.warning("Could not publish recommender.ready on warm start: %s", exc)

    async def on_clean_ready(dataset_version: str) -> None:
        source = await asyncio.to_thread(service.handle_clean_ready, dataset_version)
        await publish_recommender_ready(
            settings.rabbitmq_url,
            dataset_version=service.dataset_version or dataset_version,
            source=source,
        )

    consumer_task = asyncio.create_task(
        consume_clean_ready_loop(
            settings.rabbitmq_url,
            on_clean_ready=on_clean_ready,
            stop_event=stop_event,
        )
    )
    try:
        yield
    finally:
        stop_event.set()
        consumer_task.cancel()
        try:
            await consumer_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="DCIC-Flix26 Recommender", lifespan=lifespan)


@app.get("/healthz")
async def healthz():
    return {"status": "ok"}


@app.get("/status")
async def status():
    service: RecommenderService = app.state.service
    return service.status_snapshot()


def _parse_limit(request: Request) -> int | None:
    raw = request.query_params.get("limit")
    if raw is None:
        return 10
    try:
        limit = int(raw)
    except ValueError:
        return None
    return limit if 1 <= limit <= 50 else None


async def recommendations(request: Request) -> Response:
    limit = _parse_limit(request)
    if limit is None:
        return JSONResponse({"detail": "limit must be an integer between 1 and 50"}, status_code=422)
    service: RecommenderService = request.app.state.service
    result = service.recommend_for_user(request.path_params["user_id"], limit)
    if result is None:
        return JSONResponse({"detail": "Recommender is not ready"}, status_code=503)
    return Response(
        content=json.dumps(result, separators=(",", ":"), ensure_ascii=False),
        media_type="application/json",
    )


async def similar(request: Request) -> Response:
    limit = _parse_limit(request)
    if limit is None:
        return JSONResponse({"detail": "limit must be an integer between 1 and 50"}, status_code=422)
    service: RecommenderService = request.app.state.service
    result = service.similar_to_movie(request.path_params["movie_id"], limit)
    if result is None:
        return JSONResponse({"detail": "Recommender is not ready"}, status_code=503)
    return Response(
        content=json.dumps(result, separators=(",", ":"), ensure_ascii=False),
        media_type="application/json",
    )


app.add_route("/recommendations/{user_id}", recommendations, methods=["GET"])
app.add_route("/similar/{movie_id}", similar, methods=["GET"])

_JSON_HEADERS = [(b"content-type", b"application/json")]


async def _send_json(send: Send, status: int, body: bytes) -> None:
    headers = [*_JSON_HEADERS, (b"content-length", str(len(body)).encode("ascii"))]
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})


class FastRecommenderASGI:
    """Zero-overhead ASGI fast path for O(1) precomputed recommendation lookups."""

    def __init__(self, inner: ASGIApp) -> None:
        self._inner = inner

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("method") == "GET":
            path: str = scope["path"]
            is_recs = path.startswith("/recommendations/")
            is_sim = not is_recs and path.startswith("/similar/")
            if is_recs or is_sim:
                service: RecommenderService | None = getattr(app.state, "service", None)
                if service is None:
                    await _send_json(send, 503, b'{"detail":"Recommender is not ready"}')
                    return
                qs = scope.get("query_string", b"")
                limit = 10
                if qs:
                    parsed = parse_qs(qs.decode("latin-1"))
                    raw_limit = parsed.get("limit", [None])[0]
                    if raw_limit is not None:
                        try:
                            limit = int(raw_limit)
                        except ValueError:
                            await _send_json(
                                send,
                                422,
                                b'{"detail":"limit must be an integer between 1 and 50"}',
                            )
                            return
                        if limit < 1 or limit > 50:
                            await _send_json(
                                send,
                                422,
                                b'{"detail":"limit must be an integer between 1 and 50"}',
                            )
                            return

                if is_recs:
                    user_id = unquote(path[len("/recommendations/") :])
                    result = service.recommend_for_user(user_id, limit)
                else:
                    movie_id = unquote(path[len("/similar/") :])
                    result = service.similar_to_movie(movie_id, limit)

                if result is None:
                    await _send_json(send, 503, b'{"detail":"Recommender is not ready"}')
                    return

                payload = json.dumps(result, separators=(",", ":"), ensure_ascii=False).encode(
                    "utf-8"
                )
                await _send_json(send, 200, payload)
                return

        await self._inner(scope, receive, send)


asgi_app = FastRecommenderASGI(app)
