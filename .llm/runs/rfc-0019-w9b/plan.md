# Plan — RFC 0019 W9b (`Refs #2799`): Default Drizzle CLI Scaffold, Legacy Prisma CLI Removal & Core E2E Migration

## Goal & Scope
Switch default NetScript CLI scaffolding (`netscript init`, `netscript db add`, Aspire config/helpers, service & plugin scaffolding, `plugin new`) from Prisma to Drizzle ORM v1 across all five engines (`postgres`, `mysql`, `mssql`, `sqlite`, `turso`), compose installed plugin Drizzle spaces end-to-end into runtime, `AutoMigrate`, and role grants, delete obsolete CLI Prisma templates/generators/scanners/writers/consumer-refresh glue while retaining `netscript db adopt`, and migrate all core CLI E2E suites (`scaffold.runtime`, `scaffold.runtime.sqlite`, `scaffold.static`, `scaffold.plugins`, `scaffold.runtime.drizzle`) onto default Drizzle scaffolding.

**Explicit Non-Goals (owned by W9c, `Closes #2799`):**
- No deletion of `packages/prisma-adapter-mysql/` or changes to root `deno.json` / maintained lockfiles (`deno.lock`, `packages/cli/e2e/fixtures/*/deno.lock`).
- No removal of Prisma shims or `DatabaseAdapter<TClient>` from `packages/database/`, `packages/service/`, `packages/plugin*`, `plugins/*`, `packages/auth-better-auth/`, `packages/telemetry/`, or `packages/config/`.
- No changes to `.llm/harness/debt/arch-debt.md` or `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`.
- No edits to frozen `packages/mcp/benchmarks/questions/`.

---

## Step 1 — Switch Default CLI Scaffolding, Multi-DB Composition & Aspire Helpers to Drizzle-Only

1. **Domain & engine providers:**
   - `packages/cli/src/kernel/domain/db-engine.ts`: narrow `DatabaseDriver = 'drizzle'` and `DB_DRIVERS = ['drizzle'] as const`; add optional `readonly spaceId?: string` to `DbOperationRequest`; remove `PrismaProvider`, `prismaProvider`, and Prisma-only `EngineCapabilities` (`hasZodGeneration`, `hasPrismaFormat`, `clientEntrypoint`).
   - `packages/cli/src/kernel/adapters/database/providers/{postgres,mysql,mssql,sqlite,turso}.provider.ts`: remove `prismaProvider` and legacy Prisma `capabilities`.
