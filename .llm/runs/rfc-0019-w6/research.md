# RFC 0019 W6 Research — PG 18 CLI Verbs, `db adopt`, `AutoSeed` Convention & Aspire 17 AppHost

- **Issue:** `#2796` (Part of `#2789`, Milestone 37: `Drizzle v1 Database Architecture`)
- **Related Issues:** `#1726` (Protocol/credential-level readiness), `#2184` (MySQL/SQL Server credential readiness follow-up)
- **Branch / Base:** `feat/drizzle-w6-cli-aspire` branched from `origin/next` at `2e34647acdba761f7ddc8fee27c0fe567e4b7f9a` (immediately post-W5 PR `#3215`)
- **Date:** 2026-12-22

## 1. W0 Locked Decisions Carried Into W6

Verified from `.llm/runs/rfc-0019-w0/research.md` and the **current W0 receipt** selected by `.llm/runs/rfc-0019-w0/current.sha256` → `.llm/runs/rfc-0019-w0/reruns/48733c8531c5611d60513eaee41349df1039ae5ae1e3c0be851ef4997c16005c.json` (plus its Plan-Gate review `48733c85….plan-eval.json`):

1. **Browser DTO build strategy (`dto: "emitted"`):** Raw Drizzle/Zod derivation exceeded the 15 KiB browser bundle ceiling (`+82,716` B, 63 forbidden entries). Emitted pure-Zod DTOs via `@netscript/database-drizzle/control-plane` (`emitDto` / `emitSpace`) beat the control (`-6` B, 0 forbidden entries). W6 exposes `netscript db dto-emit` and emits pure-Zod `dto.ts` automatically in Drizzle PG 18 workspace scaffolding and `netscript db generate`.
2. **Offline Studio tool default (`studio: "pgweb"`):** `drizzle-kit studio` 1.0.0-rc.6 lacks a vendored UI and attempts `https://local.drizzle.studio` (blocked offline); MSSQL exits 1. PgWeb 0.17.0 passed offline HTTP 200 + authenticated read in `< 5 s` with zero external requests. Therefore:
   - **PgWeb (explicit-start `.withPgWeb(...)`) is the default on PostgreSQL** whenever `Studio` is omitted or `'pgweb'` (outside legacy `Tools['prisma-studio']` workspaces).
   - **`drizzle-studio` is DISABLED on all four engines** until a new qualifying receipt passes; requesting `Studio: 'drizzle-studio'` or `netscript db studio --tool drizzle-studio` fails closed with `DbError('db.capability.unsupported')` (exit `2`), while preserving the explicit-start slot in schema types.
   - `netscript db studio` starts PgWeb on Drizzle PostgreSQL targets.
3. **Transaction boundary (`transactionBoundary: "transaction-port-only"`, `rawTransactions: "forbidden"`):** All W6 database mutations (3-principal role provisioning, `db adopt` catalog move + reconciliation DDL, and `__ns_seeds` idempotent ledger) execute exclusively through `MigrationPort` / `MigrationStore.withLock` or `db.transaction(...)` — never raw `BEGIN`/`COMMIT` SQL outside the migration/transaction port boundary.
4. **Aspire 17 SDK verified signatures** (verified directly in `packages/cli/src/kernel/templates/aspire/helpers/tests/fixtures/aspire-sdk-17.0.0.json.gz`):
   - `PostgresServerResourcePromise.withArgs(args: string[]): PostgresServerResourcePromise` (single array overload)
   - `PostgresServerResourcePromise.withPgWeb(options?: WithPgWebOptions): PostgresServerResourcePromise` where `WithPgWebOptions = { configureContainer?: (obj: PgWebContainerResource) => Promise<void>; containerName?: string }`
   - `PgWebContainerResource.withExplicitStart(): PgWebContainerResourcePromise`
   - `waitForCompletion(dependency, options?: { exitCode? })` available on `DenoAppResourcePromise`, `ExecutableResourcePromise`, `ContainerResourcePromise`, etc.
   - `export { refExpr, ReferenceExpression } from './base.mjs'` exported directly from `aspire.mts`, propagating Aspire Dashboard secret masking when interpolating `ParameterResource` (`secret: true`) + `EndpointReference.property(EndpointProperty.Host / Port)`.
   - Default Aspire 17 PostgreSQL container image is PostgreSQL 18 (`postgres:18.3`).
