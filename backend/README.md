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
| `sort` | `popular` | `popular` (IMDb votes), `rating` (IMDb rating), `community` (review average), `title`, `year_desc` or `year_asc`; any other value returns `400` |

The response contains `items` and `pagination` (`page`, `pageSize`, `totalItems`,
`totalPages`, `hasPreviousPage`, `hasNextPage`). Each item is
`{ id, title, poster, genres, plot, year, runtime, rated, imdb: { rating, votes }, reviews: { count, average } }`.
Missing or non-numeric values are `null`. `reviews.average` only counts ratings
from 1 to 5 and is `null` when there are none. Missing values sort last.

`GET /api/movies/:id` returns `{ movie, reviews, pagination }`: the full movie,
with `movie.reviews` = `{ count, average }`, and a page of its historical reviews.
It accepts the same `page` and `limit` parameters to paginate reviews. Both
malformed and unknown movie IDs return `404`.

`GET /api/genres` returns `{ items: string[] }`, the sorted distinct genres of the
catalog. Compound values left by the source data (`Action|Drama`) are split.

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

`GET /api/users` returns the synthetic users `usr_0001` through `usr_2000` as
`{ id, name }`, with the name taken from their reviews (`null` if they have
none). It accepts `page`, `limit`, and a case-insensitive `search` substring
that matches the ID or the name. The response uses the same `items` and
`pagination` structure as the catalog.

## Recommendations

`GET /api/users/:id/recommendations?limit` returns `{ items, personalized }` and
`GET /api/movies/:id/similar?limit` returns `{ items }`. Items are movie summaries
with the same shape as the catalog. `limit` defaults to `10` (maximum `50`).
Unknown users or movies return `404`. Both return `503` with
`recommender_not_ready` while `system_status` is not `READY`, or when the
recommender is unreachable or answers with an error.

Both endpoints delegate to `RECOMMENDER_URL`, which must expose:

| Endpoint | Response |
|---|---|
| `GET /recommendations/:userId?limit` | `{ items, personalized }` |
| `GET /similar/:movieId?limit` | `{ items }` |

`items` is a list of movie IDs (strings) or of objects with a `movieId`. The
backend keeps their order, drops duplicates, unknown IDs and the movie itself
(for similar), and adds each summary and its review stats. A `404` from the
recommender is treated as an empty list.
