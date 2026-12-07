"use client";

import { MovieRow } from "@/components/MovieRow";
import { useActiveUser } from "@/components/UserProvider";
import { query } from "@/lib/client-api";
import type { Recommendations, SimilarMovies } from "@/lib/types";

const LIMIT = 18;

/** "Recomendadas para vos": depende del usuario activo del selector. */
export function RecommendedRow() {
  const { user } = useActiveUser();
  // Sin usuario elegido no hay a quién recomendarle (el selector está abierto).
  if (user === null) return null;

  const name = user?.name ?? user?.id;
  return (
    <MovieRow<Recommendations>
      title="Recomendadas para vos"
      path={user ? `/api/users/${encodeURIComponent(user.id)}/recommendations${query({ limit: LIMIT })}` : null}
      subtitle={(data) =>
        data.personalized ? `Según lo que reseñó ${name}` : "Populares en DCIC-Flix mientras conocemos tus gustos"
      }
      waitingText="Estamos preparando tus recomendaciones"
      emptyText="Todavía no tenemos recomendaciones para este perfil."
    />
  );
}

/** "Películas similares" en la ficha de detalle. */
export function SimilarRow({ movieId }: { movieId: string }) {
  return (
    <MovieRow<SimilarMovies>
      title="Películas similares"
      path={`/api/movies/${encodeURIComponent(movieId)}/similar${query({ limit: LIMIT })}`}
      waitingText="Estamos calculando películas afines"
      emptyText="No encontramos películas similares a esta."
      inset
    />
  );
}