5. **Pure-TS PostgreSQL wire client (`drizzle-orm@1.0.0-rc.6/postgres/client`):**
   - Pinned in root `deno.json:302` (`"drizzle-orm": "1.0.0-rc.6"`), already locked in `deno.lock` and `packages/cli/e2e/fixtures/clean-clone-readme/deno.lock`, and published > 30 days ago (clear of `minimumDependencyAge`).
   - Exports `connect(config)`, `Connection.query`, `Connection.end`, and `PgError` with `.code` (SQLSTATE `28P01`, `28000`, `3D000`, `57P03`, `53300`) and `.severity`.
   - Uses PostgreSQL v3 extended query protocol (`Parse`/`Bind`/`Describe`/`Execute`/`Sync`), so `fake-postgres-server.ts` is extended to answer both simple (`Q`) and extended (`P`/`B`/`D`/`E`/`S`) frames.
   - **Non-pooled timeout caveat:** Passing per-query `timeout` or `signal` on a non-pooled `connect()` throws `CANCEL_NEEDS_POOL`. Therefore the readiness probe passes `connectTimeout: 2_000` and wraps `connect` + `query('SELECT 1')` with `withTimeout(..., 2_000, 'POSTGRES_CREDENTIAL_TIMEOUT')` — never per-query `timeout`/`signal`.
   - Under Deno, `drizzle-orm/postgres/client` resolves its `deno` condition (`Deno.connect`), raising `Deno.errors.*` socket errors (`ConnectionRefused`, `TimedOut`, `AddrNotAvailable`, `BrokenPipe`, `UnexpectedEof`) in addition to Node `.code` errors; `classifyPostgresError` maps both cleanly.

## 2. Live Codebase Inventory & Verified Gaps

### A. `@netscript/aspire` (`packages/aspire/`)
- `packages/aspire/config.ts` (937 LOC — tracked in `arch-debt.md` under `aspire-config-length-1447`):
  - `BaseEntryFields` (`config.ts:485`), `BaseEntry`, and `AspireSchema` are private/local to `config.ts`. To extract new database schemas cleanly with **zero circular imports**, extract `BaseEntry`, `BaseEntryFields`, and `AspireSchema` into a leaf module `packages/aspire/src/domain/base-config.ts`, then put `DatabaseEntry` / `DatabaseEntryZod` + W6 cross-field `superRefine` into `packages/aspire/src/domain/database-config.ts` (imported by `config.ts` and re-exported from `config.ts`, `types.ts`, and `src/public/mod.ts`).
  - New W6 fields on `DatabaseEntry` / `DatabaseEntryZod`:
    - `Engine`: add `'Turso'` (`'Postgres' | 'Mssql' | 'Mysql' | 'Sqlite' | 'Turso'`)
    - `Mode`: `DatabaseMode = 'Container' | 'External' | 'Local' | 'Sync'` (retaining `ResourceMode = 'Container' | 'External'` export for compat)
    - `AutoMigrate?: 'on-start' | 'watch' | 'explicit' | 'off'`
    - `AutoSeed?: 'on-empty' | 'manual'`
    - `ApprovedExtensions?: readonly ApprovedExtensionEntry[]` (PostgreSQL-only)
    - `SyncUrlEnv?: string` (Turso `Mode: 'Sync'` only, env-var regex)
    - `AuthTokenEnv?: string` (Turso `Mode: 'Sync' | 'External'` only, env-var regex)
    - `Sync?: { readonly On: 'start' | 'interval' | 'manual'; readonly IntervalSeconds?: number }` (Turso `Mode: 'Sync'` only; `IntervalSeconds` positive integer when `On === 'interval'`)
    - `CdcProjections?: number` (PostgreSQL-only, non-negative integer; drives logical WAL `.withArgs([...])`)
    - `RoleScoped?: boolean` (PostgreSQL-only; drives 3-principal `ConnectionStrings__<target>` wiring)
    - `Studio?: 'pgweb' | 'drizzle-studio' | 'none'` (PostgreSQL-only explicit-start slot; `'drizzle-studio'` refused fail-closed with `db.capability.unsupported` until a qualifying W0/future receipt passes)
