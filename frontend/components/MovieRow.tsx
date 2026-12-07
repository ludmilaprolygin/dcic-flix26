"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/LanguageProvider";
import { MovieCard } from "@/components/MovieCard";
import { useSystemStatus } from "@/components/SystemStatusProvider";
import { ApiError, apiGet } from "@/lib/client-api";
import type { MovieSummary } from "@/lib/types";

// Fila horizontal de películas que depende del recomendador. Mientras el
// sistema no está en READY (o el backend responde 503) muestra un estado de
// espera en lugar de resultados; al pasar a READY carga sola, sin recargar.

type Fetched<T> = { path: string } & ({ status: "ok"; data: T } | { status: "error" } | { status: "unavailable" });

const SKELETONS = 8;

export function MovieRow<T extends { items: MovieSummary[] }>({
  title,
  path,
  subtitle,
  waitingText,
  emptyText,
  inset = false,
}: {
  title: string;
  /** Endpoint a consultar; `null` si todavía no se puede (p. ej. sin usuario). */
  path: string | null;
  subtitle?: (data: T) => string | null;
  waitingText: string;
  emptyText: string;
  /** Sin padding lateral propio (para usar dentro de la ficha). */
  inset?: boolean;
}) {
  const { t } = useI18n();
  const { status, ready } = useSystemStatus();
  const [fetched, setFetched] = useState<Fetched<T> | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!ready || !path) return;
    const controller = new AbortController();
    apiGet<T>(path, controller.signal)
      .then((data) => setFetched({ path, status: "ok", data }))
      .catch((err) => {
        if (controller.signal.aborted) return;
        // 503: el recomendador todavía no atiende (aunque el status diga READY).
        setFetched({ path, status: err instanceof ApiError && err.status === 503 ? "unavailable" : "error" });
      });
    return () => controller.abort();
  }, [ready, path, retry]);

  // Mientras el resultado no corresponda al path actual, está cargando.
  const current = fetched?.path === path ? fetched : null;
  const waiting = !ready || current?.status === "unavailable";

  // Un 503 con status READY se reintenta solo.
  useEffect(() => {
    if (current?.status !== "unavailable") return;
    const t = setTimeout(() => setRetry((n) => n + 1), 3000);
    return () => clearTimeout(t);
  }, [current]);

  const data = current?.status === "ok" ? current.data : null;

  return (
    <section className={`row${inset ? " row--inset" : ""}`} aria-busy={!data && !waiting}>
      <div className="row__head">
        <h2 className="row__title">{title}</h2>
        {data && subtitle?.(data) && <p className="row__subtitle">{subtitle(data)}</p>}
      </div>

      {waiting ? (
        <div className="row__waiting">
          <ul className="row__track row__track--ghost" aria-hidden="true">
            {Array.from({ length: SKELETONS }, (_, i) => (
              <li key={i}>
                <div className="card__poster row__ghost" />
              </li>
            ))}
          </ul>
          <div className="row__notice" role="status">
            <span className="row__pulse" aria-hidden="true" />
            <div>
              <p className="row__notice-title">{waitingText}</p>
              <p className="row__notice-detail">
                {status && status.phase !== "READY"
                  ? `${t(`phase.${status.phase}`)}${status.progress?.percent != null ? ` · ${status.progress.percent}%` : ""}`
                  : t("row.enabledWhenReady")}
              </p>
              {status?.progress?.percent != null && status.phase !== "READY" && (
                <div className="row__progress">
                  <span style={{ width: `${status.progress.percent}%` }} />
                </div>
              )}
            </div>
          </div>
        </div>
      ) : current?.status === "error" ? (
        <div className="row__message">
          <p>{t("row.loadError")}</p>
          <button className="btn btn--ghost" onClick={() => setRetry((n) => n + 1)}>
            {t("common.retry")}
          </button>
        </div>
      ) : data && data.items.length === 0 ? (
        <p className="row__message">{emptyText}</p>
      ) : (
        <Track items={data?.items ?? null} />
      )}
    </section>
  );
}

function Track({ items }: { items: MovieSummary[] | null }) {
  const { t } = useI18n();
  const ref = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft <= 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 });
  }, []);

  useEffect(() => {
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [items, update]);

  const scroll = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: "smooth" });

  return (
    <div className="row__viewport">
      {items && !edges.start && (
        <button className="row__nav row__nav--prev" onClick={() => scroll(-1)} aria-label={t("row.prev")}>
          ‹
        </button>
      )}
      <ul className="row__track" ref={ref} onScroll={update}>
        {items
          ? items.map((movie) => (
              <li key={movie.id}>
                <MovieCard movie={movie} />
              </li>
            ))
          : Array.from({ length: SKELETONS }, (_, i) => (
              <li key={i} aria-hidden="true">
                <div className="card card--skeleton">
                  <div className="card__poster skeleton" />
                  <span className="skeleton skeleton--line" />
                  <span className="skeleton skeleton--line skeleton--short" />
                </div>
              </li>
            ))}
      </ul>
      {items && !edges.end && (
        <button className="row__nav row__nav--next" onClick={() => scroll(1)} aria-label={t("row.next")}>
          ›
        </button>
      )}
    </div>
  );
}
