import { ObjectId, type Db, type Document, type Filter } from "mongodb";
import { interactionCreatedEventSchema, type InteractionCreatedEvent } from "./schema.js";

export type ProcessOutcome =
  | {
      outcome: "ack";
      action: "inserted" | "updated" | "duplicate_event" | "superseded_by_newer_vote";
      eventId: string;
      movieId: string;
      userId: string;
    }
  | {
      outcome: "dlq";
      reason: "invalid_json" | "invalid_schema" | "invalid_movie_id" | "movie_not_found";
      eventId?: string | undefined;
      movieId?: string | undefined;
      details?: unknown;
    }
  | {
      outcome: "requeue";
      reason: "transient_error";
      eventId: string;
      movieId: string;
      error: unknown;
    };

export interface ProcessorOptions {
  maxTransientAttempts?: number;
  retryBaseDelayMs?: number;
  maxOptimisticAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_TRANSIENT_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 250;
const DEFAULT_OPTIMISTIC_ATTEMPTS = 5;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export function normalizeReviewDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isNaN(ms) ? null : new Date(ms);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

/**
 * Regla determinística compartida con `cleaning-agent`: gana el voto con fecha
 * más reciente; ante empate exacto, desempata por el identificador lexicográfico
 * menor (`eventId`, o `_id` si la reseña existente proviene del dataset semilla).
 */
export function shouldIncomingWin(
  incoming: { createdAt: Date; eventId: string },
  existing: Document
): boolean {
  const existingDate = normalizeReviewDate(existing.createdAt ?? existing.date);
  if (!existingDate) {
    return true;
  }
  const incomingTime = incoming.createdAt.getTime();
  const existingTime = existingDate.getTime();
  if (incomingTime > existingTime) {
    return true;
  }
  if (incomingTime < existingTime) {
    return false;
  }
  const existingTieKey =
    typeof existing.eventId === "string" && existing.eventId.length > 0
      ? existing.eventId
      : String(existing._id);
  return incoming.eventId < existingTieKey;
}

export async function ensureReviewIndexes(db: Db): Promise<void> {
  const reviews = db.collection<Document>("reviews");
  await reviews.createIndex(
    { userId: 1, movieId: 1 },
    {
      unique: true,
      name: "userId_1_movieId_1_unique",
      partialFilterExpression: {
        userId: { $exists: true },
        movieId: { $exists: true }
      }
    }
  );
  await reviews.createIndex(
    { eventId: 1 },
    {
      unique: true,
      name: "eventId_1_unique",
      partialFilterExpression: {
        eventId: { $exists: true }
      }
    }
  );
}

async function persistValidatedInteraction(
  db: Db,
  event: InteractionCreatedEvent,
  movieObjectId: ObjectId,
  maxOptimisticAttempts: number
): Promise<ProcessOutcome> {
  const movies = db.collection<Document>("movies");
  const reviews = db.collection<Document>("reviews");
  const canonicalMovieId = movieObjectId.toHexString();
  const { userId, rating, comment, createdAt } = event.payload;
  const incomingCreatedAt = new Date(createdAt);

  const movie = await movies.findOne({ _id: movieObjectId }, { projection: { _id: 1 } });
  if (!movie) {
    return {
      outcome: "dlq",
      reason: "movie_not_found",
      eventId: event.eventId,
      movieId: canonicalMovieId
    };
  }

  const alreadyProcessed = await reviews.findOne(
    { eventId: event.eventId },
    { projection: { _id: 1 } }
  );
  if (alreadyProcessed) {
    return {
      outcome: "ack",
      action: "duplicate_event",
      eventId: event.eventId,
      movieId: canonicalMovieId,
      userId
    };
  }

  for (let attempt = 0; attempt < maxOptimisticAttempts; attempt++) {
    const existing = await reviews.findOne({ userId, movieId: canonicalMovieId });

    if (!existing) {
      try {
        await reviews.insertOne({
          userId,
          movieId: canonicalMovieId,
          rating,
          comment,
          createdAt: incomingCreatedAt,
          eventId: event.eventId
        });
        return {
          outcome: "ack",
          action: "inserted",
          eventId: event.eventId,
          movieId: canonicalMovieId,
          userId
        };
      } catch (error) {
        if (!isDuplicateKeyError(error)) {
          throw error;
        }
        const duplicateEvent = await reviews.findOne(
          { eventId: event.eventId },
          { projection: { _id: 1 } }
        );
        if (duplicateEvent) {
          return {
            outcome: "ack",
            action: "duplicate_event",
            eventId: event.eventId,
            movieId: canonicalMovieId,
            userId
          };
        }
        continue;
      }
    }

    if (existing.eventId === event.eventId) {
      return {
        outcome: "ack",
        action: "duplicate_event",
        eventId: event.eventId,
        movieId: canonicalMovieId,
        userId
      };
    }

    if (!shouldIncomingWin({ createdAt: incomingCreatedAt, eventId: event.eventId }, existing)) {
      return {
        outcome: "ack",
        action: "superseded_by_newer_vote",
        eventId: event.eventId,
        movieId: canonicalMovieId,
        userId
      };
    }

    const filter: Filter<Document> = {
      _id: existing._id,
      ...(existing.eventId !== undefined
        ? { eventId: existing.eventId }
        : { eventId: { $exists: false } })
    };
    const legacyFieldsToUnset = (["user_id", "movie_id", "date"] as const).filter(
      (field) => field in existing
    );
    const update: Record<string, unknown> = {
      $set: {
        userId,
        movieId: canonicalMovieId,
        rating,
        comment,
        createdAt: incomingCreatedAt,
        eventId: event.eventId
      }
    };
    if (legacyFieldsToUnset.length > 0) {
      update.$unset = Object.fromEntries(legacyFieldsToUnset.map((field) => [field, ""]));
    }

    try {
      const result = await reviews.updateOne(filter, update);
      if (result.matchedCount === 1) {
        return {
          outcome: "ack",
          action: "updated",
          eventId: event.eventId,
          movieId: canonicalMovieId,
          userId
        };
      }
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }
      const duplicateEvent = await reviews.findOne(
        { eventId: event.eventId },
        { projection: { _id: 1 } }
      );
      if (duplicateEvent) {
        return {
          outcome: "ack",
          action: "duplicate_event",
          eventId: event.eventId,
          movieId: canonicalMovieId,
          userId
        };
      }
    }
  }

