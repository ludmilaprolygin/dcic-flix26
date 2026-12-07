"""Traducción de textos del catálogo (sinopsis, tramas, reseñas) con el LLM.

Cada texto se traduce una sola vez por idioma: el resultado se guarda en la
colección `translations` de Mongo (clave = hash de idioma + texto). Si Mongo
no está, se traduce igual sin caché.
"""

import hashlib
import logging
import re
import time
from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field
from pymongo.collection import Collection
from pymongo.errors import PyMongoError

from assistant.llm import LLMTimeout, LLMUnavailable, Ollama

log = logging.getLogger(__name__)

# Suite de idiomas soportados: código → nombre para el prompt. El frontend
# ofrece los mismos (frontend/lib/languages.ts).
LANGUAGES: dict[str, str] = {
    "es": "Spanish (neutral Latin American Spanish)",
    "en": "English",
    "pt": "Brazilian Portuguese",
    "fr": "French",
    "it": "Italian",
    "de": "German",
}

MAX_TEXT_CHARS = 5000
# Un reintento sólo vale la pena si queda tiempo para una traducción entera.
MIN_RETRY_SECONDS = 20.0

_SYSTEM_PROMPT = """You are a professional translator for a movie website. \
Translate the user's message into {language}.

Rules:
1. Reply with the translation only: no introduction, notes, explanations or quotes around it.
2. Keep movie titles and proper names (people, characters, places, brands) exactly as they \
are written in the original, without translating them.
3. Keep the meaning, tone and paragraph breaks. Do not summarize, censor or add anything.
4. If the text is already in {language}, return it unchanged."""

_KEEP_RULE = (
    "\n5. These names and titles must appear exactly like this in your translation: {names}."
)

_MARK_RULE = "\nCopy every placeholder like [T1] exactly as it is."

# "Here is the translation:" / "Traducción:" que a veces antepone el modelo.
_PREFACE = re.compile(
    r"^\s*(?:here(?: is|'s) the translation|translation|traducci[oó]n|tradu[cç][aã]o|"
    r"traduction|traduzione|[üu]bersetzung)[^\n:]{0,40}:\s*",
    re.IGNORECASE,
)
_QUOTES = "\"'«»“”„"


class UnsupportedLanguage(ValueError):
    pass


class _Deadline:
    """Tiempo restante de un pedido: el timeout vale para el texto completo,
    reintentos incluidos, así el pedido no supera el tope del backend."""

    def __init__(self, seconds: float):
        self._end = time.monotonic() + seconds
        self._min_retry = min(MIN_RETRY_SECONDS, seconds / 2)

    def remaining(self) -> float:
        return max(0.0, self._end - time.monotonic())

    def allows_retry(self) -> bool:
        return self.remaining() >= self._min_retry


class TranslateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    target: str = Field(min_length=2, max_length=5)
    texts: list[str] = Field(min_length=1, max_length=20)
    # Nombres y títulos a preservar (título de la película, reparto, dirección).
    keep: list[str] = Field(default_factory=list, max_length=40)
    # Sólo devolver lo que ya está en caché (sin llamar al LLM): la UI lo usa
    # para mostrar al instante lo ya traducido y encolar el resto.
    cached_only: bool = Field(default=False, alias="cachedOnly")


class TranslateResponse(BaseModel):
    target: str
    # Alineado con `texts`; null = sin traducción (no estaba en caché o falló).
    translations: list[str | None]


def cache_key(target: str, text: str) -> str:
    return hashlib.sha256(f"{target}\n{text}".encode()).hexdigest()


def needs_translation(text: str) -> bool:
    """Textos vacíos, sólo números o signos no pasan por el LLM."""
    return sum(c.isalpha() for c in text) >= 2


def names_in(text: str, keep: list[str]) -> list[str]:
    """Nombres de `keep` que aparecen en el texto (los largos primero, sin
    repetir los que ya están contenidos en otro)."""
    found: list[str] = []
    for name in sorted({k.strip() for k in keep if k and k.strip()}, key=lambda n: (-len(n), n)):
        if len(name) < 2 or any(name in longer for longer in found):
            continue
        if re.search(rf"(?<!\w){re.escape(name)}(?!\w)", text):
            found.append(name)
    return found


def missing_names(translation: str, names: list[str]) -> list[str]:
    return [n for n in names if n not in translation]


def mask_names(text: str, names: list[str]) -> tuple[str, dict[str, str]]:
    """Reemplaza cada nombre por un marcador [T1], [T2]… (marcador → nombre)."""
    marks: dict[str, str] = {}
    for i, name in enumerate(names, start=1):
        mark = f"[T{i}]"
        text = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", mark, text)
        marks[mark] = name
    return text, marks


def unmask_names(text: str, marks: dict[str, str]) -> str:
    for mark, name in marks.items():
        text = text.replace(mark, name)
    return text


