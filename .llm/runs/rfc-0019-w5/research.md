# RFC 0019 W5 Research — PostgreSQL 18 First-Party Plugin Spaces, `@netscript/service` Vertical Slice & `#3057` Concurrent SQL Spans

- **Issues:** `#2795` (`[RFC 0019 W5] PostgreSQL 18 first-party plugin spaces & @netscript/service / oRPC vertical slice`), `#3057` (`test(database): prove per-request SQL spans on the Drizzle path under concurrency`)
- **Epic:** `#2789` (Milestone `37`: `Drizzle v1 Database Architecture`)
- **Branch:** `feat/drizzle-w5-plugins`
- **Re-baselined Base (`origin/next`):** `c254f600a2a2725c39d3a888d7de12107ab2e6b4` (post-W4 PR `#3207`, tree `9fa2e5732e8f61c9746c671570023601e3b46a31`)
- **Date:** 2026-12-22

## 1. Baseline Verification (Verified on Merged W4 Base)

All baseline checks and unit/integration suites pass cleanly on `origin/next`:
- `deno task arch:check` (`.llm/tools/fitness/check-doctrine.ts --all-roots`): exit 0 (`FAIL=0`).
- `deno task check` across `packages/{service,plugin,auth-better-auth,telemetry}` and `plugins/{auth,sagas,workers,triggers}`: exit 0.
- `packages/{auth-better-auth,telemetry/tests/orpc/plugin_test,service/tests/{health,service-resources}_test,plugin/tests}` + `plugins/{auth/tests,triggers/tests/public/manifest_test,workers/tests/public/type-refs_test}`: `345 passed (11 steps), 0 failed`.
- `packages/plugin-{sagas,workers,triggers}-core/tests/` + `plugins/sagas/tests/runtime/saga-canonical-backend_test.ts`: `308 passed, 0 failed, 13 ignored`.
- `packages/service/tests/`: `622 passed (277 steps), 0 failed, 5 ignored`.
- `plugins/{sagas,triggers}/tests/`: `148 passed, 0 failed, 16 ignored`; `plugins/workers/tests/`: `176 passed (6 steps), 0 failed`.
- `packages/database-drizzle/tests/` + `packages/database-drizzle-postgres/tests/{manifest,graph,declarations,postgres_unit}_test.ts`: `89 passed, 0 failed`.
- Local DinD daemon verified at `DOCKER_HOST=tcp://netscript-dind:2375` with PostgreSQL 18.7 image (`4d36ff5a8711`, includes `pgvector`, `postgis`, `citext`) cached.

## 2. Upstream & W1–W4 Contracts Verified in Source

### 2.1 `@netscript/database` (W1)
- **`DbHealthPort`** (`packages/database/src/ports/kernel.ts:69-74`):
  - `checkHealth(options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal }): Promise<DbOperations.DbHealthReport>`
  - Report shape: `{ target: string; durationMs?: number } & ({ healthy: true } | { healthy: false; code: 'db.connection.unavailable' | 'db.connection.timeout' })`.
- **`DbConnectionPort`** (`packages/database/src/ports/kernel.ts:51-58`): `extends AsyncDisposable` with `close(): Promise<void>`.
- **`DbExecutionContext`** (`packages/database/src/runtime/context.ts`): `{ readonly tenantId?: string; readonly actorId?: string }`, bound via `withDbExecutionContext(context, work)`. Registers `@netscript/database.execution` and `@netscript/database.transaction` on `Symbol.for('@netscript/async-context/active-store-probes')`, which `packages/service/src/runtime/async-context-isolation.ts` (`captureCleanAsyncRootOrThrow()`) already scans.
- **`DbError`** (`packages/database/src/contracts/error.ts`): `name === 'DbError'`, 15 closed `DbErrorCode` values, `rpcCode`, `status` (`404 | 409 | 400 | 403 | 503 | 504 | 500`), `retryable`, `nextAction`, `super(code)` (message strictly equals `code`).