  throw new Error(
    `Exceeded ${maxOptimisticAttempts} optimistic concurrency attempts for (${userId}, ${canonicalMovieId})`
  );
}

export async function processInteractionMessage(
  rawBody: Buffer | string,
  db: Db,
  options: ProcessorOptions = {}
): Promise<ProcessOutcome> {
  const text = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(text);
  } catch (error) {
    return {
      outcome: "dlq",
      reason: "invalid_json",
      details: error instanceof Error ? error.message : String(error)
    };
  }

  const parsed = interactionCreatedEventSchema.safeParse(rawJson);
  if (!parsed.success) {
    const maybeEventId =
      typeof rawJson === "object" &&
      rawJson !== null &&
      "eventId" in rawJson &&
      typeof (rawJson as { eventId?: unknown }).eventId === "string"
        ? (rawJson as { eventId: string }).eventId
        : undefined;
    return {
      outcome: "dlq",
      reason: "invalid_schema",
      eventId: maybeEventId,
      details: parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message
      }))
    };
  }

  const event = parsed.data;
  const rawMovieId = event.payload.movieId;
  if (!ObjectId.isValid(rawMovieId) || rawMovieId.length !== 24) {
    return {
      outcome: "dlq",
      reason: "invalid_movie_id",
      eventId: event.eventId,
      movieId: rawMovieId
    };
  }

  const movieObjectId = new ObjectId(rawMovieId);
  const canonicalMovieId = movieObjectId.toHexString();
  const maxAttempts = Math.max(1, options.maxTransientAttempts ?? DEFAULT_TRANSIENT_ATTEMPTS);
  const baseDelayMs = Math.max(0, options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS);
  const maxOptimisticAttempts = Math.max(
    1,
    options.maxOptimisticAttempts ?? DEFAULT_OPTIMISTIC_ATTEMPTS
  );
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await persistValidatedInteraction(db, event, movieObjectId, maxOptimisticAttempts);
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts && baseDelayMs > 0) {
        await sleep(baseDelayMs * 2 ** (attempt - 1));
      }
    }
  }

  return {
    outcome: "requeue",
    reason: "transient_error",
    eventId: event.eventId,
    movieId: canonicalMovieId,
    error: lastError
  };
}
