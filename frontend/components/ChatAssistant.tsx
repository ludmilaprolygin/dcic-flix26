"use client";

import Link from "next/link";
import { Component, Fragment, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useAssistantStatus } from "@/components/AssistantStatusProvider";
import { PosterImage } from "@/components/PosterImage";
import { ApiError } from "@/lib/client-api";
import type { ChatEvent, ChatMovie, ChatReply, ChatTurn } from "@/lib/types";
import { BotMessageSquare, SendHorizontal, Square, X } from "lucide-react";

// Asistente cinéfilo: botón flotante + panel de chat. El historial vive en el
// cliente (sessionStorage) y se manda completo en cada mensaje.

const STORAGE_KEY = "dcicflix.chat";
const UNAVAILABLE = "El asistente no está disponible en este momento. Probá de nuevo en un rato.";
const TIMEOUT = "El asistente tardó demasiado en responder. Probá de nuevo o con una pregunta más corta.";
const STOPPED = "_(Respuesta detenida.)_";
// Sin datos del stream durante este tiempo, se corta del lado del cliente. El
// assistant espera hasta ~55 s el primer fragmento (criterios + modelo), así
// que normalmente el error llega antes desde el servidor.
const STALL_MS = 90_000;
// A partir de acá se avisa que la respuesta está tardando.
const SLOW_MS = 15_000;
const SUGGESTIONS = [
  "Recomendame una película de ciencia ficción de los años 90 con un giro inesperado",
  "¿Qué tienen en común Inception e Interstellar?",
  "¿Cómo se llama la saga donde aparecen Yoda y C3PO?",
];

type Entry =
  | (ChatTurn & { movies?: ChatMovie[]; streaming?: boolean })
  | { role: "error"; content: string };

/** Lo guardado en sessionStorage puede venir de otra versión: sólo turnos válidos. */
function restoreEntries(raw: string | null): Entry[] {
  if (!raw) return [];
  const data: unknown = JSON.parse(raw);
  if (!Array.isArray(data)) return [];
  return data.filter(
    (e): e is Entry =>
      typeof e === "object" &&
      e !== null &&
      (e.role === "user" || e.role === "assistant") &&
      typeof e.content === "string" &&
      (e.movies === undefined || Array.isArray(e.movies)),
  );
}

/**
 * POST /api/chat responde NDJSON: `delta` por cada fragmento y `done` con la
 * respuesta validada (que reemplaza al texto acumulado), o `error`.
 */
async function streamChat(
  messages: ChatTurn[],
  onDelta: (text: string) => void,
  signal: AbortSignal,
): Promise<ChatReply> {
  // Watchdog: si el stream se queda sin datos (proxy o LLM colgados), se
  // corta con un mensaje de timeout en lugar de esperar indefinidamente.
  const stall = new AbortController();
  let stallTimer = setTimeout(() => stall.abort(), STALL_MS);
  const kick = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => stall.abort(), STALL_MS);
  };
  try {
    return await readChat(messages, onDelta, AbortSignal.any([signal, stall.signal]), kick);
  } catch (err) {
    if (stall.signal.aborted && !signal.aborted) throw new ApiError(504, TIMEOUT);
    throw err;
  } finally {
    clearTimeout(stallTimer);
  }
}

async function readChat(
  messages: ChatTurn[],
  onDelta: (text: string) => void,
  signal: AbortSignal,
  onData: () => void,
): Promise<ChatReply> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { accept: "application/x-ndjson", "content-type": "application/json" },
    body: JSON.stringify({ messages }),
    signal,
  });
  onData();
  if (!res.ok || !res.body) {
    // Sólo 400 y 503 traen un mensaje pensado para el usuario; cualquier otra
    // cosa (404 sin la ruta, 502 del proxy, 500) se muestra como no disponible.
    const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
    const ownMessage = (res.status === 400 || res.status === 503) && typeof data?.error === "string";
    throw new ApiError(res.status, ownMessage ? (data.error as string) : UNAVAILABLE);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    onData();
    buffer += value;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let event: ChatEvent;
      try {
        event = JSON.parse(line) as ChatEvent;
      } catch {
        throw new ApiError(502, UNAVAILABLE);
      }
      if (event.type === "delta") onDelta(event.text);
      else if (event.type === "done") return { reply: event.reply, movies: event.movies };
      else throw new ApiError(503, event.error);
    }
  }
  throw new ApiError(503, UNAVAILABLE);
}

/**
 * El asistente es un agregado: si falla al renderizar, se oculta y el resto
 * de la página sigue funcionando (está en el layout, fuera de error.tsx).
 */
class ChatBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Asistente cinéfilo deshabilitado por un error:", error);
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      /* sin sessionStorage */
    }
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function ChatAssistant() {
  return (
    <ChatBoundary>
      <ChatPanel />
    </ChatBoundary>
  );
}

function ChatPanel() {
  const { status, chatReady, recheck } = useAssistantStatus();
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [slow, setSlow] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const stoppedRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();

  // La conversación de esta pestaña se restaura al abrir el panel por
  // primera vez y, a partir de ahí, se guarda en cada cambio.
  const restored = useRef(false);

  function toggle() {
    if (!restored.current) {
      restored.current = true;
      try {
        setEntries(restoreEntries(sessionStorage.getItem(STORAGE_KEY)));
      } catch {
        /* sessionStorage no disponible o dato corrupto: se arranca vacío */
      }
    }
    setOpen((o) => !o);
  }

  useEffect(() => {
    if (!restored.current) return;
    try {
      const saved = entries.filter((e) => e.role !== "error" && !("streaming" in e && e.streaming));
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      /* sin persistencia */
    }
  }, [entries]);

  // Al abrir: foco en el input y cierre con Escape.
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Aviso de demora mientras se espera la respuesta.
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [pending]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [entries, pending, open]);

  // Si el componente se desmonta, cortar la respuesta en curso.
  useEffect(() => () => requestRef.current?.abort(), []);

  async function ask(history: Entry[]) {
    const turns: ChatTurn[] = history
      .filter((e): e is ChatTurn => e.role !== "error")
      .map(({ role, content }) => ({ role, content }));
    const controller = new AbortController();
    requestRef.current = controller;
    stoppedRef.current = false;
    setEntries(history);
    setPending(true);

    let text = "";
    const onDelta = (chunk: string) => {
      text += chunk;
      setEntries([...history, { role: "assistant", content: text, streaming: true }]);
    };

    try {
      const res = await streamChat(turns, onDelta, controller.signal);
      setEntries([...history, { role: "assistant", content: res.reply, movies: res.movies }]);
    } catch (err) {
      if (controller.signal.aborted) {
        // "Detener": queda lo que se llegó a generar; si no había nada, la
        // pregunta queda sin responder y se puede reintentar.
        if (stoppedRef.current) {
          setEntries(
            text.trim()
              ? [...history, { role: "assistant", content: `${text.trim()}\n\n${STOPPED}` }]
              : [...history, { role: "error", content: "Cancelaste la consulta." }],
          );
        }
        return;
      }
      const message = err instanceof ApiError ? err.message : UNAVAILABLE;
      setEntries([...history, { role: "error", content: message }]);
      recheck();
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setPending(false);
      }
    }
  }

  function stop() {
    stoppedRef.current = true;
    requestRef.current?.abort();
  }

  function reset() {
    requestRef.current?.abort();
    requestRef.current = null;
    setPending(false);
    setEntries([]);
  }

  function send(text: string) {
    const content = text.trim();
    if (!content || pending) return;
    setInput("");
    const history = entries.filter((e) => e.role !== "error");
    // Si la pregunta anterior quedó sin respuesta (falló), la nueva la reemplaza.
    if (history.at(-1)?.role === "user") history.pop();
    void ask([...history, { role: "user", content }]);
  }

  function retry() {
    void ask(entries.filter((e) => e.role !== "error"));
  }

  // Sin servicio no se ofrece el asistente. Si deja de estar disponible con
  // el panel abierto, el panel sigue (con un aviso) hasta que se cierre, para
  // no perder la conversación de golpe.
  if (!chatReady && !open) return null;

  const notice = chatReady
    ? null
    : status?.llm
      ? "Estamos cargando el catálogo; el asistente estará listo en unos segundos."
      : "El asistente dejó de estar disponible. El resto de DCIC-Flix funciona normalmente.";

  return (
    <>
      <button
        type="button"
        className={`chat-fab${open ? " chat-fab--open" : ""}`}
        onClick={toggle}
        aria-expanded={open}
        aria-label={open ? "Cerrar asistente cinéfilo" : "Abrir asistente cinéfilo"}
        title="Asistente cinéfilo"
      >
        {open ? (
          <X aria-hidden="true" />
        ) : (
          <BotMessageSquare aria-hidden="true" />
        )}
      </button>

      {open && (
        <section className="chat" role="dialog" aria-modal="false" aria-labelledby={titleId}>
          <header className="chat__head">
            <div>
              <h2 id={titleId} className="chat__title">
                Asistente cinéfilo
              </h2>
              <p className="chat__subtitle">Recomienda películas del catálogo de DCIC-Flix</p>
            </div>
            {entries.length > 0 && (
              <button
                type="button"
                className="chat__clear"
                onClick={reset}
                title="Empezar una conversación nueva"
              >
                Nueva conversación
              </button>
            )}
          </header>

          {notice && (
            <p className="chat__notice" role="status">
              {notice}
            </p>
          )}

          <div className="chat__messages" ref={listRef} aria-live="polite" aria-busy={pending}>
            {entries.length === 0 && (
              <div className="chat__empty">
                <p>Preguntame por géneros, épocas, directores o qué tienen en común dos películas.</p>
                <ul className="chat__suggestions">
                  {SUGGESTIONS.map((s) => (
                    <li key={s}>
                      <button type="button" className="chat__suggestion" onClick={() => send(s)}>
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {entries.map((entry, i) =>
              entry.role === "error" ? (
                <div key={i} className="chat__msg chat__msg--error" role="alert">
                  <p>{entry.content}</p>
                  <button type="button" className="chat__retry" onClick={retry} disabled={pending}>
                    Reintentar
                  </button>
                </div>
              ) : (
                <div key={i} className={`chat__msg chat__msg--${entry.role}`}>
                  {entry.role === "assistant" ? (
                    <>
                      <RichText text={entry.content} movies={entry.movies ?? []} />
                      {entry.movies && entry.movies.length > 0 && <MovieStrip movies={entry.movies} />}
                    </>
                  ) : (
                    <p>{entry.content}</p>
                  )}
                </div>
              ),
            )}

            {pending && entries.at(-1)?.role === "user" && (
              <div className="chat__msg chat__msg--assistant chat__typing" aria-label="El asistente está escribiendo">
                <span />
                <span />
                <span />
              </div>
            )}
            {pending && slow && (
              <p className="chat__slow" role="status">
                Está tardando más de lo normal: el modelo corre en CPU. Podés esperar o detener la respuesta.
              </p>
            )}
          </div>

          <form
            className="chat__form"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <label className="sr-only" htmlFor={`${titleId}-input`}>
              Escribí tu pregunta
            </label>
            <textarea
              id={`${titleId}-input`}
              ref={inputRef}
              className="chat__input"
              rows={1}
              maxLength={2000}
              placeholder="¿Qué querés ver hoy?"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(input);
                }
              }}
            />
            {pending ? (
              <button
                type="button"
                className="chat__send chat__send--stop"
                onClick={stop}
                aria-label="Detener respuesta"
                title="Detener respuesta"
              >
                <Square aria-hidden="true" />
              </button>
            ) : (
              <button type="submit" className="chat__send" disabled={!input.trim()} aria-label="Enviar">
                <SendHorizontal aria-hidden="true" />
              </button>
            )}
          </form>
        </section>
      )}
    </>
  );
}

function normalizeTitle(title: string): string {
  return title
    .replace(/\s*\(\d{4}\)\s*$/, "")
    .trim()
    .toLowerCase();
}

/** Markdown mínimo del asistente: párrafos, **negrita** (link si es del catálogo) y _cursiva_. */
function RichText({ text, movies }: { text: string; movies: ChatMovie[] }) {
  const byTitle = new Map(movies.map((m) => [m.title.toLowerCase(), m]));
  const paragraphs = text.split(/\n{2,}/);

  const inline = (line: string) =>
    line.split(/(\*\*[^*]+\*\*|(?<![\w])_[^_]+_(?![\w]))/g).map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        const inner = part.slice(2, -2);
        const movie = byTitle.get(normalizeTitle(inner));
        return movie ? (
          <Link key={i} href={`/movie/${encodeURIComponent(movie.id)}`} className="chat__movie-link">
            {inner}
          </Link>
        ) : (
          <strong key={i}>{inner}</strong>
        );
      }
      if (part.startsWith("_") && part.endsWith("_") && part.length > 2) {
        return <em key={i}>{part.slice(1, -1)}</em>;
      }
      return <Fragment key={i}>{part}</Fragment>;
    });

  return (
    <>
      {paragraphs.map((p, i) => (
        <p key={i}>
          {p.split("\n").map((line, j) => (
            <Fragment key={j}>
              {j > 0 && <br />}
              {inline(line)}
            </Fragment>
          ))}
        </p>
      ))}
    </>
  );
}

function MovieStrip({ movies }: { movies: ChatMovie[] }) {
  return (
    <ul className="chat__movies">
      {movies.map((m) => (
        <li key={m.id}>
          <Link href={`/movie/${encodeURIComponent(m.id)}`} className="chat__movie" title={m.title}>
            <PosterImage src={m.poster} title={m.title} className="chat__poster" />
            <span className="chat__movie-title">{m.title}</span>
            {m.year && <span className="chat__movie-year">{m.year}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
