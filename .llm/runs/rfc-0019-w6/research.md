# RFC 0019 W6 Research — PG 18 CLI Verbs, `db adopt`, `AutoSeed` Convention & Aspire 17 AppHost

- **Issue:** `#2796` (Part of `#2789`, Milestone 37: `Drizzle v1 Database Architecture`)
- **Related Issues:** `#1726` (Protocol/credential-level readiness), `#2184` (MySQL/SQL Server credential readiness follow-up)
- **Branch / Base:** `feat/drizzle-w6-cli-aspire` branched from `origin/next` at `2e34647acdba761f7ddc8fee27c0fe567e4b7f9a` (immediately post-W5 PR `#3215`)
- **Date:** 2026-12-22

## 1. W0 Locked Decisions Carried Into W6

Verified from `.llm/runs/rfc-0019-w0/research.md` and `.llm/runs/rfc-0019-w0/verification-receipt.json`:

1. **Browser DTO build strategy (`dto: "emitted"`):** Raw Drizzle/Zod derivation exceeded the 15 KiB browser bundle ceiling (`+82,716` B, 63 forbidden entries). Emitted pure-Zod DTOs via `@netscript/database-drizzle/control-plane` (`emitDto` / `emitSpace`) beat the control (`-6` B, 0 forbidden entries). W6 exposes `netscript db dto-emit` and emits pure-Zod `dto.ts` automatically in Drizzle PG 18 workspace scaffolding and `netscript db generate`.
2. **Offline Studio tool default:** `drizzle-kit studio` 1.0.0-rc.6 lacks a vendored UI and attempts `https://local.drizzle.studio` (blocked offline); MSSQL exits 1. PgWeb 0.17.0 passed offline HTTP 200 + authenticated read in `< 5 s` with zero external requests. Therefore **`.withPgWeb()` (explicit-start) is the PostgreSQL default**; `drizzle-studio` remains an explicit-start opt-in tool slot only when explicitly configured.
3. **Aspire 17 SDK verified signatures** (verified directly in `packages/cli/src/kernel/templates/aspire/helpers/tests/fixtures/aspire-sdk-17.0.0.json.gz`):
   - `PostgresServerResourcePromise.withArgs(args: string[]): PostgresServerResourcePromise` (single array overload)
   - `PostgresServerResourcePromise.withPgWeb(options?: WithPgWebOptions): PostgresServerResourcePromise` where `WithPgWebOptions = { configureContainer?: (obj: PgWebContainerResource) => Promise<void>; containerName?: string }`
   - `PgWebContainerResource.withExplicitStart(): PgWebContainerResourcePromise`
   - `waitForCompletion(dependency, options?)` available on `DenoAppResourcePromise`, `ExecutableResourcePromise`, `ContainerResourcePromise`, etc.
   - `refExpr` and `ReferenceExpression` exported directly from `../.aspire/modules/aspire.mts` (`export { refExpr, ReferenceExpression } from './base.mjs'`), propagating Aspire Dashboard secret masking when interpolating `ParameterResource` (`secret: true`) + `EndpointReference.property(EndpointProperty.Host / Port)`.
4. **Pure-TS PostgreSQL wire client (`drizzle-orm/postgres/client`):**
   - Verified `drizzle-orm@1.0.0-rc.6` exports `connect(config)` and `PgError` from `drizzle-orm/postgres/client`.
   - `connect({ host, port, user, password, database, ssl: false, ... })` uses PostgreSQL v3 startup + extended query protocol (`Parse`/`Bind`/`Describe`/`Execute`/`Sync`), returning `PgError` with `.code` (SQLSTATE e.g. `28P01`, `28000`, `3D000`, `57P03`, `53300`) and `.severity`.
   - Note: `packages/cli/src/kernel/templates/aspire/helpers/tests/fake-postgres-server.ts` currently only answers simple query (`'Q'`). Extending it (~15 lines) to also answer extended protocol (`P`/`B`/`D`/`E`/`S`) enables running the full `aspire-compat-health-checks_test.ts` suite against real `drizzle-orm/postgres/client` with zero `npm:pg`.

