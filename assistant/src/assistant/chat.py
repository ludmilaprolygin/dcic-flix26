"""Orquestación de una respuesta del chat: criterios → catálogo → LLM → validación."""

import logging
import re
import time
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, Field

from assistant.catalog import Catalog, CatalogUnavailable
from assistant.config import Settings
from assistant.criteria import (
    Criteria,
    TitleIndex,
    bold_titles,
    embolden,
    extract_names,
    extract_rules,
    normalize,
    unbold,
)
from assistant.llm import LLMTimeout, LLMUnavailable, Ollama

log = logging.getLogger(__name__)

SYSTEM_PROMPT = """Sos el asistente cinéfilo de DCIC-Flix, una plataforma de películas. \
Hablás con entusiasmo pero vas al grano.

Reglas:
1. Sólo podés recomendar o nombrar películas que aparezcan en el CATÁLOGO o en PELÍCULAS \
MENCIONADAS que se te dan junto con cada mensaje. Nunca inventes películas ni datos que no estén ahí.
2. Escribí cada título exactamente como figura en el catálogo y en negrita, por ejemplo \
**The Matrix** (1999).
3. Justificá cada sugerencia en una o dos oraciones propias, en prosa, usando datos del \
catálogo (sinopsis, género, año, dirección o reparto). No copies la ficha ni la sinopsis tal cual.
4. Recomendá como máximo 3 películas, salvo que te pidan más.
5. Si ninguna película del catálogo encaja con lo pedido, decilo con honestidad y ofrecé la \
alternativa más cercana de la lista.
6. Si te preguntan algo que no tiene que ver con cine, respondé amablemente que sólo podés \
ayudar con películas.
7. Respondé en el mismo idioma en que te escribe el usuario."""

UNAVAILABLE = "El asistente no está disponible en este momento. Probá de nuevo en un rato."
TIMEOUT = "El asistente tardó demasiado en responder. Probá de nuevo o con una pregunta más corta."
CUT_SHORT = "_(La respuesta se cortó porque estaba tardando demasiado.)_"

# "algo parecido a Inception": usar la película nombrada como punto de partida.
_SIMILAR = re.compile(
    r"(?<![a-z])(parecid[ao]s?|similar(es)?|como|tipo|estilo|onda|del palo|like|recomend\w*)(?![a-z])"
)


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)


class MovieRef(BaseModel):
    id: str
    title: str
    year: int | None
    poster: str | None
    genres: list[str]


class ChatResponse(BaseModel):
    reply: str
    movies: list[MovieRef]


def _describe(movie: dict[str, Any], plot_chars: int) -> str:
    parts = [f"- **{movie['title']}**" + (f" ({movie['year']})" if movie["year"] else "")]
    if movie["genres"]:
        parts.append("Géneros: " + ", ".join(movie["genres"]))
    if movie["directors"]:
        parts.append("Dirección: " + ", ".join(movie["directors"][:2]))
    if movie["cast"]:
        parts.append("Reparto: " + ", ".join(movie["cast"][:3]))
    if movie["rating"]:
        parts.append(f"IMDb {movie['rating']}")
    line = " · ".join(parts)
    plot = (movie["plot"] or "").strip()
    if plot:
        if len(plot) > plot_chars:
            plot = plot[:plot_chars].rsplit(" ", 1)[0] + "…"
        line += f"\n  Sinopsis: {plot}"
    return line


def build_context(
    question: str, candidates: list[dict[str, Any]], mentioned: list[dict[str, Any]]
) -> str:
    blocks = []
    if mentioned:
        blocks.append("PELÍCULAS MENCIONADAS:\n" + "\n".join(_describe(m, 600) for m in mentioned))
    if candidates:
        blocks.append("CATÁLOGO:\n" + "\n".join(_describe(m, 200) for m in candidates))
    elif not mentioned:
        blocks.append("CATÁLOGO: (no se encontraron películas para este mensaje)")
    blocks.append("MENSAJE DEL USUARIO:\n" + question)
    return "\n\n".join(blocks)


@dataclass
class Prepared:
    prompt: list[dict[str, str]]
    known: list[dict[str, Any]]
    titles: TitleIndex


