// Contrato de la API pública del backend (`/api/*`) que consume el frontend.

export interface Paginated<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/** Resumen de las reseñas de la comunidad para una película. */
export interface ReviewStats {
  count: number;
  /** Promedio de 1 a 5; `null` si no hay reseñas con nota. */
  average: number | null;
}

export interface ImdbInfo {
  rating: number | null;
  votes: number | null;
}

/** GET /api/movies?page&limit&genre&q&sort (ver lib/sort.ts; por defecto "popular") */
export interface MovieSummary {
  id: string;
  title: string;
  year: number | null;
  runtime: number | null;
  rated: string | null;
  poster: string | null;
  genres: string[];
  plot: string | null;
  imdb: ImdbInfo;
  reviews: ReviewStats;
}

/** GET /api/movies/:id */
export interface MovieDetail extends MovieSummary {
  fullplot: string | null;
  cast: string[];
  directors: string[];
  writers: string[];
  languages: string[];
  countries: string[];
  released: string | null;
  awards: string | null;
}

/** GET /api/movies/:id/reviews?page&limit */
export interface Review {
  id: string;
  userId: string;
  userName: string | null;
  rating: number | null;
  comment: string;
  createdAt: string | null;
}

/** GET /api/users?q&page&limit */
export interface UserProfile {
  id: string;
  name: string | null;
}

/** GET /api/genres */
export interface GenreList {
  items: string[];
}

/** Fases del ciclo de vida (`system_status`). */
export type SystemPhase = "BOOTSTRAPPING" | "CLEANING" | "INDEXING" | "READY";

/** GET /api/status */
export interface SystemStatus {
  phase: SystemPhase;
  /** Progreso de la fase actual; `null` en `READY` o si no se informa. */
  progress: { percent: number | null; detail: string | null } | null;
}

/**
 * GET /api/users/:id/recommendations?limit
 * Responde 503 mientras el recomendador no esté listo.
 */
export interface Recommendations {
  items: MovieSummary[];
  /** `false` si el usuario no tiene historial y se usa el respaldo por popularidad. */
  personalized: boolean;
}

/** GET /api/movies/:id/similar?limit (503 mientras no esté listo). */
export interface SimilarMovies {
  items: MovieSummary[];
}

/**
 * POST /api/movies/:id/reviews (header `Idempotency-Key`: UUID v4)
 * Voto + reseña en una sola interacción. El backend valida, publica
 * `interaction.created` en RabbitMQ y responde 202 sin escribir en `reviews`;
 * el ingest-worker la persiste después. Usa la clave como `eventId`.
 * Errores: 400 (datos inválidos), 404 (película inexistente), 409/503 (el
 * sistema todavía no está en `READY`).
 */
export interface InteractionInput {
  userId: string;
  /** Entero de 1 a 5. */
  rating: number;
  /** Puede ser vacío. */
  comment: string;
}

/** Respuesta 202 de POST /api/movies/:id/reviews. */
export interface InteractionAccepted {
  eventId: string;
  status: "accepted";
}
