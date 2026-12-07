"""Cliente mínimo de Ollama (`/api/chat` y `/api/tags`)."""

import json
import logging
import time
from collections.abc import Iterator
from typing import Any

import httpx

from assistant.criteria import GENRES

log = logging.getLogger(__name__)


class LLMUnavailable(Exception):
    pass


class LLMTimeout(LLMUnavailable):
    """El modelo está pero no respondió a tiempo (CPU saturada, texto largo)."""


# Respuestas cortas: en CPU cada token cuesta ~0,1 s.
_ANSWER_OPTIONS = {"temperature": 0.4, "num_predict": 320, "num_ctx": 4096}


_EXTRACT_SCHEMA = {
    "type": "object",
    "properties": {
        "genres": {"type": "array", "items": {"type": "string", "enum": GENRES}},
        "keywords": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["genres", "keywords"],
}

_EXTRACT_PROMPT = (
    "You turn a movie request into search criteria for a movie database whose plots are "
    "written in English. Return JSON with:\n"
    "- genres: genres explicitly requested, only from the allowed list (empty if none).\n"
    "- keywords: up to 5 short ENGLISH words or phrases describing the plot, themes or style "
    "asked for (e.g. 'twist', 'time travel', 'heist', 'space'). Translate them to English. "
    "Do not include genres, years or movie titles. Empty if the request has none."
)


class Ollama:
    def __init__(self, base_url: str, model: str, timeout: float, extract_timeout: float):
        self._http = httpx.Client(base_url=base_url, timeout=timeout)
        self._model = model
        self._extract_timeout = extract_timeout
        self._available: tuple[float, bool] = (0.0, False)

    @property
    def model(self) -> str:
        return self._model

    def close(self) -> None:
        self._http.close()

    def available(self) -> bool:
        """El modelo está descargado en Ollama (cacheado unos segundos)."""
        checked_at, ok = self._available
        if time.monotonic() - checked_at < 10:
            return ok
        try:
            res = self._http.get("/api/tags", timeout=3)
            res.raise_for_status()
            names = {m.get("name") for m in res.json().get("models", [])}
            ok = self._model in names or f"{self._model}:latest" in names
        except (httpx.HTTPError, ValueError):
            ok = False
        self._available = (time.monotonic(), ok)
        return ok

    def _chat(self, payload: dict[str, Any], timeout: float | None = None) -> str:
        try:
            res = self._http.post(
                "/api/chat",
                json={"model": self._model, "stream": False, **payload},
                **({"timeout": timeout} if timeout else {}),
            )
            res.raise_for_status()
            data = res.json()
            log.info(
                "ollama: prompt=%s tok en %.1fs, salida=%s tok en %.1fs",
                data.get("prompt_eval_count"),
                data.get("prompt_eval_duration", 0) / 1e9,
                data.get("eval_count"),
                data.get("eval_duration", 0) / 1e9,
            )
            return data["message"]["content"]
        except httpx.TimeoutException as exc:
            # El modelo sigue cargado: no se invalida la caché de disponibilidad.
            raise LLMTimeout(f"{type(exc).__name__}: {exc}") from exc
        except (httpx.HTTPError, KeyError, ValueError) as exc:
            # Si el modelo no está, que /status lo refleje sin esperar la caché.
            self._available = (0.0, False)
            raise LLMUnavailable(f"{type(exc).__name__}: {exc}") from exc

    def extract(self, request: str) -> tuple[list[str], list[str]] | None:
        """(géneros, palabras clave en inglés) o None si el LLM falla."""
        try:
            content = self._chat(
                {
                    "messages": [
                        {"role": "system", "content": _EXTRACT_PROMPT},
                        {"role": "user", "content": request},
                    ],
                    "format": _EXTRACT_SCHEMA,
                    "options": {"temperature": 0, "num_predict": 120},
                },
                timeout=self._extract_timeout,
            )
            data = json.loads(content)
        except (LLMUnavailable, ValueError) as exc:
            log.info("Extracción de criterios omitida: %s", exc)
            return None
        genres = [g for g in data.get("genres", []) if g in GENRES]
        keywords = [
            k.strip() for k in data.get("keywords", []) if isinstance(k, str) and k.strip()
        ][:5]
        return genres, keywords

    def translate(self, messages: list[dict[str, str]], source_chars: int, timeout: float) -> str:
        """Traducción determinística; el tope de tokens acompaña el largo del
        original (~3 caracteres por token, con margen)."""
        num_predict = min(2048, source_chars // 2 + 64)
        options = {"temperature": 0, "num_predict": num_predict, "num_ctx": 4096}
        return self._chat({"messages": messages, "options": options}, timeout=timeout)

    def answer(self, messages: list[dict[str, str]]) -> str:
        return self._chat({"messages": messages, "options": _ANSWER_OPTIONS}).strip()

    def stream_answer(self, messages: list[dict[str, str]]) -> Iterator[str]:
        """Fragmentos de la respuesta a medida que se generan.

        El timeout de httpx es entre fragmentos: cubre la espera hasta el
        primer token (evaluación del prompt) sin cortar respuestas largas.
        """
        payload = {
            "model": self._model,
            "stream": True,
            "messages": messages,
            "options": _ANSWER_OPTIONS,
        }
        try:
            with self._http.stream("POST", "/api/chat", json=payload) as res:
                res.raise_for_status()
                for line in res.iter_lines():
                    if not line:
                        continue
                    data = json.loads(line)
                    if data.get("error"):
                        raise LLMUnavailable(data["error"])
                    if chunk := data.get("message", {}).get("content"):
                        yield chunk
                    if data.get("done"):
                        log.info(
                            "ollama (stream): prompt=%s tok en %.1fs, salida=%s tok en %.1fs",
                            data.get("prompt_eval_count"),
                            data.get("prompt_eval_duration", 0) / 1e9,
                            data.get("eval_count"),
                            data.get("eval_duration", 0) / 1e9,
                        )
        except httpx.TimeoutException as exc:
            raise LLMTimeout(f"{type(exc).__name__}: {exc}") from exc
        except (httpx.HTTPError, ValueError) as exc:
            self._available = (0.0, False)
            raise LLMUnavailable(f"{type(exc).__name__}: {exc}") from exc
