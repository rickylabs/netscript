# Changelog

## Unreleased

- The workers API creates the execution id of a trigger and returns it as `runId` with
  `acceptedAt`. The worker records the execution under that id. Update the workers before the API.
- The workers API honours `idempotencyKey` for jobs and tasks: the same key and payload return the
  same receipt and give one run. A repeated key also returns its receipt after the job or task was
  removed.
- A run that the API accepted has one outcome. A repeated message neither starts a finished run again
  nor changes its execution, for completed and for failed runs.
- A message goes back to the queue when the worker cannot read a registry or a store.
- A replay from the dead letters is a new run with a new id.
- A worker that refuses a triggered job or task, for example because it is disabled, records a
  `failed` execution.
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
