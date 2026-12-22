# RFC 0019 W5 Worklog

- **Issues:** `#2795`, `#3057` (Part of `#2789`, Milestone `37`)
- **Branch:** `feat/drizzle-w5-plugins`
- **Base (`origin/next`):** `c254f600a2a2725c39d3a888d7de12107ab2e6b4` (merged W4 PR `#3207`)

## 2026-12-22 — Research & Plan Pass 1 -> Pass 2 (`APPROVED`)

- Completed W4 post-merge housekeeping (`#3207` marked `status:shipped`, `lanes.md` updated).
- Linked `#2795` and `#3057`, updated both to `status:implement` (Milestone `37`), created `feat/drizzle-w5-plugins` from `origin/next` (`c254f600a`), opened Draft PR `#3215`.
- Plan-Gate Pass 1 (`0c5f6f2fe`) returned `FAIL_PLAN` (`C1`–`C6`, `R1`–`R7`). Resolved all 13 items in `aff9f6133`.
- Independent read-only Plan-Gate Pass 2 (`gemini-helium`, `aff9f6133`) returned **`[PHASE: PLAN-EVAL] [VERDICT: APPROVED]`** with 4 non-blocking errata (all honored in implementation).

## 2026-12-22 — Slice 1 (`f94823621`)

- `@netscript/plugin`: Added `DatabaseSpaceContribution`, supporting types, and `evaluateDatabaseSpaceCondition` in `packages/plugin/src/config/domain/db-schema-contribution.ts` (zero new immediate children), wired `'database-space'` / `databaseSpaces` through manifest, builder (`withDatabaseSpaces`), merger, identity rules, `verify-plugin.ts`, and `InstallSpec.databaseSpaceId`; re-exported on `@netscript/plugin`, `@netscript/plugin/config`, `@netscript/plugin-workers`, and `@netscript/plugin-streams`.
- `@netscript/service`: Widened `ServiceDatabaseResource` (`close()` > `[Symbol.asyncDispose]()` > `$disconnect()`), `ServiceHealthDatabase` (`DbHealthPort | Database`), `healthChecks.database()`, `database-connectivity.ts`, `ServiceBuilder.withDatabase` / `withDbExecutionContext`, and `define-service.ts`. Added `procedure-db-context.ts` and wired `dbExecutionContext` in `procedure-pipeline.ts` (skip unauth/`undefined`, reuse identical nested binding, fail closed on mismatch with `DbError('db.tx.context_mismatch')`, and unconditionally detach async-iterator pulls).
- `@netscript/telemetry`: Added `_db-error.ts` mapping all 15 exact `DbErrorCode` values to RFC 0019 HTTP/oRPC codes with stripped `cause` and zero `@netscript/database` dependency; kept `error-plugin.ts` at 489 LOC (`< 500`).
- Verified `check`, `lint`, `fmt`, `doc:lint`, and all unit tests (`db-execution-context_test.ts` 5/5, `telemetry/tests/orpc/plugin_test.ts` 10/10, `plugin/tests/`).

## 2026-12-22 — Slice 2 (`04a7c2d3e`)

- `@netscript/database-drizzle/src/control-plane/emit.ts`: Added `// deno-fmt-ignore-file\n` header to emitted files so all plugin spaces satisfy both `verifyEmission` and `deno fmt --check`.
- `@netscript/auth-better-auth`: Added `src/drizzle-bridge.ts` (`betterAuthProvider`, `toBetterAuthDrizzleConfig` with zero `as` casts) and canonical `{ space }` overload on `createNetscriptBetterAuth` (20 own root exports `<= 20`, retaining transitional `{ prisma, provider }` until W9).
- `plugins/auth`: Emitted `database/postgres/{schema,dto,migrations.generated,space.generated,mod}.ts` (`ns_auth`, 17 exports, 0 `doc:lint` errors), added conditional `.withDatabaseSpaces` (`NETSCRIPT_AUTH_BACKEND=better-auth`), `InstallSpec.databaseSpaceId = 'ns_auth'`, and Drizzle auto-detection in `backend-registry.ts`.
- Verified `130 passed, 0 failed` across `packages/auth-better-auth/tests/` and `plugins/auth/tests/`.

## 2026-12-22 — Slice 3 (`f07b3bb8a`)

