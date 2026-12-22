# RFC 0019 W5 Plan — PostgreSQL 18 Plugin Spaces, `@netscript/service` Vertical Slice & `#3057` Concurrent SQL Spans

- **Issues:** `#2795` (RFC 0019 W5), `#3057` (Concurrent SQL spans on Drizzle PG 18) — Part of `#2789` (Milestone `37`)
- **Branch:** `feat/drizzle-w5-plugins` (from `origin/next` at `c254f600a2a2725c39d3a888d7de12107ab2e6b4`)
- **Revision:** Pass 2 (resolving all Plan-Gate Pass 1 findings `C1`–`C6` and recommendations `R1`–`R7`)
- **Archetypes Touched:**
  - **Archetype 3 (Runtime Behavior):** `packages/plugin-sagas-core`, `packages/plugin-workers-core`, `packages/plugin-triggers-core`, `packages/service`, `packages/telemetry`
  - **Archetype 2 (Integration):** `packages/auth-better-auth`, `packages/database-drizzle-postgres`
  - **Archetype 4 (DSL / Builder):** `packages/plugin`
  - **Archetype 5 (Plugin):** `plugins/auth`, `plugins/sagas`, `plugins/workers`, `plugins/triggers`

---

## 1. Locked Architectural Decisions

### D1. `@netscript/plugin` — `DatabaseSpaceContribution` & `InstallSpec.databaseSpaceId`
1. **Types in existing file (F-16 safe):** Add `DatabaseSpaceDialect`, `DatabaseSpaceCondition`, `DatabaseSpaceModuleRef`, `DatabaseSpaceRequirement`, `SpaceRoleGrant`, and `DatabaseSpaceContribution` to `packages/plugin/src/config/domain/db-schema-contribution.ts` (zero new immediate children in `packages/plugin/src/config/domain/`, which currently holds 18):
   ```ts
   export type DatabaseSpaceDialect = 'postgres' | 'mysql' | 'mssql' | 'sqlite' | 'turso';
   export type DatabaseSpaceRequirement = 'rls' | 'cdc' | 'skipLocked';
   export interface DatabaseSpaceCondition {
     readonly configKey: string;
     readonly equals: string | boolean;
   }
   export interface DatabaseSpaceModuleRef {
     readonly module: string;
     readonly export: string;
   }
   export interface SpaceRoleGrant {
     readonly role: 'tenant_runtime' | 'service_runtime' | 'replication_reader';
     readonly table: string;
     readonly privileges: readonly ('SELECT' | 'INSERT' | 'UPDATE' | 'DELETE')[];
   }
   export interface DatabaseSpaceContribution {
     readonly id: string;
     readonly dialect: DatabaseSpaceDialect;
     readonly module: string;
     readonly export: string;
     readonly when?: DatabaseSpaceCondition;
     readonly dependsOn?: readonly string[];
     readonly requires?: readonly DatabaseSpaceRequirement[];
     readonly grants?: readonly SpaceRoleGrant[];
     readonly seed?: DatabaseSpaceModuleRef;
   }
   ```
2. **Manifest, Builder, Merger, Identity, Axes, Verification, Adapter:**
   - Add `'database-space'` to `CONTRIBUTION_AXES` (`packages/plugin/src/domain/constants.ts`; re-exported via `packages/plugin/src/config/domain/contribution-axes.ts`).
   - Add `readonly databaseSpaces?: readonly DatabaseSpaceContribution[];` to `PluginContributions` (`packages/plugin/src/config/domain/plugin-contributions.ts`).
   - Register `databaseSpaces: rule('root', keyedEntries('id'))` in `CONTRIBUTION_IDENTITY_RULES` (`packages/plugin/src/config/domain/contribution-identity.ts`), add Zod schema validation in `packages/plugin/src/config/validators/manifest-schema.ts`, update `contribution-axis-validator.ts` if applicable, and merge `databaseSpaces` in `packages/plugin/src/config/application/contribution-merger.ts`.
   - Add fluent method on `PluginBuilder` (`packages/plugin/src/config/builders/plugin-builder.ts`) matching the exact two-parameter `ContributionInput` & narrowed return type:
     ```ts
     withDatabaseSpaces(
       databaseSpaces: ContributionInput<readonly DatabaseSpaceContribution[], TDependencies>,
     ): PluginBuilder<
       TName,
       TVersion,
       TContributions & { readonly databaseSpaces: readonly DatabaseSpaceContribution[] },
       TDependencies
     >
     ```
   - Add `ExpectedDatabaseSpace`, `databaseSpaces?: readonly ExpectedDatabaseSpace[]` to `PluginExpectations` / `VerifiableContributions` in `packages/plugin/src/diagnostics/verify-plugin.ts`, plus pure helper `evaluateDatabaseSpaceCondition(contribution: DatabaseSpaceContribution, config: Readonly<Record<string, string | boolean | undefined>>): boolean` for conditional space inclusion.
   - Add `readonly databaseSpaceId?: string;` to `InstallSpec` (`packages/plugin/src/adapter/contract.ts`), retaining `prismaContract` until W9.
   - Update exact-array tests: `packages/plugin/tests/config/plugin-composition_test.ts` (`COLLECTION_AXES`) and `packages/plugin/tests/domain/core-types_test.ts` (`CONTRIBUTION_AXES`).
   - Re-export all new `DatabaseSpaceContribution*` types from `@netscript/plugin`, `@netscript/plugin/config`, `@netscript/plugin-workers`, and `@netscript/plugin-streams` to keep `deno doc --lint` `totalPrivateTypeRef: 0`.
   - Legacy `databaseSchemas` / `migrations` stay intact until W9 removes Prisma cleanly (recorded in `drift.md`).

### D2. `@netscript/service` — `DbHealthPort`, `close()`/`asyncDispose`, & `dbExecutionContext`
1. **Database Resource Disposal (`service-resources.ts`, `started-service.ts`):**
   - Extend `ServiceDatabaseResource` to accept `{ readonly close: () => Promise<void> } | { readonly [Symbol.asyncDispose]: () => Promise<void> } | { readonly $disconnect: () => Promise<void> }`.
   - `disconnectServiceDatabases()` invokes `close()`, else `[Symbol.asyncDispose]()`, else `$disconnect()` in priority order, preserving error-aggregation behavior on `StartedService.stop()` and keeping `RunningService.stop()` process-owned cleanup untouched.
