# RFC 0019 W9c Plan — Prisma Decommissioning, Doctrine Closure & Lockfile Purge

- **Issue:** `Closes #2799` (`Part of #2789`, Milestone `37` `"Drizzle v1 Database Architecture"`).
- **Branch / Base:** `feat/drizzle-w9c-prisma-purge` targeting `next` (merged `origin/next` through `16ff73a49`, `#3237`).
- **Archetypes & Overlays:**
  - `packages/database` — Archetype 2 (Integration/Ports), verdict flip `Refactor` → `Keep`, closing `AP-17` & `AP-3`.
  - `packages/prisma-adapter-mysql` — Archetype 2, **DELETED** and moved to removed-row provenance in `10-codebase-verdict-and-handoff.md`.
  - `packages/plugin`, `packages/service` — Archetype 4 (DSL/Builder).
  - `packages/plugin-sagas-core` — Archetype 3 (Runtime/Behavior).
  - `packages/auth-better-auth`, `packages/aspire`, `packages/telemetry`, `packages/logger`, `packages/plugin-notifications-core`, `packages/mcp` — Archetype 2.
  - `packages/contracts` — Archetype 1 (Small Contract).
  - `packages/cli` — Archetype 6 (CLI).
  - `plugins/{auth,sagas,workers,triggers,streams}` — Archetype 5 (Thin Plugin Packages).
  - Breaking-change PR (`breaking` label + `## Breaking change and migration` PR body section per RFC 0006/0019 No-Compatibility Law).

---

## Non-Negotiable Guardrails

1. Target branch is `next` (never `main`). Never publish packages.
2. Never edit frozen `packages/mcp/benchmarks/questions/` or `.llm/tools/docs/fixtures/legacy-carrier-parity/`.
3. Never delete Deno caches or run `deno cache --reload`. Refresh maintained lockfiles solely via targeted Deno lock update commands (`deno install --frozen=false`, member `lock:update`, `deps:refresh:*`).
4. Retain `netscript db adopt` pure-TS Prisma schema parser (`prisma-schema-parser.ts`, `adopt-prisma-database.ts`, `adopt-reconciler.ts`, `adopt-sql-builder.ts`, `plugin-adopt-catalog.ts`, `adopt-db-command.ts`, MCP `hashPrismaSchemaFiles` for `db adopt`) and fail-closed refusals with `nextAction`.
5. Never leak wave codenames (`W0`–`W10`) or `RFC 0019 §` citations into shipped production source/JSDoc.
6. Keep `packages/database/connection-strings/{postgres,mysql,mssql}.ts`, `packages/database/pg-fast.ts`, `packages/database/commands.ts`, and `packages/database/commands-postgres.ts` fully functional with zero `@prisma/*` dependencies, and ship `createPostgresCommandClient` directly from `@netscript/database/commands/postgres`.
7. Every hosted CI gate (`check-test`, `quality`, `command-postgres`, `drizzle-postgres-18`, `drizzle-engine-matrix`, `scaffold-runtime`, `scaffold-runtime-sqlite`, `scaffold-runtime-drizzle`, `Deploy docs site to Pages`, `breaking-migration`, `close-gate`) must pass 100%.

---

## Execution Slices

### Slice 1 — Delete `packages/prisma-adapter-mysql/` & Clean CLI Inventory / Fixtures / Service Context

1. **Delete `packages/prisma-adapter-mysql/`** (`17` tracked files).
2. **CLI Package & Import Maps:**
   - `packages/cli/src/kernel/constants/jsr-specifiers.ts`: remove `'prisma-adapter-mysql'` from `NetscriptPackage` and `JSR_SPECIFIERS`.
   - `packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts`: remove `NETSCRIPT_PRISMA_ADAPTER_MYSQL`, `NETSCRIPT_DATABASE_SCRIPTS`, `NETSCRIPT_DATABASE_TESTING`, `NETSCRIPT_DATABASE_TRACING`.
   - `packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts`: set `SCAFFOLD_ENGINE_WORKSPACE_PACKAGES = {}` (remove `mysql: ['prisma-adapter-mysql']`).
   - `packages/cli/src/kernel/adapters/scaffold/import-resolver.ts`, `packages/cli/src/maintainer/adapters/local-import-resolver.ts`, `packages/cli/src/public/adapters/jsr-import-resolver.ts`: remove mappings for the four deleted keys above.
   - `packages/cli/src/maintainer/domain/local-packages.ts`: set `ENGINE_LOCAL_PACKAGE_PATHS = {}`.
   - `packages/cli/src/maintainer/adapters/packages-copier.ts`: remove `MYSQL_ADAPTER_PACKAGE` and `pruneMysqlAdapterFromDatabasePackage(...)`.
   - Update `packages/cli/src/maintainer/adapters/packages-copier_test.ts` and `packages/cli/src/kernel/templates/workspace/generators_test.ts`.
3. **Remove `$disconnect` from Host Plugin Service Context Template (`B8`):**
   - `packages/cli/src/kernel/assets/plugins/service-context.ts.template`: narrow `OwnedDatabaseClient` to `{ close(): Promise<void> } | { [Symbol.asyncDispose](): Promise<void> }`, removing all `$disconnect` detection and invocation branches.
   - Update `packages/cli/src/kernel/templates/plugins/generate-plugin-service_test.ts` (lines 100–101) to assert deduplicated disposal over both `close()` and `[Symbol.asyncDispose]()` handles.
   - Regenerate `packages/cli/src/kernel/assets/embedded.generated.ts` via `deno task gen:assets-barrel`.
