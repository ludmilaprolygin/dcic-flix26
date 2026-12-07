"use client";

import { useState } from "react";
import { useI18n } from "@/components/LanguageProvider";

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
  const { t } = useI18n();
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
      alt={t("poster.alt", { title })}
      className={className}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
