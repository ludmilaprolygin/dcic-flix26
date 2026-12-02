"use client";

import { useState } from "react";

// Muchos posters del dataset apuntan a URLs caídas: si falla la carga se
// muestra una portada tipográfica con el título.
export function PosterImage({
  src,
  title,
  className = "",
  eager = false,
}: {
  src: string | null;
  title: string;
  className?: string;
  eager?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className={`poster-fallback ${className}`} role="img" aria-label={title}>
        <span>{title}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`Poster de ${title}`}
      className={className}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
