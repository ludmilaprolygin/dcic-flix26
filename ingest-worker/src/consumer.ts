import type { ConsumeMessage } from "amqplib";
import type { Db } from "mongodb";
import type { Logger } from "pino";
import { processInteractionMessage, type ProcessorOptions } from "./processor.js";

export interface AckableChannel {
  ack(message: ConsumeMessage, allUpTo?: boolean): void;
  nack(message: ConsumeMessage, allUpTo?: boolean, requeue?: boolean): void;
}

function safeAck(channel: AckableChannel, msg: ConsumeMessage, logger: Logger): void {
  try {
    channel.ack(msg);
  } catch (error) {
    logger.warn({ err: error, deliveryTag: msg.fields.deliveryTag }, "Failed to ack message");
  }
}

function safeNack(
  channel: AckableChannel,
  msg: ConsumeMessage,
  requeue: boolean,
  logger: Logger
): void {
  try {
    channel.nack(msg, false, requeue);
  } catch (error) {
    logger.warn(
      { err: error, requeue, deliveryTag: msg.fields.deliveryTag },
      "Failed to nack message"
    );
  }
}

export async function handleRabbitMessage(
  msg: ConsumeMessage,
  channel: AckableChannel,
  db: Db,
  logger: Logger,
  options?: ProcessorOptions
): Promise<void> {
  try {
    const outcome = await processInteractionMessage(msg.content, db, options);

    if (outcome.outcome === "ack") {
      safeAck(channel, msg, logger);
      logger.info(
        {
          eventId: outcome.eventId,
          movieId: outcome.movieId,
          userId: outcome.userId,
          action: outcome.action
        },
        "Processed interaction event"
      );
      return;
    }

    if (outcome.outcome === "dlq") {
      safeNack(channel, msg, false, logger);
      logger.warn(
        {
          eventId: outcome.eventId,
          movieId: outcome.movieId,
          reason: outcome.reason,
          details: outcome.details,
          deliveryTag: msg.fields.deliveryTag
        },
        "Rejected interaction event to DLQ"
      );
      return;
    }

    const deliveryCount = msg.properties.headers?.["x-delivery-count"];
    safeNack(channel, msg, true, logger);
    logger.error(
      {
        eventId: outcome.eventId,
        movieId: outcome.movieId,
        reason: outcome.reason,
        deliveryCount,
        err: outcome.error
      },
      "Requeued interaction event after transient failure"
    );
  } catch (error) {
    safeNack(channel, msg, true, logger);
    logger.error(
      { err: error, deliveryTag: msg.fields.deliveryTag },
      "Unexpected error while handling interaction message; requeued"
    );
  }
}