4. **Obsolete CLI Generated Template & Fixtures:**
   - Delete `packages/cli/src/kernel/assets/generated/database/postgres-connection-string.ts.template` and `.llm/tools/generate-postgres-connection-template.ts`.
   - Remove `databasePostgresConnectionString` / `postgres-connection-string.ts.template` from `packages/cli/src/kernel/assets/manifest.ts`, `.llm/tools/generate-cli-assets-barrel.ts`, `.llm/tools/generate-publish-assets.ts`, `.llm/tools/release/generated-outputs.ts`, and root `deno.json` `check:assets-barrel`.
   - Delete `packages/cli/tests/fixtures/postgres-normalizer/` (`README.md`, `deno.json`, `deno.lock`, `probe.ts`) and `packages/cli/tests/fixtures/install-saga-command-schema.ts`.
   - Update `.llm/tools/testing/locked-fixture_test.ts` to test multi-lock merging and `qualifyNpmSection` using non-Prisma packages from root/fresh-ui locks + a synthetic fixture lock (zero `@prisma/*` references).
   - Update `packages/cli/src/kernel/adapters/deploy/service/compile-service_test.ts` lines 214–270 to exercise real non-Prisma workspace npm packages (`drizzle-orm`, `@orpc/contract`, `@orpc/opentelemetry`, `ioredis`) in place of `@prisma/adapter-pg` / `@prisma/client`.
   - Clean obsolete Prisma scaffold steps in `.llm/tools/e2e/scaffold-e2e-test.ts` (lines 929, 966, 1001–1002) (`N12`).

---

### Slice 2 — Decommission Prisma Shims & AP-3 `DatabaseAdapter` in `packages/database/`, Ship `createPostgresCommandClient`

1. **Delete legacy files & subpaths:**
   - `packages/database/adapters/{mod,postgres.adapter,mssql.adapter,mysql.adapter}.ts`
   - `packages/database/src/adapters/{postgres-driver-factory,prisma-poll-observation,prisma-tracing-attachment}.ts`
   - `packages/database/prisma-tracing.ts` (`./tracing`)
   - `packages/database/extensions/` (`./extensions`)
   - `packages/database/scripts/` (`./scripts`)
   - `packages/database/testing/` (`./testing`)
   - `packages/database/src/commands/adapters/prisma-transactions.ts` (`./commands/prisma`)
   - `packages/database/ports/database-client.ts` (`DatabaseAdapter<TClient>`, `DatabaseAdapterFactory`, `DatabaseConnectionOptions`, `DatabaseConnectionStatus`, `SharedDatabaseConfig`)
   - `packages/database/package.json` (move `"@opentelemetry/api": "catalog:"` into `packages/database/deno.json` `imports` alongside `"postgres": "npm:postgres@4.3.0"`, matching `packages/database-drizzle/deno.json` and `packages/database-drizzle-postgres/deno.json`)
   - Obsolete Prisma test suites & fixtures:
     - `packages/database/tests/adapter-contract_test.ts`
     - `packages/database/tests/command-fixture-imports.ts`
     - `packages/database/tests/commands-generated-transaction_test.ts`
     - `packages/database/tests/commands-prisma_test.ts`
     - `packages/database/tests/migrate-artifacts_test.ts`
     - `packages/database/tests/migrate-retry_test.ts`
     - `packages/database/tests/mysql-adapter_test.ts` *(after porting its MySQL connection-string parsing/TLS/credential assertions into `packages/database/tests/mysql-connection-string_test.ts`, per `B5`)*
     - `packages/database/tests/plugin-migrations_test.ts`
     - `packages/database/tests/postgres-adapter_test.ts`
     - `packages/database/tests/postgres18_integration_test.ts`
     - `packages/database/tests/prisma-attribution-postgres_test.ts`
     - `packages/database/tests/prisma-attribution_test.ts`
     - `packages/database/tests/prisma-poll-observation_test.ts`
     - `packages/database/tests/prisma-tracing_test.ts`
     - `packages/database/tests/saga-command-postgres_test.ts`
     - `packages/database/tests/saga-status-upgrade.ts`
     - `packages/database/tests/zod-crud-barrel_test.ts`
     - `packages/database/tests/fixtures/command-store/{schema.prisma,bridge-relations.prisma,command-store.ts.template,postgres-conformance.ts.template,relay-conformance.ts.template,prisma-attribution.ts.template,transaction-type.ts.template}`
     - `packages/database/tests/fixtures/saga-command/`
2. **Relocate retained dependency-free code (achieving `11` top-level entries <= 12 & `WARN=0` under `check-doctrine.ts`):**
   - Move `adapters/connection-strings/tokenize-ado-net.ts`, `adapters/postgres-connection-string.ts`, `adapters/postgres-connection-string-error.ts` into `packages/database/connection-strings/` (updating `connection-strings/{postgres,ado-net}.ts` imports, exporting `AdoNetConnectionStringSyntaxError` from `connection-strings/{postgres,mysql,mssql}.ts`, and updating JSDoc `@example` from `@netscript/database/adapters/mssql` → `@netscript/database/connection-strings/mssql`).
   - Move `adapters/pg-fast.ts` into `packages/database/src/adapters/pg-fast.ts` (updating `pg-fast.ts` re-export and removing `PrismaPg` mention in JSDoc). Remove the now-empty `packages/database/adapters/` folder.
   - Create `packages/database/ports/transaction-options.ts` holding only the 3 pure types (`DatabaseProvider`, `IsolationLevel`, `TransactionOptions`) needed by `ports/mod.ts`, `ports/command-store.ts`, `ports/transaction-client.ts`, `commands.ts`, `commands-postgres.ts`, and `mod.ts`.
   - Retain `packages/database/src/adapters/postgres-connection-allocation.ts` (`allocateConnections`, `ConnectionPlan`, `Allocation`), re-exporting it from `mod.ts` and `commands-postgres.ts` (updating its JSDoc example and `tests/postgres-connection-allocation_test.ts`).
