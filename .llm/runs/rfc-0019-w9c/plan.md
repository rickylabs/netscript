# RFC 0019 W9c Plan — Prisma Decommissioning, Doctrine Closure & Lockfile Purge

- **Issue:** `Closes #2799` (`Part of #2789`, Milestone `37` `"Drizzle v1 Database Architecture"`).
- **Branch / Base:** `feat/drizzle-w9c-prisma-purge` targeting `next`.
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
6. Keep `packages/database/connection-strings/{postgres,mysql,mssql}.ts`, `packages/database/pg-fast.ts`, `packages/database/commands.ts`, and `packages/database/commands-postgres.ts` fully functional with zero `@prisma/*` dependencies.
7. Every hosted CI gate (`check-test`, `quality`, `command-postgres`, `drizzle-postgres-18`, `drizzle-engine-matrix`, `scaffold-runtime`, `scaffold-runtime-sqlite`, `scaffold-runtime-drizzle`, `Deploy docs site to Pages`, `breaking-migration`, `close-gate`) must pass 100%.

---

## Execution Slices

### Slice 1 — Delete `packages/prisma-adapter-mysql/` & Clean CLI Inventory / Fixtures

1. **Delete `packages/prisma-adapter-mysql/`** (`17` tracked files).
2. **CLI Package & Import Maps:**
   - `packages/cli/src/kernel/constants/jsr-specifiers.ts`: remove `'prisma-adapter-mysql'` from `NetscriptPackage` and `JSR_SPECIFIERS`.
   - `packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts`: remove `NETSCRIPT_PRISMA_ADAPTER_MYSQL`, `NETSCRIPT_DATABASE_SCRIPTS`, `NETSCRIPT_DATABASE_TESTING`, `NETSCRIPT_DATABASE_TRACING`.
   - `packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts`: set `SCAFFOLD_ENGINE_WORKSPACE_PACKAGES = {}` (remove `mysql: ['prisma-adapter-mysql']`).
   - `packages/cli/src/kernel/adapters/scaffold/import-resolver.ts`, `packages/cli/src/maintainer/adapters/local-import-resolver.ts`, `packages/cli/src/public/adapters/jsr-import-resolver.ts`: remove mappings for the four deleted keys above.
   - `packages/cli/src/maintainer/domain/local-packages.ts`: set `ENGINE_LOCAL_PACKAGE_PATHS = {}`.
   - `packages/cli/src/maintainer/adapters/packages-copier.ts`: remove `MYSQL_ADAPTER_PACKAGE` and `pruneMysqlAdapterFromDatabasePackage(...)`.
   - Update `packages/cli/src/maintainer/adapters/packages-copier_test.ts` and `packages/cli/src/kernel/templates/workspace/generators_test.ts`.
3. **Obsolete CLI Generated Template & Fixtures:**
   - Delete `packages/cli/src/kernel/assets/generated/database/postgres-connection-string.ts.template` and `.llm/tools/generate-postgres-connection-template.ts`.
   - Remove `databasePostgresConnectionString` / `postgres-connection-string.ts.template` from `packages/cli/src/kernel/assets/manifest.ts`, `.llm/tools/generate-cli-assets-barrel.ts`, `.llm/tools/generate-publish-assets.ts`, `.llm/tools/release/generated-outputs.ts`, and root `deno.json` `check:assets-barrel`.
   - Delete `packages/cli/tests/fixtures/postgres-normalizer/` (`README.md`, `deno.json`, `deno.lock`, `probe.ts`) and `packages/cli/tests/fixtures/install-saga-command-schema.ts`.
   - Update `.llm/tools/testing/locked-fixture_test.ts` to test multi-lock merging and `qualifyNpmSection` using non-Prisma packages from root/fresh-ui locks + a synthetic fixture lock (zero `@prisma/*` references).
   - Update `packages/cli/src/kernel/adapters/deploy/service/compile-service_test.ts` lines 214–270 to exercise real non-Prisma workspace npm packages (`drizzle-orm`, `@orpc/contract`, `@orpc/opentelemetry`, `ioredis`) in place of `@prisma/adapter-pg` / `@prisma/client`.