2. **Health & Readiness Probing (`health.ts`, `database-connectivity.ts`, `define-service.ts`, `service-builder.ts`, `service-builder-impl.ts`, `create-plugin-service.ts`):**
   - Export `ServiceHealthDatabase = DbHealthPort | Database` and guard `isDbHealthPort(db)` (`typeof db.checkHealth === 'function'`).
   - Extend `HealthCheckAdapterOptions` (`packages/service/src/primitives/health.ts`) with optional `readonly timeoutMs?: number; readonly signal?: AbortSignal;` (additive, 100% backwards-compatible).
   - `healthChecks.database(db: ServiceHealthDatabase, options?: HealthCheckAdapterOptions)` preserves the exact `HealthCheck.check` return type `Promise<{ healthy: boolean; message?: string; latency?: number }>`:
     - When `isDbHealthPort(db)`: calls `db.checkHealth(options?.timeoutMs !== undefined || options?.signal ? { timeoutMs: options.timeoutMs, signal: options.signal } : undefined)` and returns `{ healthy: true, latency: report.durationMs ?? elapsedMs }` or `{ healthy: false, message: report.code, latency: report.durationMs ?? elapsedMs }` (sanitized bounded code, never raw driver messages/URIs).
     - Legacy `Database` (`$queryRaw`) path stays intact until W9.
   - `packages/service/src/diagnostics/database-connectivity.ts`: when given a `DbHealthPort`, probes via `db.checkHealth()` directly without defaulting to legacy MySQL `localhost:3306` probing when `DB_PROVIDER` is unset.
   - `packages/service/src/builder/service-builder.ts` & `service-builder-impl.ts`: widen `healthCheckDb?: ServiceHealthDatabase` in `withDatabase(db, options?)`; replace direct `await healthCheckDb.$queryRaw\`SELECT 1\`` at `service-builder-impl.ts:241` with a shared `probeServiceDatabase(healthCheckDb)` helper that dispatches `checkHealth()` for `DbHealthPort` or `$queryRaw\`SELECT 1\`` for legacy `Database`. If `healthCheckDb` is omitted and `isDbHealthPort(db)` is true, `withDatabase(db)` auto-wires `healthCheckDb = db` (leaving Prisma-only `withDatabase` tests unchanged).
   - `packages/service/src/presets/define-service.ts`: widen `isDatabase()` to recognize both `DbHealthPort` and legacy `Database`, and forward `options.dbExecutionContext` inside `createServicePreset()` to `builder.withDbExecutionContext(options.dbExecutionContext)`.
3. **Trusted `DbExecutionContext` Binding (`procedure-db-context.ts`, `procedure-pipeline.ts`, `service-builder.ts`, `define-service.ts`):**
   - Export `DbExecutionContextResolver`:
     ```ts
     export type DbExecutionContextResolver = (
       principal: Principal,
       meta: Readonly<{ requestId: string; routePath: readonly string[] }>,
     ) => DbExecutionContext | undefined | Promise<DbExecutionContext | undefined>;
     ```
   - Add `readonly dbExecutionContext?: DbExecutionContextResolver;` to `DefineServiceOptions` and `.withDbExecutionContext(resolver: DbExecutionContextResolver): this` to `ServiceBuilder`.
   - Wire inside `packages/service/src/middleware/procedure-pipeline.ts` via sibling helper `packages/service/src/middleware/procedure-db-context.ts` immediately after `enforceProcedureAuth` resolves `verifiedPrincipal` and `requestId` (before `next(...)`), enforcing three explicit runtime invariants:
     1. **Unauthenticated / empty skip:** If `verifiedPrincipal === undefined`, do not invoke `resolver`; if `resolver` returns `undefined`, run `next(...)` directly without binding an identity.
     2. **Nested / re-entrant in-process calls (e.g. `createRouterClient` inside an active request):** Check `currentDbExecutionContext()` before calling `withDbExecutionContext(...)` (which throws `DbError('db.tx.context_mismatch')` if `identities` or `transactions` ALS is already active).
        - If an active `DbExecutionContext` already exists and matches `{ tenantId, actorId }` identically, reuse the active ambient binding directly without re-entering `withDbExecutionContext`.
        - If an active `DbExecutionContext` exists with a **different** `tenantId` or `actorId` (or an active transaction exists without matching identity), fail closed with `DbError('db.tx.context_mismatch')`.
     3. **Streaming / async-iterator outputs:** `withDbExecutionContext` scopes strictly to the synchronous/async procedure invocation that returns the value or constructs the async iterator. When `procedure-pipeline.ts:326-346` detaches an async iterator via `wrapDetachedAsyncIterator` onto a clean async root, `withDbExecutionContext`'s `finally` marks the request binding non-live and subsequent stream pulls observe `currentDbExecutionContext() === undefined` (zero stale/leaked identity across pulls; streaming handlers reading RLS tables per pull query prior to yielding or re-establish explicit per-pull scope).
   - Because the binding executes inside `createProcedurePipelineMiddleware`, HTTP OpenAPI, HTTP RPC, RFC 0011 fetch-links, and RFC 0012 in-process `createRouterClient` share the identical binding and isolation semantics.

