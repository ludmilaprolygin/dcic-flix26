import type { FastifyInstance } from "fastify";
import { ObjectId, type Db, type Document, type Filter } from "mongodb";
import {
  movieListQuerySchema,
  paginationMetadata,
  paginationQuerySchema,
  queryError
} from "../lib/pagination.js";

const movieSummaryProjection = {
  title: 1,
  poster: 1,
  genres: 1,
  plot: 1,
  year: 1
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

function serializeMovieSummary(movie: Document) {
  return {
    id: String(movie._id),
    title: movie.title,
    poster: movie.poster,
    genres: movie.genres,
    plot: movie.plot,
    year: movie.year
  };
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

export function registerMovieRoutes(app: FastifyInstance, db: Db) {
  const movies = db.collection<Document>("movies");
  const reviews = db.collection<Document>("reviews");

  app.get("/api/movies", async (request, reply) => {
    const parsedQuery = movieListQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      return reply.code(400).send(queryError(parsedQuery.error.issues));
    }

    const { page, limit, genre, search } = parsedQuery.data;
    const filter: Filter<Document> = {};

    if (genre) {
      filter.genres = genre;
    }
    if (search) {
      filter.title = { $regex: escapeRegExp(search), $options: "i" };
    }

    const [totalItems, results] = await Promise.all([
      movies.countDocuments(filter),
      movies
        .find(filter, { projection: movieSummaryProjection })
        .sort({ title: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray()
    ]);

    return {
      items: results.map(serializeMovieSummary),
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
    const [totalItems, movieReviews] = await Promise.all([
      reviews.countDocuments(reviewFilter),
      reviews
        .find(reviewFilter, { projection: reviewProjection })
        .sort({ createdAt: -1, date: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray()
    ]);
    const { _id, ...movieDetails } = movie;

    return {
      movie: { id: String(_id), ...movieDetails },
      reviews: movieReviews.map(serializeReview),
      pagination: paginationMetadata(page, limit, totalItems)
    };
  });
}