- `@netscript/plugin-sagas-core`: Expanded `DurableSagaStoreBackend` & `SagaProjectionBackend` to include `'database'` (keeping `'prisma'` until W9).
- `plugins/sagas`, `plugins/workers`, `plugins/triggers`: Emitted `database/postgres/*` spaces (`ns_sagas`, `ns_workers`, `ns_triggers`), implemented typed Drizzle PG 18 stores (`SagaTransitionStore`, `DrizzlePostgresSagaProjection`, `RuntimeJobStoragePort`, `WorkerIdempotencyPort`, `TriggerEventStorePort`, `TriggerIdempotencyPort`, `TriggerDlqPort`, and W4 Realtime `(event.pk, lsn)` idempotent handlers), wired `NETSCRIPT_SAGA_STORE=database` / `NETSCRIPT_SAGA_PROJECTION=database` in `saga-runner.ts` and `instance-query.ts` (never falling through to Prisma), and registered `.withDatabaseSpaces(...)` on all 3 manifests.
- Verified `336 passed, 0 failed` across `plugins/{sagas,workers,triggers}/tests/` and `0` `deno doc --lint` errors across all 3 `./database/postgres/mod.ts` entrypoints.

## 2026-12-22 — Slice 4 (Live PG 18 Acceptance, `#3057`, CI Job, Docs/Carriers & Gates)

- Fixed contravariant space-handle parameter typing (`work: (db: unknown)` and `Record<string, ... | undefined>`) on plugin store factories and `schema: object` on `auth-better-auth`, eliminated all 3 `as` casts in `drizzle-bridge.ts` (`AS7/F-AUTH-CAST` clean), split `codec.ts`/`projection.ts`/`idempotency-store.ts` so every new source file is `< 500` LOC, and preserved domain conflict errors across `withSpaces` rollback in `ns_sagas` store.
- Added `packages/database-drizzle-postgres/tests/attribution_live_test.ts` (`#3057`: 50 concurrent HTTP requests x 2 tracing modes x 3 query paths on `max: 4` pool = 300/300 single-span attribution, zero leaks).
- Added `packages/service/tests/drizzle-postgres-plugins_test.ts` (`#2795`: staged publishable exports + cold external consumer `deno check`/`deno test`, auth-disabled `ns_auth` exclusion, and full live PG 18 4-plugin + Better Auth + Sagas + Workers + Triggers + `@netscript/service` RLS + `ErrorHandlingPlugin` vertical slice).
- Verified live against PostgreSQL 18.6 (`DOCKER_HOST=tcp://netscript-dind:2375`, container cleaned up via trap): **4 passed, 0 failed, 0 ignored**.
- Added `drizzle-postgres-18` job (`services: postgres:18-alpine`) to `.github/workflows/command-postgres.yml`.
- Updated reference docs (`plugin-auth`, `sagas`, `workers`, `triggers`, `auth-better-auth`, `plugin`, `service`), refreshed maintained reference locks, verified `deno task arch:check` (0 FAILs), `deno task docs:exports-drift` (PASS), `deno task docs:copy` (PASS, 0 above baseline), regenerated MCP export corpus / agent-docs-prose / assets-barrel / publish-assets (all `--check` PASS), and passed workspace-wide `deno task publish:dry-run` (`Success Dry run complete` across all 50 packages).
- Verified `scaffold.plugins`: 15/16 plugin scaffold/install/list/registry gates PASSED (the sole failure was `behavior.plugins-health` `docker` daemon probe inside DinD where `DOCKER_HOST` is stripped by `plugin doctor`); `scaffold.runtime` local preflight hit the DinD container's untrusted OpenSSL Aspire dev-cert check (`aspire doctor` exit 1) — hosted CI will execute the full `e2e:cli` `scaffold.runtime` + `drizzle-postgres-18` gates.
- Verified `deno task maint:leak-check -- --slice-dir .llm/runs/rfc-0019-w5 --worktree ...`: zero run-owned leaks.

## 2026-12-22 — `IMPL-EVAL` Pass 1 (`FAIL_IMPL`) -> Targeted Repair (`C1`–`C5`, `N1`–`N6`)