- `packages/aspire/src/ports/aspire-builder-port.ts` (32 LOC): add `waitForCompletion(from: string, to: string): void` (documented as breaking interface addition in PR notes), and implement on `MemoryAspireBuilder` (`src/testing/memory-aspire-builder.ts`), `AspireTypeScriptBuilder`, and `packages/aspire/tests/application/compose-apphost_test.ts:15` (`MemoryBuilder`).

### B. `@netscript/config` (`packages/config/`)
- Per RFC 0019 §6, `packages/config/src/domain/schemas/database-schema.ts`, `netscript-config-schema.ts`, and `config-section-types.ts` ONLY remove legacy `zodGenerator` (verified 0 external callers) and add `'turso'` alongside `'postgres' | 'postgresql' | 'mysql' | 'mssql' | 'sqlserver' | 'sqlite'`.
- Do **NOT** duplicate PascalCase `appsettings.json` operational policy fields (`AutoMigrate`, `AutoSeed`, `ApprovedExtensions`, `Sync`, etc.) in `@netscript/config` — `appsettings.json` (`@netscript/aspire/config`) remains the single source of truth for Aspire/runtime database policies.

### C. Aspire 17 AppHost Manifests & Helpers (`packages/cli/src/kernel/templates/aspire/` & `assets/aspire/`)
- `generate-apphost-deno-json.ts` & `generate-apphost-package-json.ts`:
  - Remove `npm:pg` / `pg` completely from both files and `SCAFFOLD_VERSIONS.APPHOST_PG`; replace with `SCAFFOLD_VERSIONS.APPHOST_DRIZZLE_ORM = '1.0.0-rc.6'` (`'drizzle-orm/postgres/client': 'npm:drizzle-orm@1.0.0-rc.6/postgres/client'` in `aspire/deno.json`, `'drizzle-orm': '1.0.0-rc.6'` in `aspire/package.json`).
  - Keep variable-based dynamic import `const POSTGRES_CLIENT_MODULE = 'drizzle-orm/postgres/client';` in `_apphost-postgres-readiness.ts.template` so non-PostgreSQL AppHosts never pull `drizzle-orm`.
  - Keep the exact `await ${id}_server.withHealthCheck(${JSON.stringify(healthCheckKey)});` statement shape required by `credential-fault-fixture.ts:29`.
- `generate-register-infrastructure.ts` (currently 425 LOC):
  - Split database registration into a dedicated sibling module `register/register-infrastructure-database.ts` (`< 350` LOC, mirroring `register-infrastructure-cache.ts`) so both files stay well below the 500 LOC hard cap.
  - Emit `isolatedStart` whenever any container database has `Persistent === true` **or** `DataPath !== undefined`; split the server builder promise chain cleanly (`let db_0_server_promise = builder.addPostgres(...); if (!isolatedStart) { db_0_server_promise = db_0_server_promise.withDataBindMount(...); }`) so isolated runs never collide on `.data/<target>`.
  - Refuse `Engine: 'Turso'` and `Mode: 'Local' | 'Sync'` cleanly with a W7 deferral error until W7 activates non-PG resource wiring.
  - Refuse `Studio: 'drizzle-studio'` fail-closed with `DbError('db.capability.unsupported')`.
  - Default Container PostgreSQL to `.withPgWeb({ configureContainer: async (pgweb) => { await pgweb.withExplicitStart(); } })` whenever `Studio` is omitted or `'pgweb'` AND legacy `Tools['prisma-studio']` is absent (so transitional Prisma `scaffold.runtime` and `aspire-mcp` `expectedMcpExcluded` remain undisturbed until W9!).
  - Wire 3-principal secrets + `refExpr`-interpolated `ConnectionStrings__<configKey>` (`netscript_tenant_runtime` for services/plugins/background, `netscript_replication_reader` for `streams`, owner `postgres` ONLY for `db-migrate-<configKey>` and `<configKey>-cli`).
  - Pin `<target>` = **`configKey`** (`main` for new Drizzle scaffolds) across `ConnectionStrings__<target>`, `fromAspire('<target>')`, `db-migrate-<target>`, `db-watch-<target>`, `<target>-cli`, and `<TARGET>_URI`!
  - Wire all 4 `AutoMigrate` policies (`'on-start'`, `'watch'`, `'explicit'`, `'off'`) with least-privilege Deno permissions on `db-migrate-<target>` and `db-watch-<target>`, `db-watch-<target>` using `waitForCompletion(dbMigrate)` (not `waitFor`), and consumers using `waitForCompletion(startupMigrator)` only for `'on-start'` and `'watch'`.
