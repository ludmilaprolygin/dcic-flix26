import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import amqp, { type Channel, type ChannelModel } from "amqplib";
import { MongoClient, type Db } from "mongodb";
import pino, { type Logger } from "pino";
import { handleRabbitMessage } from "./consumer.js";
import { ensureReviewIndexes } from "./processor.js";

const EVENT_EXCHANGE = "dcicflix.events";
const DLX_EXCHANGE = "dcicflix.dlx";
const INTERACTIONS_QUEUE = "q.interactions";
const INTERACTIONS_DLQ = "q.interactions.dlq";
const INTERACTION_ROUTING_KEY = "interaction.created";

const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 15000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 10000;
const DEFAULT_PREFETCH_COUNT = 10;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

async function touchHeartbeat(path: string, logger: Logger): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${new Date().toISOString()}\n`, "utf8");
  } catch (error) {
    logger.warn({ err: error, path }, "Failed to update heartbeat file");
  }
}

async function assertTopology(channel: Channel): Promise<void> {
  await channel.assertExchange(EVENT_EXCHANGE, "topic", { durable: true });
  await channel.assertExchange(DLX_EXCHANGE, "fanout", { durable: true });
  await channel.assertQueue(INTERACTIONS_DLQ, {
    durable: true,
    arguments: { "x-queue-type": "quorum" }
  });
  await channel.assertQueue(INTERACTIONS_QUEUE, {
    durable: true,
    arguments: {
      "x-queue-type": "quorum",
      "x-dead-letter-exchange": DLX_EXCHANGE,
      "x-delivery-limit": 5
    }
  });
  await channel.bindQueue(INTERACTIONS_QUEUE, EVENT_EXCHANGE, INTERACTION_ROUTING_KEY);
  await channel.bindQueue(INTERACTIONS_DLQ, DLX_EXCHANGE, "");
}

async function connectMongoWithRetry(
  mongoUri: string,
  logger: Logger,
  shutdownSignal: AbortSignal
): Promise<MongoClient> {
  let delayMs = INITIAL_BACKOFF_MS;
  while (true) {
    const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 5000 });
    try {
      await client.connect();
      await client.db().command({ ping: 1 });
      return client;
    } catch (error) {
      await client.close().catch(() => undefined);
      if (shutdownSignal.aborted) {
        throw error;
      }
      logger.warn({ err: error, retryInMs: delayMs }, "MongoDB unavailable; retrying connection");
      await sleep(delayMs, shutdownSignal);
      if (shutdownSignal.aborted) {
        throw error;
      }
      delayMs = Math.min(MAX_BACKOFF_MS, delayMs * 2);
    }
  }
}

async function main(): Promise<void> {
  const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });
  const mongoUri = process.env.MONGODB_URI;
  const rabbitmqUrl = process.env.RABBITMQ_URL;
  if (!mongoUri) throw new Error("MONGODB_URI must be configured");
  if (!rabbitmqUrl) throw new Error("RABBITMQ_URL must be configured");

  const heartbeatFile = process.env.HEARTBEAT_FILE;
  const heartbeatIntervalMs = positiveIntEnv(
    "HEARTBEAT_INTERVAL_MS",
    DEFAULT_HEARTBEAT_INTERVAL_MS
  );
  const prefetchCount = positiveIntEnv("PREFETCH_COUNT", DEFAULT_PREFETCH_COUNT);

  const shutdownController = new AbortController();
  let activeConnection: ChannelModel | null = null;
  let activeChannel: Channel | null = null;
  let activeConsumerTag: string | null = null;
  let cancelWaiter: (() => void) | null = null;
  const inFlight = new Set<Promise<void>>();

  let heartbeatTimer: NodeJS.Timeout | undefined;
  if (heartbeatFile) {
    await touchHeartbeat(heartbeatFile, logger);
    heartbeatTimer = setInterval(() => {
      void touchHeartbeat(heartbeatFile, logger);
    }, heartbeatIntervalMs);
    heartbeatTimer.unref();
  }

  let mongoClient: MongoClient | null = null;

  const shutdown = async (signal: string) => {
    if (shutdownController.signal.aborted) return;
    shutdownController.abort();
    logger.info({ signal }, "Shutting down ingest-worker");
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
    if (activeChannel && activeConsumerTag) {
      await activeChannel.cancel(activeConsumerTag).catch(() => undefined);
      activeConsumerTag = null;
    }
    if (inFlight.size > 0) {
      logger.info({ pending: inFlight.size }, "Waiting for in-flight messages");
      await Promise.allSettled([...inFlight]);
    }
    if (activeChannel) {
      await activeChannel.close().catch(() => undefined);
      activeChannel = null;
    }
    if (activeConnection) {
      await activeConnection.close().catch(() => undefined);
      activeConnection = null;
    }
    cancelWaiter?.();
    if (mongoClient) {
      await mongoClient.close().catch(() => undefined);
    }
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  mongoClient = await connectMongoWithRetry(mongoUri, logger, shutdownController.signal);
  const db: Db = mongoClient.db();
  await ensureReviewIndexes(db);
  logger.info("Connected to MongoDB and verified review indexes");

  let reconnectDelayMs = INITIAL_BACKOFF_MS;
  while (!shutdownController.signal.aborted) {
    let connection: ChannelModel | null = null;
    let channel: Channel | null = null;
    try {
      connection = await amqp.connect(rabbitmqUrl);
      activeConnection = connection;

      const disconnected = new Promise<void>((resolve) => {
        const done = () => resolve();
        cancelWaiter = done;
        connection?.once("close", done);
        connection?.once("error", (error) => {
          logger.error({ err: error }, "RabbitMQ connection error");
          done();
        });
      });

      channel = await connection.createChannel();
      activeChannel = channel;
      channel.on("error", (error) => {
        logger.error({ err: error }, "RabbitMQ channel error");
      });
      channel.once("close", () => {
        cancelWaiter?.();
      });

      await assertTopology(channel);
      await channel.prefetch(prefetchCount);

      const currentChannel = channel;
      const { consumerTag } = await currentChannel.consume(
        INTERACTIONS_QUEUE,
        (msg) => {
          if (msg === null) {
            logger.warn("RabbitMQ cancelled consumer; reconnecting");
            cancelWaiter?.();
            return;
          }
          const task = handleRabbitMessage(msg, currentChannel, db, logger).finally(() => {
            inFlight.delete(task);
          });
          inFlight.add(task);
        },
        { noAck: false }
      );
      activeConsumerTag = consumerTag;
      reconnectDelayMs = INITIAL_BACKOFF_MS;
      logger.info({ queue: INTERACTIONS_QUEUE, prefetchCount }, "Ingest worker listening");

      await disconnected;
    } catch (error) {
      if (!shutdownController.signal.aborted) {
        logger.warn(
          { err: error, retryInMs: reconnectDelayMs },
          "RabbitMQ session ended; reconnecting"
        );
      }
    } finally {
      activeConsumerTag = null;
      activeChannel = null;
      activeConnection = null;
      cancelWaiter = null;
      if (inFlight.size > 0) {
        await Promise.allSettled([...inFlight]);
      }
      if (channel) {
        await channel.close().catch(() => undefined);
      }
      if (connection) {
        await connection.close().catch(() => undefined);
      }
    }

    if (!shutdownController.signal.aborted) {
      await sleep(reconnectDelayMs, shutdownController.signal);
      reconnectDelayMs = Math.min(MAX_BACKOFF_MS, reconnectDelayMs * 2);
    }
  }
}

await main();
