import { ObjectId, type Db, type Document } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import {
  ensureReviewIndexes,
  processInteractionMessage,
  shouldIncomingWin
} from "../src/processor.js";

const movieHex = "573a1390f29313caabcd4135";
const missingMovieHex = "573a1390f29313caabcd9999";

function makeEvent(overrides: Partial<{
  eventId: string;
  type: string;
  version: number;
  occurredAt: string;
  userId: string;
  movieId: string;
  rating: number;
  comment: string;
  createdAt: string;
}> = {}) {
  const occurredAt = overrides.occurredAt ?? "2026-12-07T18:00:00.000Z";
  return {
    eventId: overrides.eventId ?? "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b10",
    type: overrides.type ?? "interaction.created",
    version: overrides.version ?? 1,
    occurredAt,
    payload: {
      userId: overrides.userId ?? "usr_0042",
      movieId: overrides.movieId ?? movieHex,
      rating: overrides.rating ?? 4,
      comment: overrides.comment ?? "  Muy buena fotografía.  ",
      createdAt: overrides.createdAt ?? occurredAt
    }
  };
}

function makeInMemoryDb(options: {
  movieIds?: string[];
  initialReviews?: Document[];
} = {}) {
  const movieSet = new Set(options.movieIds ?? [movieHex]);
  const reviewDocs: Document[] = (options.initialReviews ?? []).map((doc) => ({ ...doc }));

  function matchesFilter(doc: Document, filter: Record<string, unknown>): boolean {
    return Object.entries(filter).every(([key, expected]) => {
      if (
        typeof expected === "object" &&
        expected !== null &&
        "$exists" in expected
      ) {
        const exists = doc[key] !== undefined;
        return (expected as { $exists: boolean }).$exists ? exists : !exists;
      }
      if (expected instanceof ObjectId && doc[key] instanceof ObjectId) {
        return expected.equals(doc[key] as ObjectId);
      }
      return doc[key] === expected;
    });
  }

  const moviesCollection = {
    findOne: vi.fn(async (filter: { _id: ObjectId }) => {
      const hex = filter._id instanceof ObjectId ? filter._id.toHexString() : String(filter._id);
      return movieSet.has(hex) ? { _id: new ObjectId(hex) } : null;
    })
  };

  const reviewsCollection = {
    createIndex: vi.fn(async () => "ok"),
    findOne: vi.fn(async (filter: Record<string, unknown>) => {
      const found = reviewDocs.find((doc) => matchesFilter(doc, filter));
      return found ? { ...found } : null;
    }),
    insertOne: vi.fn(async (doc: Document) => {
      if (doc.eventId !== undefined && reviewDocs.some((r) => r.eventId === doc.eventId)) {
        throw Object.assign(new Error("E11000 duplicate eventId"), { code: 11000 });
      }
      if (reviewDocs.some((r) => r.userId === doc.userId && r.movieId === doc.movieId)) {
        throw Object.assign(new Error("E11000 duplicate userId_movieId"), { code: 11000 });
      }
      const inserted = { _id: new ObjectId(), ...doc };
      reviewDocs.push(inserted);
      return { insertedId: inserted._id };
    }),
    updateOne: vi.fn(
      async (
        filter: Record<string, unknown>,
        update: { $set?: Record<string, unknown>; $unset?: Record<string, unknown> }
      ) => {
        const idx = reviewDocs.findIndex((doc) => matchesFilter(doc, filter));
        if (idx === -1) {
          return { matchedCount: 0, modifiedCount: 0 };
        }
        const current = reviewDocs[idx]!;
        const nextEventId = update.$set?.eventId;
        if (
          nextEventId !== undefined &&
          reviewDocs.some((r, i) => i !== idx && r.eventId === nextEventId)
        ) {
          throw Object.assign(new Error("E11000 duplicate eventId"), { code: 11000 });
        }
        if (update.$set) {
          Object.assign(current, update.$set);
        }
        if (update.$unset) {
          for (const key of Object.keys(update.$unset)) {
            delete current[key];
          }
        }
        return { matchedCount: 1, modifiedCount: 1 };
      }
    )
  };

  const collections: Record<string, unknown> = {
    movies: moviesCollection,
    reviews: reviewsCollection
  };

  const db = {
    collection: vi.fn((name: string) => collections[name])
  } as unknown as Db;

  return { db, reviewDocs, moviesCollection, reviewsCollection };
}