- `generate-db-cli-mode.ts` + `generate-db-cli-mode-1.ts.template`:
  - Widen `DbCliTarget.mode` to `'Container' | 'External' | 'Local' | 'Sync'`.
  - Gate the `<target>-cli` command list by workspace kind: Drizzle PostgreSQL targets expose all 9 unified verbs (`plan`, `generate`, `migrate`, `check`, `status`, `seed`, `reset`, `pull`, `doctor`), while legacy Prisma targets retain their exact 3 typed tasks (`migrate`, `seed`, `reset`) so no Prisma target invokes a missing Deno task.

### D. Real 0.0.x Prisma vs W5 Drizzle Plugin Schemas (Critical for `db adopt`)
Audited all four `plugins/*/database/*.prisma` column-by-column against `plugins/*/database/postgres/emission.ts` and `packages/plugin-workers-core/src/registry/registry-types.ts`:
- **Exact plugin table map (21 tables, packaged in `packages/cli/src/kernel/adapters/database/drizzle/plugin-adopt-catalog.ts` and parity-tested against all 4 live `emission.ts` files):**
  - `ns_auth`: `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`
  - `ns_sagas`: `saga_runtime_state`, `saga_runtime_transition`, `saga_runtime_correlation`, `saga_runtime_command_applied_key`, `saga_instances`, `saga_definitions`, `saga_execution_history`, `netscript_command_outbox`
  - `ns_workers`: `job_definitions`, `task_definitions`, `wrapper_types`, `job_execution_history`, `worker_idempotency`
  - `ns_triggers`: `trigger_events`, `trigger_definitions`, `trigger_idempotency`, `trigger_dlq`
- **Complete verified 0.0.x → W5 DDL differences requiring reconciliation:**
  - `timestamp(3) without time zone` → `timestamptz(3)` (`USING <col> AT TIME ZONE 'UTC'`), plus `SET DEFAULT now()` on `created_at` / `updated_at` / `transition_at`, and `SET DEFAULT gen_random_uuid()` on `saga_runtime_correlation.id` / `saga_execution_history.id`.
  - `job_execution_history`: `id` widens `uuid` → `varchar(191)` (`USING "id"::text`); adds `topic varchar(100) DEFAULT 'default' NOT NULL`, `concept varchar(16) DEFAULT 'job' NOT NULL`, and `record jsonb NOT NULL` backfilled to `RuntimeRegistryExecutionRecord` (preserving `worker_id`, `attempt`, `payload`, `correlation_id`, `archived_at` inside `record` before dropping those 5 legacy-only columns so live catalog matches `nsWorkersSpaceEmission`).
  - `trigger_events`: `id` widens `uuid` → `varchar(191)` (`DROP DEFAULT`, `USING "id"::text`); adds 7 columns (`attempt integer DEFAULT 1 NOT NULL`, `idempotency_key varchar(256)`, `request_headers jsonb`, `traceparent text`, `tracestate text`, `metadata jsonb`, `detected_at timestamptz(3) DEFAULT now() NOT NULL` backfilled from `COALESCE("created_at" AT TIME ZONE 'UTC', now())`).
  - `job_definitions`: adds 4 columns (`topic varchar(100) DEFAULT 'default' NOT NULL`, `priority integer DEFAULT 50 NOT NULL`, `persist boolean DEFAULT true NOT NULL`, `retention jsonb`).
  - `tags` (`job_definitions`, `task_definitions`, `saga_definitions`, `trigger_definitions`): backfill `NULL` → `'{}'::text[]`, `SET DEFAULT '{}'::text[], SET NOT NULL`, ensure GIN indexes.
  - Missing W5 CHECK constraints (`saga_instances_status_check`, `netscript_command_outbox_attempt_count_check`, `command_outbox_acceptance`, `command_outbox_lease`) — pre-checked against existing rows BEFORE any mutation (exit `2` with table/constraint/count on any violation).
  - W5-only tables absent from 0.0.x (`worker_idempotency`, `trigger_idempotency`, `trigger_dlq`) created idempotently during reconciliation.
  - Any unknown non-legacy column or incompatible/lossy live drift refuses fail-closed with exit `2` before mutating anything.

