# RabbitMQ: topología y contratos de eventos

Contrato compartido entre `backend`, `ingest-worker`, `cleaning-agent` y `recommender`.
Cada servicio implementa su propio cliente: se comparte este contrato, no código.

## Archivos

| Archivo | Qué hace |
|---|---|
| `definitions.json` | Topología versionada: exchanges, colas, DLX/DLQ y bindings. Sin usuarios. |
| `entrypoint.sh` | Arma `/tmp/rabbitmq-definitions.json` = usuario del entorno (`RABBITMQ_DEFAULT_USER/PASS`, con hash) + `definitions.json`, y arranca RabbitMQ. |
| `rabbitmq.conf` | Le indica a RabbitMQ que importe ese archivo al arrancar. |

¿Por qué el entrypoint? Cuando RabbitMQ importa definiciones al arrancar, **no crea el vhost
ni el usuario por defecto** (`Will not seed default virtual host and user` en el log). Sin el
entrypoint, ningún servicio podría autenticarse. Así las credenciales siguen saliendo del
`.env` y no quedan en el repo.

La importación se repite en cada arranque y es idempotente: no borra mensajes.

## Topología

| Recurso | Tipo | Binding | Consumidor |
|---|---|---|---|
| `dcicflix.events` | exchange topic, durable | — | — |
| `dcicflix.dlx` | exchange fanout, durable | — | — |
| `q.interactions` | cola quorum, durable | `dcicflix.events` ← `interaction.created` | ingest-worker |
| `q.interactions.dlq` | cola quorum, durable | `dcicflix.dlx` (todo) | inspección manual |
| `q.recommender.clean-ready` | cola quorum, durable | `dcicflix.events` ← `data.clean.ready` | recommender |
| `q.backend.status` | cola quorum, durable | `dcicflix.events` ← `data.clean.ready`, `recommender.ready` | backend |

`q.interactions` tiene `x-dead-letter-exchange: dcicflix.dlx` y `x-delivery-limit: 5`.
Un mensaje va a la DLQ cuando:

- el worker lo rechaza sin reencolar (`nack(msg, false, false)`): mensaje inválido, `movieId` inexistente, etc.;
- se reentrega más de 5 veces (por ejemplo, el worker se cae siempre procesándolo).

En la DLQ, el header `x-death` indica la cola de origen y el motivo (`rejected` o `delivery_limit`).

### Si un servicio declara la topología por código

Es opcional (la topología ya existe al arrancar), pero si un servicio hace
`assertExchange`/`assertQueue`, **los argumentos deben coincidir exactamente** con los de
`definitions.json`; si no, RabbitMQ cierra el canal con `PRECONDITION_FAILED`. Ejemplo para
`q.interactions`:

```js
await ch.assertQueue('q.interactions', {
  durable: true,
  arguments: {
    'x-queue-type': 'quorum',
    'x-dead-letter-exchange': 'dcicflix.dlx',
    'x-delivery-limit': 5,
  },
});
```

## Envelope

Todo mensaje publicado en `dcicflix.events` es un JSON con esta forma:

```json
{
  "eventId": "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b10",
  "type": "interaction.created",
  "version": 1,
  "occurredAt": "2026-12-02T18:00:00.000Z",
  "payload": {}
}
```

| Campo | Tipo | Regla |
|---|---|---|
| `eventId` | string (UUID v4) | Único por evento. Los consumidores lo usan para deduplicar. |
| `type` | string | Igual a la routing key. |
| `version` | entero | Versión del `payload`. Empieza en `1`; se incrementa con cambios incompatibles. |
| `occurredAt` | string ISO 8601 UTC | Cuándo ocurrió el hecho (no cuándo se publicó). |
| `payload` | objeto | Depende de `type` (ver abajo). |

Propiedades AMQP al publicar: `contentType: "application/json"`, `persistent: true`
(`delivery_mode: 2`), `messageId` = `eventId`, `type` = `type`. Publicar con confirm channel.

## Eventos

### `interaction.created` (v1): backend → ingest-worker

```json
{
  "eventId": "0b8f3c2e-6a1d-4f4e-9a57-2f1c7d9e4b10",
  "type": "interaction.created",
  "version": 1,
  "occurredAt": "2026-12-02T18:00:00.000Z",
  "payload": {
    "userId": "usr_0042",
    "movieId": "573a1390f29313caabcd4135",
    "rating": 4,
    "comment": "Muy buena fotografía.",
    "createdAt": "2026-12-02T18:00:00.000Z"
  }
}
```

- `rating`: entero 1..5. `comment`: string, puede ser vacío.
- El backend valida antes de publicar y responde `202 Accepted`; no escribe en `reviews`.
- La clave de idempotencia es `eventId`. Los votos repetidos de un mismo `(userId, movieId)`
  se resuelven con la regla determinística compartida con el agente de saneamiento.

### `data.clean.ready` (v1): cleaning-agent → recommender, backend

```json
{
  "eventId": "6c2d1e7a-3b4f-4a8e-b1d2-9e0f5a6b7c8d",
  "type": "data.clean.ready",
  "version": 1,
  "occurredAt": "2026-12-02T18:05:00.000Z",
  "payload": {
    "runId": "run_2026-12-02T18-00-00Z",
    "datasetVersion": "sha256:…",
    "skipped": false
  }
}
```

- `skipped: true` en arranque tibio (ya había una corrida `completed` con el mismo fingerprint).

### `recommender.ready` (v1): recommender → backend

```json
{
  "eventId": "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
  "type": "recommender.ready",
  "version": 1,
  "occurredAt": "2026-12-02T18:07:00.000Z",
  "payload": {
    "datasetVersion": "sha256:…",
    "source": "trained"
  }
}
```

- `source`: `"trained"` (índice construido ahora) o `"artifacts"` (cargado de `rec_artifacts`).

## Verificar

`mq_net` es interna, así que la consola web no es accesible desde el host. Usar la CLI:

```sh
docker compose exec rabbitmq rabbitmqctl list_queues name type messages
docker compose exec rabbitmq rabbitmqctl list_bindings source_name destination_name routing_key

# Publicar un mensaje de prueba
docker compose exec rabbitmq sh -c 'rabbitmqadmin --non-interactive \
  -u "$RABBITMQ_DEFAULT_USER" -p "$RABBITMQ_DEFAULT_PASS" \
  publish message -e dcicflix.events -k interaction.created -m "{\"eventId\":\"test\"}"'
```