### 2.2 `@netscript/database-drizzle` (W2) & `@netscript/database-drizzle-postgres` (W3/W4)
- **`emitSpace` / `verifyEmission`** (`packages/database-drizzle/src/control-plane/emit.ts`): deterministically generates `dto.ts` (pure Zod 4 `StandardSchemaV1`), `migrations.generated.ts` (with SHA-256 `digest`s), and `space.generated.ts` (`defineDbSpace` + row/DTO types).
  - **Key finding for `doc:lint`:** `emitSpace` does not emit JSDoc comments on `migrations`, `space`, `Row`, or `Dto`. Meanwhile `plugins/workers/tests/public/type-refs_test.ts:81-97` runs `deno doc --lint` across all non-contract manifest exports. Therefore each plugin's `database/postgres/mod.ts` keeps `dto.ts`, `migrations.generated.ts`, and `space.generated.ts` byte-identical to `emitSpace(...)` (proven via `verifyEmission(...)`) and exposes documented, explicitly typed public bindings in `mod.ts` so BOTH `verifyEmission(...)` and `deno doc --lint` pass with zero errors.
- **`PostgresDatabaseHandle`** (`packages/database-drizzle-postgres/src/application/database.ts`): implements `DbHealthPort` (`checkHealth`), `DbConnectionPort` (`close` + `[Symbol.asyncDispose]`), `TransactionPort` (`transaction`), `withSpaces`, and `spaces` (`PostgresSpaceHandle` with `execute`, `schema`, `descriptor`).
- **Per-connection OTel telemetry** (`packages/database-drizzle/src/telemetry/instrument.ts`, `packages/database-drizzle-postgres/src/adapters/guarded-connection.ts`):
  - `instrument(options).connection()` binds one `otel()` plugin per physical pooled connection.
  - Inside `dispatch(...)`, `client.runInstrumented(operationName, { rlsActive, txDepth }, exec)` captures `scope.parent ?? context.active()` synchronously on the caller's async continuation before the driver dispatches SQL, and opens `SpanKind.CLIENT` spans with `db.query.summary` and bounded attributes (zero raw SQL text or parameter values).
- **W4 Realtime & CDC** (`packages/database-drizzle-postgres/src/realtime/mod.ts`): `defineRealtimeQueries` delivers commit-ordered row events `{ op, row, oldRow, pk }` with commit `lsn`; side-effect handlers key idempotency on `(event.pk, lsn)`.

### 2.3 `@better-auth/drizzle-adapter@1.7.28` Verified Behavior
- `better-auth/adapters/drizzle` re-exports `@better-auth/drizzle-adapter` (`dist/index.mjs`).
- In `consumeOne` and `incrementOne`, Better Auth builds a **synchronous** Drizzle subquery (`db.select({ id: idColumn }).from(table).where(...clause).limit(1)`) and passes it into `inArray(idColumn, targetIds)` before awaiting `db.delete(table).where(...).returning()`.
- `updateMany` / `deleteMany` read affected row count from `{ rowCount }` via `getAffectedRowCount`.
- Therefore `toBetterAuthDrizzleConfig(space, extensionSpaces?)` MUST wrap a genuine Drizzle instance (`drizzle({ client: spaceBridgedClient, schema, paramsInErrors: false })`) whose `client.query(...)` executes through `space.execute(async (db) => ...)` rather than a proxy stub, preserving genuine synchronous Drizzle `PgSelectBase` subqueries, `{ rowCount }`, RLS, hooks, telemetry, and sanitized `DbError` handling.
- Starters (`packages/cli/src/kernel/assets/starters/shared/service/adapters/sign-in.ts.template`) and existing `packages/auth-better-auth/tests/` still invoke `createNetscriptBetterAuth({ prisma, provider })` until W9 deletes Prisma. W5 adds the canonical Drizzle `{ space, extensionSpaces?, dialect? }` overload alongside the transitional `{ prisma, provider }` overload (explicitly tracked for W9 removal in `drift.md`).