---

### Slice 2 — Decommission Prisma Shims & AP-3 `DatabaseAdapter` in `packages/database/`

1. **Delete legacy files & subpaths:**
   - `packages/database/adapters/{mod,postgres.adapter,mssql.adapter,mysql.adapter}.ts`
   - `packages/database/src/adapters/{postgres-driver-factory,prisma-poll-observation,prisma-tracing-attachment}.ts`
   - `packages/database/prisma-tracing.ts` (`./tracing`)
   - `packages/database/extensions/` (`./extensions`)
   - `packages/database/scripts/` (`./scripts`)
   - `packages/database/testing/` (`./testing`)
   - `packages/database/src/commands/adapters/prisma-transactions.ts` (`./commands/prisma`)
   - `packages/database/ports/database-client.ts` (`DatabaseAdapter<TClient>`, `DatabaseAdapterFactory`, `DatabaseConnectionOptions`, `DatabaseConnectionStatus`, `SharedDatabaseConfig`)
   - `packages/database/package.json` (move `"@opentelemetry/api": "catalog:"` to `packages/database/deno.json` `imports` alongside `"postgres": "npm:postgres@4.3.0"`)
   - Obsolete Prisma test suites & fixtures: `tests/adapter-contract_test.ts`, `tests/commands-generated-transaction_test.ts`, `tests/commands-prisma_test.ts`, `tests/migrate-artifacts_test.ts`, `tests/migrate-retry_test.ts`, `tests/plugin-migrations_test.ts`, `tests/postgres-adapter_test.ts`, `tests/postgres18_integration_test.ts`, `tests/prisma-attribution-postgres_test.ts`, `tests/prisma-attribution_test.ts`, `tests/prisma-poll-observation_test.ts`, `tests/prisma-tracing_test.ts`, `tests/saga-command-postgres_test.ts`, `tests/saga-status-upgrade.ts`, `tests/zod-crud-barrel_test.ts`, `tests/fixtures/command-store/{schema.prisma,bridge-relations.prisma,command-store.ts.template,prisma-attribution.ts.template,transaction-type.ts.template}`, `tests/fixtures/saga-command/`.
2. **Relocate retained dependency-free code (achieving <= 11 top-level entries & `WARN=0` under `check-doctrine.ts`):**
   - Move `adapters/connection-strings/tokenize-ado-net.ts`, `adapters/postgres-connection-string.ts`, `adapters/postgres-connection-string-error.ts` into `packages/database/connection-strings/` (updating `connection-strings/{postgres,ado-net}.ts` imports, exporting `AdoNetConnectionStringSyntaxError` from `connection-strings/{postgres,mysql,mssql}.ts`, and updating JSDoc `@example` from `@netscript/database/adapters/mssql` → `@netscript/database/connection-strings/mssql`).
   - Move `adapters/pg-fast.ts` into `packages/database/src/adapters/pg-fast.ts` (updating `pg-fast.ts` re-export and removing `PrismaPg` mention in JSDoc). Remove the now-empty `packages/database/adapters/` folder.
   - Create `packages/database/ports/transaction-options.ts` holding only the 3 pure types (`DatabaseProvider`, `IsolationLevel`, `TransactionOptions`) needed by `ports/mod.ts`, `ports/command-store.ts`, `ports/transaction-client.ts`, `commands.ts`, `commands-postgres.ts`, and `mod.ts`.
   - Retain `packages/database/src/adapters/postgres-connection-allocation.ts` (`allocateConnections`, `ConnectionPlan`, `Allocation`), re-exporting it from `mod.ts` and `commands-postgres.ts` (updating its JSDoc example and `tests/postgres-connection-allocation_test.ts`).