## 2. Live Codebase Inventory & Gaps

### A. `@netscript/aspire` (`packages/aspire/`)
- `packages/aspire/config.ts` (937 LOC — already tracked in `arch-debt.md` under `aspire-config-length-1447`):
  - `DatabaseEngine` currently `'Postgres' | 'Mssql' | 'Mysql' | 'Sqlite'` (missing `'Turso'`).
  - `DatabaseEntry` / `DatabaseEntryZod` currently has `Engine`, `Mode: ResourceMode`, `ImageTag`, `DatabaseName`, `DataPath`, `Port`, `Persistent` — missing W6 fields:
    - `AutoMigrate?: 'on-start' | 'watch' | 'explicit' | 'off'`
    - `AutoSeed?: 'on-empty' | 'manual'`
    - `ApprovedExtensions?: readonly ApprovedExtensionEntry[]` (PostgreSQL-only)
    - `SyncUrlEnv?: string` (Turso `Mode: 'Sync'` only)
    - `AuthTokenEnv?: string` (Turso `Mode: 'Sync' | 'External'` only)
    - `Sync?: { readonly On: 'start' | 'interval' | 'manual'; readonly IntervalSeconds?: number }` (Turso `Mode: 'Sync'` only)
    - `CdcProjections?: number` (PostgreSQL-only, non-negative integer; drives logical WAL `.withArgs([...])`)
    - `RoleScoped?: boolean` (PostgreSQL-only; drives 3-principal `ConnectionStrings__<target>` wiring)
    - `Studio?: 'pgweb' | 'drizzle-studio' | 'none'` (PostgreSQL `.withPgWeb()` default or explicit opt-in)
    - `Mode` widened to `DatabaseMode = 'Container' | 'External' | 'Local' | 'Sync'` while keeping `ResourceMode = 'Container' | 'External'` exported for compatibility.
  - Because `config.ts` is already 937 LOC, new database-entry Zod builders and cross-field validation (`superRefine`) belong in a dedicated `packages/aspire/src/domain/database-config.ts` (`< 220` LOC) so `config.ts` does not bloat further.
- `packages/aspire/schema.ts` uses `z.toJSONSchema(AppSettingsSchema, { target: 'draft-7' })`; `superRefine` is JSON-Schema-safe in Zod v4 (verified in `tests/schema_test.ts`).
- `packages/aspire/src/ports/aspire-builder-port.ts` (32 LOC): has `reference(from, to)` and `waitFor(from, to)`, missing `waitForCompletion(from, to)`. `MemoryAspireBuilder` (`src/testing/memory-aspire-builder.ts`) and `AspireTypeScriptBuilder` (`src/adapters/aspire-typescript-builder.ts`) must implement it while preserving `MemoryAspireReference.waitFor: boolean`.

### B. `@netscript/config` (`packages/config/`)
- `packages/config/src/domain/schemas/database-schema.ts` (25 LOC) & `packages/config/src/domain/config-section-types.ts:153-183`:
  - Still carries `zodGenerator` (zero external consumers verified via repo grep — only defined in `database-schema.ts` & `config-section-types.ts`).
  - Missing `'turso'` in `DatabaseProvider` / `NetScriptConfigSchema.databases.active` (`packages/config/src/domain/schemas/netscript-config-schema.ts:132`).
  - Missing camelCase W6 fields: `autoMigrate`, `autoSeed`, `approvedExtensions`, `syncUrlEnv`, `authTokenEnv`, `sync`, `drizzleConfig`, `roleScoped`, `cdcProjections`, `studio`.
  - Removing `zodGenerator` is a breaking change on `@netscript/config` — aligns with `#2796`'s `breaking` label and requires a `## Breaking change and migration` PR section.

