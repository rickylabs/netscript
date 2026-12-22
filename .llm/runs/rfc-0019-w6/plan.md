# RFC 0019 W6 Plan — PG 18 CLI Verbs, `db adopt`, `AutoSeed` Convention & Aspire 17 AppHost

- **Tracking Issue:** `#2796` (Part of `#2789`, Milestone `37`: `Drizzle v1 Database Architecture`)
- **Branch / Base:** `feat/drizzle-w6-cli-aspire` off `origin/next` (`2e34647acdba761f7ddc8fee27c0fe567e4b7f9a`)
- **W0 Receipt Authority:** `.llm/runs/rfc-0019-w0/current.sha256` → `reruns/48733c8531c5611d60513eaee41349df1039ae5ae1e3c0be851ef4997c16005c.json` (`dto: "emitted"`, `studio: "pgweb"`, `transactionBoundary: "transaction-port-only"`, `rawTransactions: "forbidden"`, `drizzle: "1.0.0-rc.6"`).
- **Archetypes Touched:**
  - `packages/aspire` — Archetype 2 (Integration)
  - `packages/config` — Archetype 1 (Core / Contract)
  - `packages/cli` — Archetype 6 (CLI / Tooling v2)

## 1. Architectural Decisions & Invariants

1. **Zero `npm:pg` in AppHost Manifests & Pure-TS Drizzle Readiness Probe:**
   - Remove `npm:pg` (`pg`) from BOTH `generate-apphost-deno-json.ts` and `generate-apphost-package-json.ts` (replacing `SCAFFOLD_VERSIONS.APPHOST_PG` with `SCAFFOLD_VERSIONS.APPHOST_DRIZZLE_ORM = '1.0.0-rc.6'`).
   - Emit `'drizzle-orm/postgres/client': 'npm:drizzle-orm@1.0.0-rc.6/postgres/client'` in `aspire/deno.json` and `'drizzle-orm': '1.0.0-rc.6'` in `aspire/package.json` only when `'postgres'` is configured.
   - In `_apphost-postgres-readiness.ts.template`:
     - Keep the variable-based dynamic import `const POSTGRES_CLIENT_MODULE = 'drizzle-orm/postgres/client';` so non-PostgreSQL AppHosts never pull `drizzle-orm`.
     - Connect via `connect({ host, port, user, password, database: 'postgres', ssl: false, connectTimeout: POSTGRES_CREDENTIAL_TIMEOUT_MS })`, execute `conn.query('SELECT 1')` with **no per-query `timeout`/`signal`** (avoiding `CANCEL_NEEDS_POOL` on non-pooled connections), bound the whole login+query with `withTimeout(..., POSTGRES_CREDENTIAL_TIMEOUT_MS, POSTGRES_CREDENTIAL_TIMEOUT)`, and call `conn.end()` in `finally`.
     - Classify SQLSTATE (`PgError.code` + `severity`), Node socket `.code`, and Deno `Deno.errors.*` (`ConnectionRefused` → `ECONNREFUSED`, `TimedOut` → `ETIMEDOUT`, etc.) into identical failure classes (`auth`, `database`, `starting`, `server`, `listener`, `timeout`, `client`) with zero credential bytes in descriptions/data.
     - Preserve the exact `await ${id}_server.withHealthCheck("${name}_auth");` emission line shape (parameterized by `<target>` = config key: `postgres_auth` on transitional Prisma scaffolds, `main_auth` on Drizzle PG 18 scaffolds; see §1.3 & §1.8).
     - Upgrade `fake-postgres-server.ts` to answer PostgreSQL v3 extended query frames (`P`/`B`/`D`/`E`/`S`) alongside `Q`.
2. **W0-Locked Studio Policy (`studio: "pgweb"`):**
   - On Container PostgreSQL, when `Studio` is omitted or `'pgweb'` AND legacy `NetScript.Tools['prisma-studio']` is absent, **default to emitting `.withPgWeb({ configureContainer: async (pgweb) => { await pgweb.withExplicitStart(); } })`**!
   - When `Studio: 'none'` (or legacy `Tools['prisma-studio']` is active on transitional pre-W9 Prisma scaffolds), omit PgWeb so legacy `scaffold.runtime` and `aspire-mcp` `expectedMcpExcluded` stay clean until W9.
   - Retain the explicit-start `'drizzle-studio'` slot in `DatabaseStudioTool` (`'pgweb' | 'drizzle-studio' | 'none'`), and **refuse `Studio: 'drizzle-studio'` / `netscript db studio --tool drizzle-studio` fail-closed with `DbError('db.capability.unsupported')` (exit `2`)** until a new qualifying offline Studio receipt lands.
   - `netscript db studio` starts PgWeb on Drizzle PostgreSQL targets (and keeps transitional `prisma-studio` on legacy Prisma workspaces).
