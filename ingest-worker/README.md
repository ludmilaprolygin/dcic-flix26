# Ingest Worker

Consumes `interaction.created` events from RabbitMQ (`q.interactions`) and persists reviews to MongoDB (`reviews`) with manual acknowledgement, `eventId` idempotency, deterministic `(userId, movieId)` vote deduplication, and dead-letter routing (`q.interactions.dlq`) for poison-pill or orphan messages.

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `MONGODB_URI` | — (required) | MongoDB connection string |
| `RABBITMQ_URL` | — (required) | RabbitMQ AMQP URI |
| `HEARTBEAT_FILE` | — | Path touched periodically for Docker liveness healthcheck |
| `HEARTBEAT_INTERVAL_MS` | `10000` | Heartbeat update interval in milliseconds |
| `PREFETCH_COUNT` | `10` | RabbitMQ channel prefetch limit |
| `LOG_LEVEL` | `info` | Pino log level |