### C. Aspire 17 AppHost Manifests & Helpers (`packages/cli/src/kernel/templates/aspire/` & `assets/aspire/`)
- `generate-apphost-deno-json.ts` & `generate-apphost-package-json.ts`:
  - Both still inject `pg` (`SCAFFOLD_VERSIONS.APPHOST_PG: '8.23.1'`) for PostgreSQL AppHosts.
  - Must remove `npm:pg` completely from both generators and `reconcileAppHostDenoJson` / `reconcileAppHostPackageJson`, replacing it with `drizzle-orm` (`1.0.0-rc.6`) / `'drizzle-orm/postgres/client'`.
  - Dependent unit tests to update: `generate-apphost-deno-json_test.ts`, `generate-apphost-package-json_test.ts`, `workspace-mutator_apphost-deps_test.ts`, `apphost-package-dependencies_test.ts`, `workspace-mutator_test.ts`, `aspire-check-command_test.ts`, `aspire-compat-health-checks_test.ts`, `generated-helpers-compile_test.ts`.
- `packages/cli/src/kernel/assets/aspire/helpers/_apphost-postgres-readiness.ts.template`:
  - Currently dynamically imports `'pg'` and calls `new Client(...).connect() -> query('SELECT 1')`.
  - Must migrate to pure-TS `'drizzle-orm/postgres/client'` `connect(...)` + `query('SELECT 1')` + `end()`, preserving identical `HealthCheckResult`, SQLSTATE/socket classification (`auth`/`database`/`starting`/`server`/`listener`/`timeout`/`client`), 2,000 ms timeout, and zero credential leakage.
- `generate-register-infrastructure.ts`:
  - Currently always emits `.withDataBindMount(...)` even when `isolatedStart === true` (violates RFC 0019 isolated-start data isolation). Fix: guard `.withDataBindMount(...)` with `if (!isolatedStart)` (or `isolatedStart ? ...`).
  - Needs `.withArgs(['-c', 'wal_level=logical', '-c', 'max_replication_slots=...', '-c', 'max_wal_senders=...'])` when `CdcProjections > 0`.
  - Needs `.withPgWeb({ configureContainer: async (pgweb) => { await pgweb.withExplicitStart(); } })` when `Studio === 'pgweb'` on Container PostgreSQL.
  - Needs 3-principal secret parameters + `refExpr`-interpolated `databaseRuntimeConnectionStrings` (`netscript_tenant_runtime`) & `databaseReplicationConnectionStrings` (`netscript_replication_reader`) when `RoleScoped === true`.
  - Needs all 4 `AutoMigrate` policies (`'on-start'`, `'watch'`, `'explicit'`, `'off'`):
    - `'on-start'`: one-shot `db-migrate-<name>` (`addDenoApp`), registered in `databaseStartupMigrators` for consumer `.waitForCompletion(...)`.
    - `'watch'`: one-shot `db-migrate-<name>` (in `databaseStartupMigrators`) + long-lived `db-watch-<name>` (`addDenoApp` with `--watch` waiting for `db-migrate-<name>`).
    - `'explicit'`: `db-migrate-<name>` with `.withExplicitStart()`, NOT in `databaseStartupMigrators` (consumers only `.waitFor(db)`).
    - `'off'` / omitted: no migrator resource emitted; consumers `.waitFor(db)`.
  - Forwards `NETSCRIPT_DB_AUTO_SEED` (`entry.AutoSeed ?? 'on-empty'`) to `db-migrate-<name>`.
- `generate-register-services.ts`, `generate-register-plugins.ts`, `generate-register-background.ts`:
  - When `infrastructure.databaseRuntimeConnectionStrings.get(primaryKey)` is present (i.e. `RoleScoped: true`), consumers bind `ConnectionStrings__<target>`, `DATABASE_URL`, and `<TARGET>_URI` to that role-scoped `refExpr` (`streams` gets `databaseReplicationConnectionStrings` when configured) and call `.waitFor(db)` WITHOUT `.withReference(db)` (so superuser credentials never enter service/plugin/background env!).
  - When `infrastructure.databaseStartupMigrators.get(primaryKey)` is present (`AutoMigrate: 'on-start' | 'watch'`), consumers call `await resource.waitForCompletion(startupMigrator)`.
