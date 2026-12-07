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
are removed. The agent waits up to `LLM_WAIT_TIMEOUT` seconds for the configured
`OLLAMA_MODEL` at `OLLAMA_URL`, then requests a JSON integer rating from 1 to 5
and a justification. Invalid responses and request failures use a deterministic
English/Spanish lexical fallback; every inferred rating is range-checked before
it is persisted.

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
