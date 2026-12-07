"use client";

import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { useI18n } from "@/components/LanguageProvider";
import { Stars } from "@/components/Ratings";
import { TranslatedText } from "@/components/TranslatedText";
import { useActiveUser } from "@/components/UserProvider";
import { normalizeReviewsPage } from "@/lib/api-adapters";
import { apiGet, query } from "@/lib/client-api";
import type { Paginated, Review } from "@/lib/types";

const PAGE_SIZE = 10;

interface Props {
  movieId: string;
  /** Nombres y títulos que la traducción de los comentarios preserva. */
  keep?: string[];
  /** Reseña aceptada por el backend que el ingest-worker todavía no persistió. */
  pending?: Review | null;
  /** La reseña pendiente no apareció tras los reintentos de recarga. */
  pendingStale?: boolean;
  /** Al cambiar, recarga la primera página en segundo plano. */
  refreshKey?: number;
  /** Se llama cuando la reseña pendiente ya aparece en el listado. */
  onSynced?: () => void;
}

const sameReview = (a: Review, b: Review) =>
  a.userId === b.userId && a.rating === b.rating && a.comment.trim() === b.comment.trim();

export function ReviewsList({ movieId, keep, pending = null, pendingStale = false, refreshKey = 0, onSynced }: Props) {
  const { t, date: formatDate, num } = useI18n();
  const { user } = useActiveUser();
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Review[]>([]);
  const [meta, setMeta] = useState<Paginated<Review> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [seenRefresh, setSeenRefresh] = useState(refreshKey);

  // Recarga en segundo plano: vuelve a la primera página sin skeletons.
  if (refreshKey !== seenRefresh) {
    setSeenRefresh(refreshKey);
    setPage(1);
  }

  useEffect(() => {
    const controller = new AbortController();
    // El backend pagina las reseñas en el detalle (`GET /api/movies/:id`);
    // no expone `GET /api/movies/:id/reviews`.
    apiGet<unknown>(`/api/movies/${encodeURIComponent(movieId)}${query({ page, limit: PAGE_SIZE })}`, controller.signal)
      .then(normalizeReviewsPage)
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
  }, [movieId, page, retry, refreshKey]);

  const synced = pending !== null && items.some((r) => sameReview(r, pending));
  useEffect(() => {
    if (synced) onSynced?.();
  }, [synced, onSynced]);

  const more = (next: () => void) => {
    setLoading(true);
    setError(false);
    next();
  };

  // Mientras se procesa, la reseña nueva reemplaza a la anterior del mismo
  // usuario (como máximo un voto vigente por usuario y película).
  const visible = pending && !synced ? items.filter((r) => r.userId !== pending.userId) : items;

  if (!loading && !error && items.length === 0 && !pending) {
    return <p className="reviews__empty">{t("reviews.empty")}</p>;
  }

  return (
    <div className="reviews">
      <ul className="reviews__list">
        {pending && !synced && (
          <li className={`review review--mine review--pending${pendingStale ? " review--stale" : ""}`}>
            <Avatar id={pending.userId} name={pending.userName} size={44} />
            <div className="review__body">
              <div className="review__head">
                <span className="review__author">
                  {pending.userName ?? pending.userId}
                  <span className="review__mine-tag">{pendingStale ? t("reviews.queued") : t("reviews.processing")}</span>
                </span>
                {pending.rating !== null && <Stars value={pending.rating} size="sm" />}
              </div>
              {pending.comment && <p className="review__comment">{pending.comment}</p>}
              {pendingStale && (
                <p className="review__pending-note muted">
                  {t("reviews.staleNote")}
                </p>
              )}
            </div>
          </li>
        )}
        {visible.map((review) => {
          const mine = user?.id === review.userId;
          const date = review.createdAt ? formatDate(review.createdAt) : "";
          return (
            <li key={review.id} className={`review${mine ? " review--mine" : ""}`}>
              <Avatar id={review.userId} name={review.userName} size={44} />
              <div className="review__body">
                <div className="review__head">
                  <span className="review__author">
                    {review.userName ?? review.userId}
                    {mine && <span className="review__mine-tag">{t("reviews.mine")}</span>}
                  </span>
                  {review.rating !== null && <Stars value={review.rating} size="sm" />}
                  {date && <time dateTime={review.createdAt ?? undefined}>{date}</time>}
                </div>
                <TranslatedText className="review__comment" text={review.comment} keep={keep} quiet />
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
          <p>{t("reviews.loadError")}</p>
          <button className="btn btn--ghost" onClick={() => more(() => setRetry((n) => n + 1))}>
            {t("common.retry")}
          </button>
        </div>
      ) : (
        meta &&
        !loading &&
        meta.page < meta.totalPages && (
          <div className="reviews__footer">
            <span className="muted">
              {t("reviews.showing", { shown: num(items.length), total: meta.total })}
            </span>
            <button className="btn btn--ghost" onClick={() => more(() => setPage((p) => p + 1))}>
              {t("reviews.more")}
            </button>
          </div>
        )
      )}
    </div>
  );
}
