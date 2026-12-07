// Normaliza las respuestas del backend al contrato de `lib/types.ts`.
//
// El backend real difiere del contrato que asume el frontend (paginación en
// `pagination: { pageSize, totalItems, ... }`, detalle envuelto en
// `{ movie, reviews, pagination }`, usuarios como strings, campos ausentes).
// Estos adaptadores aceptan ambas formas, así que siguen funcionando si el
// backend se alinea con `lib/types.ts` más adelante.

import type {
  ImdbInfo,
  MovieDetail,
  MovieSummary,
  Paginated,
  Review,
  ReviewStats,
  UserProfile,
} from "@/lib/types";

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Fecha ISO: acepta string, número o Extended JSON (`{ $date }`). */
function isoDate(v: unknown): string | null {
  if (isObject(v) && "$date" in v) return isoDate(v.$date);
  if (typeof v !== "string" && typeof v !== "number") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** `{ items, page, limit, total, totalPages }` o `{ items, pagination: {...} }`. */
export function normalizePage<T>(raw: unknown, item: (x: unknown) => T, items: unknown = undefined): Paginated<T> {
  const r = isObject(raw) ? raw : {};
  const p = isObject(r.pagination) ? r.pagination : r;
  const list = Array.isArray(items) ? items : Array.isArray(r.items) ? r.items : [];
  const limit = num(p.limit) ?? num(p.pageSize) ?? list.length;
  const total = num(p.total) ?? num(p.totalItems) ?? list.length;
  return {
    items: list.map(item),
    page: num(p.page) ?? 1,
    limit,
    total,
    totalPages: num(p.totalPages) ?? (limit > 0 ? Math.ceil(total / limit) : 1),
  };
}

function normalizeImdb(v: unknown): ImdbInfo {
  const r = isObject(v) ? v : {};
  return { rating: num(r.rating), votes: num(r.votes) };
}

function normalizeStats(v: unknown, fallbackCount = 0): ReviewStats {
  const r = isObject(v) ? v : {};
  return { count: num(r.count) ?? fallbackCount, average: num(r.average) };
}

function normalizeRuntime(v: unknown): number | null {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
}

export function normalizeMovieSummary(raw: unknown): MovieSummary {
  const r = isObject(raw) ? raw : {};
  return {
    id: String(r.id ?? r._id ?? ""),
    title: str(r.title) ?? "",
    year: num(r.year),
    runtime: normalizeRuntime(r.runtime),
    rated: str(r.rated),
    poster: str(r.poster),
    genres: strList(r.genres),
    plot: str(r.plot),
    imdb: normalizeImdb(r.imdb),
    reviews: normalizeStats(r.reviews),
  };
}

/** `MovieDetail` plano o `{ movie, reviews: Review[], pagination }`. */
export function normalizeMovieDetail(raw: unknown): MovieDetail {
  const r = isObject(raw) ? raw : {};
  const wrapped = isObject(r.movie);
  const m = wrapped ? (r.movie as Raw) : r;
  // Envuelto, `r.reviews` es la lista de reseñas y las estadísticas vienen en
  // `movie.reviews`; si faltan, el total sale de la paginación.
  const stats = wrapped
    ? normalizeStats(m.reviews, normalizePage(r, (x) => x, r.reviews).total)
    : normalizeStats(m.reviews, num(m.num_mflix_comments) ?? 0);
  return {
    ...normalizeMovieSummary(m),
    reviews: stats,
    fullplot: str(m.fullplot),
    cast: strList(m.cast),
    directors: strList(m.directors),
    writers: strList(m.writers),
    languages: strList(m.languages),
    countries: strList(m.countries),
    released: isoDate(m.released),
    awards: isObject(m.awards) ? str(m.awards.text) : str(m.awards),
  };
}

export function normalizeReview(raw: unknown): Review {
  const r = isObject(raw) ? raw : {};
  return {
    id: String(r.id ?? r._id ?? ""),
    userId: String(r.userId ?? r.user_id ?? ""),
    userName: str(r.userName) ?? str(r.user_name) ?? str(r.name),
    rating: num(r.rating),
    comment: typeof r.comment === "string" ? r.comment : typeof r.text === "string" ? r.text : "",
    createdAt: isoDate(r.createdAt ?? r.date),
  };
}

/** Página de reseñas: `Paginated<Review>` o el detalle `{ movie, reviews, pagination }`. */
export function normalizeReviewsPage(raw: unknown): Paginated<Review> {
  const r = isObject(raw) ? raw : {};
  return normalizePage(r, normalizeReview, Array.isArray(r.reviews) ? r.reviews : undefined);
}

/** Usuario como `{ id, name }` o como el id a secas (`"usr_0001"`). */
export function normalizeUser(raw: unknown): UserProfile {
  if (typeof raw === "string") return { id: raw, name: null };
  const r = isObject(raw) ? raw : {};
  return { id: String(r.id ?? r.userId ?? ""), name: str(r.name) };
}

/** `{ items: string[] }` o una lista a secas. */
export function normalizeGenres(raw: unknown): string[] {
  return strList(isObject(raw) ? raw.items : raw);
}

/**
 * Géneros de sample_mflix: respaldo mientras el backend no exponga
 * `GET /api/genres`. El filtro `?genre=` sí lo aplica el backend.
 */
export const FALLBACK_GENRES = [
  "Action", "Adventure", "Animation", "Biography", "Comedy", "Crime", "Documentary",
  "Drama", "Family", "Fantasy", "Film-Noir", "History", "Horror", "Music", "Musical",
  "Mystery", "News", "Romance", "Sci-Fi", "Short", "Sport", "Talk-Show", "Thriller",
  "War", "Western",
];