3. **Ship first-party `createPostgresCommandClient` in `@netscript/database/commands/postgres` (`B6`, `N3`):**
   - Add `packages/database/src/commands/adapters/create-postgres-command-client.ts` (backed by `postgres` / `npm:postgres@4.3.0`, already a direct dependency of `@netscript/database`) and export `createPostgresCommandClient`, `type PostgresCommandClientOptions`, and `type PostgresCommandClientHandle` from `packages/database/commands-postgres.ts`.
   - **Contract:**
     - Construction opens **zero** network connections or sockets (lazy-initialized on first query/transaction, matching `createPostgresRelayListener`).
     - Accepts either `connectionString: string` (normalized via `normalizePostgresConnectionString`, supporting both `postgres://`/`postgresql://` URIs and Aspire ADO.NET strings) OR `{ socketPath | host, port?, database, username?, password? }`, plus optional `max?: number`, `connectTimeoutSeconds?: number`, and optional `searchPath?: string` (`N3`, validated strictly against `/^[A-Za-z_][A-Za-z0-9_]{0,62}(?:\s*,\s*[A-Za-z_][A-Za-z0-9_]{0,62})*$/` and forwarded as `connection: { search_path }` so schema-qualified relay consumers such as `ns_sagas` resolve `netscript_command_outbox` cleanly).
     - Returns `PostgresCommandClientHandle`:
       - `transactions: TransactionClientPort<PostgresCommandClient>`: rejects `'Snapshot'` isolation (`TypeError`), starts `sql.begin(isolationSql, ...)` for `'ReadUncommitted' | 'ReadCommitted' | 'RepeatableRead' | 'Serializable'`, enforces `SET LOCAL statement_timeout` when `options?.timeout` is provided, guards callback reentry (`TypeError`), exposes a frozen callback client carrying ONLY `$queryRawUnsafe` and `$executeRawUnsafe` (no root lifecycle methods), and invalidates the handle in `finally` (`TypeError('inactive transaction client')`).
       - `root`: matches `PostgresCommandRecoveryOptions['root']` (`{ $queryRawUnsafe, $transaction }`) for `createPostgresCommandOutboxRelayStore(..., { recovery: true, root })` and `createPostgresOutboxNotifier(root, channel)`, delegating `$transaction` to `transactions.$transaction`.
       - `close(): Promise<void>` and `[Symbol.asyncDispose](): Promise<void>`: idempotent pool shutdown (`sql.end({ timeout: 5 })`) that rejects subsequent queries after close.
     - Add dedicated unit tests in `packages/database/tests/create-postgres-command-client_test.ts` covering lazy construction, option/searchPath validation, `'Snapshot'` rejection, callback reentry & post-settlement expiry, and close idempotency.
4. **Harden `packages/database/src/commands/adapters/` (`B1`, `B6`, `B8`):**
   - `postgres-relay-recovery.ts`: remove `import { getGlobalTracingHelper, type TracingHelper } from '@prisma/instrumentation-contract'` and the `netscriptObserveNextDue` Prisma tracing hook; execute `read()` directly; check `postgresCommandCode(error)` against `['42P01', '42703']` (removing `'P2021'`, `'P2022'`, and raw untyped `error.code` fallback).
   - `postgres-command-errors.ts` (**`B1` — strict authentic driver/adapter shape discrimination + begin-only admission retry**):
     - `postgresCommandCode(error)` returns a 5-char SQLSTATE **ONLY** for authentic database driver/adapter error shapes (walking up to 4 `.cause` hops ONLY across recognized wrapper names `'DrizzleQueryError'` and `'DbError'`):
       1. Authentic `postgres` `PostgresError`: `Reflect.get(entry, 'name') === 'PostgresError' && typeof Reflect.get(entry, 'severity') === 'string' && typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)` → return `code`.
       2. Authentic `@netscript/database/contracts` `DbError`: `Reflect.get(entry, 'name') === 'DbError' && typeof code === 'string' && code.startsWith('db.')` → if an inner `cause` matches (1), return its exact SQLSTATE (preserving `55P03`/`42P01`/`42703`), else map `'db.tx.serialization_failure'` → `'40001'` and `'db.tx.deadlock_detected'` → `'40P01'`.
     - **Negative-control invariant:** Unnamed `Object.assign(new Error('domain'), { code: '40001' })`, Node error codes (`EPERM`, `EPIPE`, `ENOENT`), plain objects `{ code: '40001' }`, primitives, and severity-less lookalikes `{ name: 'PostgresError', code: '40001' }` MUST return `undefined` (business errors pass through unclassified; commit errors stay non-retryable).
     - **Admission retry (`phase === 'begin'` only):** When `phase === 'begin'` AND `code === undefined`, `postgresCommandFailure` sets `retryable: true` ONLY for authentic connection/pool admission failures: `DbError` with `code === 'db.connection.timeout' || code === 'db.connection.unavailable'`, OR authentic `postgres` driver connection/timeout errors (`name === 'PostgresError'` / `Error` with `code` in `{'CONNECT_TIMEOUT', 'CONNECTION_ENDED', 'CONNECTION_CLOSED', 'CONNECTION_DESTROYED'}` unwrapped from recognized wrappers). At `phase === 'commit'` (or `'claim' | 'business' | 'flush' | 'complete'`), admission retry is strictly `false`.
   - `create-postgres-command-store.ts` & `create-postgres-command-outbox-relay-store.ts`: replace Prisma root-method guard keys (`$connect`, `$disconnect`, `$on`, `$use`, `$extends`) with driver/handle-native root keys (`$transaction`, `begin`, `end`, `close`, `reserve`, `listen`, and `Symbol.asyncDispose`), update the recovery eager root guard to refuse objects exposing `['$transaction', 'close', '$queryRawUnsafe']` or `['begin', 'end', 'reserve']`, and update the error hint to reference `createPostgresCommandClient(...) from @netscript/database/commands/postgres`.
   - `postgres-relay-wakeup.ts`: clean the comment referencing a lazy Prisma promise.