describe("processInteractionMessage", () => {
  it("creates unique indexes matching the database contract", async () => {
    const { db, reviewsCollection } = makeInMemoryDb();

    await ensureReviewIndexes(db);

    expect(reviewsCollection.createIndex).toHaveBeenCalledTimes(2);
    expect(reviewsCollection.createIndex).toHaveBeenNthCalledWith(
      1,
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
    expect(reviewsCollection.createIndex).toHaveBeenNthCalledWith(
      2,
      { eventId: 1 },
      {
        unique: true,
        name: "eventId_1_unique",
        partialFilterExpression: {
          eventId: { $exists: true }
        }
      }
    );
  });

  it("persists a valid new interaction with BSON Date and trimmed comment", async () => {
    const { db, reviewDocs } = makeInMemoryDb();
    const payload = JSON.stringify(makeEvent({ movieId: movieHex.toUpperCase() }));

    const result = await processInteractionMessage(Buffer.from(payload), db);

    expect(result).toEqual({
      outcome: "ack",
      action: "inserted",
      eventId: "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b10",
      movieId: movieHex,
      userId: "usr_0042"
    });
    expect(reviewDocs).toHaveLength(1);
    expect(reviewDocs[0]).toMatchObject({
      userId: "usr_0042",
      movieId: movieHex,
      rating: 4,
      comment: "Muy buena fotografía.",
      eventId: "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b10"
    });
    expect(reviewDocs[0]?.createdAt).toBeInstanceOf(Date);
  });

  it("persists an interaction with an empty comment", async () => {
    const { db, reviewDocs } = makeInMemoryDb();
    const payload = JSON.stringify(makeEvent({ comment: "   " }));

    const result = await processInteractionMessage(payload, db);

    expect(result).toMatchObject({ outcome: "ack", action: "inserted" });
    expect(reviewDocs[0]?.comment).toBe("");
  });

  it("is idempotent when the same eventId is processed repeatedly", async () => {
    const { db, reviewDocs, reviewsCollection } = makeInMemoryDb();
    const raw = JSON.stringify(makeEvent());

    const first = await processInteractionMessage(raw, db);
    const second = await processInteractionMessage(raw, db);

    expect(first).toMatchObject({ outcome: "ack", action: "inserted" });
    expect(second).toMatchObject({ outcome: "ack", action: "duplicate_event" });
    expect(reviewDocs).toHaveLength(1);
    expect(reviewsCollection.insertOne).toHaveBeenCalledTimes(1);
    expect(reviewsCollection.updateOne).not.toHaveBeenCalled();
  });

  it("deduplicates repeated votes for the same (userId, movieId) keeping the latest vote", async () => {
    const { db, reviewDocs } = makeInMemoryDb({
      initialReviews: [
        {
          _id: new ObjectId(),
          userId: "usr_0042",
          user_name: "Casey Adams",
          movieId: movieHex,
          rating: 2,
          comment: "First impression",
          createdAt: new Date("2025-05-01T10:00:00.000Z")
        }
      ]
    });

    const newerEvent = makeEvent({
      eventId: "11111111-1111-4111-8111-111111111111",
      rating: 5,
      comment: "Rewatched and loved it!",
      createdAt: "2026-12-07T19:00:00.000Z"
    });

    const result = await processInteractionMessage(JSON.stringify(newerEvent), db);

    expect(result).toMatchObject({ outcome: "ack", action: "updated" });
    expect(reviewDocs).toHaveLength(1);
    expect(reviewDocs[0]).toMatchObject({
      userId: "usr_0042",
      user_name: "Casey Adams",
      movieId: movieHex,
      rating: 5,
      comment: "Rewatched and loved it!",
      eventId: "11111111-1111-4111-8111-111111111111"
    });
  });

  it("ignores an older out-of-order vote when a newer vote already exists", async () => {
    const newerDate = new Date("2026-12-07T20:00:00.000Z");
    const { db, reviewDocs } = makeInMemoryDb({
      initialReviews: [
        {
          _id: new ObjectId(),
          userId: "usr_0042",
          movieId: movieHex,
          rating: 5,
          comment: "Newer vote",
          createdAt: newerDate,
          eventId: "22222222-2222-4222-8222-222222222222"
        }
      ]
    });

    const olderEvent = makeEvent({
      eventId: "11111111-1111-4111-8111-111111111111",
      rating: 1,
      comment: "Delayed older vote",
      createdAt: "2026-12-07T18:00:00.000Z"
    });

    const result = await processInteractionMessage(JSON.stringify(olderEvent), db);

    expect(result).toMatchObject({ outcome: "ack", action: "superseded_by_newer_vote" });
    expect(reviewDocs).toHaveLength(1);
    expect(reviewDocs[0]).toMatchObject({
      rating: 5,
      comment: "Newer vote",
      eventId: "22222222-2222-4222-8222-222222222222"
    });
  });

  it("resolves exact timestamp ties deterministically by smallest eventId", () => {
    const sameDate = new Date("2026-12-07T18:00:00.000Z");
    expect(
      shouldIncomingWin(
        { createdAt: sameDate, eventId: "a" },
        { _id: "x", createdAt: sameDate, eventId: "b" }
      )
    ).toBe(true);
    expect(
      shouldIncomingWin(
        { createdAt: sameDate, eventId: "c" },
        { _id: "x", createdAt: sameDate, eventId: "b" }
      )
    ).toBe(false);
    expect(
      shouldIncomingWin(
        { createdAt: sameDate, eventId: "a" },
        { _id: "x", createdAt: null }
      )
    ).toBe(true);
  });

  it("handles concurrent duplicate-key insert races gracefully", async () => {
    const { db, reviewDocs, reviewsCollection } = makeInMemoryDb();
    let simulatedRace = true;
    const origFindOne = reviewsCollection.findOne;
    reviewsCollection.findOne = vi.fn(async (filter: Record<string, unknown>) => {
      if (simulatedRace && "userId" in filter) {
        return null;
      }
      return origFindOne(filter);
    });
    const origInsertOne = reviewsCollection.insertOne;
    reviewsCollection.insertOne = vi.fn(async (doc: Document) => {
      if (simulatedRace) {
        simulatedRace = false;
        reviewDocs.push({
          _id: new ObjectId(),
          userId: doc.userId,
          movieId: doc.movieId,
          rating: 2,
          comment: "Concurrent older write",
          createdAt: new Date("2026-12-07T17:00:00.000Z"),
          eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        });
        throw Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
      }
      return origInsertOne(doc);
    });

    const result = await processInteractionMessage(JSON.stringify(makeEvent()), db);

    expect(result).toMatchObject({ outcome: "ack", action: "updated" });
    expect(reviewDocs).toHaveLength(1);
    expect(reviewDocs[0]?.rating).toBe(4);
  });

  it("routes orphan interactions with non-existent movieId to DLQ", async () => {
    const { db, reviewDocs } = makeInMemoryDb();
    const payload = JSON.stringify(makeEvent({ movieId: missingMovieHex }));

    const result = await processInteractionMessage(payload, db);

    expect(result).toEqual({
      outcome: "dlq",
      reason: "movie_not_found",
      eventId: "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b10",
      movieId: missingMovieHex
    });
    expect(reviewDocs).toHaveLength(0);
  });

  it("routes malformed JSON and invalid payloads to DLQ", async () => {
    const { db } = makeInMemoryDb();

    expect(await processInteractionMessage("not-json{", db)).toMatchObject({
      outcome: "dlq",
      reason: "invalid_json"
    });

    expect(
      await processInteractionMessage(JSON.stringify(makeEvent({ rating: 6 })), db)
    ).toMatchObject({
      outcome: "dlq",
      reason: "invalid_schema"
    });

    expect(
      await processInteractionMessage(JSON.stringify(makeEvent({ movieId: "bad-id" })), db)
    ).toMatchObject({
      outcome: "dlq",
      reason: "invalid_movie_id"
    });
  });

  it("retries transient MongoDB errors and succeeds on recovery", async () => {
    const { db, moviesCollection, reviewDocs } = makeInMemoryDb();
    let failures = 2;
    const origFindMovie = moviesCollection.findOne;
    moviesCollection.findOne = vi.fn(async (filter: { _id: ObjectId }) => {
      if (failures > 0) {
        failures -= 1;
        throw new Error("MongoNetworkError: temporary reset");
      }
      return origFindMovie(filter);
    });

    const sleep = vi.fn(async () => undefined);
    const result = await processInteractionMessage(JSON.stringify(makeEvent()), db, {
      maxTransientAttempts: 3,
      retryBaseDelayMs: 10,
      sleep
    });

    expect(result).toMatchObject({ outcome: "ack", action: "inserted" });
    expect(reviewDocs).toHaveLength(1);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenNthCalledWith(1, 10);
    expect(sleep).toHaveBeenNthCalledWith(2, 20);
  });

  it("returns requeue when transient DB errors persist across retries", async () => {
    const { db, moviesCollection } = makeInMemoryDb();
    moviesCollection.findOne = vi.fn().mockRejectedValue(new Error("MongoServerSelectionError"));

    const sleep = vi.fn(async () => undefined);
    const result = await processInteractionMessage(JSON.stringify(makeEvent()), db, {
      maxTransientAttempts: 3,
      retryBaseDelayMs: 5,
      sleep
    });

    expect(result).toMatchObject({
      outcome: "requeue",
      reason: "transient_error",
      eventId: "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b10",
      movieId: movieHex
    });
    expect(sleep).toHaveBeenCalledTimes(2);
  });
});