2. **Init, `db add`, multi-DB config-key resolution (`B5`), workspace, and service scaffolding:**
   - `packages/cli/src/kernel/application/scaffold/validate-init.ts`: default `databaseDriver = 'drizzle'`; fail closed with actionable `netscript db adopt` message if `'prisma'` is passed; rename `PRISMA_MODEL_NAME_PATTERN` → `MODEL_NAME_PATTERN`.
   - `packages/cli/src/public/features/init/run-init-command.ts`, `packages/cli/src/maintainer/features/init/init-command.ts`, `packages/cli/src/public/features/db/add/add-db-command.ts`: reject `--database-driver prisma` fail-closed with actionable `netscript db adopt` message; default `'drizzle'`.
   - **`B5` multi-DB `plan-db-add.ts`, `add-db.ts`, `workspace-mutator.ts`, and `drizzle-scaffolder.ts`:**
     - `plan-db-add.ts`: inspect existing databases from `appsettings.json` (when present) before planning:
       - Default `configKey` to `request.configKey` when `--name` is supplied; otherwise `'main'` ONLY when zero databases are configured, and `engine` (e.g., `mysql`, `sqlite`, `postgres`, `mssql`, `turso`) when a database already exists.
       - Validate BEFORE writing any files (`add-db.ts`) that `configKey` does not already exist in `appsettings.json` (and fail closed if colliding, leaving zero half-written workspace files on disk).
     - Introduce a deterministic `regenerateDatabaseFacade(projectRoot, fs, scaffolder)` helper invoked by `DatabaseWorkspaceMutator` after `db add` and `db remove` (and by `DrizzleScaffolder` for initial scaffold) that reads all configured databases from `appsettings.json`, writes `database/registry.ts` composing every configured target + its `registeredSpaces` (with `primaryTarget` set to `PrimaryDatabase`), and writes `database/mod.ts` exporting `db`, `AppDb`, `close`, `appSchema`, `appSpace`, `database`, `primaryTarget`, and `spaces`.
     - `packages/cli/src/kernel/adapters/database/scaffolder.ts`: delegate directly to `DrizzleScaffolder`; remove all legacy Prisma placeholder/schema/script generation.
     - `packages/cli/src/kernel/adapters/database/workspace-mutator.ts`: always emit Drizzle `appsettings.json` database blocks (`AutoMigrate`, `AutoSeed`, `RoleScoped` on server engines, `DataPath`, zero `Tools['prisma-studio']`) and regenerate `database/registry.ts` + `database/mod.ts` on add/remove.
   - `packages/cli/src/kernel/application/scaffold/workspace-init.ts`, `packages/cli/src/kernel/templates/workspace/deno-json.ts`, `packages/cli/src/kernel/templates/service/generate-service-deno-json.ts`, `packages/cli/src/kernel/adapters/service/scaffolder.ts`: always emit Drizzle `@database/dto` + `@database/zod`, Drizzle service `deno.json` (active engine adapter only), `generateDrizzleServiceMain`, and `generateDrizzleServiceRepository`.
   - `packages/cli/src/kernel/templates/drizzle/generate-drizzle-service.ts`: move `toDtoRow(...)` (`entitySchema.parse`) outside `database.spaces.app.execute(...)` across all dialect branches so validation errors are not wrapped in `DbError`.
3. **Aspire `appsettings.json` & helpers:**
   - `packages/cli/src/kernel/templates/aspire/generate-appsettings.ts`, `generate-standalone-appsettings.ts`, `packages/cli/src/kernel/application/scaffold/render-ts-apphost.ts`: remove Prisma `buildDatabaseBlock` and `prisma-studio` tool branches; always emit Drizzle database blocks (`key: 'main'`) and `Tools: {}`.
   - `packages/cli/src/kernel/templates/aspire/helpers/helpers-generator-pipeline.ts`: default `databaseDriver = 'drizzle'`, always compute `databaseWritePaths`, remove `hasLegacyPrismaStudio`.
   - `packages/cli/src/kernel/templates/aspire/helpers/register/database-permissions.ts`: remove legacy Prisma SQLite `--allow-ffi` branch (only Turso `Local`/`Sync` adds `--allow-ffi`).
   - `packages/cli/src/kernel/templates/aspire/helpers/register/register-infrastructure-database.ts`: remove `hasLegacyPrismaStudio` parameter (Postgres always emits explicit-start `.withPgWeb()` unless `Studio: 'none'`).
   - `packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-tools.ts` & `packages/cli/src/kernel/assets/generated/aspire/helpers/generate-register-tools-1.ts.template`: remove `prisma-studio` special case (`resolvePrismaStudioWorkdir`).
   - `packages/cli/src/kernel/assets/generated/aspire/helpers/generate-db-cli-mode-1.ts.template` & `packages/cli/src/kernel/assets/aspire/helpers/run-tool.ts.template`: remove `PRISMA_DB_CLI_COMMANDS` and `NETSCRIPT_PRISMA_*` keys; emit Drizzle commands and `NETSCRIPT_DB_OPERATION` / `NETSCRIPT_DB_TARGET` / `NETSCRIPT_DB_MIGRATION_NAME` / `NETSCRIPT_DB_SPACE`, forwarding `NETSCRIPT_DB_MIGRATION_NAME` and `NETSCRIPT_DB_SPACE` in `runTool(...)` env (`B7`) and resolving `db:${taskOperation}` directly.