5. **Update `packages/database/mod.ts`, `ports/mod.ts`, `deno.json` (`N2`), `README.md`, and remaining tests (`B5`):**
   - `packages/database/deno.json` (`N2`):
     - Update `description` to remove `"and Prisma adapters"`.
     - Update `exports` to exactly **11** clean subpaths: `.`, `./contracts`, `./ports`, `./ports/operations`, `./runtime`, `./connection-strings/postgres`, `./connection-strings/mysql`, `./connection-strings/mssql`, `./pg-fast`, `./commands`, `./commands/postgres`.
     - Update `imports` to `"@opentelemetry/api": "catalog:"` and `"postgres": "npm:postgres@4.3.0"`.
     - Update `tasks.check` and `publish.include` to drop all deleted folders/files (`adapters/`, `extensions/`, `scripts/`, `prisma-tracing.ts`, `testing/`, `prisma-transactions.ts`).
   - `mod.ts`: export narrow ports (`./ports/mod.ts`), contracts (`./src/contracts/mod.ts`), `allocateConnections` (`ConnectionPlan`, `Allocation`), `withTransaction`, `TransactionClientPort`, `parseConnectionString`, `buildPostgresConnectionString`, `buildMssqlConnectionString` (removing `enableInstrumentation`, `DatabaseAdapter*`, `PostgresAdapter*`, `jsonUtils`, `registerJsonFields`).
   - Update `tests/commands-postgres-errors_test.ts` (authentic `PostgresError`, `DrizzleQueryError`, `DbError`, begin-only admission retry, plus negative controls for unnamed `{ code: '40001' }`, `EPERM`, `EPIPE`, plain object, and severity-less lookalike), `tests/commands-recovery_test.ts` (authentic `PostgresError('42703')`, updated bridge hint, drop `prisma-tracing.ts` hook test), `tests/mysql-connection-string_test.ts` (ported from `mysql-adapter_test.ts`), `tests/_fixtures/docs-examples_test.ts` (drop `createMockDatabaseAdapter`; use `@netscript/database/contracts` `DbError`/`requireRow` + `buildPostgresConnectionString`), `tests/postgres-connection-string_test.ts`, `tests/postgres-connection-allocation_test.ts`, `tests/postgres-notifier-context_test.ts`, `tests/pg-fast-and-unnest_test.ts`, and `packages/database/README.md`.

---

### Slice 3 — Purge Prisma Across Plugins, Sagas, Better Auth, Service, Telemetry, Logger, Contracts, Notifications, Aspire & MCP

1. **`packages/plugin/`:**
   - Delete `src/config/domain/migration-contribution.ts`, `src/abstracts/plugin-db-schema-contribution.ts`, `src/abstracts/plugin-migration-contribution.ts`.
   - Remove `DbSchemaContribution`, `MigrationContribution`, `PluginDbSchemaContribution`, `PluginMigrationContribution`, `databaseSchemas`, `migrations`, `withDbSchemas`, `withMigrations`, `VerifiableDbSchemaContribution`, `ExpectedDbSchema`, and `InstallSpec.prismaContract` across `packages/plugin/{mod.ts,src/**,tests/**}`.
   - Clean JSDoc in `src/service/presentation/create-plugin-service.ts`.
2. **`packages/auth-better-auth/` & `plugins/auth/`:**
   - `packages/auth-better-auth/src/better-auth.ts` & `mod.ts`: delete `prismaAdapter` import, `AUTH_PRISMA_MODEL_NAMES`, `BetterAuthPrismaClient`, `BetterAuthPrismaProvider`, and the Prisma branch of `NetscriptBetterAuthOptions` (making `NetscriptBetterAuthOptions = NetscriptBetterAuthDrizzleOptions`). Update `README.md` & tests.
   - `plugins/auth/`: delete `database/auth.prisma`, remove `"database/**/*.prisma"` from `deno.json`, remove `AUTH_PRISMA_CONTRACT` & `prismaContract` from `src/adapter/plugin.ts`, remove `betterAuthPrismaProvider` & Prisma fallback from `services/src/backend-registry.ts` (fail closed when Drizzle `ns_auth` space is missing for `better-auth`), and update `barrel.stub.ts`, `resources.test.ts`, `tests/scaffold/manifest_test.ts`, and `README.md`.