3. **Clean `packages/database/src/commands/adapters/`:**
   - `postgres-relay-recovery.ts`: remove `import { getGlobalTracingHelper, type TracingHelper } from '@prisma/instrumentation-contract'` and the `netscriptObserveNextDue` Prisma tracing hook; execute `read()` directly.
   - `postgres-command-errors.ts`: drop Prisma-only `PrismaClientKnownRequestError`/`DriverAdapterError` dependency; recognize 5-char PostgreSQL SQLSTATE codes (`error.code`, nested `error.cause.code`, and structured `{ cause: { originalCode } }` / `{ meta: { code } }` shapes) for `55P03` (busy), `40001`/`40P01` (retryable), and `42P01`/`42703` (missing recovery migration).
   - `create-postgres-command-store.ts` & `create-postgres-command-outbox-relay-store.ts`: replace the `prismaTransactions(prisma) from @netscript/database/commands/prisma` hint with `Pass a transaction-scoped client without root lifecycle methods.`.
   - `postgres-relay-wakeup.ts`: clean the comment referencing a lazy Prisma promise.
4. **Update `packages/database/mod.ts`, `ports/mod.ts`, `deno.json`, `README.md`, and remaining tests:**
   - `deno.json` exports exactly **11** clean subpaths: `.`, `./contracts`, `./ports`, `./ports/operations`, `./runtime`, `./connection-strings/postgres`, `./connection-strings/mysql`, `./connection-strings/mssql`, `./pg-fast`, `./commands`, `./commands/postgres`.
   - `mod.ts`: export narrow ports (`./ports/mod.ts`), contracts (`./src/contracts/mod.ts`), `allocateConnections` (`ConnectionPlan`, `Allocation`), `withTransaction`, `TransactionClientPort`, `parseConnectionString`, `buildPostgresConnectionString`, `buildMssqlConnectionString` (removing `enableInstrumentation`, `DatabaseAdapter*`, `PostgresAdapter*`, `jsonUtils`, `registerJsonFields`).
   - Update `tests/commands-postgres-errors_test.ts`, `tests/commands-recovery_test.ts`, `tests/postgres-connection-string_test.ts`, `tests/postgres-connection-allocation_test.ts`, `tests/postgres-notifier-context_test.ts`, `tests/pg-fast-and-unnest_test.ts`, and `packages/database/README.md`.

---

### Slice 3 — Purge Prisma Across Plugins, Sagas, Better Auth, Service, Telemetry, Logger, Contracts, Notifications, Aspire & MCP

1. **`packages/plugin/`:**
   - Delete `src/config/domain/migration-contribution.ts`, `src/abstracts/plugin-db-schema-contribution.ts`, `src/abstracts/plugin-migration-contribution.ts`.
   - Remove `DbSchemaContribution`, `MigrationContribution`, `PluginDbSchemaContribution`, `PluginMigrationContribution`, `databaseSchemas`, `migrations`, `withDbSchemas`, `withMigrations`, `VerifiableDbSchemaContribution`, `ExpectedDbSchema`, and `InstallSpec.prismaContract` across `packages/plugin/{mod.ts,src/**,tests/**}`.
   - Clean JSDoc in `src/service/presentation/create-plugin-service.ts`.
2. **`packages/auth-better-auth/` & `plugins/auth/`:**
   - `packages/auth-better-auth/src/better-auth.ts` & `mod.ts`: delete `prismaAdapter` import, `AUTH_PRISMA_MODEL_NAMES`, `BetterAuthPrismaClient`, `BetterAuthPrismaProvider`, and the Prisma branch of `NetscriptBetterAuthOptions` (making `NetscriptBetterAuthOptions = NetscriptBetterAuthDrizzleOptions`). Update `README.md` & tests.
   - `plugins/auth/`: delete `database/auth.prisma`, remove `"database/**/*.prisma"` from `deno.json`, remove `AUTH_PRISMA_CONTRACT` & `prismaContract` from `src/adapter/plugin.ts`, remove `betterAuthPrismaProvider` & Prisma fallback from `services/src/backend-registry.ts` (fail closed when Drizzle `ns_auth` space is missing for `better-auth`), and update `barrel.stub.ts`, `resources.test.ts`, `tests/scaffold/manifest_test.ts`, and `README.md`.