3. **Drizzle PG 18 Workspace Entry Point & Pinned Target Naming (`<target>` = Config Key):**
   - Add `--database-driver <driver:string>` (`'prisma' | 'drizzle'`, default `'prisma'` in W6 until W7/W9 decommission Prisma across all engines) to `netscript init` (`init-command.ts`, `init-input.ts`, `scaffold-options.ts`, `validate-init.ts`, `plan-init.ts`, `workspace-init.ts`, `render-ts-apphost.ts`) and `netscript db add` (`add-db-command.ts`, `add-db-input.ts`, `add-db.ts`, `scaffolder.ts`, `workspace-mutator.ts`) plus `AppsettingsOptions.databaseDriver` in `generate-appsettings.ts`. Refuse `--database-driver drizzle` on non-PostgreSQL engines in W6 with `DbError('db.capability.unsupported')` pointing to W7.
   - **Pinned `<target>` Naming Law:** `<target>` is ALWAYS the **config key** under `NetScript.Databases` (`'main'` for Drizzle PostgreSQL scaffolds; `'postgres'` on transitional Prisma scaffolds), with `DatabaseName: deriveContainerDbResourceName(projectName)`. Every generated resource, health check, secret file, and env var aligns on `<target>`:
     - Server resource name: `<target>`; health checks: `<target>_listener` and `<target>_auth`; owner secret file: `.data/aspire-secrets/<target>.password` (plus `<target>-runtime.password` and `<target>-cdc.password` when `RoleScoped: true`).
     - `fromAspire('<target>')` reads `ConnectionStrings__<target>`.
     - AppHost binds `ConnectionStrings__<target>`, `DATABASE_URL`, and `<TARGET>_URI` explicitly via `withEnvironment(...)` on `db-migrate-<target>`, `<target>-cli`, services, plugins (`RequiresDb`), background processors (`RequiresDb`), and `streams`.
     - Migrator/watcher/CLI resource names are `db-migrate-<target>`, `db-watch-<target>`, and `<target>-cli`.
   - Default `appsettings.json` block emitted for `--db postgres --database-driver drizzle`:
     - `PrimaryDatabase: "main"`, `Databases.main: { Enabled: true, Engine: "Postgres", Mode: "Container", DatabaseName: "<kebab>-db", Persistent: true, DataPath: ".data/main", AutoMigrate: "on-start", AutoSeed: "on-empty", RoleScoped: true }` (omitting `Studio` so W0 default `.withPgWeb()` activates automatically), `Tools: {}` (no `prisma-studio`).
   - Generated Drizzle PG 18 files (`packages/cli/src/kernel/templates/drizzle/` + `packages/cli/src/kernel/adapters/database/drizzle/drizzle-scaffolder.ts`):
     - `database/registry.ts` (`defineDatabase` + `fromAspire('main')` + `spaces: { main: [appSpace] }`)
     - `database/mod.ts` (connects `database`, exports `db`, `database`, `AppDb`, `close`)
     - `database/postgres/deno.json` (zero Prisma deps; imports `@netscript/database`, `@netscript/database-drizzle`, `@netscript/database-drizzle-postgres`, `drizzle-orm`, `zod`, `@std/path`; exports `.`, `./dto`)
     - `database/postgres/drizzle.config.ts` (L3 Drizzle Kit config normalizing `ConnectionStrings__<target>` / `<TARGET>_URI` / `DATABASE_URL` via `@netscript/database/connection-strings/postgres`)
     - `database/postgres/spaces/app/{schema.ts, dto.ts, space.ts, migrations.generated.ts, snapshot.json}` (pure-Zod emitted `dto.ts` via `emitDto`, aliased as `@database/dto` and `@database/zod`)
     - `database/postgres/scripts/{migrate.ts, seed.ts}`:
       - `migrate.ts` runs `createPostgresMigrationPort` for all registered spaces first, **then** runs idempotent 3-principal role provisioning + `GRANT USAGE ON SCHEMA` / `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES` / `ALTER DEFAULT PRIVILEGES` via a dedicated owner **`db.transaction<T>(...)`** (`transaction-port-only` — **NEVER** `MigrationSession.commit`, so password rotation re-runs cleanly on every start, newly created tables receive grants immediately, and zero password-bearing SQL or digests are ever recorded in `__ns_migrations`!).
       - `seed.ts` runs idempotent `__ns_seeds` ledger via `db.transaction<T>(...)` honoring `NETSCRIPT_DB_AUTO_SEED` (`on-empty` vs `manual`) and refusing automatic seeding when `CI='true'` or `NETSCRIPT_ENV='production'`.
     - Drizzle service template in `ServiceScaffolder` when `databaseDriver === 'drizzle'` (`services/<name>/src/main.ts` + `adapters/drizzle-<entity>-repository.ts`, using `db` directly with `DbHealthPort.checkHealth()` and `close()`/`Symbol.asyncDispose`).
