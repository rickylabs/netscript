# Changelog

## Unreleased

- `GET /api/v1/workers/subscribe` sends `execution.updated` when a job or task execution changes, and
  `execution.deleted` with `{ id }` when one is removed. An idle stream sends a heartbeat every 30
  seconds. The events use the same response schemas as the list and get routes.
- `createWorkersStreamDB` accepts `fetch` for every read of the stream. A redirect ends
  the read with an error and is not retried.
- **Breaking:** Removed the deprecated singular `WORKER_CONCURRENCY` environment variable fallback
  (scheduled for removal after `0.0.8`). Rename any `WORKER_CONCURRENCY` env var and any
  `"ConcurrencyEnvVar": "WORKER_CONCURRENCY"` entry in `appsettings.json` to `WORKERS_CONCURRENCY`.
- Add inert `./service` exports for `startWorkersService` and `WorkersServiceOptions`, using native
  explicit auth, CORS and listener options. Explicit listener values take precedence over legacy
  context/environment port defaults. The plural entrypoint delegates with its existing public policy
  and bootstrap; host-owned KV and stream producers remain host-owned.
- Forward optional native reader headers through `createWorkersStreamDB`. Explicit records,
  including empty records, replace ambient producer authentication; omission preserves it.