3. **`packages/plugin-sagas-core/` & `plugins/sagas/`:**
   - `packages/plugin-sagas-core/`:
     - Delete `src/stores/prisma-saga-{store,transition-store,command-retention}.ts`, `src/stores/prisma-saga-store{_test,_integration_test}.ts`, `tests/prisma-transition-{store,postgres}_test.ts`, `tests/fixtures/transition-store/{provider-fixture.ts,postgres-conformance.ts.template}` (retain `stderrTail` utility in `provider-process.ts` without `retryPrismaGenerate`, and migrate `saga-relay-cohort` in Slice 4).
     - Remove all `PrismaSaga*` / `isPrismaSagaStoreClient` exports from `src/stores/mod.ts`.
     - Update `src/stores/saga-store-backend.ts`: narrow `DurableSagaStoreBackend = 'kv' | 'database'` (`SAGA_STORE_BACKENDS = ['kv', 'database']`) and `SagaProjectionBackend = 'kv' | 'database' | 'none'` (`SAGA_PROJECTION_BACKENDS = ['kv', 'database', 'none']`). **Fail closed when value is `'prisma'`** with explicit error + `nextAction` guiding operators to `NETSCRIPT_SAGA_STORE=database` (or `kv`) and `netscript db adopt`.
     - Update `saga-store-backend_test.ts`, `saga-projection-backend_test.ts`, `tests/saga-transition-commit_test.ts`, `src/config/saga-config-schema.ts` JSDoc, and `README.md`.
   - `plugins/sagas/`:
     - Delete `database/{sagas.prisma,command-outbox.migration.sql,instance-status.migration.sql,command-outbox-partial-index.migration.sql,instance-status_test.ts}`, `services/src/{database-client.ts,database-client_test.ts,prisma-retention_test.ts}`, and `tests/runtime/fixtures/runner-prisma-client.ts`.
     - Remove `"database/**/*.prisma"` / `"database/**/*.migration.sql"` from `plugins/sagas/deno.json`; remove `.withDbSchemas(...)` & `.withMigrations(...)` from `src/public/mod.ts`; update `verify-plugin.ts` & `tests/public/manifest_test.ts`.
     - Remove `PrismaSagaInstanceProjection` / `PrismaSagaInstanceProjectionClient` from `src/runtime/saga-instance-projection.ts` & `src/runtime/mod.ts`; remove Prisma branches from `src/runtime/create-durable-saga-runtime.ts` & `src/runtime/saga-runner.ts` (for `projectionBackend === 'kv'` with `retention.requiresDatabaseArchive`, archive via Drizzle `createMultiDialectDrizzleSagaProjection`!).
     - Clean `services/src/{instance-query.ts,main.ts,drizzle-database-client.ts,routers/v1-{types,helpers,handlers}.ts}` & `streams/{producer,server}.ts`: rename `PrismaRecord` → `SagaInstanceDbRecord`, `SagaPrismaJson*` → `SagaJson*`, `hasPrismaSagaInstanceClient` → `hasSagaInstanceDbClient`, `mapPrismaRecordToInstance` → `mapDbRecordToSagaInstance`, `SagaStreamPrismaClient` → `SagaStreamDatabaseClient`, `SagasStreamMirrorOptions.database` + `resolveSagaInstanceQuery` `loadDatabase` (removing `loadPrisma`), wiring `startSagasStreamMirror({ database: query.database })`.
     - Update all sagas unit tests (`instance-query_test.ts`, `instance-read_test.ts`, `instance-status_test.ts`, `create-durable-saga-runtime_test.ts`, `saga-projection-atomic_test.ts`, `saga-projection-retention_test.ts`, `producer_reconciliation_test.ts`, `saga-canonical-backend_test.ts`, `saga-kv-only-runner_test.ts`, `tests/services/main_test.ts`) and `plugins/sagas/README.md`.