---

## Step 2 — Drizzle Initial Kit Snapshot, Canonical Snapshot Parity & Representative Seed / Handoff

1. **Authentic Drizzle Kit v1 initial snapshot (`0001_init`) + canonical `snapshot.json` (`N5`, `N6`):**
   - `packages/cli/src/kernel/templates/drizzle/generate-drizzle-workspace.ts`:
     - Add deterministic `buildInitialKitSnapshotJson(engine, tableName)` returning authentic Drizzle Kit v1 snapshot JSON (`postgres` v10 with `footprints` + `ddl`, `sqlite`/`turso` v7, `mysql` v6, `mssql` v2) and include `kitSnapshotJson` in `DrizzleAppSpaceBundle`.
     - Emit `snapshotJson` in the exact canonical `{ version: 1, dialect, space, tables: { [tableName]: { columns: { [col]: { type, notNull } } } } }` form (matching `buildSpaceSnapshotJson` in `control-plane-adapter.ts` and generated `scripts/migrate.ts` — omitting extra `primaryKey`/`default` keys so no-change `db generate` writes zero bytes, `N6`).
     - Emit `database/<engine>/spaces/registry.generated.ts` exporting `registeredSpaces = [appSpace] as const` and re-export `registeredSpaces` from `database/<engine>/mod.ts` (`B1`).
   - `packages/cli/src/kernel/adapters/database/drizzle/drizzle-scaffolder.ts`: write `spaces/app/migrations/0001_init/migration.sql`, `spaces/app/migrations/0001_init/snapshot.json`, and `spaces/registry.generated.ts` during scaffold.
   - Add unit test covering all five engines (`postgres`, `sqlite`, `turso`, `mysql`, `mssql` — `N5`) proving `runKit({ operation: 'generate', ... })` returns `{ status: 'no_changes' }` on a fresh scaffold with zero file rewrites (`N6`) and emits a clean `ALTER TABLE ... ADD COLUMN` after adding a column to `spaces/app/schema.ts`.
2. **Representative sample records (`Seed <Model>`) + `.netscript/sample-seed.json` handoff (`B2`, `N3`, `N4`):**
   - `packages/cli/src/kernel/templates/drizzle/generate-drizzle-scripts.ts` & `generate-drizzle-non-pg-scripts.ts`:
     - Embed `createSampleRecords()` (40 deterministic rows from `TEMPLATE_KEYS.serviceSampleRecords`, reversed so newest gets highest ID, with `Seed ${modelName}` as the representative record).
     - Insert all 40 rows with explicit dialect-typed `createdAt` values (`N3`):
       - **Postgres:** `new Date(sample.createdAt)` bound into typed Drizzle `d.insert(appSchema.<tableSymbol>).values(...)` (`timestamptz(3)`).
       - **MySQL:** `new Date(sample.createdAt)` bound into typed Drizzle `d.insert(appSchema.<tableSymbol>).values(...)` (`datetime(3)`).
       - **MSSQL:** `new Date(sample.createdAt)` bound into typed Drizzle `d.insert(appSchema.<tableSymbol>).values(...)` (`datetime2(3)`).
       - **SQLite / Turso:** ISO string `sample.createdAt` bound into typed Drizzle `d.insert(appSchema.<tableSymbol>).values(...)` (`text`).
     - After committing the seed (or observing `already_seeded` in `manual` mode / fresh seed in `on-empty` mode), atomically publish `new URL('../../../.netscript/sample-seed.json', import.meta.url)` (`{ version: 1, seedId: crypto.randomUUID() }` via temp file + `Deno.link` no-clobber + UUID v4 validation), preserving `__ns_seeds` idempotency, `CI`/`production` skip behavior on `on-empty`, and JSON `SeedRunResult` output.
   - `packages/cli/src/kernel/adapters/database/drizzle/role-and-seed-adapter.ts`:
     - **`B2`:** Compute absolute `handoffDir = resolve(options.workspaceDir, '..', '..', '.netscript')` and pass `--allow-write=${handoffDir}` for server engines (`postgres`, `mysql`, `mssql`), `--allow-write` for file-backed engines (`sqlite`, `turso`), and `--allow-sys` for `mssql` (`N4`).
     - **`N3`:** Update the direct-fallback PG seed (`role-and-seed-adapter.ts:394-398`) to seed the same 40 `createSampleRecords()` rows (starting with `Seed ExampleRecord`) so fallback and workspace script paths agree.
   - Update `packages/cli/tests/drizzle-w6-postgres_live_test.ts` seed row count (`rtCount === 40`, asserting `'Seed Order'` exists) and migrate `packages/cli/src/kernel/adapters/database/sample-records_test.ts` onto `generateDrizzleSeedScript`.

