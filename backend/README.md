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

## Users

`GET /api/users` returns synthetic IDs from `usr_0001` through `usr_2000`. It
accepts `page`, `limit`, and a case-insensitive `search` substring. The response
uses the same `items` and `pagination` structure as the catalog.
