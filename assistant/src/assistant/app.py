import json
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse, StreamingResponse

from assistant.catalog import Catalog, CatalogUnavailable
from assistant.chat import TIMEOUT, UNAVAILABLE, ChatRequest, ChatResponse, ChatService
from assistant.config import get_settings
from assistant.llm import LLMTimeout, LLMUnavailable, Ollama
from assistant.translate import (
    LANGUAGES,
    TranslateRequest,
    TranslateResponse,
    Translator,
    UnsupportedLanguage,
)

log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    catalog = Catalog(settings.mongodb_uri, settings.titles_ttl_seconds)
    llm = Ollama(
        settings.ollama_url, settings.ollama_model, settings.llm_timeout, settings.extract_timeout
    )
    app.state.catalog = catalog
    app.state.llm = llm
    app.state.chat = ChatService(settings, catalog, llm)
    app.state.translator = Translator(
        llm, catalog.collection("translations"), settings.translate_timeout
    )
    yield
    llm.close()
    catalog.close()


app = FastAPI(title="DCIC-Flix assistant", lifespan=lifespan)


@app.get("/healthz")
def healthz():
    # Liveness: no depende de Mongo ni de Ollama (ver x-app-healthcheck).
    return {"status": "ok"}


@app.get("/status")
def status():
    """Si el chat puede responder ahora (lo usa la UI para avisar antes de escribir)."""
    llm: Ollama = app.state.llm
    catalog: Catalog = app.state.catalog
    llm_ready = llm.available()
    try:
        catalog_size = len(catalog.titles())
    except CatalogUnavailable:
        catalog_size = 0
    return {
        "ready": llm_ready and catalog_size > 0,
        "llm": llm_ready,
        "model": llm.model,
        "catalogTitles": catalog_size,
        "languages": list(LANGUAGES),
    }


TRANSLATE_UNAVAILABLE = "La traducción no está disponible en este momento."


@app.post("/translate", response_model=TranslateResponse)
def translate(body: TranslateRequest):
    """Traduce textos del catálogo; con `cachedOnly` sólo consulta la caché.
    Las traducciones que no se pudieron hacer vuelven en null (la UI muestra
    el original)."""
    translator: Translator = app.state.translator
    try:
        return translator.translate(body)
    except UnsupportedLanguage as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except LLMUnavailable as exc:
        log.warning("traducción no disponible: %s", exc)
        return JSONResponse({"error": TRANSLATE_UNAVAILABLE}, status_code=503)


# Endpoint sincrónico a propósito: FastAPI lo corre en un threadpool, así las
# llamadas bloqueantes a Mongo y a Ollama no frenan /healthz.
@app.post("/chat", response_model=ChatResponse)
def chat(body: ChatRequest):
    service: ChatService = app.state.chat
    try:
        return service.reply(body)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except LLMTimeout as exc:
        log.warning("chat sin respuesta a tiempo: %s", exc)
        return JSONResponse({"error": TIMEOUT}, status_code=503)
    except (LLMUnavailable, CatalogUnavailable) as exc:
        log.warning("chat no disponible: %s", exc)
        return JSONResponse({"error": UNAVAILABLE}, status_code=503)


@app.post("/chat/stream")
def chat_stream(body: ChatRequest):
    """Igual que /chat pero en NDJSON: un evento `delta` por fragmento y un
    `done` final con la respuesta validada y las películas. Los errores
    previos a empezar (LLM o Mongo caídos) siguen siendo 503."""
    service: ChatService = app.state.chat
    try:
        prepared = service.prepare(body)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except (LLMUnavailable, CatalogUnavailable) as exc:
        log.warning("chat no disponible: %s", exc)
        return JSONResponse({"error": UNAVAILABLE}, status_code=503)

    lines = (json.dumps(event, ensure_ascii=False) + "\n" for event in service.stream(prepared))
    return StreamingResponse(lines, media_type="application/x-ndjson")