### D3. `@netscript/telemetry` — Sanitized `DbError` Mapping in `ErrorHandlingPlugin`
- Keep `packages/telemetry/src/orpc/error-plugin.ts` `< 500` LOC (currently 484 LOC) and avoid introducing any `@netscript/telemetry -> @netscript/database` dependency cycle by placing the closed structural mapper in sibling module `packages/telemetry/src/orpc/_db-error.ts`.
- Recognize `DbError` structurally (`error instanceof Error && error.name === 'DbError'` with `code` in the exact 15-code closed union from `packages/database/src/contracts/error.ts:2-80`) and map to exact `[DbRpcCode, status, retryable, safeClientMessage]`:

  | Exact `DbErrorCode` (`packages/database/src/contracts/error.ts`) | oRPC Code | HTTP | Retryable | Safe Client Message |
  | --- | --- | :---: | :---: | --- |
  | `db.query.not_found` | `NOT_FOUND` | 404 | `false` | `'Record not found'` |
  | `db.constraint.unique` | `CONFLICT` | 409 | `false` | `'Unique constraint violated'` |
  | `db.constraint.foreign_key` | `BAD_REQUEST` | 400 | `false` | `'Referenced record not found'` |
  | `db.constraint.check` | `BAD_REQUEST` | 400 | `false` | `'Value failed validation constraint'` |
  | `db.tx.serialization_failure` | `SERVICE_UNAVAILABLE` | 503 | `true` | `'Transient transaction conflict'` |
  | `db.tx.deadlock_detected` | `SERVICE_UNAVAILABLE` | 503 | `true` | `'Transient database deadlock'` |
  | `db.tx.context_mismatch` | `INTERNAL_SERVER_ERROR` | 500 | `false` | `'Database transaction context error'` |
  | `db.tx.unknown_commit_outcome` | `INTERNAL_SERVER_ERROR` | 500 | `false` | `'Database transaction outcome unknown'` |
  | `db.connection.unavailable` | `SERVICE_UNAVAILABLE` | 503 | `true` | `'Database service unavailable'` |
  | `db.connection.timeout` | `GATEWAY_TIMEOUT` | 504 | `true` | `'Database operation timed out'` |
  | `db.rls.denied` | `FORBIDDEN` | 403 | `false` | `'Access denied by row-level security policy'` |
  | `db.capability.unsupported` | `INTERNAL_SERVER_ERROR` | 500 | `false` | `'Database capability unsupported'` |
  | `db.policy.denied` | `FORBIDDEN` | 403 | `false` | `'Database operation denied by policy'` |
  | `db.migration.stale_plan` | `INTERNAL_SERVER_ERROR` | 500 | `false` | `'Database migration plan is stale'` |
  | `db.migration.digest_mismatch` | `INTERNAL_SERVER_ERROR` | 500 | `false` | `'Database migration digest mismatch'` |

- **Strict `toORPCError` sanitization (both 4xx and 5xx):** When `resolveFailure` returns a `DbError` resolution, `toORPCError` constructs `new ORPCError(code, { message: !exposeInternal && status >= 500 ? 'Internal server error' : message, data: { code: dbCode, retryable } })` with **`cause` stripped (`undefined`)** and never passes through raw `error.data` or `error.cause` (preventing SQL, `DETAIL:`, constraint values, or connection URI leakage on both 4xx and 5xx responses).