3. **`packages/plugin-sagas-core/` & `plugins/sagas/` (`B2`, `B3`, `B4`, `B5`):**
   - **Preserve dollar-quoted `DO` block test fixtures BEFORE deleting `command-outbox.migration.sql` (`B4`):**
     - Copy the dollar-quoted `DO $netscript$ ... END $netscript$;` block into `packages/database-drizzle/tests/fixtures/command-outbox-do-block.sql` and `packages/database-drizzle-postgres/tests/fixtures/command-outbox-do-block.sql`.
     - Update `packages/database-drizzle/tests/split_test.ts:7` and `packages/database-drizzle-postgres/tests/postgres_live_test.ts:841` to read their local fixture.
   - **`packages/plugin-sagas-core/`:**
     - Delete `src/stores/prisma-saga-{store,transition-store,command-retention}.ts`, `src/stores/prisma-saga-store{_test,_integration_test}.ts`, `tests/prisma-transition-{store,postgres}_test.ts`, `tests/fixtures/transition-store/{provider-fixture.ts,postgres-conformance.ts.template}` (retain `stderrTail` in `provider-process.ts` without `retryPrismaGenerate`; delete the two `retryPrismaGenerate` tests in `packages/plugin-sagas-core/tests/provider-process_test.ts` while retaining its `stderrTail` test per `B5`).
     - Remove all `PrismaSaga*` / `isPrismaSagaStoreClient` exports from `src/stores/mod.ts`.
     - Update `src/stores/saga-store-backend.ts`: narrow `DurableSagaStoreBackend = 'kv' | 'database'` (`SAGA_STORE_BACKENDS = ['kv', 'database']`) and `SagaProjectionBackend = 'kv' | 'database' | 'none'` (`SAGA_PROJECTION_BACKENDS = ['kv', 'database', 'none']`). **Fail closed when value is `'prisma'`** with explicit error + `nextAction` guiding operators to `NETSCRIPT_SAGA_STORE=database` (or `kv`) and `netscript db adopt`.
     - Update `saga-store-backend_test.ts`, `saga-projection-backend_test.ts`, `tests/saga-transition-commit_test.ts`, `src/config/saga-config-schema.ts` JSDoc, and `README.md`.
   - **`plugins/sagas/`:**
     - Delete `database/{sagas.prisma,command-outbox.migration.sql,instance-status.migration.sql,command-outbox-partial-index.migration.sql,instance-status_test.ts}`, `services/src/{database-client.ts,database-client_test.ts,prisma-retention_test.ts}`, and `tests/runtime/fixtures/runner-prisma-client.ts`.
     - Remove `"database/**/*.prisma"` / `"database/**/*.migration.sql"` from `plugins/sagas/deno.json`; remove `.withDbSchemas(...)` & `.withMigrations(...)` from `src/public/mod.ts`; update `verify-plugin.ts` & `tests/public/manifest_test.ts`.
     - **`B2` — Per-saga `archiveToDb` filter for KV projection archival:**
       - Remove `PrismaSagaInstanceProjection` / `PrismaSagaInstanceProjectionClient` from `src/runtime/saga-instance-projection.ts` & `src/runtime/mod.ts`.
       - Add `FilteredSagaInstanceProjection` in `src/runtime/saga-instance-projection.ts` wrapping a `SagaInstanceProjection` with a `shouldProject(sagaId: string): boolean` predicate (checked on `upsert` / `delete` / archive paths).
       - In `src/runtime/saga-runner.ts`, wrap `createMultiDialectDrizzleSagaProjection(client.spaces.ns_sagas)` with `FilteredSagaInstanceProjection` using `retention.archiveToDb(sagaId)` strictly when `projectionBackend === 'kv'` (`projectionBackend === 'database'` stays unconditional).
       - Port `plugins/sagas/src/runtime/saga-projection-retention_test.ts` (`honors archiveToDb false` and selective per-saga `archiveToDb: true` vs `false`) to verify `FilteredSagaInstanceProjection` on the Drizzle projection path!
     - **`B3` — Multi-key deterministic ordering across all Drizzle dialects:**
       - Extend `SagaInstanceOrderBy` in `plugins/sagas/services/src/routers/v1-types.ts` (and `drizzle-database-client.ts`) to accept either a single-key object or an array of `{ createdAt?: 'asc' | 'desc' } | { updatedAt?: 'asc' | 'desc' } | { correlationId?: 'asc' | 'desc' }`.
       - Update `createDrizzleSagaServiceDatabaseClient` (`plugins/sagas/services/src/drizzle-database-client.ts`) across ALL dialect branches (`postgres`, `mysql`, `mssql`, `sqlite`/`turso`, including MSSQL `top`/`offset`/`fetch`) to translate every ordering entry in order (`orderBy(...orderCols)`), defaulting to `desc(instances.createdAt)` when empty.
       - Add a pagination test (`> 100` rows, e.g., 125 rows sharing identical `updatedAt` timestamps) verifying deterministic `(updatedAt ASC, correlationId ASC)` paging across `startSagasStreamMirror` / `createDrizzleSagaServiceDatabaseClient` with zero skipped or duplicated rows!
     - Clean `services/src/{instance-query.ts,main.ts,drizzle-database-client.ts,routers/v1-{types,helpers,handlers}.ts}` & `streams/{producer,server}.ts`: rename `PrismaRecord` → `SagaInstanceDbRecord`, `SagaPrismaJson*` → `SagaJson*`, `hasPrismaSagaInstanceClient` → `hasSagaInstanceDbClient`, `mapPrismaRecordToInstance` → `mapDbRecordToSagaInstance`, `SagaStreamPrismaClient` → `SagaStreamDatabaseClient`, `SagasStreamMirrorOptions.database` + `resolveSagaInstanceQuery` `loadDatabase` (removing `loadPrisma`), wiring `startSagasStreamMirror({ database: query.database })`.
     - Update all sagas unit tests (`instance-query_test.ts`, `instance-read_test.ts`, `instance-status_test.ts`, `create-durable-saga-runtime_test.ts`, `saga-projection-atomic_test.ts`, `saga-projection-retention_test.ts`, `producer_reconciliation_test.ts`, `saga-canonical-backend_test.ts`, `saga-kv-only-runner_test.ts`, `tests/services/main_test.ts`) and `plugins/sagas/README.md`.
4. **`plugins/workers/`, `plugins/triggers/`, `plugins/streams/` (`B5`, `N11`):**
   - Delete `plugins/workers/database/workers.prisma` and `plugins/triggers/database/triggers.prisma`; remove `"database/**/*.prisma"` from their `deno.json` files.
   - Remove `.withDbSchemas(...)` from `plugins/workers/src/public/mod.ts`; remove `DbSchemaContribution` & `MigrationContribution` re-exports from `plugins/workers/mod.ts` (lines 18, 22 per `B5`); update `plugins/workers/verify-plugin.ts`, `plugins/workers/tests/public/manifest_test.ts`, and `plugins/workers/services/src/routers/admin.ts:53` (`N11` — drop Prisma client mention from log message).
   - Remove `DbSchemaContribution` & `MigrationContribution` re-exports from `plugins/streams/src/public/mod.ts` (and `plugins/streams/mod.ts` if present).