---

## Step 3 — Drizzle CLI Verbs, Plugin Space Wiring (`B1`, `B6`, `B7`, `B9`) & Legacy Prisma Deletion

1. **Unified Drizzle CLI verbs, `--name`/`--space` forwarding (`B7`), `--db all` (`N2`), `db resolve` (`N1`), and shared target resolver (`B5`):**
   - `packages/cli/src/kernel/adapters/database/workspace-resolver.ts`: extract shared `findConfiguredDatabase(databases, targetArg)` (matching `configKey` → `databaseName` → unambiguous unique `engine`) used by BOTH `DbWorkspaceResolver.resolveTarget` AND `packages/cli/src/kernel/adapters/plugin/db-integration.ts` (`B5`); remove `'prisma'` driver fallback (`driver: 'drizzle'`).
   - `packages/cli/src/public/features/db/operations/db-operation-command.ts` & `drizzle-cli-runtime.ts`:
     - Add `init` (maps to Drizzle `migrate`), `validate` (maps to offline Drizzle `check`), and `introspect` (maps to Drizzle `pull`) to Drizzle dispatch alongside `plan`, `generate`, `migrate`, `deploy`, `push`, `check`, `status`, `seed`, `reset`, `pull`, `sync`, `dto-emit`, `doctor`, `studio`.
     - **`N1`:** Fail closed on `resolve-applied` / `resolve-rolled-back` (`db resolve`) with `DbError('db.capability.unsupported', ...)` and actionable Drizzle guidance (`db check --live` / `db plan` / `db migrate`).
     - **`N2`:** When `target.kind === 'all'`, execute across every database in `target.databases` sequentially (stopping on first failure) rather than only `target.databases[0]`.
     - **`B7`:** Forward both `migrationName` and `spaceId` into `DbOperationRunner.execute(...)` when `routeViaAspire === true`; update `operation-runner-helpers.ts` (`buildDbTaskEnv`) to emit `NETSCRIPT_DB_OPERATION`, `NETSCRIPT_DB_TARGET`, `NETSCRIPT_DB_MIGRATION_NAME`, and `NETSCRIPT_DB_SPACE`; update `generate-drizzle-scripts.ts` & `generate-drizzle-non-pg-scripts.ts` so `--generate` reads `--name` / `NETSCRIPT_DB_MIGRATION_NAME` and `--space` / `NETSCRIPT_DB_SPACE` (targeting the matching space in `registeredSpaces`!).
     - Preserve `DbOperationRunner`'s bounded `ASPIRE_CLI_START_TIMEOUT` health wait on `database.configKey` for Aspire-routed `init` / `migrate` (`#1720 A4` / `verify-typed-db-phase-b.ts`).
     - Update command help text in `init-db-command.ts`, `generate-db-command.ts`, `studio-db-command.ts` to Drizzle wording (keeping `db adopt` intact).