4. **Three-Principal Role-Scoped `ConnectionStrings__<target>`, 4 `AutoMigrate` Policies, `.withArgs([...])` & Isolated Data Dirs:**
   - Extract database registration from `generate-register-infrastructure.ts` into `register/register-infrastructure-database.ts` (`< 350` LOC) so both stay `< 500` LOC.
   - Emit `isolatedStart` whenever any container database has `Persistent === true` **or** `DataPath !== undefined`; split the server `ResourcePromise` chain so `.withDataBindMount(...)` executes strictly when `!isolatedStart`.
   - When `CdcProjections > 0` on Container PostgreSQL, emit `.withArgs(['-c', 'wal_level=logical', '-c', 'max_replication_slots=' + slots, '-c', 'max_wal_senders=' + slots])` (`slots = Math.max(10, count * 2 + 4)`).
   - When `RoleScoped === true` on Container PostgreSQL:
     - Register `${name}-password` (`migration_owner`), `${name}-runtime-password` (`netscript_tenant_runtime`), and optional `${name}-cdc-password` (`netscript_replication_reader`, when `CdcProjections > 0`) as secret parameters.
     - Only `db-migrate-${name}` and `${name}-cli` receive `.withReference(db)` (owner credentials).
     - Build `refExpr` connection strings using `db_server.getEndpoint('tcp')` (`EndpointProperty.Host`, `EndpointProperty.Port`) + secret parameters into `infrastructure.databaseRuntimeConnectionStrings` and `infrastructure.databaseReplicationConnectionStrings`.
     - Services, non-`streams` plugins (`RequiresDb`), and background processors (`RequiresDb`) bind `ConnectionStrings__<target>`, `DATABASE_URL`, and `<TARGET>_URI` to `runtimeConnExpr` (`streams` gets `cdcConnExpr` when present) and call `.waitFor(db)` WITHOUT `.withReference(db)`.
     - **`RoleScoped: true` with `AutoMigrate: 'off' | 'explicit'` behavior:** Consumers wait on `db` (`waitFor(db)`) without waiting on `db-migrate-<target>`. In `'off'` (CI/operator pre-provisioned roles), consumers connect cleanly with pre-provisioned `netscript_tenant_runtime` credentials. In `'explicit'` (or before roles are provisioned), consumers fail fast at startup health check with `DbError('db.connection.unavailable')` / SQLSTATE `28P01` until the operator runs `db-migrate-<target>` (explicit-start in Aspire Dashboard) or `netscript db migrate`; `netscript db doctor` inspects `pg_roles` and reports missing runtime/CDC roles with actionable `nextAction`.
   - All 4 `AutoMigrate` policies:
     - `'on-start'`: one-shot `db-migrate-<target>` (`addDenoApp`, least-privilege perms `--allow-net --allow-env --allow-read --allow-write=.netscript`, `NETSCRIPT_DB_AUTO_SEED`); consumers call `.waitForCompletion(startupMigrator)`.
     - `'watch'`: one-shot `db-migrate-<target>` (in `databaseStartupMigrators`) + `db-watch-<target>` (`addDenoApp` with `--watch` and `await dbWatch.waitForCompletion(dbMigrate)` — never `waitFor`!).
     - `'explicit'`: `db-migrate-<target>` with `.withExplicitStart()`, NOT in `databaseStartupMigrators` (consumers call `.waitFor(db)` only — zero startup deadlock).
     - `'off'` / omitted: no migrator resource; consumers call `.waitFor(db)`.
   - Refuse `Engine: 'Turso'` and `Mode: 'Local' | 'Sync'` cleanly in W6 AppHost generators (W7 activates non-PG resource wiring) while `@netscript/aspire` config validation & JSON Schema accept and validate them per RFC §6.
   - Gate `<target>-cli` commands in `generate-db-cli-mode.ts` by target workspace kind: Drizzle PG targets register all 9 unified verbs (`plan`, `generate`, `migrate`, `check`, `status`, `seed`, `reset`, `pull`, `doctor`); legacy Prisma targets keep their 3 typed tasks (`migrate`, `seed`, `reset`). Widen `DbCliTarget.mode` to `'Container' | 'External' | 'Local' | 'Sync'`.
5. **Single Source of Truth in `@netscript/config` & Zero Cycle in `@netscript/aspire`:**
   - `@netscript/config`: ONLY remove `zodGenerator` and add `'turso'` to `DatabaseProvider` / `NetScriptConfigSchema.databases.active` per RFC §6 (no duplicate operational policy fields).
   - `@netscript/aspire`: extract `BaseEntry`, `BaseEntryFields`, and `AspireSchema` into leaf `src/domain/base-config.ts`; put `DatabaseEntry` / `DatabaseEntryZod` into `src/domain/database-config.ts`; re-export from `config.ts`, `types.ts`, and `src/public/mod.ts` with zero circular imports.
