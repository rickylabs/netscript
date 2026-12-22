# RFC 0019 W5 Plan — PostgreSQL 18 Plugin Spaces, `@netscript/service` Vertical Slice & `#3057` Concurrent SQL Spans

- **Issues:** `#2795` (RFC 0019 W5), `#3057` (Concurrent SQL spans on Drizzle PG 18) — Part of `#2789` (Milestone `37`)
- **Branch:** `feat/drizzle-w5-plugins` (from `origin/next` at `c254f600a2a2725c39d3a888d7de12107ab2e6b4`)
- **Archetypes Touched:**
  - **Archetype 3 (Runtime Behavior):** `packages/plugin-sagas-core`, `packages/plugin-workers-core`, `packages/plugin-triggers-core`, `packages/service`, `packages/telemetry`
  - **Archetype 2 (Integration):** `packages/auth-better-auth`, `packages/database-drizzle-postgres`
  - **Archetype 4 (DSL / Builder):** `packages/plugin`
  - **Archetype 5 (Plugin):** `plugins/auth`, `plugins/sagas`, `plugins/workers`, `plugins/triggers`

---

## 1. Locked Architectural Decisions

### D1. `@netscript/plugin` — `DatabaseSpaceContribution` & `InstallSpec.databaseSpaceId`
1. **Types in existing file (F-16 safe):** Add `DatabaseSpaceDialect`, `DatabaseSpaceCondition`, `DatabaseSpaceModuleRef`, `DatabaseSpaceRequirement`, `SpaceRoleGrant`, and `DatabaseSpaceContribution` to `packages/plugin/src/config/domain/db-schema-contribution.ts` (zero new immediate children in `packages/plugin/src/config/domain/`):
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
   - Add `'database-space'` to `CONTRIBUTION_AXES` (`packages/plugin/src/domain/constants.ts`).
   - Add `readonly databaseSpaces?: readonly DatabaseSpaceContribution[];` to `PluginContributions` (`packages/plugin/src/config/domain/plugin-contributions.ts`).
   - Register `databaseSpaces: rule('root', keyedEntries('id'))` in `CONTRIBUTION_IDENTITY_RULES` (`contribution-identity.ts`), with `databaseSpaces` included in `CONTRIBUTION_AXIS_SPECS` (`contribution-axes.ts`), `manifest-schema.ts`, and `contribution-merger.ts`.
   - Add `.withDatabaseSpaces(input: ContributionInput<readonly DatabaseSpaceContribution[]>): this` to `PluginBuilder` (`plugin-builder.ts` + implementation).
   - Add `ExpectedDatabaseSpace` and `databaseSpaces?: readonly ExpectedDatabaseSpace[]` to `PluginExpectations` / `VerifiableContributions` in `verify-plugin.ts`, plus pure helper `evaluateDatabaseSpaceCondition(contribution, config): boolean` for conditional inclusion (used by W5 vertical slice and W6 CLI/registry).
   - Add `readonly databaseSpaceId?: string;` to `InstallSpec` (`packages/plugin/src/adapter/contract.ts`), retaining `prismaContract` until W9.
   - Re-export all new `DatabaseSpaceContribution*` types from `@netscript/plugin`, `@netscript/plugin/config`, `@netscript/plugin-workers`, and `@netscript/plugin-streams` to keep `deno doc --lint` `totalPrivateTypeRef: 0`.
   - Legacy `databaseSchemas` / `migrations` stay intact until W9 removes Prisma cleanly (recorded in `drift.md`).

### D2. `@netscript/service` — `DbHealthPort`, `close()`/`asyncDispose`, & `dbExecutionContext`
1. **Database Resource Disposal (`service-resources.ts`, `started-service.ts`):**
   - Extend `ServiceDatabaseResource` to accept `{ readonly close: () => Promise<void> } | { readonly [Symbol.asyncDispose]: () => Promise<void> } | { readonly $disconnect: () => Promise<void> }`.
   - `disconnectServiceDatabases()` invokes `close()`, else `[Symbol.asyncDispose]()`, else `$disconnect()` in priority order, preserving error-aggregation behavior on `StartedService.stop()` and keeping `RunningService.stop()` process-owned cleanup untouched.