5. **`packages/service/`, `packages/telemetry/`, `packages/logger/`, `packages/contracts/`, `packages/plugin-notifications-core/`, `packages/aspire/`, `packages/mcp/` (`B7`, `N1`, `N4`, `N5`):**
   - **`packages/service/` (`N1`):** remove `$disconnect` from `ServiceDatabaseResource` (keep `close()` and `[Symbol.asyncDispose]()`); narrow `ServiceHealthDatabase = DbHealthPort` (remove `Database` `$queryRaw` legacy union); simplify `database-connectivity.ts` to strictly use `DbHealthPort.checkHealth()` (removing legacy `$queryRaw` / `deno task prisma:migrate` fallback); clean `define-service.ts:71-74,115-120,135-138`, `service-builder.ts:263`, `service-builder-impl.ts:483`, `src/primitives/health.ts`, `src/types.ts`, `packages/service/README.md:1068`, and `packages/service/tests/commands-recovery_test.ts:122`; remove `@prisma/*` lines & `loadPrisma` from `packages/service/tests/drizzle-postgres-plugins_test.ts`; update all service unit tests (`database-connectivity_test.ts`, `define-service_test.ts`, `health_test.ts`, `service-resources_test.ts`, `signal-exit_test.ts`, `auth/define-service-auth_test.ts`, `procedure-pipeline-stage1b-lifecycle_test.ts`, `db-execution-context_test.ts`, `type-assignability_test.ts`, `commands-memory_test.ts`, `_fixtures/production-logging.ts`) to use `DbHealthPort` / `close()` / `[Symbol.asyncDispose]()`.
   - **`packages/telemetry/` & `packages/logger/`:** remove `prismaFailure(...)` and `PrismaClientKnownRequestError` checks from `packages/telemetry/src/orpc/error-plugin.ts` & `packages/logger/orpc-plugin.ts` (relying on `DbError` / `dbFailure`). Update any affected telemetry/logger tests.
   - **`packages/contracts/` (`B7`, `D4`):** rename `buildPrismaWhere` → `buildFilterWhere` in `packages/contracts/schemas/filters.ts` (updating internal caller `combineConditions` and cleaning Prisma wording in `buildSearchCondition` JSDoc), and rename `PrismaModelDelegate` → `QueryModelDelegate` in `packages/contracts/src/application/paginated-query.ts` & `packages/contracts/query.ts`. Update `packages/contracts/README.md` (lines 34, 117), `packages/contracts/tests/` (where referenced), `docs/site/reference/contracts/{index.md,examples_test.ts}`, and `.llm/tools/docs/jsdoc-example-compiler_test.ts:597-616`.
   - **`packages/plugin-notifications-core/`:** remove `adaptPrismaSqlClient` & `PrismaLikeSqlClient` from `src/adapters/postgres/{schema,mod}.ts`, update `README.md` & `tests/postgres_store_test.ts`.
   - **`packages/aspire/` (`N4`):** narrow `SagaStoreBackend = 'kv' | 'database'` & `SagaProjectionBackend = 'kv' | 'database' | 'none'` in `config.ts`, reject `'prisma'` on `SagaResourceConfigZod` (`Store.Backend`, `Projection.Backend`) via custom `.superRefine` error including `nextAction` (`Set Backend to "database" (or "kv") and run "netscript db adopt" if migrating legacy Prisma schemas.`), update line 598 `/** Prisma Studio tool configuration. */` JSDoc on `ToolEntryZod`, remove `CONFIG_SECTIONS.PrismaStudio` in `constants.ts`, and update `tests/config_test.ts` (including explicit `'prisma'` refusal assertion with `nextAction`) & `tests/_fixtures/appsettings.json`.
   - **`packages/mcp/` (`N5`):** keep `hashPrismaSchemaFiles` strictly for `cmd === 'db adopt'` in `workspace-db-inventory.ts`; when `cfg?.Driver` is omitted and `database/<engine>/drizzle.config.ts` is absent, probe `database/<engine>/schema/*.prisma` → report `'legacy-prisma'` (directing operators to `netscript db adopt`), else report `'unknown'` (reporting `'drizzle'` when `drizzle.config.ts` exists); clean `DbTargetSummary.driver` JSDoc in `db-control-plane-port.ts` and update MCP workspace inventory tests.

---

### Slice 4 — Zero-Prisma `command-postgres` Conformance Suite (Using Shipped `createPostgresCommandClient`)

1. Rewrite `packages/database/tests/commands-postgres_test.ts` and `packages/database/tests/commands-relay-postgres_test.ts` to run directly against real PostgreSQL using the shipped **`createPostgresCommandClient`** from `@netscript/database/commands/postgres` (zero `prisma generate`, zero `@prisma/*`, zero temp lock synthesis, zero private test-only bridge), keeping 100% of C4/C5/recovery/legacy/LISTEN-NOTIFY assertions intact.
2. Migrate the Drizzle PostgreSQL saga atomic conformance + relay cohort + crash/restart HTTP process + projected receipt tests off Prisma:
   - Add full `assertAtomicTransitionConformance` + per-table rollback + relay cohort (`SagaEngine` + `createDrizzlePostgresSagaTransitionStore` + `createPostgresCommandOutboxRelayStore` + `createWorkerCommandOutboxSink` + `createCommandOutboxRelay` using `createPostgresCommandClient({ ..., searchPath: 'ns_sagas' })`) coverage in `plugins/sagas/tests/runtime/saga-relay-cohort-postgres_test.ts` (deleting `packages/plugin-sagas-core/tests/saga-relay-cohort_test.ts` & `tests/fixtures/transition-store/saga-relay-cohort.ts.template`).
   - Rewrite `plugins/sagas/tests/runtime/publish-process-postgres_test.ts` and `plugins/sagas/tests/runtime/projected-receipt-postgres_test.ts` to use `nsSagasSpace` + `createDrizzlePostgresSagaTransitionStore` + `createDrizzlePostgresSagaProjection` + `createDrizzleSagaServiceDatabaseClient` + shipped `createPostgresCommandClient({ ..., searchPath: 'ns_sagas' })` (deleting `plugins/sagas/tests/runtime/fixtures/{publish-process,projected-receipt-postgres}.ts.template`).
3. Update `.llm/tools/command-postgres-conformance.sh` and `.github/workflows/command-postgres.yml`:
   - Start native PostgreSQL listening on both isolated Unix socket (`COMMAND_POSTGRES_SOCKET`) and ephemeral loopback TCP (`127.0.0.1:$PGPORT`, exporting `COMMAND_POSTGRES_URL`) so both `postgres` and `drizzle-orm/postgres` connect cleanly.
   - Run `packages/database/tests/commands-postgres_test.ts` (recovery + legacy), `packages/database/tests/commands-relay-postgres_test.ts` (recovery + legacy), `plugins/sagas/tests/runtime/saga-relay-cohort-postgres_test.ts`, `plugins/sagas/tests/runtime/publish-process-postgres_test.ts`, and `plugins/sagas/tests/runtime/projected-receipt-postgres_test.ts`.
   - Remove deleted `packages/cli/tests/fixtures/install-saga-command-schema.ts` from `.github/workflows/command-postgres.yml` `paths:`.

