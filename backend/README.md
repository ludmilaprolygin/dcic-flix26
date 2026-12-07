# Backend API

The backend listens on port `3001` and connects to MongoDB using `MONGODB_URI`.

## Catalog

`GET /api/movies` returns a page of movie summaries. It accepts:

| Query | Default | Description |
|---|---:|---|
| `page` | `1` | 1-based page number |
| `limit` | `20` | Page size, from 1 to 100 |
| `genre` | — | Exact genre match |
| `search` | — | Case-insensitive title substring |

The response contains `items` and `pagination` (`page`, `pageSize`, `totalItems`,
`totalPages`, `hasPreviousPage`, `hasNextPage`).

`GET /api/movies/:id` returns the full movie and its historical reviews. It accepts
the same `page` and `limit` parameters to paginate reviews. Both malformed and
unknown movie IDs return `404`.

`POST /api/movies/:id/reviews` accepts `{ userId, rating, comment }` and requires
an `Idempotency-Key` UUID v4 header. It returns `202` after RabbitMQ confirms
the durable `interaction.created` event; it does not write to `reviews`.
Invalid input returns `400`, an unknown movie returns `404`, a non-ready system
returns `409`, and unavailable status or broker returns `503`.

## System status

`GET /api/status` returns the lifecycle phase and current progress from the
`system_status` collection's `lifecycle` document. Progress is normalized to
`percent` and `detail`; it is `null` once the phase is `READY`. The endpoint
returns `503` until the lifecycle document has been initialized.

## Audit proxy

`GET /api/audit/summary` and `GET /api/audit/details?page&limit&rule&source`
proxy read-only requests to `AUDIT_SERVICE_URL`. Detail filters are validated
by the backend; unavailable audit-service responses return `503`.

## Users

`GET /api/users` returns synthetic IDs from `usr_0001` through `usr_2000`. It
accepts `page`, `limit`, and a case-insensitive `search` substring. The response
uses the same `items` and `pagination` structure as the catalog.