def clean_output(source: str, output: str) -> str | None:
    """Quita prefacios y comillas que agrega el modelo; None si la salida no
    parece una traducción (vacía o de un largo muy distinto al original)."""
    text = _PREFACE.sub("", output.strip(), count=1).strip()
    if (
        len(text) >= 2
        and text[0] in _QUOTES
        and text[-1] in _QUOTES
        and source.strip()[:1] not in _QUOTES
    ):
        text = text[1:-1].strip()
    if not text:
        return None
    ratio = len(text) / max(len(source), 1)
    if len(source) > 40 and not 0.4 <= ratio <= 2.5:
        return None
    return text


class Translator:
    def __init__(self, llm: Ollama, cache: Collection | None, timeout: float):
        self._llm = llm
        self._cache = cache
        self._timeout = timeout

    def translate(self, request: TranslateRequest) -> TranslateResponse:
        """Lanza UnsupportedLanguage (400) o LLMUnavailable (503) si hace
        falta el modelo para algún texto y no está."""
        target = request.target.lower()
        if target not in LANGUAGES:
            raise UnsupportedLanguage(
                f"Idioma no soportado: {request.target}. Disponibles: {', '.join(LANGUAGES)}"
            )
        texts = [t.strip()[:MAX_TEXT_CHARS] for t in request.texts]
        results: list[str | None] = [None if needs_translation(t) else t for t in texts]

        pending = [i for i, t in enumerate(texts) if results[i] is None]
        cached = self._lookup(target, [texts[i] for i in pending])
        for i in pending:
            results[i] = cached.get(cache_key(target, texts[i]))

        misses = [i for i in pending if results[i] is None]
        if misses and not request.cached_only:
            if not self._llm.available():
                raise LLMUnavailable("modelo no disponible")
            deadline = _Deadline(self._timeout)
            for n, i in enumerate(misses):
                if n > 0 and not deadline.allows_retry():
                    # Lo que no entra en el tope vuelve en null (original en la UI).
                    log.info("traducción: %d textos sin tiempo", len(misses) - n)
                    break
                translated = self._translate_one(target, texts[i], request.keep, deadline)
                if translated is not None:
                    results[i] = translated
                    self._store(target, texts[i], translated)
        return TranslateResponse(target=target, translations=results)

    def _translate_one(
        self, target: str, text: str, keep: list[str], deadline: _Deadline
    ) -> str | None:
        names = names_in(text, keep)
        output = self._ask(target, text, names, deadline)
        if output is None and deadline.allows_retry():
            output = self._ask(target, text, names, deadline)  # un reintento si no servía
        elif output is not None and (lost := missing_names(output, names)):
            # El modelo tradujo algún título ("The Godfather" → "El Padrino").
            # Pedírselo con palabras no alcanza; con esos nombres reemplazados
            # por marcadores [T1], [T2]… sí los respeta y después se restauran.
            masked, marks = mask_names(text, lost)
            retry = None
            if deadline.allows_retry():
                kept = [n for n in names if n not in lost]
                try:
                    retry = self._ask(target, masked, kept, deadline, marks)
                except LLMUnavailable as exc:
                    # Hay una traducción válida (con algún título traducido): se usa.
                    log.info("reintento de traducción omitido: %s", exc)
            if retry is not None and all(m in retry for m in marks):
                output = unmask_names(retry, marks)
        if output is None:
            log.warning("traducción descartada (%s, %d caracteres)", target, len(text))
        return output

    def _ask(
        self,
        target: str,
        text: str,
        names: list[str],
        deadline: _Deadline,
        marks: dict[str, str] | None = None,
    ) -> str | None:
        system = _SYSTEM_PROMPT.format(language=LANGUAGES[target])
        if names:
            system += _KEEP_RULE.format(names="; ".join(names))
        if marks:
            system += _MARK_RULE
        messages = [
            {"role": "system", "content": system},
            {"role": "user", "content": text},
        ]
        timeout = deadline.remaining()
        if timeout <= 0:
            raise LLMTimeout("sin tiempo para traducir")
        return clean_output(text, self._llm.translate(messages, len(text), timeout))

    def _lookup(self, target: str, texts: list[str]) -> dict[str, str]:
        if self._cache is None or not texts:
            return {}
        keys = [cache_key(target, t) for t in texts]
        try:
            return {
                doc["_id"]: doc["translation"]
                for doc in self._cache.find({"_id": {"$in": keys}}, {"translation": 1})
                if isinstance(doc.get("translation"), str)
            }
        except PyMongoError as exc:
            log.warning("caché de traducciones no disponible: %s", exc)
            return {}

    def _store(self, target: str, text: str, translation: str) -> None:
        if self._cache is None:
            return
        doc: dict[str, Any] = {
            "target": target,
            "source": text,
            "translation": translation,
            "model": self._llm.model,
            "createdAt": datetime.now(UTC),
        }
        try:
            self._cache.replace_one({"_id": cache_key(target, text)}, doc, upsert=True)
        except PyMongoError as exc:
            log.warning("no se pudo guardar la traducción: %s", exc)
