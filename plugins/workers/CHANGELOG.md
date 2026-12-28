# Changelog

## Unreleased

- The workers API creates the execution id of a trigger and returns it as `runId` with
  `acceptedAt`. The worker records the execution under that id. Update the API and the workers
  together.
- The workers API honours `idempotencyKey` for jobs and tasks: the same key and payload return the
  same receipt and give one run.
- A worker that refuses a triggered job or task, for example because it is disabled, records a
  `failed` execution.
- **Breaking:** Removed the deprecated singular `WORKER_CONCURRENCY` environment variable fallback
  (scheduled for removal after `0.0.8`). Rename any `WORKER_CONCURRENCY` env var and any
  `"ConcurrencyEnvVar": "WORKER_CONCURRENCY"` entry in `appsettings.json` to `WORKERS_CONCURRENCY`.
- Add inert `./service` exports for `startWorkersService` and `WorkersServiceOptions`, using native
  explicit auth, CORS and listener options. Explicit listener values take precedence over legacy
  context/environment port defaults. The plural entrypoint delegates with its existing public policy
  and bootstrap; host-owned KV and stream producers remain host-owned.
- Forward optional native reader headers through `createWorkersStreamDB`. Explicit records,
  including empty records, replace ambient producer authentication; omission preserves it.