### 2.4 `@netscript/plugin`
- `packages/plugin/src/config/domain/` currently has **18 immediate children** (above Doctrine F-16 threshold of 12). New `DatabaseSpaceContribution` types (`DatabaseSpaceDialect`, `DatabaseSpaceCondition`, `DatabaseSpaceModuleRef`, `DatabaseSpaceRequirement`, `SpaceRoleGrant`, `DatabaseSpaceContribution`) belong inside existing `packages/plugin/src/config/domain/db-schema-contribution.ts` (zero new immediate children).
- `packages/plugin/src/domain/constants.ts` defines `CONTRIBUTION_AXES`.
- `packages/plugin/src/config/domain/contribution-identity.ts` defines `CONTRIBUTION_IDENTITY_RULES`.
- `packages/plugin/src/config/application/contribution-merger.ts` merges contributions across manifests.
- `packages/plugin/src/config/builders/plugin-builder.ts` defines `PluginBuilder` fluent methods.
- `packages/plugin/src/diagnostics/verify-plugin.ts` verifies declared plugin contributions (`VerifiableContributions`, `PluginExpectations`).
- `packages/plugin/src/adapter/contract.ts` defines `InstallSpec` (currently `prismaContract?: ...`; add `databaseSpaceId?: string` while keeping `prismaContract` until W9).
- **Private-type-ref surface coupling:** `@netscript/plugin`, `@netscript/plugin/config`, `@netscript/plugin-workers` (`mod.ts`), and `@netscript/plugin-streams` (`src/public/mod.ts` + `mod.ts`) re-export `PluginManifest` / `PluginContributions` type closures. All new `DatabaseSpaceContribution` types must be exported on these surfaces to keep `deno doc --lint` at 0 `private-type-ref` diagnostics.
- `plugins/workers/tests/public/type-refs_test.ts` asserts the exact sorted `Object.keys(manifest.exports)` array; `plugins/triggers/tests/public/manifest_test.ts` asserts `verification.inspection.details.contributionGroups === 5`. Both tests require explicit updates when `./database/postgres` and `databaseSpaces` are added.

