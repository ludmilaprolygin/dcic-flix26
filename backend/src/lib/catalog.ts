import { ObjectId, type Collection, type Document, type Filter } from "mongodb";
import { z } from "zod";
import { movieListQuerySchema } from "./pagination.js";

// Órdenes del catálogo (GET /api/movies?sort=...). "popular" es el valor por defecto.
export const MOVIE_SORTS = [
  "popular",
  "rating",
  "community",
  "title",
  "year_desc",
  "year_asc"
] as const;

export type MovieSort = (typeof MOVIE_SORTS)[number];

export const catalogQuerySchema = movieListQuerySchema.extend({
  sort: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.enum(MOVIE_SORTS).default("popular")
  )
});

export interface ReviewStats {
  count: number;
  /** Promedio de 1 a 5 redondeado a 2 decimales; `null` si no hay notas. */
  average: number | null;
}

export const EMPTY_REVIEW_STATS: ReviewStats = { count: 0, average: null };

export const movieSummaryProjection = {
  title: 1,
  poster: 1,
  genres: 1,
  plot: 1,
  year: 1,
  runtime: 1,
  rated: 1,
  "imdb.rating": 1,
  "imdb.votes": 1
};

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function serializeImdb(value: unknown) {
  const imdb = typeof value === "object" && value !== null ? (value as Document) : {};
  return { rating: finiteNumber(imdb.rating), votes: finiteNumber(imdb.votes) };
}

export function serializeMovieSummary(movie: Document, stats: ReviewStats = EMPTY_REVIEW_STATS) {
  const runtime = finiteNumber(movie.runtime);
  return {
    id: String(movie._id),
    title: movie.title,
    poster: movie.poster,
    genres: movie.genres,
    plot: movie.plot,
    year: movie.year,
    runtime: runtime !== null && runtime > 0 ? runtime : null,
    rated: nonEmptyString(movie.rated),
    imdb: serializeImdb(movie.imdb),
    reviews: stats
  };
}

/** Filtro de reseñas de un conjunto de películas: históricas (`movie_id`) y nuevas (`movieId`). */
export function reviewsOfMoviesFilter(ids: ObjectId[]): Filter<Document> {
  return {
    $or: [
      { movie_id: { $in: ids } },
      { movieId: { $in: ids } },
      { movieId: { $in: ids.map((id) => id.toHexString()) } }
    ]
  };
}

function statsPipeline(match: Filter<Document> | null): Document[] {
  return [
    ...(match ? [{ $match: match }] : []),
    {
      $group: {
        _id: { $toString: { $ifNull: ["$movie_id", "$movieId"] } },
        count: { $sum: 1 },
        // Sólo notas válidas (1 a 5): `$avg` ignora los null.
        average: {
          $avg: {
            $cond: [
              {
                $and: [{ $isNumber: "$rating" }, { $gte: ["$rating", 1] }, { $lte: ["$rating", 5] }]
              },
              "$rating",
              null
            ]
          }
        }
      }
    }
  ];
}

function toStatsMap(rows: Document[]) {
  const stats = new Map<string, ReviewStats>();
  for (const row of rows) {
    const average = finiteNumber(row.average);
    stats.set(String(row._id), {
      count: finiteNumber(row.count) ?? 0,
      average: average === null ? null : Math.round(average * 100) / 100
    });
  }
  return stats;
}

/** Cantidad y promedio de reseñas por película (clave: id hexadecimal). */
export async function reviewStatsFor(reviews: Collection<Document>, ids: ObjectId[]) {
  if (ids.length === 0) {
    return new Map<string, ReviewStats>();
  }
  const rows = await reviews.aggregate(statsPipeline(reviewsOfMoviesFilter(ids))).toArray();
  return toStatsMap(rows);
}

const ALL_STATS_TTL_MS = 60_000;

/**
 * Estadísticas de todas las películas, cacheadas un minuto: sólo las usa el
 * orden "community", que necesita comparar el catálogo completo.
 */