4. **`plugins/workers/`, `plugins/triggers/`, `plugins/streams/`:**
   - Delete `plugins/workers/database/workers.prisma` and `plugins/triggers/database/triggers.prisma`; remove `"database/**/*.prisma"` from their `deno.json` files.
   - Remove `.withDbSchemas(...)` from `plugins/workers/src/public/mod.ts`; update `plugins/workers/verify-plugin.ts`, `plugins/workers/tests/public/manifest_test.ts`, and `plugins/workers/services/src/routers/admin.ts`.
   - Remove `DbSchemaContribution` & `MigrationContribution` re-exports from `plugins/streams/src/public/mod.ts` (and `plugins/streams/mod.ts` if present).
5. **`packages/service/`, `packages/telemetry/`, `packages/logger/`, `packages/contracts/`, `packages/plugin-notifications-core/`, `packages/aspire/`, `packages/mcp/`:**
   - `packages/service/`: remove `$disconnect` from `ServiceDatabaseResource` (keep `close()` and `[Symbol.asyncDispose]()`); narrow `ServiceHealthDatabase = DbHealthPort` (remove `Database` `$queryRaw` legacy union); simplify `database-connectivity.ts` to strictly use `DbHealthPort.checkHealth()` (removing legacy `$queryRaw` / `deno task prisma:migrate` fallback); clean JSDoc & README; remove `@prisma/*` lines & `loadPrisma` from `packages/service/tests/drizzle-postgres-plugins_test.ts`; update service unit tests (`database-connectivity_test.ts`, `define-service_test.ts`, `health_test.ts`, `service-resources_test.ts`, `signal-exit_test.ts`, `auth/define-service-auth_test.ts`, `procedure-pipeline-stage1b-lifecycle_test.ts`, `db-execution-context_test.ts`, `type-assignability_test.ts`, `_fixtures/production-logging.ts`) to use `DbHealthPort` / `close()`.
   - `packages/telemetry/src/orpc/error-plugin.ts` & `packages/logger/orpc-plugin.ts`: remove `prismaFailure(...)` and `PrismaClientKnownRequestError` check (relying on `DbError` / `dbFailure`). Update any affected telemetry/logger tests.
   - `packages/contracts/`: rename `PrismaModelDelegate` → `PaginatedQueryModelDelegate` in `src/application/paginated-query.ts`, `query.ts`, `schemas/filters.ts`, `README.md`, and update `docs/site/reference/contracts/{index.md,examples_test.ts}`.
   - `packages/plugin-notifications-core/`: remove `adaptPrismaSqlClient` & `PrismaLikeSqlClient` from `src/adapters/postgres/{schema,mod}.ts`, update `README.md` & `tests/postgres_store_test.ts`.
   - `packages/aspire/`: narrow `SagaStoreBackend = 'kv' | 'database'` & `SagaProjectionBackend = 'kv' | 'database' | 'none'` in `config.ts`, remove `CONFIG_SECTIONS.PrismaStudio` in `constants.ts`, update `tests/config_test.ts` & `tests/_fixtures/appsettings.json`.
   - `packages/mcp/`: keep `hashPrismaSchemaFiles` strictly for `cmd === 'db adopt'` in `workspace-db-inventory.ts`; default `driver` fallback to `'drizzle'` when `cfg?.Driver` is omitted; clean `DbTargetSummary.driver` JSDoc in `db-control-plane-port.ts`.

---

### Slice 4 — Zero-Prisma `command-postgres` Conformance Suite