---

### Slice 5 — Root `deno.json` Catalog Purge & Lockfile Synchronization

1. Remove `@prisma/adapter-mssql`, `@prisma/adapter-pg`, `@prisma/client`, `@prisma/driver-adapter-utils`, `@prisma/instrumentation-contract`, `prisma`, and `pg` from root `deno.json` `catalog`.
2. Refresh all 5 maintained lockfiles without deleting caches or running `--reload`:
   - `deno install --frozen=false` (`deno.lock`)
   - `deno task --cwd packages/fresh-ui lock:update` (`packages/fresh-ui/deno.lock`)
   - `deno task deps:refresh:desktop-lock` (`packages/cli/e2e/fixtures/desktop-native/deno.lock`)
   - `deno task deps:refresh:readme-lock` (`packages/cli/e2e/fixtures/clean-clone-readme/deno.lock`)
   - `cd resources/examples/expo-streams && deno install --lock=deno.lock --frozen=false --entrypoint stream-react.fixture.ts`
3. Verify `deno task deps:check` passes 100% and zero `@prisma/` / `prisma-adapter-mysql` entries remain in any maintained lockfile or `deno.json`.

---

### Slice 6 — Doctrine Closure, Docs Gate Hygiene & Generated Carrier Regeneration

1. **Doctrine & Debt Closure (`N7`, `N8`):**
   - `.llm/harness/debt/arch-debt.md`:
     - Close `## packages/database — AP-17 / doctrine verdict Refactor` with passing `F-3`, `F-11`, `check-doctrine.ts --root packages/database` (`FAIL=0, WARN=0`), zero legacy adapters, zero `interfaces/`, and explicit Drizzle composition root evidence.
     - Close `## packages/database — AP-3 (DatabaseAdapter)` with zero matches from `git grep -n -w DatabaseAdapter -- packages plugins`, `F-5`/`F-3` evidence, and narrow-port consumer typechecks.
     - Close `## plugins/sagas — deferred Prisma SagaIdempotencyPort parity` as superseded/obsolete by `ns_sagas` Drizzle persistence and removal of `PrismaSagaStore`.
     - Close `DB-GENERATE-ASPIRE-COUPLING` (lines 2352–2386) as resolved by zero-codegen Drizzle + direct CLI database execution (`N8`).
     - Update remaining stale Prisma references in `sagas-runtime-folder-cardinality` (lines 1452–1462), Class-B casts (lines 1535–1540), and `seamless-auth-roadmap` R1/R5 (lines 1597, 1621) (`N8`).
   - `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`:
     - Remove `packages/prisma-adapter-mysql` row and add removed-row provenance entry (`0ef13de359b1eb1cdd653ab4400ae57fd19644f6`, `2026-06-05`, ancestor of `main` & `next`; removed under RFC 0019 W9 / `#2799`, superseded by `@netscript/database-drizzle-mysql`).
     - Update `packages/database` verdict from `Refactor` → `Keep`.
     - Update denominator `55` → `54` and open remediations `six` → `five`.
   - `docs/architecture/doctrine/06-archetypes.md`: remove `packages/prisma-adapter-mysql` row.
   - `docs/architecture/doctrine/11-plugin-thinness-and-base-seams.md:58` & `03-base-and-derived-classes.md:102-149`: clean removed `PluginDbSchemaContribution` / `PluginMigrationContribution` references (`N7`).
2. **Docs, Reference & Browser-Test Gate Hygiene (`B5`, `B6`, `B7`, `N6`, `N9`, `N10`):**
   - Delete `docs/site/reference/prisma-adapter-mysql/` (`index.md`, `examples_test.ts`).
   - Update `README.md:187-188` (remove `@netscript/prisma-adapter-mysql` row/link and update `@netscript/database` description) (`B5`).
   - Update `.llm/tools/docs/jsdoc-example-corpus_test.ts:26-28` (replace the 3 deleted `#1766` `@netscript/database` entries with 3 retained `@netscript/database/connection-strings/{mssql,mysql,postgres}` JSDoc examples) (`B5`).
   - Update `tools/fresh-ui-browser/docs-tests/docs.spec.ts:1599-1600` (replace removed `DatabaseConnectionOptions` with retained `CommandOutboxRecoveryStore` and verify the post-purge symbol count on built `docs/site/reference/database/` exceeds the floor, or target `reference/database-drizzle/` if below 50) (`B5`).
   - Update `.llm/tools/docs/check-exports-drift.ts`, `.llm/tools/docs/snippet-supports.ts`, `docs/site/_data/xref.ts`, `tools/docs-site/tour/catalog.mjs` + regenerate `docs/presentation/brand/samples.js` via `node tools/docs-site/tour/build-editor.mjs` (`N9`), `docs/content/_data/coverage.json`, `docs/content/_data/coverage-owners.json`, and `.llm/tools/docs/copy-baseline.json`.
   - Update `docs/site/reference/database/index.md` (exact 11 subpaths, narrow ports, connection-strings, pg-fast, commands, `createPostgresCommandClient`, `allocateConnections`), `docs/site/reference/contracts/{index.md,examples_test.ts}` (`buildFilterWhere`, `QueryModelDelegate`), `docs/site/reference/{plugin,plugin-sagas-core,auth-better-auth,streams,service}/index.md`, `docs/site/data-persistence/{database.md,how-to/use-a-second-database.md}`, `docs/site/services-sdk/{commands,command-relay,command-compatibility,how-to/run-a-service-in-production}.md`, `docs/site/orchestration-runtime/how-to/{author-a-plugin.md:163,graceful-shutdown.md:48,218}`, `docs/content/concepts/durability.md:36`, `docs/content/starters/shop.md:107`, `packages/cli/README.md:13,153,266,468`, and `.agents/docs/README.md:59` (`N6`) so zero broken links or uncompilable snippets remain.
   - Preserve `.llm/tools/release/baselines/public-surfaces.json` as an intentional prior-release snapshot (refreshed at release cut; non-blocking `continue-on-error` in `.github/workflows/surface-diff.yml:98`) (`N10`).
