import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  createConfirmChannel: vi.fn(),
  assertExchange: vi.fn(),
  publish: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn(),
  close: vi.fn()
}));

vi.mock("amqplib", () => ({
  default: { connect: mocks.connect }
}));

import { publishInteractionCreated } from "../src/lib/interaction-publisher.js";

const event = {
  eventId: "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b10",
  type: "interaction.created" as const,
  version: 1 as const,
  occurredAt: "2026-12-07T18:00:00.000Z",
  payload: {
    userId: "usr_0042",
    movieId: "573a1390f29313caabcd4135",
    rating: 4,
    comment: "Muy buena fotografía.",
    createdAt: "2026-12-07T18:00:00.000Z"
  }
};

let returnListener: ((message: { properties: { messageId?: string } }) => void) | undefined;
const originalRabbitUrl = process.env.RABBITMQ_URL;

describe("publishInteractionCreated", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    returnListener = undefined;
    process.env.RABBITMQ_URL = "amqp://test";
    mocks.createConfirmChannel.mockResolvedValue({
      assertExchange: mocks.assertExchange,
      publish: mocks.publish,
      on: mocks.on,
      removeListener: mocks.removeListener
    });
    mocks.connect.mockResolvedValue({
      createConfirmChannel: mocks.createConfirmChannel,
      close: mocks.close
    });
    mocks.assertExchange.mockResolvedValue({});
    mocks.close.mockResolvedValue(undefined);
    mocks.publish.mockImplementation(
      (_exchange, _routingKey, _content, _options, confirm) => {
        confirm(null, {});
        return true;
      }
    );
  });

  afterEach(() => {
    if (originalRabbitUrl === undefined) {
      delete process.env.RABBITMQ_URL;
    } else {
      process.env.RABBITMQ_URL = originalRabbitUrl;
    }
  });

  it("publishes a persistent confirmed message using the shared envelope", async () => {
    await publishInteractionCreated(event);

    expect(mocks.connect).toHaveBeenCalledWith("amqp://test");
    expect(mocks.assertExchange).toHaveBeenCalledWith("dcicflix.events", "topic", {
      durable: true
    });

    const [exchange, routingKey, body, properties] = mocks.publish.mock.calls[0];
    expect(exchange).toBe("dcicflix.events");
    expect(routingKey).toBe("interaction.created");
    expect(JSON.parse(body.toString())).toEqual(event);
    expect(properties).toMatchObject({
      contentType: "application/json",
      deliveryMode: 2,
      messageId: event.eventId,
      type: event.type,
      mandatory: true
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("fails when RabbitMQ returns the event as unroutable", async () => {
    mocks.on.mockImplementation((_name, listener) => {
      returnListener = listener;
    });
    mocks.publish.mockImplementation(
      (_exchange, _routingKey, _content, _options, confirm) => {
        returnListener?.({ properties: { messageId: event.eventId } });
        confirm(null, {});
        return true;
      }
    );

    await expect(publishInteractionCreated(event)).rejects.toThrow("could not route");
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