2. **Plugin Drizzle space installation, runtime composition & removal (`B1`, `B6`, `B9`, `N7`):**
   - **DELETE** `packages/cli/src/kernel/adapters/plugin/prisma-declaration-scanner.ts` and `prisma-schema-writer.ts`.
   - **`B1` + `B6` (`db-integration.ts`, `plugin-schema-fragments.ts`, `install-plugin.ts`, `install-local-plugin.ts`, `verify-jsr-package-integrity.ts`, `remove-plugin.ts`, `plugin-removal-plan.ts`):**
     - `provisionDatabaseIfNeeded` provisions a Drizzle database (`driver: 'drizzle'`, `configKey` via shared `B5` rule).
     - Replace `.prisma` fragment resolution (`requiresPackageSchemaFragments` / `resolvePluginSchemaFragments` / `copyPluginSchemasToRootDb`) with **Drizzle space contribution installation**:
       - Determine whether the plugin declares database spaces using `manifest.capabilities.hasDatabaseMigrations` (plus conditional activation when `manifest.databaseRequirement` is set — e.g. `auth` activates only for `better-auth`), regardless of whether `source.kind` is `'local'` or `'jsr'` (`B6` fix: do NOT return `[]` for local plugins without `databaseRequirement`!).
       - Resolve the plugin's dialect space directory `database/<dialect>/` (mapping `turso -> sqlite`) containing `{schema.ts, dto.ts, migrations.generated.ts, space.generated.ts}` (from local path or SHA-256 verified JSR package metadata via `fetchJsrPackageDatabaseSpaces`).
       - **Fail closed (`B6`):** If a plugin declares database migrations/spaces and targets a DB, throw `ScaffoldValidationError` if `database/<dialect>/space.generated.ts` is missing; return `[]` ONLY when the plugin declares no database space (or conditional `databaseRequirement` is inactive).
       - Parse the declared `spaceId` from `space.generated.ts` (`defineDbSpace("<spaceId>", ...)`), copy `{schema.ts, dto.ts, migrations.generated.ts, space.generated.ts}` into `database/<engine>/spaces/<spaceId>/`, write canonical `snapshot.json` via `buildSpaceSnapshotJson(spaceId, engine, migrationsSql)`, reject conflicting `spaceId` owned by a different plugin, and **regenerate `database/<engine>/spaces/registry.generated.ts`** (`B1`)!
       - **Record owned `spaceIds` in plugin install state** so `removePlugin` (`plugin-removal-plan.ts` + `remove-plugin.ts`) snapshots and removes `database/<engine>/spaces/<spaceId>/` and regenerates `database/<engine>/spaces/registry.generated.ts` cleanly on uninstall (`B1`)!
     - **`B1` runtime consumption:** `database/<engine>/scripts/migrate.ts` (`generate-drizzle-scripts.ts` & `generate-drizzle-non-pg-scripts.ts`) imports `registeredSpaces` from `'../spaces/registry.generated.ts'` (feeding `port.plan/apply`, `--reset`, and `provisionScopedRoles(target, ownerUrl, registeredSpaces.map(sp => sp.id))`); `database/registry.ts` mounts `[...registeredSpaces]` on `defineDatabase({ spaces: { [target]: [...registeredSpaces] } })` so `db.spaces.ns_sagas`, `db.spaces.ns_triggers`, etc., are live at runtime and granted to `netscript_tenant_runtime`!
   - **`B9` (`new-plugin-use-case.ts`) & plugin scaffolder (`generate-plugin-db-schema.ts`, `generate-plugin-mod.ts`, `plugin/scaffolder.ts`):**
     - `packages/cli/src/public/features/plugins/new/new-plugin-use-case.ts`: replace `database/${descriptor.name}.prisma` and `'database/**/*.prisma'` with Drizzle space scaffold `database/postgres/space.ts` and `'database/**/*.ts'` publish include (updating tests).
     - `generate-plugin-db-schema.ts` & `generate-plugin-mod.ts` & `plugin/scaffolder.ts`: scaffold Drizzle `database/space.ts` and emit `.withDatabaseSpaces([{ id: 'ns_<snake>', dialect: 'postgres', module: './database/space.ts', export: 'space' }])` in `mod.ts`.
   - **`N7` (Saga backend & projection types):**
     - Update `SagaStoreBackend = 'kv' | 'database'` in `packages/cli/src/kernel/domain/plugin-kind.ts`.
     - Update `Projection: { Backend: SagaStoreBackend }` in `packages/cli/src/kernel/adapters/plugin/appsettings-entry-builders.ts`.
     - Update `--saga-store-backend` in `packages/cli/src/public/features/plugins/install/install-plugin-command.ts` and `packages/cli/src/local/features/plugins/install/install-local-plugin-command.ts` to accept `'kv' | 'database'` and fail closed on `'prisma'` with actionable migration message.