6. **Complete, Column-Exact `db adopt` Reconciliation, Pre-Checks, Atomicity & Plugin DDL Packaging:**
   - **Plugin DDL packaging (zero runtime coupling to `@netscript/plugin-*`):** Bundle the authoritative pure-data catalog of the 4 first-party plugin spaces (21 tables, column specs, CHECK constraints, indexes, W5-only DDL, and canonical `0001_init` `SpaceEmission` SQL/digests) in `packages/cli/src/kernel/adapters/database/drizzle/plugin-adopt-catalog.ts`, guarded by a dedicated parity unit test (`packages/cli/tests/drizzle-plugin-adopt-catalog_test.ts`) importing all 4 live `plugins/{auth,sagas,workers,triggers}/database/postgres/emission.ts` modules to prove zero drift.
   - **Complete verified 0.0.x Prisma → W5 Drizzle reconciliation rules (across all 21 tables in `ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`):**
     - **Common timestamp/default alignment:** All legacy `timestamp(3) without time zone` columns (`created_at`, `updated_at`, `expires_at`, `access_token_expires_at`, `refresh_token_expires_at`, `transition_at`, `triggered_at`, `started_at`, `completed_at`) alter to `timestamptz(3) USING <col> AT TIME ZONE 'UTC'`; `created_at`, `updated_at`, and `transition_at` gain `DEFAULT now()`; `saga_runtime_correlation.id` and `saga_execution_history.id` gain `DEFAULT gen_random_uuid()`.
     - **Array `tags` nullability (`job_definitions`, `task_definitions`, `saga_definitions`, `trigger_definitions`):** Backfill `UPDATE ... SET "tags" = '{}'::text[] WHERE "tags" IS NULL`, then `ALTER COLUMN "tags" SET DEFAULT '{}'::text[], ALTER COLUMN "tags" SET NOT NULL`.
     - **`job_definitions` (`ns_workers`):** `ADD COLUMN IF NOT EXISTS "topic" varchar(100) DEFAULT 'default' NOT NULL`, `"priority" integer DEFAULT 50 NOT NULL`, `"persist" boolean DEFAULT true NOT NULL`, `"retention" jsonb`.
     - **`job_execution_history` (`ns_workers`):**
       - Widen `id`: `ALTER COLUMN "id" TYPE varchar(191) USING "id"::text`.
       - Add `"topic" varchar(100) DEFAULT 'default' NOT NULL`, `"concept" varchar(16) DEFAULT 'job' NOT NULL`, and nullable `"record" jsonb`.
       - Backfill `"record"` to match `RuntimeRegistryExecutionRecord` (`packages/plugin-workers-core/src/registry/registry-types.ts:130-156`) while preserving all 5 legacy columns inside `record`:
         `UPDATE "ns_workers"."job_execution_history" SET "record" = jsonb_build_object('id', "id"::text, 'concept', "concept", 'jobId', "job_id", 'topic', "topic", 'status', "status", 'triggeredBy', "triggered_by", 'triggeredAt', to_char("triggered_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'startedAt', CASE WHEN "started_at" IS NULL THEN NULL ELSE to_char("started_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END, 'completedAt', CASE WHEN "completed_at" IS NULL THEN NULL ELSE to_char("completed_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END, 'exitCode', "exit_code", 'duration', "duration", 'error', "error", 'result', "result", 'workerId', "worker_id", 'progressPercent', NULL, 'progressMessage', NULL, 'attempt', COALESCE("attempt", 0), 'maxAttempts', GREATEST(COALESCE("attempt", 0) + 1, 1), 'archivedAt', CASE WHEN "archived_at" IS NULL THEN NULL ELSE to_char("archived_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END) || CASE WHEN "payload" IS NOT NULL THEN jsonb_build_object('payload', "payload") ELSE '{}'::jsonb END || CASE WHEN "correlation_id" IS NOT NULL THEN jsonb_build_object('correlationId', "correlation_id") ELSE '{}'::jsonb END WHERE "record" IS NULL;`
       - Set `"record" SET NOT NULL`.
       - Drop the 5 legacy-only columns (`worker_id`, `attempt`, `payload`, `correlation_id`, `archived_at`) after `record` is populated so the live catalog matches `nsWorkersSpaceEmission` 100% column-for-column (`db check --live` `matchesCatalog` passes with exit `0` and zero legacy data is lost).
     - **`trigger_events` (`ns_triggers`):**
       - Widen `id`: `ALTER COLUMN "id" DROP DEFAULT, ALTER COLUMN "id" TYPE varchar(191) USING "id"::text`.
       - Add all 7 new columns: `"attempt" integer DEFAULT 1 NOT NULL`, `"idempotency_key" varchar(256)`, `"request_headers" jsonb`, `"traceparent" text`, `"tracestate" text`, `"metadata" jsonb`, and nullable `"detected_at" timestamptz(3)`.
       - Backfill `UPDATE "ns_triggers"."trigger_events" SET "detected_at" = COALESCE("created_at" AT TIME ZONE 'UTC', now()) WHERE "detected_at" IS NULL`, then `ALTER COLUMN "detected_at" SET DEFAULT now(), ALTER COLUMN "detected_at" SET NOT NULL`.
     - **W5-only tables:** `CREATE TABLE IF NOT EXISTS` for `ns_workers.worker_idempotency`, `ns_triggers.trigger_idempotency`, `ns_triggers.trigger_dlq`, plus all W5 indexes (including `GIN` on `tags` and partial `command_outbox_due`).
     - **Pre-mutation validation & CHECK constraint pre-check (read-only Phase 0):** Before any DDL or schema move, inspect ALL live tables under the advisory lock:
       1. Refuse fail-closed with exit `2` if any plugin table contains unknown non-legacy columns or incompatible types not in the allowlisted 0.0.x → W5 reconciliation rules.
       2. Pre-check existing rows against every new W5 CHECK constraint (`saga_instances_status_check`, `netscript_command_outbox_attempt_count_check`, `command_outbox_acceptance`, `command_outbox_lease`); if any row violates any constraint, refuse fail-closed with exit `2` reporting the table, constraint name, and offending row count without mutating anything!
   - **Atomicity & Partial-Run Resume:**
     - Phase 0 runs read-only pre-checks across all detected spaces under `MigrationStore.withLock`.
     - Confirmation executes in the presentation layer (`@cliffy/prompt` confined to `src/public/features/db/`; decline returns exit `3` with zero mutations).
     - Phase 1 executes **atomically per space** (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`) via `MigrationPort` / `MigrationStore.withLock` (`transaction-port-only`, zero raw `BEGIN`/`COMMIT`), moving tables, running reconciliation DDL, and baselining `<space>.__ns_migrations` with `0001_init` + canonical `SpaceEmission` digest. If a prior run stopped after committing one or more spaces, re-running `netscript db adopt` detects spaces already baselined in `<space>.__ns_migrations` (with tables already present in `<space>`) and skips them idempotently while completing the remaining spaces.
     - Phase 2 (workspace file cutover) runs strictly after all DB spaces commit.
   - Record the table-rewrite reality explicitly in `drift.md` (RFC `:1002` calls the move "metadata-only with zero table rewrite", whereas reconciling real 0.0.x Prisma columns to W5 Drizzle types requires PostgreSQL `ALTER COLUMN TYPE` rewrites).
   - Build the live PG 18.6 adopt test fixture from the **real 0.0.x Prisma DDL** (`auth.prisma`, `sagas.prisma`, `workers.prisma`, `triggers.prisma` + seeded rows across `job_execution_history`, `trigger_events`, `job_definitions`, `saga_instances`, `netscript_command_outbox`, plus app `Decimal`/`cuid()`/`@updatedAt`/`@map`/`@@map` model), and assert both full post-adopt W5 `findExecution`/`listJobs` readability and `db check --live` exit `0` + CHECK violation refusal exit `2`!
7. **Exit Codes `0`–`4`, True `< 200 ms` Warm CLI `db check`, Live `matchesCatalog` Drift, `plugin db emit`, & `dto-emit`:**
   - Exit code contract in `packages/cli/src/kernel/domain/errors/db-cli-exit-codes.ts` (inside `errors/`, keeping `kernel/domain/` at 20 with zero growth!):
     - `0` = clean / applied
     - `1` = unexpected internal error
     - `2` = typed `DbError` operational/policy refusal (or CLI argument usage error, distinguished in JSON receipt via `kind: 'db_error' | 'usage_error'`)
     - `3` = interactive confirmation abort
     - `4` = completed inspection with findings
   - Update `run-public-cli.ts` to map `DbError` → `RemoteError(2, ...)` and guarantee `stdout` emits **strictly one valid JSON document** when `--json` is set across all exit codes `0`–`4` (tested explicitly!).
   - **True `< 200 ms` Warm CLI `db check` Fast Path:**
     - Because `create-public-cli.ts` static imports cost ~1 s and `@netscript/database-drizzle/control-plane` adds ~110–155 ms, `packages/cli/bin/netscript.ts` converts `runPublicCli` to a dynamic import and dispatches offline `db check` (`args[0] === 'db' && args[1] === 'check'` without `--live`/`-h`/`--help`) **before** importing `run-public-cli.ts`, dynamically importing ONLY the zero-heavy-dep `packages/cli/src/kernel/adapters/database/drizzle/db-check-fast-path.ts` (imports ONLY `@std/path` + Web Crypto `crypto.subtle.digest('SHA-256', ...)` matching `packages/database-drizzle/src/domain/digest.ts` byte-for-byte, verified by a parity test against `migrationDigest`!).
     - `db check` remains registered in `db-group.ts` (sharing the exact same `inspectDrizzleWorkspace` logic) for `--help`, programmatic `runPublicCli`, and `--live`.
     - Offline checks verify: (a) unique `pgSchema` (at most one adopted `public`), (b) acyclic `dependsOn` DAG, (c) cross-space FKs only reference `dependsOn` spaces, (d) SHA-256 `migrationDigest` match for every migration entry, (e) AST/structural comparison of `schema.ts` tables/columns against committed `snapshot.json`, and (f) valid `drizzle.config.ts`.
     - Slice 4/5 measures real warm CLI subprocess time via `packages/cli/bin/netscript.ts db check --json` on the pinned PG 18 fixture and enforces `< 200 ms`!
   - **Live Schema Drift Check (`db check --live` `matchesCatalog`):**
     - Supply a concrete `matchesCatalog(namespace, catalogRows)` callback to `createPostgresMigrationStore` (`packages/database-drizzle-postgres/src/adapters/migration-store.ts:32,113`) comparing live `pg_catalog` `{ rel, col, typ, not_null }` rows against each space's expected tables/columns/types/nullability parsed from committed `snapshot.json` (app spaces) or canonical `SpaceEmission` DDL (plugin spaces).
     - Test live drift explicitly in `drizzle-w6-postgres_live_test.ts`: alter/drop a live column or table on PG 18.6 → assert `netscript db check --live --json` exits **`4`** with a structured schema-drift finding!
   - **`netscript plugin db emit [--plugin <path>] [--dialect postgres] [--verify] [--json]`:**
     - Discovers `<pluginRoot>/database/<dialect>/emission.ts` (or `--emission <path>`), loads the exported `SpaceEmission` (`ns*SpaceEmission` / `spaceEmission` / default), and executes `verifyEmission` (read-only: `0` clean, `4` drift) or `emitSpace` (writes `dto.ts`, `space.generated.ts`, `migrations.generated.ts`). Verified in tests against all 4 first-party plugins (`plugins/{auth,sagas,workers,triggers}`).
   - **`netscript db dto-emit`:** Derives pure-Zod `dto.ts` from app space `entities` metadata or `schema.ts` declarations (supporting `uuid`, `text`/`varchar`, `integer`/`serial`, `boolean`, `timestamptz`/`timestamp`, `numeric`/`decimal`, `enum`, `text().array()`, and validated `jsonb` with zero `drizzle-orm` imports in emitted `dto.ts`).
8. **Real Generated-AppHost Runtime Proof (`scaffold.runtime.drizzle`) on Hosted CI:**
   - Parameterize the `#1726` credential/listener readiness helpers (`credential-fault-fixture.ts`, `credential-readiness-gates.ts`, `verify-credential-rejection.ts`, `credential-secret-surfaces.ts`) by `<target>` (`'postgres'` default for transitional `scaffold.runtime`, `'main'` for Drizzle `scaffold.runtime.drizzle`, using `<target>_listener`, `<target>_auth`, `.data/aspire-secrets/<target>.password`, `<TARGET>_URI`, and `ConnectionStrings__<target>`) with 100% backward compatibility for existing `scaffold.runtime` and all unit tests.
   - Add first-class E2E suite `scaffold.runtime.drizzle` (`packages/cli/e2e/suites/scaffold/drizzle-runtime-suite.ts` + `packages/cli/e2e/src/application/gates/drizzle/*`, keeping `gates/scaffold/` cardinality unchanged!) wired into `.github/workflows/e2e-cli.yml` alongside `scaffold-runtime` — hooked into `classify` (`run_runtime` + `ci:full` + v3 concurrency group) AND `lane-visibility` (with explicit merge-time proof that `scaffold-runtime-drizzle` **ran (`success`)**, never `skipped by policy`!).
   - Proves on live Docker + Aspire 17 + PostgreSQL 18:
     - PostgreSQL `server_version_num >= 180000` (PG 18) and `wal_level = logical` when `CdcProjections > 0`.
     - Pure-TS `drizzle-orm/postgres/client` `main_auth` Healthy + wrong-password `28P01` Unhealthy with zero secret leaks across helpers, `aspire describe`, health reports, Dashboard API, and MCP `list_resources`.
     - All 4 `AutoMigrate` policies (`on-start`, `watch`, `explicit` non-deadlocking, `off`) on real booting AppHosts.
     - `RoleScoped: true` masking of `refExpr` `ConnectionStrings__main`, `DATABASE_URL`, and `MAIN_URI` in `aspire describe` AND proving consumer `/proc/<pid>/environ` carries `netscript_tenant_runtime` (NEVER superuser `postgres`!).
     - Default explicit-start PgWeb resource registration (when `Studio` is omitted).
     - First `on-empty` startup writes seed rows; second `on-empty` startup writes **0** seed rows (with explicit `CI=''`, `NETSCRIPT_ENV='development'`, plus separate proof that `CI='true'` / `NETSCRIPT_ENV='production'` / `AutoSeed='manual'` skip auto-seeding!).
     - Candidate CLI `netscript db check --json` (warm `< 200 ms`), tampered-digest exit `4`, `netscript db check --live --json` exit `0`, and `netscript plugin db emit --verify` exit `0` inside the generated PG 18 fixture!

## 2. Explicit Scope & Deferred Boundaries

- **In Scope (W6):** Everything in `#2796` and RFC 0019 W6, plus the new `scaffold.runtime.drizzle` live AppHost E2E suite and `drizzle-w6-postgres_live_test.ts` CI coverage.
- **Explicitly Deferred:**
  - **W7 (`#2797`):** Non-PostgreSQL Drizzle adapters (`mysql`, `mssql`, `turso`, `sqlite`), non-PG Aspire resource wiring (`Turso` parameters, `--allow-ffi`), cross-dialect plugin promotion, and SQLite/starter scaffold cutover.
  - **W8 (`#2798`):** Single-policy governed `@netscript/mcp` DB tool surface and `analyze_db_bottlenecks` upgrade.
  - **W9 (`#2799`):** Complete Prisma decommissioning (deleting legacy Prisma templates, `prisma-studio`, `packages/prisma-adapter-mysql`, `DatabaseAdapter<TClient>`, collapsing `scaffold.runtime.drizzle` into the sole `scaffold.runtime`, and closing AP-17 / AP-3).
  - **W10 (`#2800`):** Full docs rewrite (`docs/site/orchestration-runtime/how-to/add-a-plugin.md`, etc.), consumer skills, and guarded runtime release gate.

## 3. Slice Plan (5 Slices)

### Slice 1 — `@netscript/aspire` & `@netscript/config` W6 Contracts & Builder Port
- **Files:**
  - `packages/aspire/src/domain/base-config.ts` (new leaf module, `< 80` LOC): `AspireSchema`, `AspireSafeParse*`, `BaseEntry`, `BaseEntryFields`.
  - `packages/aspire/src/domain/database-config.ts` (new, `< 220` LOC): `DatabaseEngine` (+ `'Turso'`), `DatabaseMode`, `DatabaseAutoMigratePolicy`, `DatabaseAutoSeedPolicy`, `ApprovedExtensionEntry`, `DatabaseSyncConfig`, `DatabaseStudioTool`, `DatabaseEntry` + `DatabaseEntryZod` with `superRefine`.
  - `packages/aspire/config.ts`, `packages/aspire/types.ts`, `packages/aspire/src/public/mod.ts`: re-export W6 database schemas/types with zero circular imports and without increasing `config.ts` LOC.
  - `packages/aspire/src/ports/aspire-builder-port.ts`, `packages/aspire/src/testing/memory-aspire-builder.ts`, `packages/aspire/src/adapters/aspire-typescript-builder.ts`, `packages/aspire/tests/application/compose-apphost_test.ts`: add & implement `waitForCompletion(from, to)` (documented in PR breaking-change notes).
  - `packages/aspire/tests/_fixtures/appsettings.json` & `packages/aspire/tests/{config_test,schema_test,types_test}.ts`, `packages/aspire/tests/adapters/aspire-typescript-builder_test.ts`.
  - `packages/config/src/domain/config-section-types.ts`, `packages/config/src/domain/schemas/{database-schema,netscript-config-schema}.ts`, `packages/config/tests/schema/netscript_config_test.ts`: remove `zodGenerator` and add `'turso'` only (no duplicated policy fields).
- **Slice 1 Gates:** `deno task --cwd packages/aspire check`, `deno test --allow-all --unstable-kv packages/aspire/tests/ packages/config/tests/`, `deno task doc:lint --root packages/aspire`, `deno task doc:lint --root packages/config`, `deno task publish:dry-run --member packages/aspire`, `deno task publish:dry-run --member packages/config`.

### Slice 2 — Remove `npm:pg` from AppHost Manifests & Pure-TS Drizzle Readiness Probe
- **Files:**
  - `packages/cli/src/kernel/constants/scaffold/scaffold-versions.ts`: replace `APPHOST_PG` with `APPHOST_DRIZZLE_ORM: '1.0.0-rc.6'`.
  - `packages/cli/src/kernel/templates/aspire/{generate-apphost-deno-json,generate-apphost-package-json}.ts`: drop `npm:pg` / `pg`; emit `'drizzle-orm/postgres/client'` / `'drizzle-orm'`.
  - `packages/cli/src/kernel/assets/aspire/helpers/_apphost-postgres-readiness.ts.template`: pure-TS `drizzle-orm/postgres/client` `connect` + `query('SELECT 1')` (no per-query `timeout`, variable dynamic import, Deno + Node socket error mapping, zero secret exposure).
  - `packages/cli/src/kernel/templates/aspire/helpers/tests/fake-postgres-server.ts`: extended query protocol (`P`/`B`/`D`/`E`/`S`) + simple (`Q`).
  - Update tests: `generate-apphost-deno-json_test.ts`, `generate-apphost-package-json_test.ts`, `workspace-mutator_apphost-deps_test.ts`, `apphost-package-dependencies_test.ts`, `workspace-mutator_test.ts`, `aspire-check-command_test.ts`, `aspire-compat-health-checks_test.ts`, `generated-helpers-compile_test.ts`.
- **Slice 2 Gates:** All Aspire template/adapter/check tests green with zero `npm:pg` in AppHost outputs.

### Slice 3 — Aspire 17 AppHost Primitives (`AutoMigrate`, 3-Principal `ConnectionStrings__<target>`, `.withArgs([...])`, Isolated Data Dirs, `<target>-cli`, `.withPgWeb()`)
- **Files:**
  - `packages/cli/src/kernel/templates/aspire/helpers/register/register-infrastructure-database.ts` (new, `< 350` LOC) & `generate-register-infrastructure.ts` (`< 320` LOC) + `generate-register-infrastructure-1.ts.template`.
  - `packages/cli/src/kernel/templates/aspire/helpers/register/{generate-register-services,generate-register-plugins,generate-register-background,generate-register-tools}.ts` + `generate-register-tools-1.ts.template`.
  - `packages/cli/src/kernel/templates/aspire/helpers/generate-db-cli-mode.ts` & `generate-db-cli-mode-1.ts.template`.
  - Tests: `generate-register-infrastructure_test.ts`, `generate-db-cli-mode_test.ts`, `generators-service-plugin_test.ts`, `generators-tools-db-index_test.ts`, `generators-config-infra_test.ts`, `generators-background-app_test.ts`, `generate-register-background_test.ts`, `generated-helpers-compile_test.ts`.
- **Slice 3 Gates:** `deno task gen:assets-barrel`, `deno test --allow-all --unstable-kv packages/aspire/tests/ packages/cli/src/kernel/templates/aspire/`.

### Slice 4 — Drizzle PG 18 Scaffolding, Unified CLI Verbs, `plugin db emit`, `db adopt`, & `AutoSeed`
- **Files (zero new F-16 cardinality crossings):**
  - `packages/cli/deno.json`: add `@netscript/database`, `@netscript/database-drizzle`, `@netscript/database-drizzle-postgres` (`jsr:@netscript/*@0.0.12`).
  - `packages/cli/src/kernel/constants/{jsr-specifiers.ts, scaffold/scaffold-packages.ts}` & `import-resolver.ts`.
  - `packages/cli/src/kernel/domain/{db-engine.ts, errors/db-cli-exit-codes.ts, scaffold/scaffold-options.ts}` (note: `db-cli-exit-codes.ts` in `errors/` keeps `kernel/domain/` at 20 with zero growth!).
  - `packages/cli/src/kernel/templates/drizzle/` (new sibling folder under `templates/`, keeping `templates/database/` at 12!): `generate-drizzle-config.ts`, `generate-drizzle-workspace.ts`, `generate-drizzle-service.ts`.
  - `packages/cli/src/kernel/templates/aspire/generate-appsettings.ts` & `packages/cli/src/kernel/application/scaffold/{validate-init,plan-init,workspace-init,render-ts-apphost}.ts` & `packages/cli/src/kernel/adapters/{database/scaffolder,database/workspace-mutator,service/scaffolder}.ts` & `packages/cli/src/public/features/{init/init-command,init/init-input,db/add/add-db-command,db/add/add-db-input,db/add/add-db}.ts`: wire `--database-driver prisma|drizzle`.
  - `packages/cli/src/kernel/application/database/` (new folder, 3 use cases `<= 250` LOC each, zero `Deno.*`, zero `@cliffy/*`): `run-drizzle-db-operation.ts`, `adopt-prisma-database.ts`, `emit-plugin-db-space.ts`.
  - `packages/cli/src/kernel/adapters/database/drizzle/` (new folder, 8 focused adapters `<= 350` LOC each, `<= 12`): `drizzle-scaffolder.ts`, `db-check-fast-path.ts` (zero-heavy-dep offline inspector + fast-path runner), `control-plane-adapter.ts` (with real `matchesCatalog` live drift comparator), `prisma-schema-parser.ts`, `plugin-adopt-catalog.ts` (pure-data 4-plugin catalog verified by parity test against `plugins/*/database/postgres/emission.ts`), `adopt-reconciler.ts`, `plugin-emit-adapter.ts`, `role-and-seed-adapter.ts` (owner `db.transaction<T>` role provisioning + `__ns_seeds` ledger).
  - `packages/cli/src/kernel/adapters/database/operations/select-operation-executor.ts`: `--mode auto|aspire|direct`.
  - `packages/cli/src/public/features/db/{db-group.ts, operations/*}` (presentation commands `<= 150` LOC each, zero `Deno.*`, `@cliffy/prompt` confined here) & `packages/cli/src/public/features/plugins/{plugins-group.ts, host/plugin-db-command.ts}`.
  - `packages/cli/bin/netscript.ts` (fast-path offline `db check` dispatch BEFORE dynamically importing `run-public-cli.ts`) & `packages/cli/src/public/composition/run-public-cli.ts` (map `DbError` → exit `2`, clean single-JSON stdout on all exit codes `0`–`4`).
- **Slice 4 Gates:** Unit tests for all CLI verbs, exit codes `0`–`4` + single JSON document stdout proof, warm CLI subprocess `db check` `< 200 ms`, `fastMigrationDigest === migrationDigest` parity test, `drizzle-plugin-adopt-catalog_test.ts` 4-plugin parity test, `db push` refusal, `db adopt` parser/reconciliation/CHECK-precheck/decline, `plugin db emit --verify`, and `deno task --cwd packages/cli check`.

### Slice 5 — `scaffold.runtime.drizzle` E2E Suite, Parameterized `#1726` Gates, Live PG 18.6 Integration Suite, Asset/Lock Sync & Full Verification
- **Files:**
  - `packages/cli/e2e/src/application/gates/scaffold/runtime/{credential-fault-fixture,credential-readiness-gates,verify-credential-rejection,credential-secret-surfaces}.ts` + `packages/cli/e2e/tests/application/gates/credential-readiness_test.ts`: parameterize target (`<target>`, `<target>_listener`, `<target>_auth`, `<TARGET>_URI`, `ConnectionStrings__<target>`, consumer/role-scoped mode) with `'postgres'` defaults preserving 100% backward compatibility for `scaffold.runtime`.
  - `packages/cli/e2e/suites/scaffold/drizzle-runtime-suite.ts` & `packages/cli/e2e/src/application/gates/drizzle/*` & `packages/cli/e2e/src/presentation/cli/suites/registry.ts`: new `scaffold.runtime.drizzle` E2E suite proving live PG 18 major version, `wal_level = logical`, pure-TS `main_auth` + `#1726` wrong-password rejection, all 4 `AutoMigrate` policies (`on-start`, `watch`, `explicit`, `off`), `RoleScoped: true` masking & `/proc/<pid>/environ` `netscript_tenant_runtime` verification, default explicit-start PgWeb, 2nd `on-empty` startup writing 0 rows, and live `netscript db check` (warm `< 200 ms`) / `--live` / `plugin db emit --verify` inside the generated PG 18 workspace!
  - `.github/workflows/e2e-cli.yml`: add `scaffold-runtime-drizzle` job (wired to `classify` `run_runtime` / `ci:full` with v3 concurrency group `e2e-scaffold-runtime-drizzle-v3-...`) AND add `scaffold-runtime-drizzle` to `lane-visibility` `needs:`, `env:`, and summary table!
  - `packages/cli/tests/drizzle-w6-postgres_live_test.ts` & `.github/workflows/command-postgres.yml`: wire live PG 18.6 CLI verb / live `db check --live` drift exit `4` / real 0.0.x Prisma `db adopt` (with `job_execution_history`, `trigger_events`, `job_definitions`, `saga_instances`, `netscript_command_outbox` rows, post-adopt W5 reads, CHECK violation exit `2`, and resume idempotency) / `AutoSeed` CI-env matrix / 4-plugin `plugin db emit --verify` suite into `drizzle-postgres-18` CI job!
  - Synchronize generated assets & locks: `gen:assets-barrel`, `gen:publish-assets`, `gen:mcp-export-corpus`, `deps:refresh:readme-lock`.
- **Slice 5 Gates:**
  - `deno test --allow-all --unstable-kv packages/aspire/tests/ packages/cli/src/kernel/templates/aspire/ packages/cli/e2e/tests/application/gates/credential-readiness_test.ts`
  - Live DinD PG 18.6 run of `packages/cli/tests/drizzle-w6-postgres_live_test.ts`
  - `check-public-jsdoc-codenames_test.ts`, `scaffold-workspace-packages_test.ts`, `check-reference-locks_test.ts`
  - `check:assets-barrel`, `check:publish-assets`, `check:mcp-export-corpus`, `docs:exports-drift`, `arch:check`, `publish:dry-run`, scoped lint/fmt, `maint:leak-check`
  - Hosted CI: `check-test` (8 shards), `quality`, `deps-report`, `scaffold-runtime`, `scaffold-runtime-drizzle` (verified **ran (`success`)**, never skipped by policy), `scaffold-runtime-sqlite`, `drizzle-postgres-18`, `code-quality`, `close-gate`, `breaking-migration`.

## 4. Gate Set Selected & JSR Readiness Rubric (`jsr-audit`)

- **Universal gates (`packages/aspire`, `packages/config`, `packages/cli`):** F-1..F-12, F-14 (`aspire`/`config`; `n/a` CLI presentation), F-15..F-19, F-21; F-13 `n/a`.
- **Archetype-6 gates (`packages/cli`):** F-CLI-1..F-CLI-31 (`PENDING_SCRIPT` with structural audit + `deno task arch:check`, zero new F-16 crossings across every folder including `kernel/domain/`).
- **Release / Runtime gates:** `scaffold.runtime` + `scaffold.runtime.drizzle` on hosted CI, plus local DinD PG 18.6 + recorded Aspire 17.0.0 SDK compilation.
- **JSR readiness (`@netscript/aspire`, `@netscript/config`, `@netscript/cli`):** exact `0.0.12` pins, Apache-2.0, `description <= 250`, zero wave codenames in published JSDoc, `doc:lint --root`, `publish:dry-run --member`, `drizzle-kit` confined to control plane, zero `npm:pg` in AppHost manifests.

## 5. Open-Decision Sweep

| Decision | Resolution | Authority |
| --- | --- | --- |
| Studio default on PostgreSQL | Explicit-start `.withPgWeb()` when `Studio` omitted or `'pgweb'`; refuse `'drizzle-studio'` with `db.capability.unsupported` (exit 2) | W0 current receipt (`reruns/48733c85….json`, `studio: "pgweb"`) |
| Browser DTO strategy | Emitted pure-Zod (`emitDto` / `netscript db dto-emit`) | W0 current receipt (`dto: "emitted"`) |
| Transaction boundary | `transaction-port-only` / `rawTransactions: forbidden`; role provisioning uses dedicated owner `db.transaction<T>` (NOT `MigrationSession.commit`) | W0 current receipt + `N2` |
| Target naming & health keys | `<target>` = config key (`main` for Drizzle PG, `postgres` for transitional Prisma); `<target>_auth` / `<target>_listener` parameterized in `#1726` runtime helpers | RFC 0019 + `generate-register-infrastructure.ts` |
| Offline `db check` `< 200 ms` | Fast-path dispatch in `bin/netscript.ts` BEFORE dynamic `run-public-cli.ts` import via zero-heavy-dep `db-check-fast-path.ts` | Measured module load (`~1s` vs `< 100ms`) |
| `@netscript/config` surface | Remove `zodGenerator`, add `'turso'`; no duplicate Aspire policy fields | RFC 0019 §6 |
| Runtime E2E proof | Keep `scaffold.runtime` green for transitional Prisma + add `scaffold.runtime.drizzle` in `e2e-cli.yml` (`classify` + `lane-visibility`) | Resolves W6 pass threshold without breaking W7/W9 Prisma boundary |
