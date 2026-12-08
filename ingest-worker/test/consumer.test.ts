import type { ConsumeMessage } from "amqplib";
import { ObjectId, type Db } from "mongodb";
import pino from "pino";
import { describe, expect, it, vi } from "vitest";
import { handleRabbitMessage, type AckableChannel } from "../src/consumer.js";

function makeMessage(body: unknown, headers: Record<string, unknown> = {}): ConsumeMessage {
  return {
    content: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
    fields: {
      deliveryTag: 1,
      redelivered: false,
      exchange: "dcicflix.events",
      routingKey: "interaction.created"
    },
    properties: {
      contentType: "application/json",
      contentEncoding: undefined,
      headers,
      deliveryMode: 2,
      priority: undefined,
      correlationId: undefined,
      replyTo: undefined,
      expiration: undefined,
      messageId: undefined,
      timestamp: undefined,
      type: "interaction.created",
      userId: undefined,
      appId: undefined,
      clusterId: undefined
    }
  };
}

function makeChannel(): AckableChannel {
  return {
    ack: vi.fn(),
    nack: vi.fn()
  };
}

describe("handleRabbitMessage", () => {
  const logger = pino({ enabled: false });
  const movieId = "573a1390f29313caabcd4135";

  it("acks only after persisting in MongoDB", async () => {
    const calls: string[] = [];
    const channel: AckableChannel = {
      ack: vi.fn(() => {
        calls.push("ack");
      }),
      nack: vi.fn()
    };
    const db = {
      collection: vi.fn((name: string) => {
        if (name === "movies") {
          return { findOne: vi.fn().mockResolvedValue({ _id: new ObjectId(movieId) }) };
        }
        return {
          findOne: vi.fn().mockResolvedValue(null),
          insertOne: vi.fn(async () => {
            calls.push("insertOne");
            return { insertedId: new ObjectId() };
          })
        };
      })
    } as unknown as Db;

    await handleRabbitMessage(
      makeMessage({
        eventId: "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b10",
        type: "interaction.created",
        version: 1,
        occurredAt: "2026-12-07T18:00:00.000Z",
        payload: {
          userId: "usr_0042",
          movieId,
          rating: 5,
          comment: "Excelente",
          createdAt: "2026-12-07T18:00:00.000Z"
        }
      }),
      channel,
      db,
      logger
    );

    expect(calls).toEqual(["insertOne", "ack"]);
    expect(channel.ack).toHaveBeenCalledOnce();
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it("nacks without requeue (DLQ) for poison pills and missing movies", async () => {
    const channel = makeChannel();
    const db = {
      collection: vi.fn(() => ({ findOne: vi.fn().mockResolvedValue(null) }))
    } as unknown as Db;

    await handleRabbitMessage(makeMessage("not-json"), channel, db, logger);
    expect(channel.nack).toHaveBeenNthCalledWith(1, expect.anything(), false, false);

    await handleRabbitMessage(
      makeMessage({
        eventId: "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b11",
        type: "interaction.created",
        version: 1,
        occurredAt: "2026-12-07T18:00:00.000Z",
        payload: {
          userId: "usr_0042",
          movieId,
          rating: 4,
          comment: "Orphan movie",
          createdAt: "2026-12-07T18:00:00.000Z"
        }
      }),
      channel,
      db,
      logger
    );
    expect(channel.nack).toHaveBeenNthCalledWith(2, expect.anything(), false, false);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it("nacks with requeue on transient database failures", async () => {
    const channel = makeChannel();
    const db = {
      collection: vi.fn(() => ({
        findOne: vi.fn().mockRejectedValue(new Error("connection lost"))
      }))
    } as unknown as Db;

    await handleRabbitMessage(
      makeMessage(
        {
          eventId: "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b12",
          type: "interaction.created",
          version: 1,
          occurredAt: "2026-12-07T18:00:00.000Z",
          payload: {
            userId: "usr_0042",
            movieId,
            rating: 4,
            comment: "Transient failure",
            createdAt: "2026-12-07T18:00:00.000Z"
          }
        },
        { "x-delivery-count": 2 }
      ),
      channel,
      db,
      logger,
      { maxTransientAttempts: 1, retryBaseDelayMs: 0 }
    );

    expect(channel.nack).toHaveBeenCalledWith(expect.anything(), false, true);
    expect(channel.ack).not.toHaveBeenCalled();
  });
});
