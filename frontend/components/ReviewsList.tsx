"use client";

import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Stars } from "@/components/Ratings";
import { useActiveUser } from "@/components/UserProvider";
import { apiGet, query } from "@/lib/client-api";
import { formatDate } from "@/lib/format";
import type { Paginated, Review } from "@/lib/types";

const PAGE_SIZE = 10;

export function ReviewsList({ movieId }: { movieId: string }) {
  const { user } = useActiveUser();
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Review[]>([]);
  const [meta, setMeta] = useState<Paginated<Review> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<Paginated<Review>>(
      `/api/movies/${encodeURIComponent(movieId)}/reviews${query({ page, limit: PAGE_SIZE })}`,
      controller.signal,
    )
      .then((data) => {
        setItems((prev) => (page === 1 ? data.items : [...prev, ...data.items]));
        setMeta(data);
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setError(true);
        setLoading(false);
      });
    return () => controller.abort();
  }, [movieId, page, retry]);

  const more = (next: () => void) => {
    setLoading(true);
    setError(false);
    next();
  };

  if (!loading && !error && items.length === 0) {
    return <p className="reviews__empty">Todavía nadie reseñó esta película.</p>;
  }

  return (
    <div className="reviews">
      <ul className="reviews__list">
        {items.map((review) => {
          const mine = user?.id === review.userId;
          const date = review.createdAt ? formatDate(review.createdAt) : "";
          return (
            <li key={review.id} className={`review${mine ? " review--mine" : ""}`}>
              <Avatar id={review.userId} name={review.userName} size={44} />
              <div className="review__body">
                <div className="review__head">
                  <span className="review__author">
                    {review.userName ?? review.userId}
                    {mine && <span className="review__mine-tag">Tu reseña</span>}
                  </span>
                  {review.rating !== null && <Stars value={review.rating} size="sm" />}
                  {date && <time dateTime={review.createdAt ?? undefined}>{date}</time>}
                </div>
                <p className="review__comment">{review.comment}</p>
              </div>
            </li>
          );
        })}
        {loading &&
          Array.from({ length: items.length === 0 ? 3 : 2 }, (_, i) => (
            <li key={`skeleton-${i}`} className="review" aria-hidden="true">
              <span className="skeleton skeleton--circle" style={{ width: 44, height: 44 }} />
              <div className="review__body">
                <span className="skeleton skeleton--line skeleton--short" />
                <span className="skeleton skeleton--line" />
              </div>
            </li>
          ))}
      </ul>

      {error ? (
        <div className="reviews__footer">
          <p>No se pudieron cargar las reseñas.</p>
          <button className="btn btn--ghost" onClick={() => more(() => setRetry((n) => n + 1))}>
            Reintentar
          </button>
        </div>
      ) : (
        meta &&
        !loading &&
        meta.page < meta.totalPages && (
          <div className="reviews__footer">
            <span className="muted">
              Mostrando {items.length} de {meta.total.toLocaleString("es-AR")}
            </span>
            <button className="btn btn--ghost" onClick={() => more(() => setPage((p) => p + 1))}>
              Ver más reseñas
            </button>
          </div>
        )
      )}
    </div>
  );
}