### 2.5 `@netscript/service` & `@netscript/telemetry`
- `@netscript/service` already depends on `jsr:@netscript/database@0.0.12`.
- `packages/service/src/builder/service-resources.ts` currently types `ServiceDatabaseResource` as `{ $disconnect(): Promise<void> }`. Extending it to accept `close()` and `[Symbol.asyncDispose]()` cleanly integrates `PostgresDatabaseHandle` / `DbConnectionPort` into `StartedService.stop()` while preserving `RunningService.stop()` process-cleanup semantics.
- `packages/service/src/primitives/health.ts` and `packages/service/src/diagnostics/database-connectivity.ts` currently type `Database` as `{ $queryRaw: ... }`. Extending them to accept `DbHealthPort | Database` preserves 100% compatibility while probing `DbHealthPort.checkHealth({ timeoutMs, signal })` directly without falling back to legacy MySQL `localhost:3306` probing when `DB_PROVIDER` is unset.
- `packages/service/src/builder/service-builder-impl.ts` is currently 809 LOC (pre-existing debt); keep any W5 additions minimal by placing DB context wiring helpers in a dedicated sibling module `packages/service/src/middleware/procedure-db-context.ts` wired into `packages/service/src/middleware/procedure-pipeline.ts` (currently 413 LOC).
- `packages/telemetry/src/orpc/error-plugin.ts` is currently **484 LOC** (16 LOC below Doctrine F-1's 500 LOC ceiling), and `@netscript/database-drizzle` depends on `@netscript/telemetry` (so `@netscript/telemetry` MUST NOT depend on `@netscript/database`). Place the closed 15-code structural `DbError` mapper in `packages/telemetry/src/orpc/_db-error.ts` and invoke it in `error-plugin.ts` (~8 LOC added, staying `< 500` LOC with zero new dependency edges).

### 2.6 Existing Plugin Schemas & Runtime Stores
- **`plugins/auth/database/auth.prisma`:** 4 tables (`auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`). Auth defaults to `kv-oauth`/`workos`; `ns_auth` is conditional on `NETSCRIPT_AUTH_BACKEND === 'better-auth'`.
- **`plugins/sagas/database/sagas.prisma` + 3 `.migration.sql` sidecars:** 8 tables (`saga_runtime_state`, `saga_runtime_transition`, `saga_runtime_correlation`, `saga_runtime_command_applied_key`, `saga_instances` with `saga_instances_status_check`, `saga_definitions` with `tags String[]` + index, `saga_execution_history`, `netscript_command_outbox` with 3 CHECK constraints + partial index `command_outbox_due WHERE published_at IS NULL AND terminal_at IS NULL`).
  - `packages/plugin-sagas-core/src/stores/saga-store-backend.ts` currently allows `'kv' | 'prisma'` for `DurableSagaStoreBackend` and `'kv' | 'prisma' | 'none'` for `SagaProjectionBackend`. Existing `plugins/sagas/tests/runtime/saga-canonical-backend_test.ts` and `command-postgres` tests require `'prisma'` until W9. W5 expands both unions to include `'database'` (`'kv' | 'database' | 'prisma'` and `'kv' | 'database' | 'prisma' | 'none'`) and ships the canonical Drizzle PG 18 store & projection.
- **`plugins/workers/database/workers.prisma`:** 4 tables (`job_definitions` with `tags String[]`, `task_definitions` with `tags String[]`, `wrapper_types`, `job_execution_history`) plus W5 adds `worker_idempotency` (and settled receipt / quarantine fields) to back `WorkerIdempotencyPort` in PostgreSQL alongside `JobStoragePort`.
- **`plugins/triggers/database/triggers.prisma`:** 2 tables (`trigger_events`, `trigger_definitions` with `tags String[]`) plus W5 adds `trigger_idempotency` and `trigger_dlq` to back `TriggerEventStorePort`, `TriggerIdempotencyPort`, and `TriggerDlqPort` in PostgreSQL.
- **Exports drift registry** (`.llm/tools/docs/check-exports-drift.ts`): tracks `plugin`, `service`, `telemetry`, `auth-better-auth`, `plugin-sagas-core`, `plugin-workers-core`, `plugin-triggers-core`, `plugin-auth`, `plugin-sagas`, `plugin-workers`, and `plugin-triggers`. Reference docs (`docs/site/reference/<pkg>/index.md`) and `check-exports-drift.ts` must stay synchronized with every new entrypoint/export.

### 2.7 `#3057` Concurrent SQL Span Proof (`#3050` Pattern)
- `packages/cli/src/kernel/templates/database/prisma-attribution-postgres_test.ts` + `packages/database/tests/fixtures/command-store/prisma-attribution.ts.template` run 50 concurrent HTTP requests against real PostgreSQL under `.github/workflows/command-postgres.yml`, asserting 50 distinct traces each containing strictly their own SQL span under both `verbose` and `compact` tracing.
- W5 adds the Drizzle PostgreSQL 18 equivalent (`packages/database-drizzle-postgres/tests/attribution_live_test.ts`) exercising `50` concurrent HTTP requests over a constrained pool (`max: 4`) across standalone `execute`, `transaction`, and `withSpaces` in both `verbose` and `compact` modes (asserting 50/50 exact span attribution AND zero SQL/parameter leakage) and adds a dedicated `drizzle-postgres-18` job (using `postgres:18-alpine`) to `.github/workflows/command-postgres.yml` running both `#3057` and W5's `packages/service/tests/drizzle-postgres-plugins_test.ts` in CI.