export function createAllReviewStats(reviews: Collection<Document>, ttlMs = ALL_STATS_TTL_MS) {
  let cached: { at: number; value: Promise<Map<string, ReviewStats>> } | null = null;
  return () => {
    const now = Date.now();
    if (!cached || now - cached.at > ttlMs) {
      const value = reviews
        .aggregate(statsPipeline(null))
        .toArray()
        .then(toStatsMap);
      value.catch(() => {
        cached = null;
      });
      cached = { at: now, value };
    }
    return cached.value;
  };
}

// Las claves de orden ignoran valores no numéricos (p. ej. "" en imdb.votes),
// que en BSON quedarían delante de los números al ordenar en forma descendente.
const numericOrNull = (path: string) => ({
  $cond: [{ $isNumber: path }, path, null]
});

const sortStages: Record<Exclude<MovieSort, "community">, Document[]> = {
  popular: [
    { $addFields: { _votes: numericOrNull("$imdb.votes"), _rating: numericOrNull("$imdb.rating") } },
    { $sort: { _votes: -1, _rating: -1, title: 1, _id: 1 } }
  ],
  rating: [
    { $addFields: { _votes: numericOrNull("$imdb.votes"), _rating: numericOrNull("$imdb.rating") } },
    { $sort: { _rating: -1, _votes: -1, title: 1, _id: 1 } }
  ],
  title: [{ $sort: { title: 1, _id: 1 } }],
  year_desc: [
    { $addFields: { _year: numericOrNull("$year") } },
    { $sort: { _year: -1, title: 1, _id: 1 } }
  ],
  year_asc: [
    {
      $addFields: {
        _year: numericOrNull("$year"),
        _noYear: { $cond: [{ $isNumber: "$year" }, 0, 1] }
      }
    },
    { $sort: { _noYear: 1, _year: 1, title: 1, _id: 1 } }
  ]
};

/** Página de películas (documentos con `movieSummaryProjection`) según el orden pedido. */
export async function findMoviePage(
  movies: Collection<Document>,
  filter: Filter<Document>,
  sort: MovieSort,
  skip: number,
  limit: number,
  allStats: () => Promise<Map<string, ReviewStats>>
): Promise<Document[]> {
  if (sort !== "community") {
    return movies
      .aggregate([
        { $match: filter },
        ...sortStages[sort],
        { $skip: skip },
        { $limit: limit },
        { $project: movieSummaryProjection }
      ])
      .toArray();
  }

  // "community": promedio de la comunidad desc, luego cantidad de reseñas;
  // las películas sin notas van al final.
  const [stats, candidates] = await Promise.all([
    allStats(),
    movies.find(filter, { projection: { _id: 1, title: 1 } }).toArray()
  ]);
  const key = (movie: Document) => stats.get(String(movie._id)) ?? EMPTY_REVIEW_STATS;
  candidates.sort((a, b) => {
    const sa = key(a);
    const sb = key(b);
    const byAverage = (sb.average ?? -1) - (sa.average ?? -1);
    if (byAverage !== 0) return byAverage;
    const byCount = sb.count - sa.count;
    if (byCount !== 0) return byCount;
    return String(a.title ?? "").localeCompare(String(b.title ?? ""));
  });
  const pageIds = candidates.slice(skip, skip + limit).map((movie) => movie._id as ObjectId);
  return findMoviesInOrder(movies, pageIds);
}

/** Documentos resumidos de las películas pedidas, en el mismo orden; omite las inexistentes. */
export async function findMoviesInOrder(movies: Collection<Document>, ids: ObjectId[]) {
  if (ids.length === 0) {
    return [];
  }
  const found = await movies
    .find({ _id: { $in: ids } }, { projection: movieSummaryProjection })
    .toArray();
  const byId = new Map(found.map((movie) => [String(movie._id), movie]));
  return ids.flatMap((id) => {
    const movie = byId.get(id.toHexString());
    return movie ? [movie] : [];
  });
}

/** Serializa resúmenes agregando las estadísticas de reseñas de cada película. */
export async function summariesWithStats(reviews: Collection<Document>, docs: Document[]) {
  const stats = await reviewStatsFor(
    reviews,
    docs.map((movie) => movie._id as ObjectId)
  );
  return docs.map((movie) => serializeMovieSummary(movie, stats.get(String(movie._id))));
}