### D4. `@netscript/auth-better-auth` — Drizzle Adapter & Conditional `ns_auth`
1. **Exports added to `@netscript/auth-better-auth` (5 new own symbols -> 20 own symbols total, strictly `<= 20`):**
   - `BetterAuthSupportedProvider = 'pg' | 'mysql' | 'sqlite'`
   - `betterAuthProvider(dialect: DbDialect): BetterAuthSupportedProvider` — accepts exact W1 `DbDialect` (`'postgres' | 'mysql' | 'mssql' | 'turso' | 'sqlite' | 'pglite'` from `@netscript/database/ports`): maps `'postgres' -> 'pg'`, `'mysql' -> 'mysql'`, `'sqlite' | 'turso' -> 'sqlite'`; fails closed with `DbError('db.capability.unsupported')` for `'mssql'` (deferred to W7) and `'pglite'` (gated in RFC 0019 §9).
   - `BetterAuthDrizzleConfig`: return type of `toBetterAuthDrizzleConfig(space, extensionSpaces?)`.
   - `toBetterAuthDrizzleConfig(space, extensionSpaces?)`: constructs a genuine `drizzle-orm/postgres` instance backed by a space-bridged query client (`client.query(sqlText, params, opts)` executes via `space.execute(async (db) => db.$client.query(...))`) with `paramsInErrors: false`, preserving:
     - genuine synchronous Drizzle `PgSelectBase` subquery builders (for `@better-auth/drizzle-adapter@1.7.28`'s `consumeOne`/`incrementOne`),
     - `{ rowCount }` propagation for `updateMany`/`deleteMany`,
     - `PostgresSpaceHandle` hooks, telemetry, RLS, and sanitized `DbError` mapping,
     - canonical `ns_auth` model mapping (`user -> authUsers`, `session -> authSessions`, `account -> authAccounts`, `verification -> authVerifications`) plus optional `extensionSpaces` schema merging.
   - `NetscriptBetterAuthDrizzleOptions`: canonical Drizzle options `{ space, extensionSpaces?, dialect?, secret, ... }`.
   - `NetscriptBetterAuthOptions` (existing symbol): union of `NetscriptBetterAuthDrizzleOptions | NetscriptBetterAuthPrismaOptions` (retaining transitional `{ prisma, provider }` overload until W9 so starters and existing tests stay green).
   - `packages/auth-better-auth/deno.json` declares `better-auth` (`catalog:` or pinned specifier matching root), `drizzle-orm: "catalog:"`, `jsr:@netscript/database@0.0.12`, `jsr:@netscript/database-drizzle@0.0.12`, and `jsr:@netscript/database-drizzle-postgres@0.0.12`, verified via `deno task publish:dry-run` and live PG 18 tests in Slice 2 & Slice 4.
2. **`plugins/auth` PG 18 Space (`@netscript/plugin-auth/database/postgres`):**
   - `plugins/auth/database/postgres/schema.ts`: `pgSchema('ns_auth')` defining `authUsers` (`auth_users`), `authSessions` (`auth_sessions`, FK cascade to `auth_users`), `authAccounts` (`auth_accounts`, FK cascade + unique `(provider_id, account_id)`), and `authVerifications` (`auth_verifications`).
   - `dto.ts`, `migrations.generated.ts`, `space.generated.ts`: exact deterministic output of W2 `emitSpace(...)`, verified by `verifyEmission(...)` unit test.
   - `mod.ts`: documented public surface (`16` named exports, `<= 20`, `isolatedDeclarations: true`, `doc:lint` 0 errors).
   - `plugins/auth/src/public/mod.ts`: declares `.withDatabaseSpaces([{ id: 'ns_auth', dialect: 'postgres', module: '@netscript/plugin-auth/database/postgres', export: 'nsAuthSpace', when: { configKey: 'NETSCRIPT_AUTH_BACKEND', equals: 'better-auth' } }])`.
   - `plugins/auth/src/adapter/plugin.ts`: sets `databaseSpaceId: 'ns_auth'` in `InstallSpec` when `backend === 'better-auth'` (retaining `prismaContract` until W9).
   - `plugins/auth/services/src/backend-registry.ts`: accepts optional Drizzle `ns_auth` space when resolving the `better-auth` backend alongside existing Prisma detection.
   - `plugins/auth/deno.json`: adds `./database/postgres` export, `"database/**/*.ts"` in `publish.include`, and adds `database/postgres/mod.ts` to `check` and `doc-lint` tasks.

### D5. PG 18 Compiled Plugin Spaces & Stores (`ns_sagas`, `ns_workers`, `ns_triggers`)
- **Modeling JSON columns under W2 `emitSpace` (`emit-dto.ts`):** W2 `WireField` supports `string | boolean | integer | uuid | timestamp | date | decimal | enum | object | array` (no arbitrary untyped `json`/`unknown` kind). Therefore:
  - `schema.ts` defines the full PostgreSQL `jsonb` columns (`envelope`, `record`, `state`, `payload`, `metadata`, `applied_metadata`, `quarantine_record`, `event`, etc.) for exact PG 18 storage parity.
  - `emitSpace` `entities` models the structured wire DTO projection of each entity using W2's exact `WireField` kinds (carrying scalar, enum, uuid, timestamp, integer, boolean, `tags` string array, and bounded JSON-encoded text strings such as `payloadJson` where applicable), while runtime domain validation of structured `jsonb` documents continues to use the authoritative core Zod schemas (`SagaStateEnvelope`, `JobDefinition`, `TriggerEvent`). This keeps W2 `emit-dto.ts` unmodified and preserves 100% byte-identical `verifyEmission(...)` checks across all 4 plugins.
- Every plugin adds `"./database/postgres": "./database/postgres/mod.ts"` to `deno.json`, includes `"database/**/*.ts"` in `publish.include`, updates `check` tasks to include `database/postgres/mod.ts`, declares `jsr:@netscript/database*@0.0.12` + `"drizzle-orm": "catalog:"` + `"zod": "catalog:"` in `deno.json`, emits `dto.ts` / `migrations.generated.ts` / `space.generated.ts` via W2 `emitSpace(...)`, and declares `.withDatabaseSpaces([...])` on its `PluginManifest`.

1. **`ns_sagas` (`@netscript/plugin-sagas/database/postgres`, `@netscript/plugin-sagas-core`, `plugins/sagas` runtime & service):**
   - `packages/plugin-sagas-core/src/stores/saga-store-backend.ts`: expand `DurableSagaStoreBackend` to `'kv' | 'database' | 'prisma'` and `SagaProjectionBackend` to `'kv' | 'database' | 'prisma' | 'none'` (preserving `'prisma'` until W9 deletes Prisma). Update `saga-projection-backend_test.ts` and `saga-store-backend_test.ts`.
   - `plugins/sagas/database/postgres/schema.ts`: `pgSchema('ns_sagas')` with all 8 tables matching `sagas.prisma` + all 3 sidecar `.migration.sql` constraints natively in Drizzle:
     - `sagaRuntimeState`, `sagaRuntimeTransition`, `sagaRuntimeCorrelation`, `sagaRuntimeCommandAppliedKey`,
     - `sagaInstances` (composite PK `(saga_name, id)` + native `check('saga_instances_status_check', ...)`),
     - `sagaDefinitions` (`text('tags').array().default([])` + `index(...).using('gin', t.tags)`),
     - `sagaExecutionHistory`,
     - `netscriptCommandOutbox` (native CHECKs `netscript_command_outbox_attempt_count_check`, `command_outbox_acceptance`, `command_outbox_lease` + partial index `command_outbox_due` with `where(sql\`published_at IS NULL AND terminal_at IS NULL\`)`).
   - `plugins/sagas/database/postgres/store.ts`:
     - `createDrizzlePostgresSagaTransitionStore(db, options)`: implements `SagaTransitionStore` (`transitionCommitCapabilities: { transitionOutbox: 'same_commit', optimisticVersion: true, replay: 'same_commit' }`) + `entries()` + `transitions(instanceId)`. Executes inside `db.transaction` + public `unwrapDrizzle(db, nsSagasSpace, tx)` (or `db.withSpaces([nsSagasSpace], ...)`) using typed Drizzle queries (zero `$queryRawUnsafe`!) for atomic applied-key insert, optimistic-version state upsert/update, correlation ownership check/upsert, immutable transition append, and `netscript_command_outbox` insert.
     - `createDrizzlePostgresSagaProjection(space)`: returns `DrizzlePostgresSagaProjection`, which implements `SagaInstanceProjectionPort` (`upsert(projection)`) and provides concrete read helpers `findById(sagaName, id)` and `list(options?)` over `ns_sagas.saga_instances`.
   - **`NETSCRIPT_SAGA_STORE=database` & `NETSCRIPT_SAGA_PROJECTION=database` runtime wiring (`saga-runner.ts`, `instance-query.ts`):**
     - `plugins/sagas/src/runtime/saga-runner.ts`: explicitly branch on `backend === 'database'` and `projectionBackend === 'database'` (never falling through to Prisma!). Detect a Drizzle PG handle (`isDrizzleSagaDatabaseHandle(client)`) from `context.db.getClient()` (or fail closed with an explicit message `"Drizzle saga store backend requires a PostgreSQL database handle with the ns_sagas space."` when absent/wrong client type).
     - `plugins/sagas/services/src/instance-query.ts`: explicitly branch on `projection === 'database'` and `backend === 'database'` (never routing `'database'` into `loadPrismaStore`), instantiating `createDrizzlePostgresSagaTransitionStore` / `createDrizzlePostgresSagaProjection` when a Drizzle PG handle is provided and failing closed with a clear diagnostic when absent.
   - `plugins/sagas/src/public/mod.ts`: `.withDatabaseSpaces([{ id: 'ns_sagas', dialect: 'postgres', module: '@netscript/plugin-sagas/database/postgres', export: 'nsSagasSpace', requires: ['skipLocked'], grants: [{ role: 'tenant_runtime', table: 'netscript_command_outbox', privileges: ['INSERT'] }] }])`.

2. **`ns_workers` (`@netscript/plugin-workers/database/postgres`):**
   - `plugins/workers/database/postgres/schema.ts`: `pgSchema('ns_workers')` with `jobDefinitions` (`text('tags').array()` + GIN index), `taskDefinitions` (`text('tags').array()` + GIN index), `wrapperTypes`, `jobExecutionHistory`, and `workerIdempotency` (backing `WorkerIdempotencyPort` claim/applied/quarantine/pending-completion/settled-receipt state).
   - `plugins/workers/database/postgres/store.ts`: `createDrizzlePostgresJobStorage(space)` (`JobStoragePort`), `createDrizzlePostgresWorkerIdempotency(space)` (`WorkerIdempotencyPort`), and `createRealtimeWorkerEnqueueHandler({ idempotency, jobId, enqueue })` (W4 `(event.pk, lsn)` idempotent enqueue bridge).
   - `plugins/workers/src/public/mod.ts`: `.withDatabaseSpaces([{ id: 'ns_workers', dialect: 'postgres', module: '@netscript/plugin-workers/database/postgres', export: 'nsWorkersSpace', requires: ['skipLocked'] }])`.

3. **`ns_triggers` (`@netscript/plugin-triggers/database/postgres`):**
   - `plugins/triggers/database/postgres/schema.ts`: `pgSchema('ns_triggers')` with `triggerEvents`, `triggerDefinitions` (`text('tags').array()` + GIN index), `triggerIdempotency`, and `triggerDlq`.
   - `plugins/triggers/database/postgres/store.ts`: `createDrizzlePostgresTriggerEventStore(space)` (`TriggerEventStorePort`), `createDrizzlePostgresTriggerIdempotency(space)` (`TriggerIdempotencyPort`), `createDrizzlePostgresTriggerDlq(space)` (`TriggerDlqPort`), and `createRealtimeTriggerHandler({ idempotency, eventStore, triggerId, dispatch })` (W4 `(event.pk, lsn)` idempotent dispatch bridge).
   - `plugins/triggers/src/public/mod.ts`: `.withDatabaseSpaces([{ id: 'ns_triggers', dialect: 'postgres', module: '@netscript/plugin-triggers/database/postgres', export: 'nsTriggersSpace' }])`.

### D6. `#3057` Concurrent SQL Spans Proof & Live PG 18 CI Job
- Add `packages/database-drizzle-postgres/tests/attribution_live_test.ts`:
  - Runs against live PG 18 (`DRIZZLE_POSTGRES_URL` or `COMMAND_POSTGRES_SOCKET`; `ignore` only when neither env var is set in offline unit-only shards; always active in CI `drizzle-postgres-18` job).
  - Configures `instrument({ target, database, operations: [...], tracer, meter })` and passes `telemetry` + `defaultOperation: 'query'` on `postgresTarget(...)` (plus explicit per-call `operationName` checks) so `guarded-connection.ts` invokes `client.runInstrumented(...)` on every statement.
  - Spawns an in-process HTTP server handling `50` simultaneous requests (synchronized via barrier so all 50 contend on a `max: 4` pool) for both `verbose` (multiple per-query operations + structured log sink) and `compact` (single default operation) tracing configurations across 3 query paths: standalone `space.execute`, `db.transaction`, and `db.withSpaces`.
  - Records driver-level active span/trace correlation AND inspects `InMemorySpanExporter.getFinishedSpans()`.
  - Asserts: `50` distinct request trace IDs, `50/50` traces contain strictly their own single `SpanKind.CLIENT` SQL span (`own.length === 1`), zero SQL spans fall outside request traces, and zero spans contain raw SQL text or parameter sentinels.
- Add `drizzle-postgres-18` job to `.github/workflows/command-postgres.yml` (`services: postgres: image: postgres:18-alpine`, expanded `paths` covering `packages/database-drizzle/**`, `packages/database-drizzle-postgres/**`, `packages/service/**`, `packages/plugin/**`, `packages/telemetry/**`, `packages/auth-better-auth/**`, `plugins/{auth,sagas,workers,triggers}/**`) executing BOTH:
  1. `deno test --allow-all --unstable-kv packages/database-drizzle-postgres/tests/attribution_live_test.ts` (`#3057`), and
  2. `deno test --allow-all --unstable-kv packages/service/tests/drizzle-postgres-plugins_test.ts` (W5 acceptance gate).

---

## 2. Gate Set Selected (Archetype Gate Matrix + Scope Overlays)

| Gate | Archetype 2 (`auth-better-auth`, `database-drizzle-postgres`) | Archetype 3 (`plugin-{sagas,workers,triggers}-core`, `service`, `telemetry`) | Archetype 4 (`plugin`) | Archetype 5 (`plugins/{auth,sagas,workers,triggers}`) | Verification Command / Evidence |
| --- | --- | --- | --- | --- | --- |
| **F-1..F-4, F-8..F-12, F-14..F-18** | required | required | required | required | `deno task arch:check` (`.llm/tools/fitness/check-doctrine.ts --all-roots`) |
| **F-5, F-6, F-7** | required | required | required | required | `deno task doc:lint --root <pkg>`, `deno task publish:dry-run`, `deno task docs:exports-drift` |
| **F-13 (Saga & runtime invariants)** | `n/a` | **required** | `n/a` | **subtype** | Atomic `SagaTransitionStore` commit/version/replay/rollback/CHECK tests + `NETSCRIPT_SAGA_STORE=database` fail-closed tests + worker/trigger idempotency replay & quarantine tests + `StartedService.stop()` & `async-context-isolation` checks |
| **F-19 (Scoped source gate runners)** | required | required | required | required | `.llm/tools/run-deno-{check,lint,fmt,test}.ts --root <pkg> --ext ts,tsx` |
| **F-21 (Public copy check)** | required | required | required | required | `deno task docs:copy <touched READMEs & reference docs>` |
| **Consumer import validation** | required | required | required | required | Staged publishable exports + cold external consumer `deno check` & `deno test` inside `packages/service/tests/drizzle-postgres-plugins_test.ts` |
| **Runtime / Live PG 18 validation** | required | required | optional | required | Live PG 18.7 (`drizzle-postgres-plugins_test.ts` + `attribution_live_test.ts`) + `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` |

---

## 3. JSR Readiness Rubric (`jsr-audit`) — Planned Public Surfaces

Every new/modified barrel obeys Doctrine 02 (`<= 20` named exports on new barrels, zero `export default`, `isolatedDeclarations: true`, zero slow types, `totalMissingJSDoc: 0`, `totalPrivateTypeRef: 0`):

| Package & Subpath | New / Changed Exports | Count | `publish.include` / Manifest Notes |
| --- | --- | :---: | --- |
| `@netscript/plugin` (`.`, `./config`, `./adapter`) | `DatabaseSpaceDialect`, `DatabaseSpaceCondition`, `DatabaseSpaceModuleRef`, `DatabaseSpaceRequirement`, `SpaceRoleGrant`, `DatabaseSpaceContribution`, `ExpectedDatabaseSpace`, `evaluateDatabaseSpaceCondition`, `InstallSpec.databaseSpaceId` | additive on existing barrels | `src/**/*.ts` already included; re-exported on `@netscript/plugin-workers` and `@netscript/plugin-streams` for `doc:lint` |
| `@netscript/service` (`.`) | `DbExecutionContextResolver`, `ServiceHealthDatabase`, `DefineServiceOptions.dbExecutionContext`, `ServiceBuilder.withDbExecutionContext`, broadened `ServiceDatabaseResource`, `HealthCheckAdapterOptions`, & `healthChecks.database` | additive on existing barrel | `src/**/*.ts` already included; `@netscript/database` already in `deno.json` |
| `@netscript/telemetry` (`./orpc`) | Zero new public exports (internal `_db-error.ts` helper) | +0 | Keeps `error-plugin.ts < 500` LOC; zero dependency cycle |
| `@netscript/auth-better-auth` (`.`) | `betterAuthProvider`, `toBetterAuthDrizzleConfig`, `BetterAuthDrizzleConfig`, `BetterAuthSupportedProvider`, `NetscriptBetterAuthDrizzleOptions` (+ Drizzle overload on existing `createNetscriptBetterAuth` / `NetscriptBetterAuthOptions`) | **20 own symbols** (15 existing + 5 new, `<= 20`) | Add `jsr:@netscript/database@0.0.12`, `jsr:@netscript/database-drizzle@0.0.12`, `jsr:@netscript/database-drizzle-postgres@0.0.12`, `"drizzle-orm": "catalog:"` to `deno.json`; keep `better-auth` declared cleanly |
| `@netscript/plugin-sagas-core` (`./stores/backends`) | Union expansion `'database'` on `DurableSagaStoreBackend` & `SagaProjectionBackend` | +0 | `src/**/*.ts` already included |
| `@netscript/plugin-auth/database/postgres` | `nsAuthSpace`, `nsAuthSchema`, `nsAuthMigrations`, `nsAuthSpaceEmission`, `AuthUserSchema`, `AuthSessionSchema`, `AuthAccountSchema`, `AuthVerificationSchema` + 8 DTO/Row types | **16** (`<= 20`) | Add `"database/**/*.ts"` to `publish.include`, `"./database/postgres"` export, `database*` + `drizzle-orm` + `zod` imports, update `check` & `doc-lint` tasks |
| `@netscript/plugin-sagas/database/postgres` | `nsSagasSpace`, `nsSagasSchema`, `nsSagasMigrations`, `nsSagasSpaceEmission`, `createDrizzlePostgresSagaTransitionStore`, `createDrizzlePostgresSagaProjection`, `DrizzlePostgresSagaTransitionStore`, `DrizzlePostgresSagaTransitionStoreOptions`, `DrizzlePostgresSagaProjection`, `SagaInstanceRow`, `NetScriptCommandOutboxRow` + schemas/types | **<= 18** (`<= 20`) | Same `publish.include`, imports, and `check` task |
| `@netscript/plugin-workers/database/postgres` | `nsWorkersSpace`, `nsWorkersSchema`, `nsWorkersMigrations`, `nsWorkersSpaceEmission`, `createDrizzlePostgresJobStorage`, `createDrizzlePostgresWorkerIdempotency`, `createRealtimeWorkerEnqueueHandler`, `RealtimeWorkerEnqueueOptions`, `RealtimeWorkerEnqueueHandler`, `JobDefinitionRow`, `TaskDefinitionRow`, `JobExecutionHistoryRow` + types | **<= 16** (`<= 20`) | Same `publish.include`, imports, and `check` task; `workers/tests/public/type-refs_test.ts` updated & runs `deno doc --lint` |
| `@netscript/plugin-triggers/database/postgres` | `nsTriggersSpace`, `nsTriggersSchema`, `nsTriggersMigrations`, `nsTriggersSpaceEmission`, `createDrizzlePostgresTriggerEventStore`, `createDrizzlePostgresTriggerIdempotency`, `createDrizzlePostgresTriggerDlq`, `createRealtimeTriggerHandler`, `RealtimeTriggerHandlerOptions`, `RealtimeTriggerHandler`, `TriggerEventRow`, `TriggerDefinitionRow`, `TriggerDlqRow` + types | **<= 16** (`<= 20`) | Same `publish.include`, imports, and `check` task |

- **Catalog & Lockfile Discipline:** No new npm packages are added (`drizzle-orm`, `better-auth`, `@better-auth/drizzle-adapter`, `zod` are already pinned in root `deno.json` catalog and `deno.lock`). `deno task publish:dry-run` (which materializes `catalog:` imports) will be verified on every touched package.

---

## 4. Open-Decision Sweep

| Decision | Disposition | Rationale |
| --- | --- | --- |
| Retain transitional Prisma overloads/paths (`{ prisma, provider }` in `auth-better-auth`, `'prisma'` in `saga-store-backend`, `databaseSchemas`/`migrations`/`prismaContract` in `plugin`) | **Resolved now (W5)** | Keeping `next` 100% green at every PR is mandatory; existing starters and `command-postgres` Prisma suites stay green until W9 removes Prisma completely. Recorded explicitly in `drift.md`. |
| Better Auth `drizzleAdapter` execution seam | **Resolved now (W5)** | Must use a genuine `drizzle-orm/postgres` instance over a space-bridged client so `@better-auth/drizzle-adapter@1.7.28`'s synchronous `db.select(...).limit(1)` subquery in `consumeOne`/`incrementOne` and `{ rowCount }` in `updateMany`/`deleteMany` work natively; proven against live PG 18. |
| Modeling `jsonb` columns in W2 `emitSpace` | **Resolved now (W5)** | Drizzle `schema.ts` uses native `jsonb` columns; `emitSpace` `entities` models structured wire DTOs with W2's closed `WireField` kinds (zero W2 churn, 100% `verifyEmission` fidelity). |
| Nested `createRouterClient` & async-iterator `dbExecutionContext` behavior | **Resolved now (W5)** | Identical nested context reuses active binding; mismatched nested context fails closed (`db.tx.context_mismatch`); detached async-iterator pulls see `undefined` (zero stale identity). |
| Cross-dialect Better Auth provider for MSSQL / MySQL / SQLite / Turso | **Safe to defer (W7)** | `betterAuthProvider(dialect: DbDialect)` maps PG/MySQL/SQLite/Turso now and fails closed on `'mssql'` and `'pglite'` with `DbError('db.capability.unsupported')`; W7 qualifies multi-engine dialects. |
| `netscript db *` CLI verbs, `plugin db emit` CLI wiring, Aspire 17 `DatabaseEntry` & 3-principal `ConnectionStrings` | **Safe to defer (W6)** | Per RFC 0019 W6 roadmap. W5 tests the plugin spaces directly via programmatic `defineDatabase` + staged publishable exports. |
| Removing legacy `.prisma` / `*.migration.sql` files & Prisma backends | **Safe to defer (W9)** | Per RFC 0019 W9 decommissioning wave. |

---

## 5. Enumerated Commit Slices (4 Slices, `< 30`)

### Slice 1 — `@netscript/plugin` `DatabaseSpaceContribution`, `@netscript/service` Vertical Slice, `@netscript/telemetry` `DbError` Mapping
- **Files:**
  - `packages/plugin/src/domain/constants.ts`, `packages/plugin/src/config/domain/{db-schema-contribution,plugin-contributions,contribution-identity}.ts`, `packages/plugin/src/config/validators/{manifest-schema,contribution-axis-validator}.ts`, `packages/plugin/src/config/application/contribution-merger.ts`, `packages/plugin/src/config/builders/plugin-builder.ts`, `packages/plugin/src/config/mod.ts`, `packages/plugin/src/diagnostics/verify-plugin.ts`, `packages/plugin/src/adapter/contract.ts`, `packages/plugin/src/service/presentation/create-plugin-service.ts`, `packages/plugin/mod.ts`, `plugins/workers/mod.ts`, `plugins/streams/src/public/mod.ts`, `plugins/streams/mod.ts`
  - `packages/service/src/types.ts`, `packages/service/src/primitives/health.ts`, `packages/service/src/diagnostics/database-connectivity.ts`, `packages/service/src/builder/{service-resources,service-builder,service-builder-impl,service-pipeline-wiring}.ts`, `packages/service/src/middleware/{procedure-db-context,procedure-pipeline,procedure-pipeline-helpers}.ts`, `packages/service/src/presets/define-service.ts`, `packages/service/mod.ts`
  - `packages/telemetry/src/orpc/{_db-error,error-plugin}.ts`
  - Unit tests: `packages/plugin/tests/{database-space-contribution_test.ts,config/plugin-composition_test.ts,domain/core-types_test.ts}`, `packages/service/tests/{health,service-resources,db-execution-context}_test.ts`, `packages/telemetry/tests/orpc/plugin_test.ts`
- **Proves:** Manifest/merger/verifier `DatabaseSpaceContribution` + `when` condition evaluation; `DbHealthPort.checkHealth()` returning `{ healthy, message?, latency? }` + `DbConnectionPort.close()`/`asyncDispose` lifecycle; `dbExecutionContext` bound once across HTTP OpenAPI, HTTP RPC, and `createRouterClient` (with nested-reuse, mismatch fail-closed, and detached async-iterator isolation); all 15 exact `DbErrorCode` values mapped to exact RFC 0019 HTTP/oRPC codes with zero leak and stripped `cause`.
- **Gate:** `deno test --allow-all --unstable-kv packages/plugin/tests/ packages/service/tests/ packages/telemetry/tests/orpc/plugin_test.ts` + `doc:lint` on `plugin`, `service`, `telemetry`, `plugin-workers`, `plugin-streams`.

### Slice 2 — `@netscript/auth-better-auth` Drizzle Adapter & Conditional `ns_auth` PG 18 Space
- **Files:**
  - `packages/auth-better-auth/{deno.json,mod.ts,src/better-auth.ts,src/drizzle-bridge.ts,tests/better-auth-drizzle_test.ts}`
  - `plugins/auth/{deno.json,verify-plugin.ts,src/public/mod.ts,src/adapter/plugin.ts,services/src/backend-registry.ts}`
  - `plugins/auth/database/postgres/{schema,dto,migrations.generated,space.generated,mod}.ts`
  - `plugins/auth/tests/database-postgres_test.ts`
- **Proves:** `betterAuthProvider(dialect: DbDialect)` (including `'pglite'` & `'mssql'` fail-closed), `toBetterAuthDrizzleConfig` real Drizzle subquery & `rowCount` bridge, `createNetscriptBetterAuth({ space })` alongside transitional Prisma overload (20 own root exports `<= 20`), deterministic `verifyEmission` on `ns_auth`, conditional `when: { configKey: 'NETSCRIPT_AUTH_BACKEND', equals: 'better-auth' }`, and `InstallSpec.databaseSpaceId = 'ns_auth'`.
- **Gate:** `deno test --allow-all --unstable-kv packages/auth-better-auth/tests/ plugins/auth/tests/` + `doc:lint` on `auth-better-auth` & `plugins/auth`.

### Slice 3 — PG 18 Spaces & Stores for `ns_sagas`, `ns_workers`, `ns_triggers` + W4 Realtime Handlers
- **Files:**
  - `packages/plugin-sagas-core/src/stores/{saga-store-backend.ts,saga-projection-backend_test.ts,saga-store-backend_test.ts}`
  - `plugins/sagas/{deno.json,verify-plugin.ts,src/public/mod.ts,src/runtime/saga-runner.ts,services/src/instance-query.ts,services/src/instance-query_test.ts,database/postgres/{schema,dto,migrations.generated,space.generated,store,mod}.ts,tests/database-postgres_test.ts}`
  - `plugins/workers/{deno.json,src/public/mod.ts,database/postgres/{schema,dto,migrations.generated,space.generated,store,mod}.ts,tests/public/type-refs_test.ts,tests/database-postgres_test.ts}`
  - `plugins/triggers/{deno.json,verify-plugin.ts,src/public/mod.ts,database/postgres/{schema,dto,migrations.generated,space.generated,store,mod}.ts,tests/public/manifest_test.ts,tests/database-postgres_test.ts}`
- **Proves:** All 3 spaces emitted via `emitSpace` and verified via `verifyEmission`, `ns_sagas` native CHECKs & partial index replacing `.migration.sql` sidecars on Drizzle path, `NETSCRIPT_SAGA_STORE=database` / `NETSCRIPT_SAGA_PROJECTION=database` resolution in `saga-runner.ts` and `instance-query.ts` (never falling through to Prisma), atomic `SagaTransitionStore` + `DrizzlePostgresSagaProjection`, `JobStoragePort` + `WorkerIdempotencyPort` + W4 `(pk, lsn)` worker handler, `TriggerEventStorePort` + `TriggerIdempotencyPort` + `TriggerDlqPort` + W4 `(pk, lsn)` trigger handler, and manifest/export/doc-lint tests.
- **Gate:** `deno test --allow-all --unstable-kv packages/plugin-{sagas,workers,triggers}-core/tests/ plugins/{sagas,workers,triggers}/tests/` + `doc:lint` on all 6 roots.

### Slice 4 — Live PG 18 Vertical Slice, `#3057` Concurrent SQL Spans Proof, CI Job, Docs/Carriers & Full Gate Pass
- **Files:**
  - `packages/service/tests/drizzle-postgres-plugins_test.ts` (W5 acceptance gate: staged publishable plugin exports + cold external consumer typecheck/import + live PG 18 execution across all 4 plugins, auth-disabled check, Better Auth lifecycle, atomic saga/outbox, worker/trigger replay dedup, `defineService`/`createService` `dbExecutionContext` + RLS + `/health` + `stop()` + `ErrorHandlingPlugin`)
  - `packages/database-drizzle-postgres/tests/attribution_live_test.ts` (`#3057`: 50 concurrent HTTP requests on live PG 18, `max: 4` pool, `verbose` + `compact`, standalone `execute` + `transaction` + `withSpaces`, with registered `operations` + `defaultOperation`)
  - `.github/workflows/command-postgres.yml` (add `drizzle-postgres-18` job running `#3057` + W5 acceptance gate on `postgres:18-alpine`)
  - Reference docs & carriers: touched `README.md` / `docs/site/reference/{plugin,service,telemetry,auth-better-auth,plugin-sagas-core,auth,sagas,workers,triggers}/index.md`, `.llm/tools/docs/check-exports-drift.ts`, `gen:mcp-export-corpus`, `publish-assets`, `agent-docs-prose`, `deno.lock` (only if workspace imports update)
- **Proves:** End-to-end W5 acceptance gate (`#2795`), `#3057` 50-request concurrent SQL span attribution in CI, zero drift across docs/exports/MCP corpus/Doctrine/JSR dry-run, and green `scaffold.runtime --cleanup`.
- **Gate:**
  - Live PG 18.7 (`DOCKER_HOST=tcp://netscript-dind:2375`): `deno test --allow-all --unstable-kv packages/database-drizzle-postgres/tests/attribution_live_test.ts packages/service/tests/drizzle-postgres-plugins_test.ts`
  - `deno task arch:check`, `deno task docs:exports-drift`, `deno task check:mcp-export-corpus`, `deno task check:publish-assets`, `deno task docs:copy <touched>`, `deno task publish:dry-run`, `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`.

---

## 6. Risk Register

| Risk | Severity | Mitigation |
| --- | :---: | --- |
| `@better-auth/drizzle-adapter@1.7.28` synchronous subquery builder (`consumeOne`/`incrementOne`) breaks if given a proxy instead of a real Drizzle DB | High | Use a genuine `drizzle({ client: spaceBridgedClient, schema, paramsInErrors: false })` dispatching raw queries through `space.execute(...)`; prove with live PG 18 Better Auth signup, session, and revocation tests. |
| `deno doc --lint` `private-type-ref` failures across re-exporting plugins (`plugin-workers`, `plugin-streams`) or unannotated `emitSpace` outputs | High | Re-export all new `DatabaseSpaceContribution*` types on `plugin`, `plugin/config`, `plugin-workers`, and `plugin-streams`; document and explicitly type all re-exports in each plugin's `database/postgres/mod.ts` while keeping generated files byte-identical to `emitSpace`. |
| `error-plugin.ts` (484 LOC) breaches Doctrine F-1 500 LOC cap or leaks `cause` on 4xx `DbError` | High | Isolate structural `DbError` mapping in sibling `_db-error.ts` with zero `@netscript/database` import; supply explicit client-safe messages, `{ code, retryable }` data, and stripped `cause` for all 15 codes. |
| `withDbExecutionContext` throws on nested in-process `createRouterClient` or leaks across detached async iterators | High | Reuse active binding when identical, fail closed on mismatch, and enforce clean async root detachment for async iterators; prove all cases in `db-execution-context_test.ts`. |
| `NETSCRIPT_SAGA_STORE=database` silently falls through to Prisma in `saga-runner.ts` or `instance-query.ts` | High | Explicitly branch on `'database'` in both `saga-runner.ts` and `instance-query.ts`, fail closed if Drizzle PG handle is absent, and test both positive and fail-closed paths. |
| `packages/plugin/src/config/domain/` (18 children) breaches F-16 by adding new files | Medium | Place all `DatabaseSpaceContribution*` types inside existing `db-schema-contribution.ts` (zero new immediate children). |
| Breaking existing Prisma-based starters / `command-postgres` / `saga-canonical-backend_test.ts` before W9 | High | Retain transitional `{ prisma, provider }` Better Auth overload, `'prisma'` saga backend option, and legacy `databaseSchemas`/`migrations`/`prismaContract` until W9 removes Prisma; track explicitly in `drift.md`. |
| Concurrent HTTP requests under pool contention (`max: 4`) dropping or mixing OTel trace context in `#3057` | High | Configure `operations` + `defaultOperation` on `postgresTarget` and prove 50 concurrent HTTP requests across `execute`, `transaction`, and `withSpaces` in both `verbose` and `compact` modes against live PG 18 locally and in CI. |

---

## 7. Explicit Deferred Scope

- **W6 (`#2796`):** Unified `netscript db` CLI verbs, `plugin db emit`, `AutoSeed`, Aspire 17 `DatabaseEntry` & 3-principal `ConnectionStrings`, 4 `AutoMigrate` policies, `scaffold.runtime` PG 18 migration.
- **W7 (`#2797`):** MySQL, MSSQL (`node-mssql`), Turso, SQLite, gated PGlite adapters and cross-dialect plugin spaces (`/database/{mysql,mssql,sqlite}`) + MSSQL Better Auth qualification.
- **W8 (`#2798`):** Single-policy governed `@netscript/mcp` DB tools & `analyze_db_bottlenecks` upgrade.
- **W9 (`#2799`):** Complete Prisma decommissioning (removing transitional `{ prisma, provider }` in `auth-better-auth`, `'prisma'` in `saga-store-backend`, `databaseSchemas`/`migrations`/`prismaContract` in `plugin`, and `.prisma`/`.migration.sql` files).
- **W10 (`#2800`) & `#3075`:** Full docs rewrite, consumer skills, guarded runtime release gate, and `finance` starter.