- `generate-db-cli-mode.ts` + `generate-db-cli-mode-1.ts.template`:
  - Currently registers only 3 commands (`migrate`, `seed`, `reset`).
  - Extend `DB_CLI_COMMANDS` on `<configKey>-cli` to project the full RFC 0019 unified catalog: `plan`, `generate`, `migrate`, `check`, `status`, `seed`, `reset`, `pull`, `doctor` (preserving `--timeout`, `reset --confirm true`, `.withExplicitStart()`, `.excludeFromMcp()`, and Drizzle-vs-Prisma task dispatch!).
- `generate-register-tools.ts` + `generate-register-tools-1.ts.template`:
  - Support explicit-start `drizzle-studio` (generic database-workspace resolution + `.withExplicitStart()`, respecting role-scoped connection strings when configured), while keeping transitional `prisma-studio` support for existing `Tools['prisma-studio']` entries until W9 removes Prisma so `scaffold.runtime`'s `#2259` gate stays green.

### D. Unified CLI DB Verbs, `plugin db emit`, L3 `drizzle.config.ts`, `db adopt`, & `AutoSeed`
- `packages/cli/deno.json` needs workspace JSR imports for `@netscript/database`, `@netscript/database-drizzle`, and `@netscript/database-drizzle-postgres` (at `jsr:@netscript/*@0.0.12`, matching existing `@netscript/*` entries).
- `packages/cli/src/kernel/constants/{jsr-specifiers.ts, scaffold/scaffold-packages.ts}` and `import-resolver.ts` need `@netscript/database-drizzle` & `@netscript/database-drizzle-postgres` (and subpaths `/migrations`, `/rls`, `/extensions`, `/realtime`, `/testing`) so generated Drizzle workspaces resolve cleanly in both `local` and `jsr` modes.
- Existing W2/W3 packages already provide the core runtime primitives W6 wires into CLI commands:
  - `@netscript/database/contracts`: `DbError`, `DbErrorCode`
  - `@netscript/database/connection-strings/postgres`: `normalizePostgresConnectionString`
  - `@netscript/database-drizzle`: `defineDbSpace`, `migrationDigest`, `normalizeSql`, `splitPostgresSql`, `orderSpaces`
  - `@netscript/database-drizzle/control-plane`: `runKit`, `normalizePull`, `emitDto`, `emitSpace`, `verifyEmission`
  - `@netscript/database-drizzle-postgres/migrations`: `createPostgresMigrationStore`, `createPostgresMigrationPort`
- `packages/cli/src/public/features/db/db-group.ts` currently registers: `add`, `list`, `remove`, `init`, `generate`, `migrate`, `seed`, `status`, `studio`, `introspect`, `reset`, `deploy`, `validate`, `resolve`.
  - W6 adds: `plan`, `push`, `check`, `adopt`, `pull`, `dto-emit`, `doctor` (keeping `init`/`validate`/`introspect`/`deploy` transitional aliases intact until W9 so `documented-scaffold`, `scaffold.runtime`, and `scaffold.runtime.sqlite` stay green!).
  - `select-operation-executor.ts` adds `--mode auto|aspire|direct` where `auto` checks live running AppHost (`aspire ps --format Json`) before choosing Aspire vs direct execution (stopping the assumption that `aspire/apphost.mts` on disk means an AppHost is running).
- `packages/cli/src/public/features/plugins/plugins-group.ts` adds `db` command group with `emit` (`netscript plugin db emit [--plugin <path>] [--dialect postgres] [--verify] [--json]`).
- Exit codes (`packages/cli/bin/netscript.ts` already propagates `CliExitError.exitCode`):
  - `0` = clean / applied
  - `1` = unexpected internal bug
  - `2` = typed `DbError` operational/policy refusal (`db.migration.stale_plan`, `db.migration.digest_mismatch`, `db.policy.denied`, `db.connection.unavailable`, `db.capability.unsupported`, `db.rls.denied`, `db.tx.unknown_commit_outcome`)
  - `3` = interactive confirmation abort (`db adopt`, `db reset` declined)
  - `4` = completed inspection with findings (`db check`, `db check --live`, `db plan --exit-code`, `db doctor`, `plugin db emit --verify` drift)