### E. Folder Cardinality & Archetype 6 Layering Inventory
Measured exact immediate child counts under `packages/cli`:
- `packages/cli/src/kernel/domain`: 20 children (pre-existing) → place `db-cli-exit-codes.ts` inside `packages/cli/src/kernel/domain/errors/` (currently 2 children → 3, `<= 12`), keeping `kernel/domain/` at 20 (zero growth).
- `packages/cli/src/kernel/templates`: 6 children → adding `drizzle/` = 7 (`<= 12`). `templates/database/` stays at 12 (0 crossings).
- `packages/cli/src/kernel/application`: 10 children → adding `database/` = 11 (`<= 12`).
- `packages/cli/src/kernel/adapters/database`: 10 children → adding `drizzle/` = 11 (`<= 12`; `drizzle/` holds 8 files `<= 12`).
- `packages/cli/src/public/features/db`: 16 children (pre-existing) → new Drizzle verb commands live in existing `db/operations/` (currently 2 children → 9, `<= 12`), so `features/db/` stays at 16 (zero growth).
- `packages/cli/src/public/features/plugins`: 15 children (pre-existing) → `plugin-db-command.ts` lives in existing `plugins/host/` (currently 7 children → 8, `<= 12`), so `features/plugins/` stays at 15 (zero growth).
- `packages/cli/e2e/suites/scaffold`: 3 children → adding `drizzle-runtime-suite.ts` = 4 (`<= 12`).
- `packages/cli/e2e/src/application/gates`: 4 children → adding `drizzle/` = 5 (`<= 12`), so `gates/scaffold/` stays unchanged (zero growth).

### F. Offline `db check` Startup Timing & Live `matchesCatalog` Inventory
- `DEFAULT_TEMPLATE_REGISTRY.hydrate()` is already a no-op (`template-registry.ts:50`); static import of `run-public-cli.ts` / `create-public-cli.ts` costs ~1 s from source and `@netscript/database-drizzle/control-plane` adds ~110–155 ms.
- `packages/database-drizzle/src/domain/digest.ts` is 18 lines of zero-dependency Web Crypto (`normalizeSql` + `crypto.subtle.digest('SHA-256', bytes)`). Dispatching offline `db check` in `packages/cli/bin/netscript.ts` BEFORE dynamically importing `run-public-cli.ts` via zero-heavy-dep `db-check-fast-path.ts` (imports only `@std/path`) meets the `< 200 ms` warm CLI process bar genuinely.
- `packages/database-drizzle-postgres/src/adapters/migration-store.ts:32,113` defaults `matchesSchema` to `true` unless `matchesCatalog(namespace, catalogRows)` is passed; `control-plane-adapter.ts` supplies a concrete `matchesCatalog` comparator so `db check --live` detects live column/table drift with exit `4`.