2. **Health & Readiness Probing (`health.ts`, `database-connectivity.ts`, `define-service.ts`, `service-builder-impl.ts`, `create-plugin-service.ts`):**
   - Accept `DbHealthPort | Database` (`type ServiceHealthDatabase = DbHealthPort | Database`, `isDbHealthPort(db)` checks `typeof db.checkHealth === 'function'`).
   - `healthChecks.database(db, options?)`: when `isDbHealthPort(db)`, calls `db.checkHealth({ timeoutMs: options?.timeoutMs, signal: options?.signal })` and returns `{ status: 'healthy', durationMs }` or `{ status: 'unhealthy', error: report.code, durationMs }` (strictly sanitized bounded code, never raw driver messages/URIs). Legacy `$queryRaw` path stays intact until W9.
   - `database-connectivity.ts`: when given a `DbHealthPort`, probes via `db.checkHealth()` directly without defaulting to legacy MySQL `localhost:3306` probing.
   - `ServiceBuilder.withDatabase(db)`: accepts `ServiceDatabaseResource | (ServiceDatabaseResource & DbHealthPort)`. If `healthCheckDb` is not separately supplied and `isDbHealthPort(db)` is true, auto-registers `healthChecks.database(db)` for `/health` and `/health/ready` (leaving existing Prisma-only `withDatabase` tests unchanged). `defineService({ db })` auto-registers both `DbHealthPort` and legacy `Database`.
3. **Trusted `DbExecutionContext` Binding (`procedure-db-context.ts`, `procedure-pipeline.ts`, `service-builder.ts`, `define-service.ts`):**
   - Export `DbExecutionContextResolver`:
     ```ts
     export type DbExecutionContextResolver = (
       principal: Principal,
       meta: Readonly<{ requestId: string; routePath: readonly string[] }>,
     ) => DbExecutionContext | undefined | Promise<DbExecutionContext | undefined>;
     ```
   - Add `readonly dbExecutionContext?: DbExecutionContextResolver;` to `DefineServiceOptions` and `.withDbExecutionContext(resolver: DbExecutionContextResolver): this` to `ServiceBuilder`.
   - Wire inside `packages/service/src/middleware/procedure-pipeline.ts` via a dedicated small module `packages/service/src/middleware/procedure-db-context.ts`: immediately after `enforceProcedureAuth` resolves `verifiedPrincipal` (when present) and `requestId`, resolve `dbCtx = await resolver(verifiedPrincipal, { requestId, routePath })` and run `next(...)` inside `withDbExecutionContext(dbCtx, () => next(...))` from `@netscript/database/runtime`.
   - Because the binding executes inside `createProcedurePipelineMiddleware`, HTTP OpenAPI, HTTP RPC, RFC 0011 fetch-links, and RFC 0012 in-process `createRouterClient` ALL bind the identical verified `DbExecutionContext`, and `async-context-isolation.ts` (`@netscript/database.execution` probe) guarantees zero leakage across requests or detached async iterators.

### D3. `@netscript/telemetry` — Sanitized `DbError` Mapping in `ErrorHandlingPlugin`
- Keep `packages/telemetry/src/orpc/error-plugin.ts` `< 500` LOC (currently 484 LOC) and avoid introducing any `@netscript/telemetry -> @netscript/database` dependency cycle by placing the structural mapper in sibling module `packages/telemetry/src/orpc/_db-error.ts`.
- Recognize `DbError` structurally (`error instanceof Error && error.name === 'DbError'` and `code` in the closed 15-code `DbErrorCode` set) and map to exact RFC 0019 oRPC codes / HTTP statuses with strictly generic, leak-free client messages:
  | `DbErrorCode` | oRPC Code | HTTP | Retryable |
  | --- | --- | :---: | :---: |
  | `db.not_found` | `NOT_FOUND` | 404 | `false` |
  | `db.conflict.unique`, `db.conflict.foreign_key`, `db.conflict.serialization` | `CONFLICT` | 409 | per error |
  | `db.constraint.check`, `db.constraint.not_null`, `db.capability.unsupported` | `BAD_REQUEST` | 400 | `false` |
  | `db.rls.denied`, `db.policy.denied` | `FORBIDDEN` | 403 | `false` |
  | `db.connection.unavailable`, `db.pool.exhausted` | `SERVICE_UNAVAILABLE` | 503 | `true` |
  | `db.connection.timeout` | `GATEWAY_TIMEOUT` | 504 | `true` |
  | `db.tx.unknown_commit_outcome`, `db.tx.context_mismatch`, `db.migration.failed` | `INTERNAL_SERVER_ERROR` | 500 | `false` |
- Client response body never includes `cause`, raw SQL, `DETAIL:`, constraint values, or connection URIs; response `data` exposes only `{ code: dbError.code, retryable: dbError.retryable }`.

