# Changelog

## Unreleased

- `GET /api/v1/workers/subscribe` sends `execution.updated` for each change of a job or task, and
  `execution.deleted` with the id of a removed execution. An idle stream sends a heartbeat every 30
  seconds. The `jobs` and `tasks` events leave out `payloadSchema`.
- **Breaking:** Removed the deprecated singular `WORKER_CONCURRENCY` environment variable fallback
  (scheduled for removal after `0.0.8`). Rename any `WORKER_CONCURRENCY` env var and any
  `"ConcurrencyEnvVar": "WORKER_CONCURRENCY"` entry in `appsettings.json` to `WORKERS_CONCURRENCY`.
- Add inert `./service` exports for `startWorkersService` and `WorkersServiceOptions`, using native
  explicit auth, CORS and listener options. Explicit listener values take precedence over legacy
  context/environment port defaults. The plural entrypoint delegates with its existing public policy
  and bootstrap; host-owned KV and stream producers remain host-owned.
- Forward optional native reader headers through `createWorkersStreamDB`. Explicit records,
  including empty records, replace ambient producer authentication; omission preserves it.