3. **Delete legacy CLI Prisma templates, scripts, consumer-refresh glue & compile scanners (Ledger #8, #9, #14; `N9`):**
   - **DELETE** assets:
     - `packages/cli/src/kernel/assets/database/{schema.prisma,seed.ts,zod-generator.config.json,connection-helpers.ts}.template`
     - `packages/cli/src/kernel/assets/database/scripts/{fix-zod-imports,generate-zod,migrate,patch-prisma-client}.ts.template`
     - `packages/cli/src/kernel/assets/generated/database/{generate-engine-mod-1,generate-prisma-config-1}.ts.template`
     - `packages/cli/src/kernel/assets/generated/plugins/generate-plugin-db-schema-1.ts.template`
     - `packages/cli/src/kernel/assets/service/{main.ts.template,adapters/prisma-entity-repository.ts.template}`
     - *(Keep `packages/cli/src/kernel/assets/generated/database/postgres-connection-string.ts.template` intact for `check:assets-barrel` until W9c.)*
   - **DELETE** templates & Prisma-only tests:
     - `packages/cli/src/kernel/templates/database/{database-generators,generate-database-seed,generate-db-deno-json,generate-db-mod,generate-engine-mod,generate-prisma-config}.ts`
     - `packages/cli/src/kernel/templates/database/{generate-database-seed_test,generators_test,prisma-attribution-postgres_test,prisma-config-env_test,dependency-currency_test}.ts`
     - Rewrite `packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts` to test Drizzle PG normalizer usage (`generateDrizzleMigrateScript`, `generateDrizzleSeedScript`, `generateDrizzleDatabaseDenoJson`) against `@netscript/database/connection-strings/postgres` without any Prisma client stubs.
   - **DELETE** `packages/cli/src/kernel/adapters/database/operations/refresh-generated-client-consumers{,_test}.ts`; remove consumer refresh from `operation-runner.ts`; update `operation-runner-helpers.ts`, `workspace-task-runner.ts`, and their tests to use Drizzle `db:<op>` tasks, `NETSCRIPT_DB_*` env vars, and `drizzleTargetEnvKey`.
   - **Clean deploy/compile & Windows modules (Ledger #9, `N9`):**
     - Retain `compile-bundler.ts` (`bundleTarget`); update comments in `compile-bundler.ts`, `compile-profiles.ts`, `compile-runner.ts`, `v8-profiles.ts`, `servy-environment.ts`.
     - Remove `scanPrismaWasmEngines` and `wasmEngines` across `compile-bundler.ts`, `compile-runner.ts`, `compile-worker-includes.ts`, `compile-target.ts`, and `compile_container_test.ts` (`N9`), and remove generated-Prisma staging rewrite from `service-graph.ts` (updating `compile-service_test.ts` and `service-graph_test.ts`).
   - Update `packages/cli/src/kernel/assets/manifest.ts`, regenerate `embedded.generated.ts` (`deno task gen:assets-barrel`), refresh `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv`, and refresh `.github/scripts/ci-test-shards.json` (`N11`).
   - **RETAIN intact:** `prisma-schema-parser.ts`, `adopt-reconciler.ts`, `adopt-sql-builder.ts`, `plugin-adopt-catalog.ts`, `adopt-prisma-database.ts`, `adopt-db-command.ts`, and all `db adopt` tests.

---

## Step 4 — Migrate Core E2E Suites & CLI Tests to Default Drizzle (`B3`, `B4`, `B8`, `N8`)

1. **Core E2E target, readiness, diagnostic & probe alignment (`packages/cli/e2e/`):**
   - **`B3`:** Update `packages/cli/e2e/src/application/gates/scaffold/service-client-runtime-probe.ts` (`assertGeneratedServiceSchemaReady`) and `packages/cli/e2e/tests/application/gates/service-client-runtime-probe_test.ts` to require Drizzle DTO output (`database/<engine>/spaces/app/dto.ts`) instead of Prisma `schema/.generated/zod/crud.ts`.
   - **`B4`:**
     - `packages/cli/e2e/src/application/gates/scaffold/runtime/evidence/resource-command.ts` & `runtime-gates.ts`: separate `databaseResource` (`'main'`) from `databaseEngine` (`'postgres' | 'sqlite'`) so `${databaseResource}-cli` targets `'main-cli'` while SQLite cleanly excludes the container resource from `expectedResources`.
     - `packages/cli/e2e/src/application/gates/scaffold/runtime/listener-unreachable-fixture.ts:287-290` & `listener-readiness-gates.ts` & `prepare-readiness-fixture.ts`: align Postgres listener fault expectation to `resource: 'main'`, `realHealthCheckKey: 'main_listener'`, `healthCheckKey: TEST_ONLY_POSTGRES_HEALTH_KEY`.
   - **`N8`:** Add `'main'` to `NAMES` in `packages/cli/e2e/src/application/gates/scaffold/runtime/evidence/invocation-diagnostic.ts:8-17`.
   - `packages/cli/e2e/src/domain/cli-surface.ts`, `runtime-gates.ts`, `runtime/verify-typed-db-phase-b.ts`, `runtime/runtime-scripts.ts`, `verify-live-db-endpoint.ts`, `verify-db-status-preserves-apphost.ts`: align logical database resource/target to `'main'` (`main`, `main_listener`, `main_auth`, `main-cli`, `RoleScoped` runtime `DATABASE_URL` port check on `users`). Update `suite-registry_test.ts`, `listener-readiness-gates_test.ts`, `listener-unreachable-fixture_test.ts`, `prepare-readiness-fixture_test.ts`, `readiness-disagreement_test.ts`.
   - `packages/cli/e2e/src/application/gates/scaffold/runtime/{credential-readiness-gates,credential-secret-surfaces,dashboard-resource-masking,verify-credential-rejection}.ts` & `credential-readiness_test.ts`: default `target: 'main'`, `roleScoped: true`, `hasPrismaStudio: false`; remove dead `prisma-studio` `/bff` assertions while preserving `#1726` wrong-credential rejection, `#2259` Dashboard masking on `users`, and `/proc/<pid>/environ` `netscript_tenant_runtime` verification.
   - **`B8`:** `packages/cli/e2e/src/application/gates/scaffold/database-gates.ts` & `verify-db-migration-artifacts.ts`:
     - `GATE.DATABASE_CODEGEN`: runs `netscript db check --project-root <root> --db main` (plain `db check` — offline by default, NO `--offline` flag!).
     - `GATE.DATABASE_MIGRATION_ARTIFACTS`: mutates `database/postgres/spaces/app/schema.ts`, runs headless + TTY `netscript db generate --name w2_headless` / `w2_tty` against the running AppHost (proving `B7`!) + `netscript db migrate`, verifies `db deploy` no-op control, verifies no-change `db generate` writes zero new artifacts (`N6`), and verifies `db check --live` + `db status`.
   - `packages/cli/e2e/suites/scaffold/capability-suites.ts`: verify `scaffold.runtime`, `scaffold.runtime.sqlite`, `scaffold.service`, `scaffold.contracts`, `scaffold.infrastructure`, `scaffold.plugins` all pass on default Drizzle scaffolding.
2. **CLI unit & integration tests:**
   - Update affected tests across `packages/cli/src/**`, `packages/cli/tests/**`, and `packages/cli/e2e/tests/**` to match the Drizzle-only default contract.
   - Add dedicated tests for:
     - `B1`: Live PG 18 plugin space runtime verification (`sagas --saga-store-backend database` + `triggers` -> `migrate.ts` with `RoleScoped` -> `ns_sagas` & `ns_triggers` schemas created + `netscript_tenant_runtime` DML verified + `db.spaces.ns_sagas` mounted + `plugin remove` cleans space directory and `registry.generated.ts`).
     - `B5`: Multi-DB `db add` (default `main` + second engine `mysql` without `--name` + pre-write collision rejection leaving zero partial files + multi-DB `registry.ts` composition + `plugin install --db postgres` reusing `main`).
     - `B7`: Aspire-routed `db generate --name <custom> --space <space>` forwarding.
     - `N5`/`N6`: All 5 engines (`postgres`, `sqlite`, `turso`, `mysql`, `mssql`) fresh scaffold `runKit` `no_changes` with byte-identical `snapshot.json` + clean incremental `ALTER TABLE`.

---

## Step 5 — Verification Gates

1. **Static & unit gates:**
   - `deno task check` (0 errors)
   - `deno task lint` (0 errors)
   - `deno task quality:cli` (0 lint / 0 fmt findings)
   - `deno task check:assets-barrel` (exit 0)
   - `deno task check:aspire-version-parity` (exit 0)
   - `deno task arch:check`, `deno task check:scaffold-versions`, `deno task check:scaffold-provider-boundary`, `deno task check:netscript-jsr-specifiers`, `deno task deps:check`, `deno task publish:dry-run`
   - Full `packages/cli/` unit test suite (`deno test -A --unstable-kv packages/cli/src/ packages/cli/tests/ packages/cli/e2e/tests/`)
2. **Live runtime & PostgreSQL 18 gates:**
   - `DRIZZLE_POSTGRES_URL=... deno test -A --unstable-kv packages/cli/tests/drizzle-w6-postgres_live_test.ts packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts` (including new `B1` live PG 18 plugin space + `netscript_tenant_runtime` test!)
   - `deno task e2e:cli run scaffold.service --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.contracts --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.plugins --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.userland-install --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.runtime.sqlite --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` (full Postgres + Aspire 17 merge-readiness gate!)
   - `deno task e2e:cli run scaffold.runtime.drizzle --cleanup --format pretty`
   - Clean-clone README fixture check (`packages/cli/e2e/src/application/gates/scaffold/verify-clean-clone-readme.ts`)
3. **Scoped CLI grep audit:**
   - Verify remaining `prisma` hits in `packages/cli/src/` are strictly confined to `db adopt` (`prisma-schema-parser.ts`, `adopt-reconciler.ts`, `adopt-sql-builder.ts`, `plugin-adopt-catalog.ts`, `adopt-prisma-database.ts`, `adopt-db-command.ts`), fail-closed rejection messages (`--database-driver prisma`, `--saga-store-backend prisma`), and `W9c`-deferred `prisma-adapter-mysql` release-package inventory constants.
4. **Evaluator passes:**
   - Plan-Gate Pass 1: Claude Opus 5.6 (`xhigh`) → Pass 2: Gemini Helium (`high`).
   - Final PR `IMPL-EVAL` Pass 1: Claude Opus 5.6 (`xhigh`) → Pass 2+ (if needed): Gemini Helium (`high`).
   - Hosted CI (`ci:full`): 100% green across all required + scaffold + PostgreSQL conformance lanes, 0 unanswered review threads before squash-merge into `next`.
