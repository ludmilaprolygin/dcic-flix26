"use client";

import { useEffect, useState } from "react";
import { ReviewForm } from "@/components/ReviewForm";
import { ReviewsList } from "@/components/ReviewsList";
import type { Review } from "@/lib/types";

// Une el formulario con el listado: tras el 202 muestra la reseña como
// "procesando" y vuelve a pedir la primera página hasta que el ingest-worker
// la haya persistido.

const REFRESH_DELAYS_MS = [1500, 4000, 10000];

export function ReviewsSection({ movieId }: { movieId: string }) {
  const [pending, setPending] = useState<Review | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!pending) return;
    const timers = REFRESH_DELAYS_MS.map((ms) => setTimeout(() => setRefreshKey((n) => n + 1), ms));
    return () => timers.forEach(clearTimeout);
  }, [pending]);

  return (
    <>
      <ReviewForm movieId={movieId} onAccepted={setPending} />
      <ReviewsList movieId={movieId} pending={pending} refreshKey={refreshKey} onSynced={() => setPending(null)} />
    </>
  );
}
