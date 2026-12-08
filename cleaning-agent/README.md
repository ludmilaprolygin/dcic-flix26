# Cleaning agent

The agent fingerprints the read-only seed files mounted at `/dataset`. If
`cleaning_runs` already contains a completed run for that fingerprint and the
current pipeline version, it skips the data rules and republishes
`data.clean.ready` with `skipped: true`. A pipeline version lets revised rules
run once against a dataset that has already been cleaned.

On a cold start it normalizes movie fields, deduplicates movies by normalized
title and year (keeping the most complete record, then the smallest `_id`),
removes placeholder comments and orphan reviews, normalizes review dates, and
resolves repeated user/movie votes by keeping the latest dated review (then the
smallest `_id`). It migrates seed review field names to the canonical
`userId`/`movieId`/`createdAt` schema after resolving duplicates, so the unique
`(userId, movieId)` index applies to the cleaned dataset. Every applied
correction or deletion—including reviews without a usable user ID—is written to
`audit_details`; the per-rule totals are stored in `audit_runs` and
`cleaning_runs`. The agent then marks the system `INDEXING` and publishes the
persistent `data.clean.ready` event. The recommender owns the later transition
to `READY`.

Reviews whose `rating` is `null` or missing are imputed after duplicate votes
are removed. Before imputation, ratings are normalized to an integer from 1 to
5: numeric strings such as `"4"` become `4`, while non-numeric, fractional, or
out-of-range values become `null` and are then eligible for LLM imputation.
Each coercion is recorded as `reviews.rating`. Identical comments are inferred
only once and the result is reused for every review that shares that text. The
agent waits up to `LLM_WAIT_TIMEOUT` seconds for the configured `OLLAMA_MODEL` at
`OLLAMA_URL`, then requests a JSON rating (1 to 5) and a short justification for
each distinct comment. Each
result includes the comment's batch id and is validated before persistence. A
batch request has a configurable timeout (default 60 seconds); a failed batch
uses the deterministic English/Spanish lexical fallback for that batch and
retries Ollama on the next. After two consecutive batch failures, remaining
batches use fallback without further Ollama requests.

The imputation is tuned through environment variables:

- `RATING_BATCH_SIZE` (default `2`): reviews per request. `qwen2.5:1.5b`
  reliably returns structured JSON only for small batches, so keeping this low
  is intentional.
- `RATING_CONCURRENCY` (default `4`): batches inferred in parallel. The `llm`
  service must expose at least the same `OLLAMA_NUM_PARALLEL` slots (compose
  sets it to `4`) for the parallelism to translate into wall-clock savings.
- `LLM_WAIT_TIMEOUT` (default `20`): seconds to wait for the model before
  falling back, so a stack without the LLM does not stall the cold start.
- `RATING_REQUEST_TIMEOUT` (default `60`): per-request timeout. It must be high
  enough that concurrent batches sharing the CPU do not trip the timeout and
  trigger the fallback.

Each imputation creates a `reviews.rating_imputed` audit detail with the
before/after values, justification, source (`llm` or `fallback`), and model when
available. `audit_runs.metrics` stores rule totals and `audit_runs.sources`
stores totals by source. If no reviews need a rating, the agent does not wait
for Ollama.

Run the focused checks from the repository root:

```powershell
.\cleaning-agent\.venv\Scripts\python.exe -m pytest cleaning-agent\tests -q
.\cleaning-agent\.venv\Scripts\ruff.exe check cleaning-agent\src cleaning-agent\tests
```
