import { formatCompact, formatRating, pluralize } from "@/lib/format";
import type { ImdbInfo, ReviewStats } from "@/lib/types";

export function Stars({ value, size = "md" }: { value: number; size?: "sm" | "md" | "lg" }) {
  const pct = Math.max(0, Math.min(5, value)) * 20;
  return (
    <span className={`stars stars--${size}`} role="img" aria-label={`${formatRating(value)} de 5 estrellas`}>
      <span className="stars__base">★★★★★</span>
      <span className="stars__fill" style={{ width: `${pct}%` }}>
        ★★★★★
      </span>
    </span>
  );
}

/** Calificación de la comunidad (reseñas de usuarios, escala 1–5). */
export function CommunityBadge({ stats, compact = false }: { stats: ReviewStats; compact?: boolean }) {
  if (stats.count === 0 || stats.average === null) {
    return <span className="badge badge--muted">Sin reseñas</span>;
  }
  return (
    <span className="badge badge--community" title="Promedio de la comunidad DCIC-Flix">
      <Stars value={stats.average} size="sm" />
      <strong>{formatRating(stats.average)}</strong>
      <span className="badge__sub">
        {compact ? `(${formatCompact(stats.count)})` : pluralize(stats.count, "reseña", "reseñas")}
      </span>
    </span>
  );
}

/** Rating y cantidad de votos de IMDb. */
export function ImdbBadge({ imdb, compact = false }: { imdb: ImdbInfo; compact?: boolean }) {
  if (imdb.rating === null) return null;
  return (
    <span className="badge badge--imdb" title="Rating de IMDb">
      <span className="badge__tag">IMDb</span>
      <strong>{formatRating(imdb.rating)}</strong>
      {imdb.votes !== null && (
        <span className="badge__sub">
          {compact ? `${formatCompact(imdb.votes)} votos` : pluralize(imdb.votes, "voto", "votos")}
        </span>
      )}
    </span>
  );
}