### E. Transitional Boundary with W7 / W8 / W9 / W10 (Why `next` Stays 100% Green)
- **W6** owns PostgreSQL 18 CLI verbs, `plugin db emit`, L3 `drizzle.config.ts`, `db adopt`, `AutoSeed` convention & idempotent ledger, `@netscript/aspire` & `@netscript/config` W6 schema extensions, Aspire 17 `waitForCompletion` / 4 `AutoMigrate` policies / 3-principal role-scoped `ConnectionStrings__<target>` / `.withArgs([...])` / isolated-start data dir isolation / `<target>-cli` expanded catalog / `.withPgWeb()` default + opt-in `drizzle-studio`, and removing `npm:pg` from both AppHost manifests.
- **W7** owns non-PG Drizzle adapters (`mysql`, `mssql`, `turso`, `sqlite`) and cross-dialect plugin/scaffold promotion.
- **W8** owns governed `@netscript/mcp` single-policy enforcement over the W6 verb catalog and `analyze_db_bottlenecks` upgrades.
- **W9** owns complete Prisma decommissioning (removing legacy `schema.prisma` scaffolding, `prisma-studio`, `prisma-entity-repository.ts.template`, `generate-engine-mod.ts`, `generate-db-deno-json.ts` Prisma tasks, `packages/prisma-adapter-mysql`, `DatabaseAdapter<TClient>`, and updating `verify-credential-rejection.ts` from `prisma-studio` to PgWeb).
- **W10** owns full docs corpus rewrite (including `docs/site/orchestration-runtime/how-to/add-a-plugin.md`).
- Because `scaffold.runtime` currently executes `docs/site/orchestration-runtime/how-to/add-a-plugin.md` verbatim (`GATE.BEHAVIOR_DOCUMENTED_SCAFFOLD`), `verify-db-migration-artifacts.ts` (mutating `schema.prisma`), and `verify-credential-rejection.ts` (probing `prisma-studio /bff`), AND `scaffold.runtime.sqlite` + starters (`showcase`, `assistant`, `analytics`) run on SQLite Prisma until W7/W9:
  - Existing default `netscript init` remains transitional-compatible for legacy Prisma workspaces while W6 adds full Drizzle PostgreSQL 18 workspace scaffolding (`DrizzleDatabaseScaffolder`, L3 `drizzle.config.ts`, `database/registry.ts`, spaces, pure-Zod `dto.ts`, `AutoMigrate: 'on-start'`, `AutoSeed: 'on-empty'`, `RoleScoped: true`, `Studio: 'pgweb'`) AND makes ALL Drizzle CLI verbs auto-detect Drizzle vs legacy Prisma workspaces!
  - Meanwhile, the Aspire 17 `npm:pg` removal (`drizzle-orm/postgres/client` readiness probe), `isolatedStart` data-mount isolation, extended `<target>-cli` 9-verb catalog, and `@netscript/aspire`/`@netscript/config` W6 contracts run **live inside `scaffold.runtime` right now**, AND a comprehensive live PostgreSQL 18.6 W6 integration suite (`packages/cli/tests/drizzle-w6-postgres_live_test.ts`, wired into `.github/workflows/command-postgres.yml` `drizzle-postgres-18` CI job!) proves every single W6 Drizzle CLI verb, exit code `0`–`4`, `< 200 ms` offline `db check`, `db check --live`, `plugin db emit --verify`, `db adopt` atomic catalog move, `AutoSeed: 'on-empty'` idempotency, 4 `AutoMigrate` policies, and 3-principal role isolation end-to-end against real PG 18.6!
