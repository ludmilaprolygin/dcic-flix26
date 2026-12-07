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

// ---------- Auditoría del saneamiento (proxy del backend → audit-service) ----------

/** Origen de una corrección: regla determinística, LLM o fallback léxico local. */
export type AuditSource = "rule" | "llm" | "fallback";

/** Corrida de saneamiento (`audit_runs`). */
export interface AuditRun {
  runId: string;
  startedAt: string | null;
  finishedAt: string | null;
  datasetVersion: string | null;
  /** "running" | "completed" | "failed" (u otro valor que informe el agente). */
  status: string;
  /** Totales por regla (`ruleId` → registros afectados). Ver lib/audit.ts. */
  metrics: Record<string, number>;
  /** Opcional: totales por origen, para distinguir LLM de fallback. */
  sources?: Partial<Record<AuditSource, number>>;
}

/**
 * GET /api/audit/summary
 * Sin corrida todavía: `{ available: false, run: null }` (o 404).
 */
export interface AuditSummary {
  available: boolean;
  run: AuditRun | null;
}

/**
 * GET /api/audit/details?page&limit&rule&source → Paginated<AuditDetail>
 * Un registro de `audit_details`: antes/después y motivo de una corrección.
 */
export interface AuditDetail {
  id: string;
  runId: string;
  ruleId: string;
  /** "movie" | "review" (u otra entidad que informe el agente). */
  entity: string;
  entityId: string;
  /** Campo afectado; `null` si la corrección es sobre el registro completo (p. ej. eliminación). */
  field: string | null;
  before: unknown;
  after: unknown;
  /** Motivo de la regla o, si `source` es "llm", la justificación del modelo. */
  reason: string | null;
  source: AuditSource;
  llmModel: string | null;
  /** Confianza de la inferencia (0..1); `null` si no aplica. */
  confidence: number | null;
}

/** POST /api/chat (stream NDJSON, ver ChatEvent): el historial lo guarda el
 * cliente y lo manda completo en cada mensaje (el servicio es stateless). */
export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatMovie {
  id: string;
  title: string;
  year: number | null;
  poster: string | null;
  genres: string[];
}

export interface ChatReply {
  /** Markdown simple: **títulos** en negrita, _cursiva_ y saltos de línea. */
  reply: string;
  /** Películas del catálogo nombradas en la respuesta. */
  movies: ChatMovie[];
}

/** Línea del stream NDJSON de POST /api/chat. */
export type ChatEvent =
  | { type: "delta"; text: string }
  | ({ type: "done" } & ChatReply)
  | { type: "error"; error: string };

/** GET /api/chat/status */
export interface ChatStatus {
  ready: boolean;
  llm: boolean;
  model: string | null;
  catalogTitles: number;
}

/**
 * POST /api/translate { target, texts[], keep?[], cachedOnly? }
 * Traduce textos del catálogo preservando los nombres de `keep`. Con
 * `cachedOnly` sólo devuelve lo ya traducido (sin LLM). 400 si el idioma no
 * está soportado; 503 si el LLM no está disponible.
 */
export interface TranslateResponse {
  target: string;
  /** Alineado con `texts`; `null` = sin traducción (mostrar el original). */
  translations: (string | null)[];
}
