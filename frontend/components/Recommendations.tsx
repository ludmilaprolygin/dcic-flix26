"use client";

import { useI18n } from "@/components/LanguageProvider";
import { MovieRow } from "@/components/MovieRow";
import { useActiveUser } from "@/components/UserProvider";
import { query } from "@/lib/client-api";
import type { Recommendations, SimilarMovies } from "@/lib/types";

const LIMIT = 18;

/** "Recomendadas para vos": depende del usuario activo del selector. */
export function RecommendedRow() {
  const { t } = useI18n();
  const { user } = useActiveUser();
  // Sin usuario elegido no hay a quién recomendarle (el selector está abierto).
  if (user === null) return null;

  const name = user?.name ?? user?.id;
  return (
    <MovieRow<Recommendations>
      title={t("row.recommended")}
      path={user ? `/api/users/${encodeURIComponent(user.id)}/recommendations${query({ limit: LIMIT })}` : null}
      subtitle={(data) =>
        data.personalized ? t("row.recommendedPersonal", { name: name ?? "" }) : t("row.recommendedFallback")
      }
      waitingText={t("row.recommendedWaiting")}
      emptyText={t("row.recommendedEmpty")}
    />
  );
}

/** "Películas similares" en la ficha de detalle. */
export function SimilarRow({ movieId }: { movieId: string }) {
  const { t } = useI18n();
  return (
    <MovieRow<SimilarMovies>
      title={t("row.similar")}
      path={`/api/movies/${encodeURIComponent(movieId)}/similar${query({ limit: LIMIT })}`}
      waitingText={t("row.similarWaiting")}
      emptyText={t("row.similarEmpty")}
      inset
    />
  );
}