1. Create a lightweight pure-TS `packages/database/tests/fixtures/command-store/pg-command-client.ts` helper wrapping `postgres` (`npm:postgres@4.3.0`, already a direct dependency of `@netscript/database`) into `PostgresCommandClient & TransactionClientPort<PostgresCommandClient>`, honoring isolation levels (`ReadUncommitted`, `ReadCommitted`, `RepeatableRead`, `Serializable`), rejecting `Snapshot`, enforcing statement timeout (`SET LOCAL statement_timeout`), and isolating callback handles from root lifecycle methods.
2. Rewrite `packages/database/tests/commands-postgres_test.ts` and `packages/database/tests/commands-relay-postgres_test.ts` to run directly against real PostgreSQL via `pg-command-client.ts` (zero `prisma generate`, zero `@prisma/*`, zero temp lock synthesis), keeping 100% of C4/C5/recovery/legacy/LISTEN-NOTIFY assertions intact.
3. Migrate the Drizzle PostgreSQL saga atomic conformance + relay cohort + crash/restart HTTP process + projected receipt tests off Prisma:
   - Add full `assertAtomicTransitionConformance` + per-table rollback + relay cohort (`SagaEngine` + `createDrizzlePostgresSagaTransitionStore` + `createPostgresCommandOutboxRelayStore` + `createWorkerCommandOutboxSink` + `createCommandOutboxRelay`) coverage in `plugins/sagas/tests/runtime/saga-relay-cohort-postgres_test.ts` (deleting `packages/plugin-sagas-core/tests/saga-relay-cohort_test.ts` & `tests/fixtures/transition-store/saga-relay-cohort.ts.template`).
   - Rewrite `plugins/sagas/tests/runtime/publish-process-postgres_test.ts` and `plugins/sagas/tests/runtime/projected-receipt-postgres_test.ts` to use `nsSagasSpace` + `createDrizzlePostgresSagaTransitionStore` + `createDrizzlePostgresSagaProjection` + `createDrizzleSagaServiceDatabaseClient` + `pg-command-client.ts` (deleting the `.ts.template` Prisma fixtures).
4. Update `.llm/tools/command-postgres-conformance.sh` and `.github/workflows/command-postgres.yml`:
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

1. **Doctrine Closure:**
   - `.llm/harness/debt/arch-debt.md`:
     - Close `## packages/database — AP-17 / doctrine verdict Refactor` with passing `F-3`, `F-11`, `check-doctrine.ts --root packages/database` (`FAIL=0, WARN=0`), zero legacy adapters, zero `interfaces/`, and explicit Drizzle composition root evidence.
     - Close `## packages/database — AP-3 (DatabaseAdapter)` with zero matches from `git grep -n -w DatabaseAdapter -- packages plugins`, `F-5`/`F-3` evidence, and narrow-port consumer typechecks.
     - Close `## plugins/sagas — deferred Prisma SagaIdempotencyPort parity` as superseded/obsolete by `ns_sagas` Drizzle persistence and removal of `PrismaSagaStore`.
   - `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`:
     - Remove `packages/prisma-adapter-mysql` row and add removed-row provenance entry (`0ef13de359b1eb1cdd653ab4400ae57fd19644f6`, `2026-06-05`, ancestor of `main` & `next`; removed under RFC 0019 W9 / `#2799`, superseded by `@netscript/database-drizzle-mysql`).
     - Update `packages/database` verdict from `Refactor` → `Keep`.
     - Update denominator `55` → `54` and open remediations `six` → `five`.
   - `docs/architecture/doctrine/06-archetypes.md`: remove `packages/prisma-adapter-mysql` row.
