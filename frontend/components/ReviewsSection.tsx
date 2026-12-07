"use client";

import { useCallback, useEffect, useState } from "react";
import { ReviewForm } from "@/components/ReviewForm";
import { ReviewsList } from "@/components/ReviewsList";
import type { Review } from "@/lib/types";

// Une el formulario con el listado: tras el 202 muestra la reseña como
// "procesando" y vuelve a pedir la primera página hasta que el ingest-worker
// la haya persistido.

const REFRESH_DELAYS_MS = [1500, 4000, 10000];

/** `keep`: título y nombres de la película, que la traducción de las reseñas preserva. */
export function ReviewsSection({ movieId, keep }: { movieId: string; keep?: string[] }) {
  const [pending, setPending] = useState<Review | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  // Agotados los reintentos sin verla persistida (worker caído, cola cargada,
  // DLQ): se deja de decir "Procesando…" y se avisa que sigue en cola.
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (!pending) return;
    const timers = REFRESH_DELAYS_MS.map((ms, i) =>
      setTimeout(() => {
        setRefreshKey((n) => n + 1);
        if (i === REFRESH_DELAYS_MS.length - 1) setStale(true);
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
  }, [pending]);

  const accept = useCallback((review: Review) => {
    setStale(false);
    setPending(review);
  }, []);
  const synced = useCallback(() => {
    setStale(false);
    setPending(null);
  }, []);

  return (
    <>
      <ReviewForm movieId={movieId} onAccepted={accept} />
      <ReviewsList
        movieId={movieId}
        keep={keep}
        pending={pending}
        pendingStale={stale}
        refreshKey={refreshKey}
        onSynced={synced}
      />
    </>
  );
}
