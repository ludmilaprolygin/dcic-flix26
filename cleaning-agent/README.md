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

Imputation of null review ratings with Ollama belongs to tasks 7.1–7.3 and is
not part of cleaning tasks 5.1–5.6.

Run the focused checks from the repository root:

```powershell
.\cleaning-agent\.venv\Scripts\python.exe -m pytest cleaning-agent\tests -q
.\cleaning-agent\.venv\Scripts\ruff.exe check cleaning-agent\src cleaning-agent\tests
```
