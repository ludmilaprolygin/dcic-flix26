"use client";

import { useI18n } from "@/components/LanguageProvider";
import type { ImdbInfo, ReviewStats } from "@/lib/types";

export function Stars({ value, size = "md" }: { value: number; size?: "sm" | "md" | "lg" }) {
  const { t, rating } = useI18n();
  const pct = Math.max(0, Math.min(5, value)) * 20;
  return (
    <span className={`stars stars--${size}`} role="img" aria-label={t("ratings.stars", { value: rating(value) })}>
      <span className="stars__base">★★★★★</span>
      <span className="stars__fill" style={{ width: `${pct}%` }}>
        ★★★★★
      </span>
    </span>
  );
}

/** Calificación de la comunidad (reseñas de usuarios, escala 1–5). */
export function CommunityBadge({ stats, compact = false }: { stats: ReviewStats; compact?: boolean }) {
  const { t, tn, rating, compact: short } = useI18n();
  if (stats.count === 0 || stats.average === null) {
    return <span className="badge badge--muted">{t("ratings.noReviews")}</span>;
  }
  return (
    <span className="badge badge--community" title={t("ratings.communityTitle")}>
      <Stars value={stats.average} size="sm" />
      <strong>{rating(stats.average)}</strong>
      <span className="badge__sub">
        {compact ? `(${short(stats.count)})` : tn("ratings.reviews", stats.count)}
      </span>
    </span>
  );
}

/** Rating y cantidad de votos de IMDb. */
export function ImdbBadge({ imdb, compact = false }: { imdb: ImdbInfo; compact?: boolean }) {
  const { t, tn, rating, compact: short } = useI18n();
  if (imdb.rating === null) return null;
  return (
    <span className="badge badge--imdb" title={t("ratings.imdbTitle")}>
      <span className="badge__tag">IMDb</span>
      <strong>{rating(imdb.rating)}</strong>
      {imdb.votes !== null && (
        <span className="badge__sub">
          {compact ? tn("ratings.votes", imdb.votes, { n: short(imdb.votes) }) : tn("ratings.votes", imdb.votes)}
        </span>
      )}
    </span>
  );
}
