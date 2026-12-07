import Fastify, { type FastifyInstance } from "fastify";
import { ObjectId, type Db } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerMovieRoutes } from "../src/routes/movies.js";
import type { InteractionCreatedEvent } from "../src/lib/interaction-publisher.js";

const movieId = "573a1390f29313caabcd4135";
const idempotencyKey = "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b10";
const validPayload = {
  userId: "usr_0042",
  rating: 4,
  comment: "  Muy buena fotografía.  "
};

describe("POST /api/movies/:id/reviews", () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  function makeApp(options: {
    phase?: string | null;
    movieExists?: boolean;
    publish?: (event: InteractionCreatedEvent) => Promise<void>;
  } = {}) {
    const publish = options.publish ?? vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const movieCollection = {
      findOne: vi.fn().mockResolvedValue(
        options.movieExists === false ? null : { _id: new ObjectId(movieId) }
      )
    };
    const statusCollection = {
      findOne: vi.fn().mockResolvedValue(
        options.phase === null ? null : { _id: "lifecycle", phase: options.phase ?? "READY" }
      )
    };
    const collections = {
      movies: movieCollection,
      reviews: {},
      system_status: statusCollection
    };
    const db = {
      collection: vi.fn((name: keyof typeof collections) => collections[name])
    } as unknown as Db;

    app = Fastify({ logger: false });
    registerMovieRoutes(app, db, publish);
    return { app, movieCollection, statusCollection, publish };
  }

  function sendInteraction(
    app: FastifyInstance,
    options: { id?: string; key?: string; payload?: unknown } = {}
  ) {
    return app.inject({
      method: "POST",
      url: `/api/movies/${options.id ?? movieId}/reviews`,
      headers: options.key === "" ? {} : { "Idempotency-Key": options.key ?? idempotencyKey },
      payload: options.payload ?? validPayload
    });
  }

  it("publishes the shared event envelope and returns 202", async () => {
    const { app, publish } = makeApp();

    const response = await sendInteraction(app);

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ eventId: idempotencyKey, status: "accepted" });
    expect(publish).toHaveBeenCalledOnce();
    const event = vi.mocked(publish).mock.calls[0][0];
    expect(event).toMatchObject({
      eventId: idempotencyKey,
      type: "interaction.created",
      version: 1,
      payload: {
        userId: "usr_0042",
        movieId,
        rating: 4,
        comment: "Muy buena fotografía."
      }
    });
    expect(event.payload.createdAt).toBe(event.occurredAt);
  });

  it("rejects malformed or missing idempotency keys", async () => {
    const { app, publish } = makeApp();

    const response = await sendInteraction(app, { key: "not-a-uuid" });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("invalid_idempotency_key");
    expect(publish).not.toHaveBeenCalled();
  });

  it("rejects invalid interaction payloads", async () => {
    const { app, publish } = makeApp();

    const response = await sendInteraction(app, {
      payload: { ...validPayload, rating: 6 }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("invalid_interaction");
    expect(publish).not.toHaveBeenCalled();
  });

  it("rejects interactions until the lifecycle is READY", async () => {
    const { app, publish } = makeApp({ phase: "CLEANING" });

    const response = await sendInteraction(app);

    expect(response.statusCode).toBe(409);
    expect(response.json().error).toBe("system_not_ready");
    expect(publish).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown movie", async () => {
    const { app, publish } = makeApp({ movieExists: false });

    const response = await sendInteraction(app);

    expect(response.statusCode).toBe(404);
    expect(response.json().error).toBe("movie_not_found");
    expect(publish).not.toHaveBeenCalled();
  });

  it("returns 503 when RabbitMQ publication fails", async () => {
    const publish = vi.fn<() => Promise<void>>().mockRejectedValue(new Error("broker unavailable"));
    const { app } = makeApp({ publish });

    const response = await sendInteraction(app);

    expect(response.statusCode).toBe(503);
    expect(response.json().error).toBe("event_publish_failed");
  });
});