3. **Regenerate Carriers & Shards:**
   - `deno task gen:agent-docs-prose`
   - `deno task gen:mcp-export-corpus --allow-dirty`
   - `deno task gen:assets-barrel`
   - `deno task gen:publish-assets`
   - `deno run --allow-read --allow-write --allow-run=git .llm/tools/validation/aspire-surface-manifest.ts`
   - Update `.github/scripts/ci-test-shards.json` to remove deleted test files and add `packages/database/tests/create-postgres-command-client_test.ts`, `packages/database/tests/mysql-connection-string_test.ts`, and `plugins/sagas/tests/runtime/saga-relay-cohort-postgres_test.ts`.

---

## Verification & Acceptance Plan

1. **Static & Doctrine Gates:**
   - `deno task check`
   - `deno task lint`
   - `deno task fmt:check`
   - `deno task quality:cli`
   - `deno task deps:check`
   - `deno task arch:check` + `deno run --allow-read --allow-run .llm/tools/fitness/check-doctrine.ts --root packages/database --text` (`FAIL=0, WARN=0`)
   - `deno task publish:dry-run`
   - `deno task check:assets-barrel`, `deno task check:publish-assets`, `deno task check:mcp-export-corpus`, `deno task check:agent-docs-prose`, `deno task check:aspire-version-parity`, `deno task check:netscript-jsr-specifiers`, `deno task check:scaffold-provider-boundary`, `deno task check:scaffold-versions`, `deno task release:preflight`
2. **Docs & Snippet Gates:**
   - `deno task docs:exports-drift`
   - `deno task docs:snippets`
   - `deno task docs:jsdoc-examples`
   - `deno task docs:readme-fences`
   - `deno task docs:maintenance` (`docs:links`, `docs:copy`, `docs:accuracy`, `docs:contract-derivation`, `maint:check-claude`)
   - `deno task --cwd docs/site build && deno task --cwd docs/site check:links && deno task --cwd docs/site check:caveats`
   - `DOCS_CHANNEL=next deno task --cwd apps/docs verify`
3. **Unit & Live PostgreSQL 18 Acceptance:**
   - Targeted unit suites across `packages/database`, `packages/database-drizzle` (including `split_test.ts` per `B4`), `packages/plugin`, `packages/auth-better-auth`, `packages/plugin-sagas-core` (including `provider-process_test.ts` per `B5`), `packages/service`, `packages/telemetry`, `packages/logger`, `packages/contracts`, `packages/plugin-notifications-core`, `packages/aspire`, `packages/mcp`, `packages/cli` (including `generate-plugin-service_test.ts` per `B8`), `plugins/{auth,sagas,workers,triggers,streams}`, `.llm/tools/testing/locked-fixture_test.ts`, `.llm/tools/docs/jsdoc-example-corpus_test.ts`, `.llm/tools/docs/jsdoc-example-compiler_test.ts`, and `.llm/tools/deps/check-private-lock-workspace_test.ts`.
   - Live PostgreSQL 18 DinD runs for:
     - `packages/database-drizzle-postgres/tests/postgres_live_test.ts` (`B4`)
     - `packages/database/tests/commands-postgres_test.ts` (recovery + legacy)
     - `packages/database/tests/commands-relay-postgres_test.ts` (recovery + legacy)
     - `plugins/sagas/tests/runtime/saga-relay-cohort-postgres_test.ts`
     - `plugins/sagas/tests/runtime/publish-process-postgres_test.ts`
     - `plugins/sagas/tests/runtime/projected-receipt-postgres_test.ts`
     - `packages/database-drizzle-postgres/tests/attribution_live_test.ts`
     - `packages/service/tests/drizzle-postgres-plugins_test.ts`
     - `packages/cli/tests/drizzle-w6-postgres_live_test.ts`
     - `packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts`
   - `deno task e2e:cli run scaffold.plugins --cleanup --format pretty` (local runtime smoke; full `scaffold.runtime` + `drizzle-engine-matrix` + native `command-postgres` + browser docs tests verified on hosted CI with `ci:full` label).
4. **Falsifiable W9 Grep Audits:**
   - `git grep -n -w DatabaseAdapter -- packages plugins` → **0 matches**
   - `git grep -n -E '\$disconnect|\$queryRaw\b' -- packages/ plugins/` → **0 matches** outside frozen benchmarks/changelogs/historical captures (`B8`)
   - `git grep -nE '(@prisma/|npm:prisma|prisma-adapter-mysql)' -- packages/ plugins/ resources/ deno.json deno.lock packages/fresh-ui/deno.lock` → **0 matches** (except explicitly allowed `drizzle-w6/w7-cli_test.ts` negative assertions asserting `!includes('@prisma/')`)
   - Full `git grep -in -E 'prisma|\$queryRawUnsafe|DatabaseAdapter<|db:generate' -- packages/ plugins/ resources/ deno.json deno.lock` reviewed line-by-line with zero unexplained matches.
5. **Independent Review Policy:**
   - Plan-Gate Pass 1: Claude Opus 5.6 (`xhigh`), read-only `delegate_task` (`CHANGES_REQUIRED` — `B1`–`B8`, `N1`–`N12` all remediated above). Pass 2+: Gemini Helium (`thought_level: "high"`).
   - Final PR `IMPL-EVAL` Pass 1: Claude Opus 5.6 (`xhigh`), read-only `delegate_task`. Pass 2+ & CI-repair delta audits: Gemini Helium (`thought_level: "high"`).