class ChatService:
    def __init__(self, settings: Settings, catalog: Catalog, llm: Ollama):
        self._settings = settings
        self._catalog = catalog
        self._llm = llm

    def prepare(self, request: ChatRequest) -> "Prepared":
        """Busca el contexto en el catálogo y arma el prompt.

        Lanza CatalogUnavailable o LLMUnavailable si falta una dependencia,
        antes de empezar a responder (así la API puede devolver 503).
        """
        messages = request.messages[-self._settings.max_history :]
        if messages[-1].role != "user":
            raise ValueError("El último mensaje debe ser del usuario")
        question = messages[-1].content
        previous = [m.content for m in messages[:-1] if m.role == "user"][-1:]

        # Si el modelo no está, responder rápido en vez de esperar el timeout.
        if not self._llm.available():
            raise LLMUnavailable("modelo no disponible")

        titles = self._catalog.titles()
        mentioned_refs = titles.find_mentions(question) or (
            titles.find_mentions(previous[0]) if previous else []
        )
        mentioned = self._catalog.get_movies([m.id for m in mentioned_refs])

        exclude = [m["id"] for m in mentioned]
        limit = self._settings.max_candidates

        # Personajes, actores o lugares ("Yoda", "Tom Hanks"): se buscan en
        # sinopsis y reparto antes que nada. Los que son títulos ya están en
        # `mentioned`.
        mentioned_text = " ".join(normalize(m["title"]) for m in mentioned)
        names = [
            n
            for n in extract_names(question)
            if not titles.lookup(n) and normalize(n) not in mentioned_text
        ]
        candidates = self._catalog.find_by_names(names, exclude, limit) if names else []

        criteria: Criteria | None = None
        if not candidates:
            criteria = self._criteria(question, previous, mentioned, allow_llm=not names)
            # Si preguntó por nombres que no aparecen y no pidió nada más, no se
            # rellena con populares: el modelo tiene que decir que no la encuentra.
            if criteria is not None and not (names and criteria.is_empty()):
                candidates = self._catalog.find_candidates(criteria, exclude, limit)
        log.info(
            "chat: nombres=%s criterios=%s mencionadas=%d candidatas=%d",
            names,
            criteria,
            len(mentioned),
            len(candidates),
        )

        prompt = [{"role": "system", "content": SYSTEM_PROMPT}]
        prompt += [{"role": m.role, "content": m.content[:1500]} for m in messages[:-1]]
        prompt.append({"role": "user", "content": build_context(question, candidates, mentioned)})
        return Prepared(prompt=prompt, known=candidates + mentioned, titles=titles)

    def reply(self, request: ChatRequest) -> ChatResponse:
        prepared = self.prepare(request)
        return self.finalize(self._llm.answer(prepared.prompt), prepared)

    def stream(self, prepared: "Prepared") -> Iterator[dict[str, Any]]:
        """Eventos NDJSON: `delta` con cada fragmento, `done` con la respuesta
        validada (reemplaza al texto acumulado) o `error`.

        Si se vence `chat_max_seconds` o el modelo deja de responder a mitad
        de camino, se entrega lo generado hasta ahí con una aclaración; sin
        nada generado, un `error` con el motivo.
        """
        parts: list[str] = []
        deadline = time.monotonic() + self._settings.chat_max_seconds
        chunks = self._llm.stream_answer(prepared.prompt)
        cut_short = False
        try:
            try:
                for chunk in chunks:
                    parts.append(chunk)
                    yield {"type": "delta", "text": chunk}
                    if time.monotonic() > deadline:
                        log.warning(
                            "chat: tope de %.0fs alcanzado", self._settings.chat_max_seconds
                        )
                        cut_short = True
                        break
            except LLMTimeout as exc:
                if not "".join(parts).strip():
                    raise
                log.warning("chat cortado a mitad de camino: %s", exc)
                cut_short = True
            finally:
                chunks.close()  # cierra la conexión con Ollama: deja de generar

            reply = "".join(parts).strip()
            if cut_short:
                reply += "\n\n" + CUT_SHORT
            final = self.finalize(reply, prepared)
            yield {"type": "done", **final.model_dump()}
        except LLMTimeout as exc:
            log.warning("chat sin respuesta a tiempo: %s", exc)
            yield {"type": "error", "error": TIMEOUT}
        except (LLMUnavailable, CatalogUnavailable) as exc:
            log.warning("chat interrumpido: %s", exc)
            yield {"type": "error", "error": UNAVAILABLE}

    def _criteria(
        self,
        question: str,
        previous: list[str],
        mentioned: list[dict[str, Any]],
        allow_llm: bool = True,
    ) -> Criteria | None:
        """Criterios para buscar candidatas; None si no hace falta buscar."""
        criteria = extract_rules(question)
        if criteria.is_empty() and previous:
            # Seguimiento ("¿y alguna más?"): heredar los criterios del mensaje anterior.
            criteria = extract_rules(previous[0])

        if mentioned:
            if not _SIMILAR.search(normalize(question)) and criteria.is_empty():
                # "¿Qué tienen en común X e Y?": alcanza con las películas nombradas.
                return None
            if not criteria.genres:
                criteria.genres = mentioned[0]["genres"][:2]

        # Pedido vago ("algo que me haga llorar"): las reglas no encontraron
        # nada y se le pide al LLM que lo traduzca a géneros y palabras clave.
        if allow_llm and not criteria.genres and not criteria.keywords:
            extracted = self._llm.extract("\n".join([*previous, question]))
            if extracted:
                criteria.genres, criteria.keywords = extracted[0][:2], extracted[1]
        return criteria

    def finalize(self, reply: str, prepared: "Prepared") -> ChatResponse:
        """Cruza los títulos de la respuesta con el catálogo.

        Los títulos en negrita que no existen en el catálogo pierden la negrita
        y se aclaran al final: el modelo es chico y a veces inventa.
        """
        titles = prepared.titles
        by_norm = {normalize(m["title"]): m for m in prepared.known if m["title"]}
        found: dict[str, dict[str, Any]] = {}
        outside: list[str] = []
        invented: list[str] = []

        for title in bold_titles(reply):
            key = normalize(title)
            if key in by_norm:
                found.setdefault(by_norm[key]["id"], by_norm[key])
            elif entry := titles.lookup(title):
                outside.append(entry.id)
            elif title not in invented:
                invented.append(title)

        # También las candidatas nombradas sin negrita (se les agrega, para
        # que la UI las muestre como link).
        norm_reply = f" {normalize(reply)} "
        for key, movie in by_norm.items():
            if len(key) >= 4 and f" {key} " in norm_reply and movie["id"] not in found:
                found[movie["id"]] = movie
                reply = embolden(reply, movie["title"])

        for movie in self._catalog.get_movies([i for i in outside if i not in found]):
            found[movie["id"]] = movie

        if invented:
            reply = unbold(reply, set(invented))
            names = ", ".join(f"«{t}»" for t in invented)
            verb = "no está" if len(invented) == 1 else "no están"
            reply += f"\n\n_Ojo: {names} {verb} en el catálogo de DCIC-Flix._"

        return ChatResponse(
            reply=reply,
            movies=[
                MovieRef(
                    id=m["id"],
                    title=m["title"],
                    year=m["year"],
                    poster=m["poster"],
                    genres=m["genres"],
                )
                for m in found.values()
            ],
        )
