"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MovieCard } from "@/components/MovieCard";
import { apiGet, query } from "@/lib/client-api";
import type { MovieSummary, Paginated } from "@/lib/types";

// Grilla con scroll infinito. La primera página llega renderizada desde el
// servidor; las siguientes se piden al hacer scroll (o con el botón).
export function CatalogGrid({
  initial,
  genre,
  q,
}: {
  initial: Paginated<MovieSummary>;
  genre: string | null;
  q: string | null;
}) {
  const [items, setItems] = useState(initial.items);
  const [page, setPage] = useState(initial.page);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const hasMore = page < initial.totalPages;

  const loadMore = useCallback(async () => {
    if (loading || !hasMore) return;
    setLoading(true);
    setError(false);
    try {
      const next = await apiGet<Paginated<MovieSummary>>(
        `/api/movies${query({ page: page + 1, limit: initial.limit, genre, q })}`,
      );
      // Evita duplicados si el catálogo cambió entre páginas.
      setItems((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...next.items.filter((m) => !seen.has(m.id))];
      });
      setPage(next.page);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [loading, hasMore, page, initial.limit, genre, q]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || error) return;
    const observer = new IntersectionObserver((entries) => entries[0].isIntersecting && loadMore(), {
      rootMargin: "800px 0px",
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadMore, error]);

  return (
    <>
      <ul className="grid">
        {items.map((movie, i) => (
          <li key={movie.id}>
            <MovieCard movie={movie} eager={i < 6} />
          </li>
        ))}
        {loading &&
          Array.from({ length: 6 }, (_, i) => (
            <li key={`skeleton-${i}`} aria-hidden="true">
              <div className="card card--skeleton">
                <div className="card__poster skeleton" />
                <span className="skeleton skeleton--line" />
                <span className="skeleton skeleton--line skeleton--short" />
              </div>
            </li>
          ))}
      </ul>
      <div ref={sentinel} className="grid__footer">
        {error ? (
          <>
            <p>No se pudieron cargar más películas.</p>
            <button className="btn btn--ghost" onClick={loadMore}>
              Reintentar
            </button>
          </>
        ) : hasMore ? (
          !loading && (
            <button className="btn btn--ghost" onClick={loadMore}>
              Cargar más
            </button>
          )
        ) : (
          items.length > 0 && <p className="muted">Llegaste al final del catálogo.</p>
        )}
      </div>
    </>
  );
}