2. **Docs & Reference Gate Hygiene (keeping `pages.yml` and `ci.yml` 100% green while deferring full prose rewrite to W10):**
   - Delete `docs/site/reference/prisma-adapter-mysql/` (`index.md`, `examples_test.ts`).
   - Update `.llm/tools/docs/check-exports-drift.ts`, `.llm/tools/docs/snippet-supports.ts`, `docs/site/_data/xref.ts`, `tools/docs-site/tour/catalog.mjs`, `docs/content/_data/coverage.json`, `docs/content/_data/coverage-owners.json`, and `.llm/tools/docs/copy-baseline.json`.
   - Update `docs/site/reference/database/index.md` (exact 11 subpaths, narrow ports, connection-strings, pg-fast, commands, `allocateConnections`), `docs/site/reference/contracts/{index.md,examples_test.ts}`, `docs/site/reference/{plugin,plugin-sagas-core,auth-better-auth}/index.md`, `docs/site/data-persistence/{database.md,how-to/use-a-second-database.md}`, and `docs/site/services-sdk/{commands,command-relay,command-compatibility,how-to/run-a-service-in-production}.md` so zero broken links or uncompilable snippets remain.
3. **Regenerate Carriers & Shards:**
   - `deno task gen:agent-docs-prose`
   - `deno task gen:mcp-export-corpus --allow-dirty`
   - `deno task gen:assets-barrel`
   - `deno task gen:publish-assets`
   - `deno run --allow-read --allow-write --allow-run=git .llm/tools/validation/aspire-surface-manifest.ts`
   - Update `.github/scripts/ci-test-shards.json` to remove deleted test files and add `plugins/sagas/tests/runtime/saga-relay-cohort-postgres_test.ts`.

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
   - Targeted unit suites across `packages/database`, `packages/plugin`, `packages/auth-better-auth`, `packages/plugin-sagas-core`, `packages/service`, `packages/telemetry`, `packages/logger`, `packages/contracts`, `packages/plugin-notifications-core`, `packages/aspire`, `packages/mcp`, `packages/cli`, `plugins/{auth,sagas,workers,triggers,streams}`, and `.llm/tools/testing/locked-fixture_test.ts` + `.llm/tools/deps/check-private-lock-workspace_test.ts`.
   - Live PostgreSQL 18 DinD runs for:
     - `packages/database/tests/commands-postgres_test.ts` (recovery + legacy)
     - `packages/database/tests/commands-relay-postgres_test.ts` (recovery + legacy)
     - `plugins/sagas/tests/runtime/saga-relay-cohort-postgres_test.ts`
     - `plugins/sagas/tests/runtime/publish-process-postgres_test.ts`
     - `plugins/sagas/tests/runtime/projected-receipt-postgres_test.ts`
     - `packages/database-drizzle-postgres/tests/attribution_live_test.ts`
     - `packages/service/tests/drizzle-postgres-plugins_test.ts`
     - `packages/cli/tests/drizzle-w6-postgres_live_test.ts`
     - `packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts`
   - `deno task e2e:cli run scaffold.plugins --cleanup --format pretty` (local runtime smoke; full `scaffold.runtime` + `drizzle-engine-matrix` + native `command-postgres` verified on hosted CI with `ci:full` label).
4. **Falsifiable W9 Grep Audits:**
   - `git grep -n -w DatabaseAdapter -- packages plugins` → **0 matches**
   - `git grep -nE '(@prisma/|npm:prisma|prisma-adapter-mysql)' -- packages/ plugins/ resources/ deno.json deno.lock packages/fresh-ui/deno.lock` → **0 matches** (except explicitly allowed `drizzle-w6/w7-cli_test.ts` negative assertions asserting `!includes('@prisma/')`)
   - Full `git grep -in -E 'prisma|\$queryRawUnsafe|DatabaseAdapter<|db:generate' -- packages/ plugins/ resources/ deno.json deno.lock` reviewed line-by-line with zero unexplained matches.
5. **Independent Review Policy:**
   - Plan-Gate Pass 1: Claude Opus 5.6 (`xhigh`), read-only `delegate_task`. Pass 2+ (if needed): Gemini Helium (`thought_level: "high"`).
   - Final PR `IMPL-EVAL` Pass 1: Claude Opus 5.6 (`xhigh`), read-only `delegate_task`. Pass 2+ & CI-repair delta audits: Gemini Helium (`thought_level: "high"`).