### D4. `@netscript/auth-better-auth` — Drizzle Adapter & Conditional `ns_auth`
1. **Exports added to `@netscript/auth-better-auth`:**
   - `betterAuthProvider(dialect: DatabaseDialect): 'pg' | 'mysql' | 'sqlite'` — maps `'postgres' -> 'pg'`, `'mysql' -> 'mysql'`, `'sqlite' | 'turso' -> 'sqlite'`; throws `DbError('db.capability.unsupported')` for `'mssql'` (deferred to W7).
   - `toBetterAuthDrizzleConfig(space, options?)`: builds a genuine `drizzle-orm/postgres` instance backed by a space-bridged query client (`client.query(...)` executes through `space.execute(async (db) => db.$client.query(...))`), preserving:
     - synchronous Drizzle `PgSelectBase` subquery construction (required by `@better-auth/drizzle-adapter@1.7.28`'s `consumeOne`/`incrementOne`),
     - `{ rowCount }` propagation for `updateMany`/`deleteMany`,
     - `PostgresSpaceHandle` hooks, telemetry, RLS, and sanitized `DbError` mapping,
     - canonical `ns_auth` table mapping (`user -> authUsers`, `session -> authSessions`, `account -> authAccounts`, `verification -> authVerifications`) plus optional `extensionSpaces` schema merging.
   - `createNetscriptBetterAuth(options)`: accepts either canonical Drizzle options `{ space, extensionSpaces?, dialect?, ... }` OR transitional `{ prisma, provider, ... }` (retained until W9 so starters and existing tests remain green).
2. **`plugins/auth` PG 18 Space (`@netscript/plugin-auth/database/postgres`):**
   - `plugins/auth/database/postgres/schema.ts`: `pgSchema('ns_auth')` defining `authUsers` (`auth_users`), `authSessions` (`auth_sessions`, FK cascade to `auth_users`), `authAccounts` (`auth_accounts`, FK cascade + unique `(provider_id, account_id)`), and `authVerifications` (`auth_verifications`).
   - `dto.ts`, `migrations.generated.ts`, `space.generated.ts`: exact deterministic output of W2 `emitSpace(...)`, verified by `verifyEmission(...)` unit test.
   - `mod.ts`: documented public surface (`<= 20` exports, `isolatedDeclarations: true`, `doc:lint` 0 errors) exporting `nsAuthSpace`, `nsAuthSchema`, `nsAuthMigrations`, `nsAuthSpaceEmission`, `AuthUserSchema`, `AuthSessionSchema`, `AuthAccountSchema`, `AuthVerificationSchema`, and their DTO/row types.
   - `plugins/auth/src/public/mod.ts`: declares `.withDatabaseSpaces([{ id: 'ns_auth', dialect: 'postgres', module: '@netscript/plugin-auth/database/postgres', export: 'nsAuthSpace', when: { configKey: 'NETSCRIPT_AUTH_BACKEND', equals: 'better-auth' } }])`.
   - `plugins/auth/src/adapter/plugin.ts`: sets `databaseSpaceId: 'ns_auth'` in `InstallSpec` when `backend === 'better-auth'` (retaining `prismaContract` until W9).
   - `plugins/auth/services/src/backend-registry.ts`: accepts an optional Drizzle `ns_auth` space when resolving the `better-auth` backend alongside existing Prisma detection.

### D5. PG 18 Compiled Plugin Spaces & Stores (`ns_sagas`, `ns_workers`, `ns_triggers`)
Every plugin adds `"./database/postgres": "./database/postgres/mod.ts"` to `deno.json`, includes `"database/**/*.ts"` in `publish.include`, declares `jsr:@netscript/database*@0.0.12` + `"drizzle-orm": "catalog:"` in `deno.json`, emits `dto.ts` / `migrations.generated.ts` / `space.generated.ts` via W2 `emitSpace(...)` (verified via `verifyEmission(...)`), and declares `.withDatabaseSpaces([...])` on its `PluginManifest`.

1. **`ns_sagas` (`@netscript/plugin-sagas/database/postgres` + `@netscript/plugin-sagas-core`):**
   - `packages/plugin-sagas-core/src/stores/saga-store-backend.ts`: expand `DurableSagaStoreBackend` to `'kv' | 'database' | 'prisma'` and `SagaProjectionBackend` to `'kv' | 'database' | 'prisma' | 'none'` (preserving `'prisma'` until W9 deletes Prisma).
   - `plugins/sagas/database/postgres/schema.ts`: `pgSchema('ns_sagas')` with all 8 tables matching `sagas.prisma` + all 3 sidecar `.migration.sql` constraints natively in Drizzle:
     - `sagaRuntimeState` (`saga_runtime_state`), `sagaRuntimeTransition` (`saga_runtime_transition`), `sagaRuntimeCorrelation` (`saga_runtime_correlation`), `sagaRuntimeCommandAppliedKey` (`saga_runtime_command_applied_key`),
     - `sagaInstances` (`saga_instances`, composite PK `(saga_name, id)` + native `check('saga_instances_status_check', ...)`),
     - `sagaDefinitions` (`saga_definitions`, `text('tags').array().default([])` + `index(...).using('gin', t.tags)`),
     - `sagaExecutionHistory` (`saga_execution_history`),
     - `netscriptCommandOutbox` (`netscript_command_outbox`, native CHECKs `netscript_command_outbox_attempt_count_check`, `command_outbox_acceptance`, `command_outbox_lease` + partial index `command_outbox_due` with `where(sql\`published_at IS NULL AND terminal_at IS NULL\`)`).
   - `plugins/sagas/database/postgres/store.ts`:
     - `createDrizzlePostgresSagaTransitionStore(db, options)`: implements `SagaTransitionStore` (`transitionCommitCapabilities: { transitionOutbox: 'same_commit', optimisticVersion: true, replay: 'same_commit' }`) + `entries()` + `transitions(instanceId)`. Executes inside `db.withSpaces([nsSagasSpace], ...)` (or `db.transaction` + `unwrapPostgresDrizzle`) using typed Drizzle queries (zero `$queryRawUnsafe`!) for atomic applied-key marker insert, optimistic-version state upsert/update, correlation ownership check/upsert, immutable transition append, and `netscript_command_outbox` insert.
     - `createDrizzlePostgresSagaProjection(space)`: implements `SagaInstanceProjectionPort` (`upsert`, `findById`, `list`) over `ns_sagas.saga_instances`.
   - `plugins/sagas/src/public/mod.ts`: `.withDatabaseSpaces([{ id: 'ns_sagas', dialect: 'postgres', module: '@netscript/plugin-sagas/database/postgres', export: 'nsSagasSpace', requires: ['skipLocked'], grants: [{ role: 'tenant_runtime', table: 'netscript_command_outbox', privileges: ['INSERT'] }] }])`.

2. **`ns_workers` (`@netscript/plugin-workers/database/postgres` + `@netscript/plugin-workers-core`):**
   - `plugins/workers/database/postgres/schema.ts`: `pgSchema('ns_workers')` with `jobDefinitions` (`job_definitions`, `text('tags').array()` + GIN index), `taskDefinitions` (`task_definitions`, `text('tags').array()` + GIN index), `wrapperTypes` (`wrapper_types`), `jobExecutionHistory` (`job_execution_history`), and `workerIdempotency` (`worker_idempotency`: `key` PK, `state` `'claimed'|'applied'|'quarantined'`, `owner_token`, `concept`, `target_id`, `execution_id`, `message_id`, `applied_metadata` jsonb, `quarantine_record` jsonb, `expires_at`, `pending_completion`, `settled_message_id`, timestamps).
   - `plugins/workers/database/postgres/store.ts`:
     - `createDrizzlePostgresJobStorage(space)`: implements `JobStoragePort` (`saveJob`, `findJob`, `listJobs`, `saveExecution`, `findExecution`).
     - `createDrizzlePostgresWorkerIdempotency(space)`: implements `WorkerIdempotencyPort` (`claim`, `markApplied`, `release`, `quarantine`, `getQuarantined`, `inspect`, `clearPendingCompletion`) with atomic SQL `INSERT ... ON CONFLICT` claim fencing and TTL expiry handling.
     - `createRealtimeWorkerEnqueueHandler({ idempotency, jobId, enqueue })`: W4 Realtime/CDC bridge keying idempotency on `${event.pk}:${lsn}` (`source: 'caller'`) so reconnect replays never enqueue duplicate jobs.
   - `plugins/workers/src/public/mod.ts`: `.withDatabaseSpaces([{ id: 'ns_workers', dialect: 'postgres', module: '@netscript/plugin-workers/database/postgres', export: 'nsWorkersSpace', requires: ['skipLocked'] }])`.

3. **`ns_triggers` (`@netscript/plugin-triggers/database/postgres` + `@netscript/plugin-triggers-core`):**
   - `plugins/triggers/database/postgres/schema.ts`: `pgSchema('ns_triggers')` with `triggerEvents` (`trigger_events`), `triggerDefinitions` (`trigger_definitions`, `text('tags').array()` + GIN index), `triggerIdempotency` (`trigger_idempotency`: `key` PK, `state` `'claimed'|'completed'`, `expires_at`, `created_at`, `updated_at`), and `triggerDlq` (`trigger_dlq`: `id` PK, `trigger_id`, `event` jsonb, `reason`, `failed_at`, `attempts`, `replayed_at`).
   - `plugins/triggers/database/postgres/store.ts`:
     - `createDrizzlePostgresTriggerEventStore(space)`: implements `TriggerEventStorePort` (`save`, `load`, `updateStatus`, `list`).
     - `createDrizzlePostgresTriggerIdempotency(space)`: implements `TriggerIdempotencyPort` (`resolveKey`, `markCompleted`, `release`) using atomic SQL claim/expiry fencing.
     - `createDrizzlePostgresTriggerDlq(space)`: implements `TriggerDlqPort` (`enqueue`, `list`, `replay`).
     - `createRealtimeTriggerHandler({ idempotency, eventStore, triggerId, dispatch })`: W4 Realtime/CDC bridge keying idempotency on `${event.pk}:${lsn}` so reconnect replays never re-dispatch trigger actions.
   - `plugins/triggers/src/public/mod.ts`: `.withDatabaseSpaces([{ id: 'ns_triggers', dialect: 'postgres', module: '@netscript/plugin-triggers/database/postgres', export: 'nsTriggersSpace' }])`.

### D6. `#3057` Concurrent SQL Spans Proof & Live PG 18 CI Job
- Add `packages/database-drizzle-postgres/tests/attribution_live_test.ts`:
  - Runs against live PG 18 (`DRIZZLE_POSTGRES_URL` or `COMMAND_POSTGRES_SOCKET`; fails if neither is set when invoked via CI, `ignore` only when running offline unit-only shards without PG env).
  - Spawns an in-process HTTP server handling `50` simultaneous requests (synchronized via barrier so all 50 hit the `max: 4` pool concurrently) for both `verbose` and `compact` tracing options across 3 query paths: standalone `space.execute`, `db.transaction`, and `db.withSpaces`.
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
| **F-13 (Saga & runtime invariants)** | `n/a` | **required** | `n/a` | **subtype** | Atomic `SagaTransitionStore` commit/version/replay/rollback/CHECK tests + worker/trigger idempotency replay & quarantine tests + `StartedService.stop()` & `async-context-isolation` checks |
| **F-19 (Scoped source gate runners)** | required | required | required | required | `.llm/tools/run-deno-{check,lint,fmt,test}.ts --root <pkg> --ext ts,tsx` |
| **F-21 (Public copy check)** | required | required | required | required | `deno task docs:copy <touched READMEs & reference docs>` |
| **Consumer import validation** | required | required | required | required | Staged publishable exports + cold external consumer `deno check` & `deno test` inside `packages/service/tests/drizzle-postgres-plugins_test.ts` |
| **Runtime / Live PG 18 validation** | required | required | optional | required | Live PG 18.7 (`drizzle-postgres-plugins_test.ts` + `attribution_live_test.ts`) + `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` |

---

## 3. JSR Readiness Rubric (`jsr-audit`) — Planned Public Surfaces

Every new/modified barrel obeys Doctrine 02 (`<= 20` named exports on new barrels, zero `export default`, `isolatedDeclarations: true`, zero slow types, `totalMissingJSDoc: 0`, `totalPrivateTypeRef: 0`):

| Package & Subpath | New / Changed Exports | Count (New Barrels) | `publish.include` / Manifest Notes |
| --- | --- | :---: | --- |
| `@netscript/plugin` (`.`, `./config`, `./adapter`) | `DatabaseSpaceDialect`, `DatabaseSpaceCondition`, `DatabaseSpaceModuleRef`, `DatabaseSpaceRequirement`, `SpaceRoleGrant`, `DatabaseSpaceContribution`, `ExpectedDatabaseSpace`, `evaluateDatabaseSpaceCondition`, `InstallSpec.databaseSpaceId` | additive on existing barrels | `src/**/*.ts` already included; re-exported on `@netscript/plugin-workers` and `@netscript/plugin-streams` for `doc:lint` |
| `@netscript/service` (`.`) | `DbExecutionContextResolver`, `ServiceHealthDatabase`, `DefineServiceOptions.dbExecutionContext`, `ServiceBuilder.withDbExecutionContext`, broadened `ServiceDatabaseResource` & `healthChecks.database` | additive on existing barrel | `src/**/*.ts` already included; `@netscript/database` already in `deno.json` |
| `@netscript/telemetry` (`./orpc`) | Zero new public exports (internal `_db-error.ts` helper) | +0 | Keeps `error-plugin.ts < 500` LOC; zero dependency cycle |
| `@netscript/auth-better-auth` (`.`) | `betterAuthProvider`, `toBetterAuthDrizzleConfig`, `BetterAuthDrizzleOptions`, `BetterAuthDrizzleConfig`, `NetscriptBetterAuthDrizzleOptions`, `BetterAuthSupportedProvider` (+ Drizzle overload on `createNetscriptBetterAuth`) | additive (total <= 20 own symbols) | Add `jsr:@netscript/database@0.0.12`, `jsr:@netscript/database-drizzle@0.0.12`, `jsr:@netscript/database-drizzle-postgres@0.0.12`, `"drizzle-orm": "catalog:"` to `deno.json` |
| `@netscript/plugin-sagas-core` (`./stores/backends`) | Union expansion `'database'` on `DurableSagaStoreBackend` & `SagaProjectionBackend` | +0 | `src/**/*.ts` already included |
| `@netscript/plugin-auth/database/postgres` | `nsAuthSpace`, `nsAuthSchema`, `nsAuthMigrations`, `nsAuthSpaceEmission`, `AuthUserSchema`, `AuthSessionSchema`, `AuthAccountSchema`, `AuthVerificationSchema` + 8 DTO/Row types | **16** (`<= 20`) | Add `"database/**/*.ts"` to `publish.include`, `"./database/postgres"` export, `database*` + `drizzle-orm` + `zod` imports |
| `@netscript/plugin-sagas/database/postgres` | `nsSagasSpace`, `nsSagasSchema`, `nsSagasMigrations`, `nsSagasSpaceEmission`, `createDrizzlePostgresSagaTransitionStore`, `createDrizzlePostgresSagaProjection`, `DrizzlePostgresSagaTransitionStore`, `DrizzlePostgresSagaTransitionStoreOptions`, `DrizzlePostgresSagaProjection`, `SagaInstanceRow`, `NetScriptCommandOutboxRow` + schemas/types | **<= 18** (`<= 20`) | Same `publish.include` & `deno.json` imports |
| `@netscript/plugin-workers/database/postgres` | `nsWorkersSpace`, `nsWorkersSchema`, `nsWorkersMigrations`, `nsWorkersSpaceEmission`, `createDrizzlePostgresJobStorage`, `createDrizzlePostgresWorkerIdempotency`, `createRealtimeWorkerEnqueueHandler`, `RealtimeWorkerEnqueueOptions`, `RealtimeWorkerEnqueueHandler`, `JobDefinitionRow`, `TaskDefinitionRow`, `JobExecutionHistoryRow` + types | **<= 16** (`<= 20`) | Same `publish.include` & `deno.json` imports; `workers/tests/public/type-refs_test.ts` updated & runs `deno doc --lint` |
| `@netscript/plugin-triggers/database/postgres` | `nsTriggersSpace`, `nsTriggersSchema`, `nsTriggersMigrations`, `nsTriggersSpaceEmission`, `createDrizzlePostgresTriggerEventStore`, `createDrizzlePostgresTriggerIdempotency`, `createDrizzlePostgresTriggerDlq`, `createRealtimeTriggerHandler`, `RealtimeTriggerHandlerOptions`, `RealtimeTriggerHandler`, `TriggerEventRow`, `TriggerDefinitionRow`, `TriggerDlqRow` + types | **<= 16** (`<= 20`) | Same `publish.include` & `deno.json` imports |

- **Catalog & Lockfile Discipline:** No new npm packages are added (`drizzle-orm`, `better-auth`, `@better-auth/drizzle-adapter`, `zod` are already pinned in root `deno.json` catalog and `deno.lock`). `deno task publish:dry-run` (which materializes `catalog:` imports) will be verified on every touched package.

---

## 4. Open-Decision Sweep

| Decision | Disposition | Rationale |
| --- | --- | --- |
| Retain transitional Prisma overloads/paths (`{ prisma, provider }` in `auth-better-auth`, `'prisma'` in `saga-store-backend`, `databaseSchemas`/`migrations`/`prismaContract` in `plugin`) | **Resolved now (W5)** | Keeping `next` 100% green at every PR is mandatory; existing starters and `command-postgres` Prisma suites stay green until W9 removes Prisma completely. Recorded explicitly in `drift.md`. |
| Better Auth `drizzleAdapter` execution seam | **Resolved now (W5)** | Must use a real `drizzle-orm/postgres` instance over a space-bridged client (not a stub proxy) so `@better-auth/drizzle-adapter@1.7.28`'s synchronous `db.select(...).limit(1)` subquery in `consumeOne`/`incrementOne` and `{ rowCount }` in `updateMany`/`deleteMany` work natively. |
| Cross-dialect Better Auth provider for MSSQL / MySQL / SQLite / Turso | **Safe to defer (W7)** | Per RFC 0019 Open-Decision Sweep: `betterAuthProvider` maps PG/MySQL/SQLite/Turso now and fails closed on MSSQL with `DbError('db.capability.unsupported')`; W7 qualifies multi-engine dialects. |
| `netscript db *` CLI verbs, `plugin db emit` CLI wiring, Aspire 17 `DatabaseEntry` & 3-principal `ConnectionStrings` | **Safe to defer (W6)** | Per RFC 0019 W6 roadmap. W5 tests the plugin spaces directly via programmatic `defineDatabase` + staged publishable exports. |
| Removing legacy `.prisma` / `*.migration.sql` files & Prisma backends | **Safe to defer (W9)** | Per RFC 0019 W9 decommissioning wave. |

---

## 5. Enumerated Commit Slices (4 Slices, `< 30`)

### Slice 1 — `@netscript/plugin` `DatabaseSpaceContribution`, `@netscript/service` Vertical Slice, `@netscript/telemetry` `DbError` Mapping
- **Files:**
  - `packages/plugin/src/domain/constants.ts`, `packages/plugin/src/config/domain/{db-schema-contribution,plugin-contributions,contribution-identity,contribution-axes}.ts`, `packages/plugin/src/config/validators/{manifest-schema,contribution-axis-validator}.ts`, `packages/plugin/src/config/application/contribution-merger.ts`, `packages/plugin/src/config/builders/plugin-builder.ts`, `packages/plugin/src/config/mod.ts`, `packages/plugin/src/diagnostics/verify-plugin.ts`, `packages/plugin/src/adapter/contract.ts`, `packages/plugin/src/service/presentation/create-plugin-service.ts`, `packages/plugin/mod.ts`, `plugins/workers/mod.ts`, `plugins/streams/src/public/mod.ts`, `plugins/streams/mod.ts`
  - `packages/service/src/types.ts`, `packages/service/src/primitives/health.ts`, `packages/service/src/diagnostics/database-connectivity.ts`, `packages/service/src/builder/{service-resources,service-builder,service-builder-impl,service-pipeline-wiring}.ts`, `packages/service/src/middleware/{procedure-db-context,procedure-pipeline,procedure-pipeline-helpers}.ts`, `packages/service/src/presets/define-service.ts`, `packages/service/mod.ts`
  - `packages/telemetry/src/orpc/{_db-error,error-plugin}.ts`
  - Unit tests: `packages/plugin/tests/database-space-contribution_test.ts`, `packages/service/tests/{health,service-resources,db-execution-context}_test.ts`, `packages/telemetry/tests/orpc/plugin_test.ts`
- **Proves:** Manifest/merger/verifier `DatabaseSpaceContribution` + `when` condition evaluation; `DbHealthPort.checkHealth()` + `DbConnectionPort.close()`/`asyncDispose` lifecycle; `dbExecutionContext` bound once across HTTP OpenAPI, HTTP RPC, and `createRouterClient`; all 15 `DbError` codes sanitized to exact HTTP/oRPC codes with zero leak.
- **Gate:** `deno test --allow-all --unstable-kv packages/plugin/tests/ packages/service/tests/ packages/telemetry/tests/orpc/plugin_test.ts` + `doc:lint` on `plugin`, `service`, `telemetry`, `plugin-workers`, `plugin-streams`.

### Slice 2 — `@netscript/auth-better-auth` Drizzle Adapter & Conditional `ns_auth` PG 18 Space
- **Files:**
  - `packages/auth-better-auth/{deno.json,mod.ts,src/better-auth.ts,src/drizzle-bridge.ts,tests/better-auth-drizzle_test.ts}`
  - `plugins/auth/{deno.json,verify-plugin.ts,src/public/mod.ts,src/adapter/plugin.ts,services/src/backend-registry.ts}`
  - `plugins/auth/database/postgres/{schema,dto,migrations.generated,space.generated,mod}.ts`
  - `plugins/auth/tests/database-postgres_test.ts`
- **Proves:** `betterAuthProvider`, `toBetterAuthDrizzleConfig` real Drizzle subquery & `rowCount` bridge, `createNetscriptBetterAuth({ space })` alongside transitional Prisma overload, deterministic `verifyEmission` on `ns_auth`, conditional `when: { configKey: 'NETSCRIPT_AUTH_BACKEND', equals: 'better-auth' }`, and `InstallSpec.databaseSpaceId = 'ns_auth'`.
- **Gate:** `deno test --allow-all --unstable-kv packages/auth-better-auth/tests/ plugins/auth/tests/` + `doc:lint` on `auth-better-auth` & `plugins/auth`.

### Slice 3 — PG 18 Spaces & Stores for `ns_sagas`, `ns_workers`, `ns_triggers` + W4 Realtime Handlers
- **Files:**
  - `packages/plugin-sagas-core/src/stores/saga-store-backend.ts` + `packages/plugin-sagas-core/tests/`
  - `plugins/sagas/{deno.json,verify-plugin.ts,src/public/mod.ts,database/postgres/{schema,dto,migrations.generated,space.generated,store,mod}.ts,tests/database-postgres_test.ts}`
  - `plugins/workers/{deno.json,src/public/mod.ts,database/postgres/{schema,dto,migrations.generated,space.generated,store,mod}.ts,tests/public/type-refs_test.ts,tests/database-postgres_test.ts}`
  - `plugins/triggers/{deno.json,verify-plugin.ts,src/public/mod.ts,database/postgres/{schema,dto,migrations.generated,space.generated,store,mod}.ts,tests/public/manifest_test.ts,tests/database-postgres_test.ts}`
- **Proves:** All 3 spaces emitted via `emitSpace` and verified via `verifyEmission`, `ns_sagas` native CHECKs & partial index replacing `.migration.sql` sidecars on Drizzle path, `NETSCRIPT_SAGA_STORE=database` backend resolution, atomic `SagaTransitionStore` + `SagaInstanceProjectionPort`, `JobStoragePort` + `WorkerIdempotencyPort` + W4 `(pk, lsn)` worker handler, `TriggerEventStorePort` + `TriggerIdempotencyPort` + `TriggerDlqPort` + W4 `(pk, lsn)` trigger handler, and manifest/export/doc-lint tests.
- **Gate:** `deno test --allow-all --unstable-kv packages/plugin-{sagas,workers,triggers}-core/tests/ plugins/{sagas,workers,triggers}/tests/` + `doc:lint` on all 6 roots.

### Slice 4 — Live PG 18 Vertical Slice, `#3057` Concurrent SQL Spans Proof, CI Job, Docs/Carriers & Full Gate Pass
- **Files:**
  - `packages/service/tests/drizzle-postgres-plugins_test.ts` (W5 acceptance gate: staged publishable plugin exports + cold external consumer typecheck/import + live PG 18 execution across all 4 plugins, auth-disabled check, Better Auth lifecycle, atomic saga/outbox, worker/trigger replay dedup, `defineService`/`createService` `dbExecutionContext` + RLS + `/health` + `stop()` + `ErrorHandlingPlugin`)
  - `packages/database-drizzle-postgres/tests/attribution_live_test.ts` (`#3057`: 50 concurrent HTTP requests on live PG 18, `max: 4` pool, `verbose` + `compact`, standalone `execute` + `transaction` + `withSpaces`)
  - `.github/workflows/command-postgres.yml` (add `drizzle-postgres-18` job running `#3057` + W5 acceptance gate on `postgres:18-alpine`)
  - Reference docs & carriers: touched `README.md` / `docs/site/reference/*/index.md`, `.llm/tools/docs/check-exports-drift.ts`, `gen:mcp-export-corpus`, `publish-assets`, `agent-docs-prose`, `deno.lock` (only if workspace imports update)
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
| `error-plugin.ts` (484 LOC) breaches Doctrine F-1 500 LOC cap or introduces `@netscript/telemetry -> @netscript/database` cycle | Medium | Isolate structural `DbError` mapping in sibling `_db-error.ts` with zero `@netscript/database` import. |
| `packages/plugin/src/config/domain/` (18 children) breaches F-16 by adding new files | Medium | Place all `DatabaseSpaceContribution*` types inside existing `db-schema-contribution.ts` (zero new immediate children). |
| Breaking existing Prisma-based starters / `command-postgres` / `saga-canonical-backend_test.ts` before W9 | High | Retain transitional `{ prisma, provider }` Better Auth overload, `'prisma'` saga backend option, and legacy `databaseSchemas`/`migrations`/`prismaContract` until W9 removes Prisma; track explicitly in `drift.md`. |
| Concurrent HTTP requests under pool contention (`max: 4`) dropping or mixing OTel trace context in `#3057` | High | Prove 50 concurrent HTTP requests across `execute`, `transaction`, and `withSpaces` in both `verbose` and `compact` modes against live PG 18 both locally and in CI (`command-postgres.yml`). |

---

## 7. Explicit Deferred Scope

- **W6 (`#2796`):** Unified `netscript db` CLI verbs, `plugin db emit`, `AutoSeed`, Aspire 17 `DatabaseEntry` & 3-principal `ConnectionStrings`, 4 `AutoMigrate` policies, `scaffold.runtime` PG 18 migration.
- **W7 (`#2797`):** MySQL, MSSQL (`node-mssql`), Turso, SQLite, gated PGlite adapters and cross-dialect plugin spaces (`/database/{mysql,mssql,sqlite}`) + MSSQL Better Auth qualification.
- **W8 (`#2798`):** Single-policy governed `@netscript/mcp` DB tools & `analyze_db_bottlenecks` upgrade.
- **W9 (`#2799`):** Complete Prisma decommissioning (removing transitional `{ prisma, provider }` in `auth-better-auth`, `'prisma'` in `saga-store-backend`, `databaseSchemas`/`migrations`/`prismaContract` in `plugin`, and `.prisma`/`.migration.sql` files).
- **W10 (`#2800`) & `#3075`:** Full docs rewrite, consumer skills, guarded runtime release gate, and `finance` starter.
