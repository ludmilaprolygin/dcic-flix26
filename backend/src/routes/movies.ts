import type { FastifyInstance } from "fastify";
import { ObjectId, type Db, type Document, type Filter } from "mongodb";
import { z } from "zod";
import {
  publishInteractionCreated,
  type InteractionCreatedEvent
} from "../lib/interaction-publisher.js";
import {
  catalogQuerySchema,
  createAllReviewStats,
  EMPTY_REVIEW_STATS,
  findMoviePage,
  reviewStatsFor,
  serializeImdb,
  summariesWithStats
} from "../lib/catalog.js";
import {
  paginationMetadata,
  paginationQuerySchema,
  queryError
} from "../lib/pagination.js";

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const interactionBodySchema = z
  .object({
    userId: z
      .string()
      .regex(/^usr_\d{4}$/)
      .refine((value) => {
        const numericId = Number(value.slice(4));
        return numericId >= 1 && numericId <= 2000;
      }),
    rating: z.number().int().min(1).max(5),
    comment: z.string().max(2000).transform((value) => value.trim())
  })
  .strict();

type InteractionPublisher = (event: InteractionCreatedEvent) => Promise<void>;

type LifecycleDocument = Document & {
  _id: string;
  phase?: unknown;
};

const reviewProjection = {
  userId: 1,
  user_id: 1,
  userName: 1,
  user_name: 1,
  rating: 1,
  comment: 1,
  createdAt: 1,
  date: 1
};

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function serializeReview(review: Document) {
  return {
    id: String(review._id),
    userId: review.userId ?? review.user_id,
    userName: review.userName ?? review.user_name,
    rating: review.rating,
    comment: review.comment,
    createdAt: review.createdAt ?? review.date
  };
}

function parseMovieId(value: string) {
  if (!ObjectId.isValid(value) || value.length !== 24) {
    return null;
  }
  return new ObjectId(value);
}

export function registerMovieRoutes(
  app: FastifyInstance,
  db: Db,
  publishInteraction: InteractionPublisher = publishInteractionCreated
) {
  const movies = db.collection<Document>("movies");
  const reviews = db.collection<Document>("reviews");
  const systemStatus = db.collection<LifecycleDocument>("system_status");
  const allReviewStats = createAllReviewStats(reviews);

  app.get("/api/movies", async (request, reply) => {
    const parsedQuery = catalogQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      return reply.code(400).send(queryError(parsedQuery.error.issues));
    }

    const { page, limit, genre, search, sort } = parsedQuery.data;
    const filter: Filter<Document> = {};

    if (genre) {
      filter.genres = genre;
    }
    if (search) {
      filter.title = { $regex: escapeRegExp(search), $options: "i" };
    }

    const [totalItems, results] = await Promise.all([
      movies.countDocuments(filter),
      findMoviePage(movies, filter, sort, (page - 1) * limit, limit, allReviewStats)
    ]);

    return {
      items: await summariesWithStats(reviews, results),
      pagination: paginationMetadata(page, limit, totalItems)
    };
  });

  app.get<{
    Params: { id: string };
    Querystring: Record<string, unknown>;
  }>("/api/movies/:id", async (request, reply) => {
    const movieId = parseMovieId(request.params.id);
    if (!movieId) {
      return reply.code(404).send({
        error: "movie_not_found",
        message: "No se encontró la película solicitada."
      });
    }

    const parsedQuery = paginationQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      return reply.code(400).send(queryError(parsedQuery.error.issues));
    }

    const movie = await movies.findOne({ _id: movieId });
    if (!movie) {
      return reply.code(404).send({
        error: "movie_not_found",
        message: "No se encontró la película solicitada."
      });
    }

    const { page, limit } = parsedQuery.data;
    const reviewFilter: Filter<Document> = {
      $or: [
        { movie_id: movieId },
        { movieId: movieId },
        { movieId: movieId.toHexString() }
      ]
    };
    const [totalItems, movieReviews, stats] = await Promise.all([
      reviews.countDocuments(reviewFilter),
      reviews
        .find(reviewFilter, { projection: reviewProjection })
        .sort({ createdAt: -1, date: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      reviewStatsFor(reviews, [movieId])
    ]);
    const { _id, ...movieDetails } = movie;

    return {
      movie: {
        id: String(_id),
        ...movieDetails,
        imdb: { ...movieDetails.imdb, ...serializeImdb(movieDetails.imdb) },
        reviews: stats.get(movieId.toHexString()) ?? EMPTY_REVIEW_STATS
      },
      reviews: movieReviews.map(serializeReview),
      pagination: paginationMetadata(page, limit, totalItems)
    };
  });

  app.post<{
    Params: { id: string };
    Body: unknown;
  }>("/api/movies/:id/reviews", async (request, reply) => {
    const idempotencyKey = request.headers["idempotency-key"];
    if (typeof idempotencyKey !== "string" || !UUID_V4_PATTERN.test(idempotencyKey)) {
      return reply.code(400).send({
        error: "invalid_idempotency_key",
        message: "Se requiere un header Idempotency-Key con formato UUID v4."
      });
    }

    const parsedBody = interactionBodySchema.safeParse(request.body);
    if (!parsedBody.success) {
      return reply.code(400).send({
        error: "invalid_interaction",
        message: "El usuario, la calificación o el comentario no son válidos.",
        details: parsedBody.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message
        }))
      });
    }

    const movieId = parseMovieId(request.params.id);
    if (!movieId) {
      return reply.code(404).send({
        error: "movie_not_found",
        message: "No se encontró la película solicitada."
      });
    }

    const status = await systemStatus.findOne({ _id: "lifecycle" });
    if (!status) {
      return reply.code(503).send({
        error: "system_status_unavailable",
        message: "El sistema todavía no está listo para recibir reseñas."
      });
    }
    if (status.phase !== "READY") {
      return reply.code(409).send({
        error: "system_not_ready",
        message: "El catálogo todavía se está preparando. Intentá nuevamente más tarde."
      });
    }

    const movie = await movies.findOne({ _id: movieId }, { projection: { _id: 1 } });
    if (!movie) {
      return reply.code(404).send({
        error: "movie_not_found",
        message: "No se encontró la película solicitada."
      });
    }

    const occurredAt = new Date().toISOString();
    const event: InteractionCreatedEvent = {
      eventId: idempotencyKey,
      type: "interaction.created",
      version: 1,
      occurredAt,
      payload: {
        ...parsedBody.data,
        movieId: movieId.toHexString(),
        createdAt: occurredAt
      }
    };

    try {
      await publishInteraction(event);
    } catch (error) {
      request.log.error({ err: error, eventId: event.eventId }, "Failed to publish interaction");
      return reply.code(503).send({
        error: "event_publish_failed",
        message: "No se pudo enviar la reseña. Intentá nuevamente."
      });
    }

    return reply.code(202).send({ eventId: event.eventId, status: "accepted" });
  });
}