- Independent read-only `IMPL-EVAL` Pass 1 (`claudeAgent` default `claude-opus-5-6`, `xhigh`) on `f1ab4882d` returned `FAIL_IMPL` with 5 blocking findings (`C1`–`C5`) and 6 non-blocking findings (`N1`–`N6`).
- Resolved all 11 findings cleanly:
  - **`C1` (Saga `database` projection read-side):** Added `plugins/sagas/services/src/drizzle-database-client.ts` implementing `SagaServiceDatabaseClient` over `ns_sagas.saga_instances` and `ns_sagas.saga_execution_history`; wired `resolveSagaInstanceQuery` (`NETSCRIPT_SAGA_PROJECTION=database`) to bind it instead of `emptySagaDatabaseClient`; updated `v1-handlers.ts` `getInstance` to fall back to `context.db.sagaInstance.findFirst` when `sagaStore` returns no match; updated `plugins/sagas/database/postgres/projection.ts` to emit `sagaInstanceReadModel(...)` documents (preserving `messageCount`) and idempotently insert `saga_execution_history` rows. Verified real `sagasV1.{listInstances,getInstance,getInstanceHistory}` calls on live PG 18.6 in both `store=database` and `store=kv` modes.
  - **`C2` (PostgreSQL `WorkerIdempotencyPort` parity):** Rewrote `plugins/workers/database/postgres/idempotency-store.ts` + `idempotency-settlement.ts` so `markApplied` enforces token ownership and throws `Worker idempotency claim lost` (outside `space.execute` so `mapPostgresError` never masks it), `clearPendingCompletion` enforces `executionId` ownership and stores independent `'settled_receipt'` rows keyed by `[key, messageId]` using the guard's own `messageId` first with 7-day `receiptTtlMs`, and `claim`/`inspect`/`quarantine` match `KvWorkerIdempotencyStore` across the shared `runWorkerIdempotencyContractSuite` (both KV and live PG 18.6 pass identically).
  - **`C3` (Realtime crash-safety):** `createRealtimeWorkerEnqueueHandler` and `createRealtimeTriggerHandler` now reject with a retryable error whenever an active/crashed claim (or quarantine) holds `(event.pk, lsn)`, returning `deduplicated: true` strictly for confirmed applied/completed records, and isolating `eventStore.updateStatus(..., 'failed')` and `idempotency.release(...)` in independent `try/catch` blocks so cleanup faults never mask primary dispatch errors or leak claims.
  - **`C4` (Better Auth `transaction: true` & nested `space.execute(d => d.transaction(...))`):** Extracted `runTransactionOnClient` in `packages/database-drizzle-postgres/src/application/transaction.ts`, wired `space.execute`'s `runNested` to run `BEGIN`/`COMMIT`/`ROLLBACK` directly on the checked-out connection (eliminating the `max: 1` pool deadlock and cross-connection autocommit bug), and added `AsyncLocalStorage<BridgedQueryClient>` (`activeTxClient`) + callback error preservation in `packages/auth-better-auth/src/drizzle-bridge.ts` (zero `as` casts). Verified live PG 18.6 rollback, savepoints, and Better Auth `transaction: true` sign-up on a `max: 1` pool.
  - **`C5` (Standalone `deno doc --lint`):** Replaced direct core port re-exports in `plugins/{workers,triggers}/database/postgres/mod.ts` with local port extension interfaces. Verified standalone `deno doc --lint` exits 0 on all 4 plugin `./database/postgres/mod.ts` files and guarded it with a test in `drizzle-postgres-plugins_test.ts`.
  - **`N1`–`N6`:** Wired `snapshotTransitionCommit` in `ns_sagas` `commitTransition` (and fixed `appliedKeyHash` to 64-hex SHA-256 + negative `TypeError` tests), filtered `replayedAt IS NULL` in `TriggerDlqPort.{list,replay}` + reset on re-enqueue (verified live), corrected exact export & LOC counts in `drift.md` (every touched file strictly `< 500` LOC), documented single-dialect `DatabaseSpaceContribution` deferral to W7, and updated evaluator notes + PR `#3215` body.
- Verification after Pass 1 repair:
  - Live PostgreSQL 18.6 (`postgres:18.6`, container cleaned up via trap): `6 passed, 0 failed` (`drizzle-postgres-plugins_test.ts` + `attribution_live_test.ts`) + `1 passed, 0 failed` (`postgres_live_test.ts` `max: 1` `space.execute` nested tx).
  - Broader unit suites: `332 passed (11 steps), 0 failed` + `58 passed, 0 failed` (`instance-query_test`, `database-postgres_test`, `auth-better-auth`, `db-execution-context_test`, `telemetry/plugin_test`).
  - All 8 touched roots: `0` lint occurrences, `0` fmt findings, `deno task arch:check` `0` FAILs, `deno task check:mcp-export-corpus` PASS, `deno task check:publish-assets` PASS, `deno task docs:exports-drift` PASS (`50/50`), `deno task docs:copy` PASS, `deno task publish:dry-run` PASS across all 50 packages.
