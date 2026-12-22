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
     - Preserve the exact `await ${id}_server.withHealthCheck("postgres_auth");` emission line shape for `credential-fault-fixture.ts:29`.
     - Upgrade `fake-postgres-server.ts` to answer PostgreSQL v3 extended query frames (`P`/`B`/`D`/`E`/`S`) alongside `Q`.
2. **W0-Locked Studio Policy (`studio: "pgweb"`):**
   - On Container PostgreSQL, when `Studio` is omitted or `'pgweb'` AND legacy `NetScript.Tools['prisma-studio']` is absent, **default to emitting `.withPgWeb({ configureContainer: async (pgweb) => { await pgweb.withExplicitStart(); } })`**!
   - When `Studio: 'none'` (or legacy `Tools['prisma-studio']` is active on transitional pre-W9 Prisma scaffolds), omit PgWeb so legacy `scaffold.runtime` and `aspire-mcp` `expectedMcpExcluded` stay clean until W9.
   - Retain the explicit-start `'drizzle-studio'` slot in `DatabaseStudioTool` (`'pgweb' | 'drizzle-studio' | 'none'`), and **refuse `Studio: 'drizzle-studio'` / `netscript db studio --tool drizzle-studio` fail-closed with `DbError('db.capability.unsupported')` (exit `2`)** until a new qualifying offline Studio receipt lands.
   - `netscript db studio` starts PgWeb on Drizzle PostgreSQL targets (and keeps transitional `prisma-studio` on legacy Prisma workspaces).
3. **Drizzle PG 18 Workspace Entry Point & Pinned Target Naming:**
   - Add `--database-driver <driver:string>` (`'prisma' | 'drizzle'`, default `'prisma'` in W6 until W7/W9 decommission Prisma across all engines) to `netscript init` (`init-command.ts`, `init-input.ts`, `scaffold-options.ts`, `validate-init.ts`, `plan-init.ts`, `workspace-init.ts`, `render-ts-apphost.ts`) and `netscript db add` (`add-db-command.ts`, `add-db-input.ts`, `add-db.ts`, `scaffolder.ts`, `workspace-mutator.ts`) plus `AppsettingsOptions.databaseDriver` in `generate-appsettings.ts`. Refuse `--database-driver drizzle` on non-PostgreSQL engines in W6 with `DbError('db.capability.unsupported')` pointing to W7.
   - **Pinned `<target>` Naming Law:** `<target>` is ALWAYS the **config key** under `NetScript.Databases` (default `'main'` for Drizzle PostgreSQL scaffolds, with `DatabaseName: deriveContainerDbResourceName(projectName)`). All generated references align on `<target>`:
     - `fromAspire('<target>')` reads `ConnectionStrings__<target>`
     - AppHost binds `ConnectionStrings__<target>` explicitly via `withEnvironment('ConnectionStrings__' + target, ...)` on `db-migrate-<target>`, `<target>-cli`, services, plugins (`RequiresDb`), background processors (`RequiresDb`), and `streams`
     - Migrator/watcher/CLI resource names are `db-migrate-<target>`, `db-watch-<target>`, and `<target>-cli`
     - Direct/legacy fallback env key is `<TARGET>_URI` (`MAIN_URI`) and `DATABASE_URL`.
   - Default `appsettings.json` block emitted for `--db postgres --database-driver drizzle`:
     - `PrimaryDatabase: "main"`, `Databases.main: { Enabled: true, Engine: "Postgres", Mode: "Container", DatabaseName: "<kebab>-db", Persistent: true, DataPath: ".data/main", AutoMigrate: "on-start", AutoSeed: "on-empty", RoleScoped: true }` (omitting `Studio` so W0 default `.withPgWeb()` activates automatically), `Tools: {}` (no `prisma-studio`).
   - Generated Drizzle PG 18 files (`packages/cli/src/kernel/templates/drizzle/` + `packages/cli/src/kernel/adapters/database/drizzle/drizzle-scaffolder.ts`):
     - `database/registry.ts` (`defineDatabase` + `fromAspire('main')` + `spaces: { main: [appSpace] }`)
     - `database/mod.ts` (connects `database`, exports `db`, `database`, `AppDb`, `close`)
     - `database/postgres/deno.json` (zero Prisma deps; imports `@netscript/database`, `@netscript/database-drizzle`, `@netscript/database-drizzle-postgres`, `drizzle-orm`, `zod`, `@std/path`; exports `.`, `./dto`)
     - `database/postgres/drizzle.config.ts` (L3 Drizzle Kit config normalizing `ConnectionStrings__<target>` / `<TARGET>_URI` / `DATABASE_URL` via `@netscript/database/connection-strings/postgres`)
     - `database/postgres/spaces/app/{schema.ts, dto.ts, space.ts, migrations.generated.ts, snapshot.json}` (pure-Zod emitted `dto.ts` via `emitDto`, aliased as `@database/dto` and `@database/zod`)
     - `database/postgres/scripts/{migrate.ts, seed.ts}` (invoking `createPostgresMigrationPort` + idempotent 3-principal role provisioning via locked `MigrationPort` step + idempotent `__ns_seeds` ledger via `transaction<T>` honoring `NETSCRIPT_DB_AUTO_SEED`, respecting `transaction-port-only` / `rawTransactions: forbidden`)
     - Drizzle service template in `ServiceScaffolder` when `databaseDriver === 'drizzle'` (`services/<name>/src/main.ts` + `adapters/drizzle-<entity>-repository.ts`, using `db` directly with `DbHealthPort.checkHealth()` and `close()`/`Symbol.asyncDispose`).
4. **Three-Principal Role-Scoped `ConnectionStrings__<target>`, 4 `AutoMigrate` Policies, `.withArgs([...])` & Isolated Data Dirs:**
   - Extract database registration from `generate-register-infrastructure.ts` into `register/register-infrastructure-database.ts` (`< 350` LOC) so both stay `< 500` LOC.
   - Emit `isolatedStart` whenever any container database has `Persistent === true` **or** `DataPath !== undefined`; split the server `ResourcePromise` chain so `.withDataBindMount(...)` executes strictly when `!isolatedStart`.
   - When `CdcProjections > 0` on Container PostgreSQL, emit `.withArgs(['-c', 'wal_level=logical', '-c', 'max_replication_slots=' + slots, '-c', 'max_wal_senders=' + slots])` (`slots = Math.max(10, count * 2 + 4)`).
   - When `RoleScoped === true` on Container PostgreSQL:
     - Register `${name}-password` (`migration_owner`), `${name}-runtime-password` (`netscript_tenant_runtime`), and optional `${name}-cdc-password` (`netscript_replication_reader`, when `CdcProjections > 0`) as secret parameters.
     - Only `db-migrate-${name}` and `${name}-cli` receive `.withReference(db)` (owner credentials).
     - Build `refExpr` connection strings using `db_server.getEndpoint('tcp')` (`EndpointProperty.Host`, `EndpointProperty.Port`) + secret parameters into `infrastructure.databaseRuntimeConnectionStrings` and `infrastructure.databaseReplicationConnectionStrings`.
     - Services, non-`streams` plugins (`RequiresDb`), and background processors (`RequiresDb`) bind `ConnectionStrings__<target>`, `DATABASE_URL`, and `<TARGET>_URI` to `runtimeConnExpr` (`streams` gets `cdcConnExpr` when present) and call `.waitFor(db)` WITHOUT `.withReference(db)`!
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
6. **Accurate `db adopt` Using Plugin `SpaceEmission`s + Live Shape Diff & Reconciliation:**
   - Derive the authoritative plugin table-to-space map directly from the 4 plugin `SpaceEmission` DDL definitions (`ns_auth`: 4 tables; `ns_sagas`: 8 tables including `netscript_command_outbox`; `ns_workers`: 5 tables including `wrapper_types` and W5-only `worker_idempotency`; `ns_triggers`: 4 tables including W5-only `trigger_idempotency` and `trigger_dlq`).
   - Inspect live `pg_catalog` (tables, columns, types, defaults, constraints, indexes) against target `SpaceEmission` DDL and generate an explicit, operator-confirmed reconciliation migration covering:
     - `ALTER TABLE "public"."<tbl>" SET SCHEMA "ns_<plugin>"` for existing legacy tables,
     - `timestamp(3)` → `timestamptz(3) USING <col> AT TIME ZONE 'UTC'` + `SET DEFAULT now()` on `@updatedAt`/`created_at`,
     - Missing W5 CHECK constraints (`saga_instances_status_check`, outbox constraints) and index names,
     - `CREATE TABLE IF NOT EXISTS` for W5-only tables (`worker_idempotency`, `trigger_idempotency`, `trigger_dlq`),
     - Fail-closed exit `2` on any incompatible/lossy column mismatch without mutating anything.
   - Execute catalog move + reconciliation + `<space>.__ns_migrations` baseline through `MigrationPort` / `MigrationStore.withLock` (`transaction-port-only`, zero raw `BEGIN`/`COMMIT`).
   - Confirm via presentation-layer callback (`@cliffy/prompt` only in `src/public/features/db/`, never in `kernel/adapters/`); decline returns exit `3` with zero mutations.
   - Build the live PG 18.6 adopt test fixture from the **real 0.0.x Prisma DDL** (`auth.prisma`, `sagas.prisma`, `workers.prisma`, `triggers.prisma` + app `Decimal`/`cuid()`/`@updatedAt`/`@map`/`@@map` model).
7. **Exit Codes `0`–`4`, `< 200 ms` Offline `db check`, `plugin db emit`, & `dto-emit`:**
   - Exit code contract in `packages/cli/src/kernel/domain/db-cli-exit-codes.ts`:
     - `0` = clean / applied
     - `1` = unexpected internal error
     - `2` = typed `DbError` operational/policy refusal (or CLI argument usage error, distinguished in JSON receipt via `kind: 'db_error' | 'usage_error'`)
     - `3` = interactive confirmation abort
     - `4` = completed inspection with findings
   - Update `run-public-cli.ts` to map `DbError` → `RemoteError(2, ...)` and guarantee `stdout` emits **strictly one valid JSON document** when `--json` is set across all exit codes `0`–`4` (tested explicitly!).
   - **Offline `db check` `< 200 ms` contract:**
     - Lazy-skip eager `DEFAULT_TEMPLATE_REGISTRY.hydrate()` for `db check` in `run-public-cli.ts` so both the in-process inspector AND warm CLI invocation on the pinned PG 18 fixture complete in `< 200 ms` (timing both explicitly in tests!).
     - Use `migrationDigest` from `@netscript/database-drizzle/migrations` (which normalizes SQL internally).
     - Offline checks verify: (a) unique `pgSchema` (at most one adopted `public`), (b) acyclic `dependsOn` DAG, (c) cross-space FKs only reference `dependsOn` spaces, (d) SHA-256 `migrationDigest` match for every migration entry, (e) AST/structural comparison of `schema.ts` tables/columns against committed `snapshot.json`, and (f) valid `drizzle.config.ts`.
   - **`netscript plugin db emit [--plugin <path>] [--dialect postgres] [--verify] [--json]`:**
     - Discovers `<pluginRoot>/database/<dialect>/emission.ts` (or `--emission <path>`), loads the exported `SpaceEmission` (`ns*SpaceEmission` / `spaceEmission` / default), and executes `verifyEmission` (read-only: `0` clean, `4` drift) or `emitSpace` (writes `dto.ts`, `space.generated.ts`, `migrations.generated.ts`). Wired in tests against all 4 first-party plugins (`plugins/{auth,sagas,workers,triggers}`).
   - **`netscript db dto-emit`:** Derives pure-Zod `dto.ts` from app space `entities` metadata or `schema.ts` declarations (supporting `uuid`, `text`/`varchar`, `integer`/`serial`, `boolean`, `timestamptz`/`timestamp`, `numeric`/`decimal`, `enum`, `text().array()`, and validated `jsonb` with zero `drizzle-orm` imports in emitted `dto.ts`).
8. **Real Generated-AppHost Runtime Proof (`scaffold.runtime.drizzle`) on Hosted CI:**
   - Add first-class E2E suite `scaffold.runtime.drizzle` (`packages/cli/e2e/suites/scaffold/drizzle-runtime-suite.ts` + `packages/cli/e2e/src/application/gates/drizzle/*`, keeping `gates/scaffold/` cardinality unchanged!) wired into `.github/workflows/e2e-cli.yml` alongside `scaffold-runtime`!
   - Proves on live Docker + Aspire 17 + PostgreSQL 18:
     - PostgreSQL `server_version_num >= 180000` (PG 18) and `wal_level = logical` when `CdcProjections > 0`.
     - Pure-TS `drizzle-orm/postgres/client` `postgres_auth` Healthy + wrong-password `28P01` Unhealthy with zero secret leaks across helpers, `aspire describe`, health reports, Dashboard API, and MCP `list_resources`.
     - All 4 `AutoMigrate` policies (`on-start`, `watch`, `explicit` non-deadlocking, `off`) on real booting AppHosts.
     - `RoleScoped: true` masking of `refExpr` `ConnectionStrings__<target>`, `DATABASE_URL`, and `<TARGET>_URI` in `aspire describe` AND proving consumer `/proc/<pid>/environ` carries `netscript_tenant_runtime` (NEVER superuser `postgres`!).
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
  - `packages/cli/src/kernel/domain/{db-engine.ts, db-cli-exit-codes.ts, scaffold/scaffold-options.ts}`.
  - `packages/cli/src/kernel/templates/drizzle/` (new sibling folder under `templates/`, keeping `templates/database/` at 12!): `generate-drizzle-config.ts`, `generate-drizzle-workspace.ts`, `generate-drizzle-service.ts`.
  - `packages/cli/src/kernel/templates/aspire/generate-appsettings.ts` & `packages/cli/src/kernel/application/scaffold/{validate-init,plan-init,workspace-init,render-ts-apphost}.ts` & `packages/cli/src/kernel/adapters/{database/scaffolder,database/workspace-mutator,service/scaffolder}.ts` & `packages/cli/src/public/features/{init/init-command,init/init-input,db/add/add-db-command,db/add/add-db-input,db/add/add-db}.ts`: wire `--database-driver prisma|drizzle`.
  - `packages/cli/src/kernel/application/database/` (new folder, 3 use cases `<= 250` LOC each, zero `Deno.*`, zero `@cliffy/*`): `run-drizzle-db-operation.ts`, `adopt-prisma-database.ts`, `emit-plugin-db-space.ts`.
  - `packages/cli/src/kernel/adapters/database/drizzle/` (new folder, `<= 8` focused adapters `<= 350` LOC each): `drizzle-scaffolder.ts`, `workspace-inspector.ts`, `control-plane-adapter.ts`, `prisma-schema-parser.ts`, `adopt-reconciler.ts`, `plugin-emit-adapter.ts`, `role-and-seed-adapter.ts`.
  - `packages/cli/src/kernel/adapters/database/operations/select-operation-executor.ts`: `--mode auto|aspire|direct`.
  - `packages/cli/src/public/features/db/{db-group.ts, operations/*}` (presentation commands `<= 150` LOC each, zero `Deno.*`, `@cliffy/prompt` confined here) & `packages/cli/src/public/features/plugins/{plugins-group.ts, host/plugin-db-command.ts}`.
  - `packages/cli/src/public/composition/run-public-cli.ts`: lazy-skip template hydration for `db check`, map `DbError` → exit `2`, clean JSON stdout on all exit codes `0`–`4`.
- **Slice 4 Gates:** Unit tests for all CLI verbs, exit codes `0`–`4` + single JSON document stdout proof, offline `db check` `< 200 ms`, `db push` refusal, `db adopt` parser/reconciliation/decline, `plugin db emit --verify`, and `deno task --cwd packages/cli check`.

### Slice 5 — `scaffold.runtime.drizzle` E2E Suite, Live PG 18.6 Integration Suite, Asset/Lock Sync & Full Verification
- **Files:**
  - `packages/cli/e2e/suites/scaffold/drizzle-runtime-suite.ts` & `packages/cli/e2e/src/application/gates/drizzle/*` & `packages/cli/e2e/src/presentation/cli/suites/registry.ts`: new `scaffold.runtime.drizzle` E2E suite proving live PG 18 major version, `wal_level = logical`, pure-TS `postgres_auth` + `#1726` wrong-password rejection, all 4 `AutoMigrate` policies (`on-start`, `watch`, `explicit`, `off`), `RoleScoped: true` masking & `/proc/<pid>/environ` `netscript_tenant_runtime` verification, default explicit-start PgWeb, 2nd `on-empty` startup writing 0 rows, and live `netscript db check` / `--live` / `plugin db emit --verify` inside the generated PG 18 workspace!
  - `.github/workflows/e2e-cli.yml`: add `scaffold-runtime-drizzle` job running `deno task e2e:cli run scaffold.runtime.drizzle --cleanup --format pretty`.
  - `packages/cli/tests/drizzle-w6-postgres_live_test.ts` & `.github/workflows/command-postgres.yml`: wire live PG 18.6 CLI verb / real 0.0.x Prisma `db adopt` / `AutoSeed` CI-env matrix / 4-plugin `plugin db emit --verify` suite into `drizzle-postgres-18` CI job!
  - Synchronize generated assets & locks: `gen:assets-barrel`, `gen:publish-assets`, `gen:mcp-export-corpus`, `deps:refresh:readme-lock`.
- **Slice 5 Gates:**
  - `deno test --allow-all --unstable-kv packages/aspire/tests/ packages/cli/src/kernel/templates/aspire/`
  - Live DinD PG 18.6 run of `packages/cli/tests/drizzle-w6-postgres_live_test.ts`
  - `check-public-jsdoc-codenames_test.ts`, `scaffold-workspace-packages_test.ts`, `check-reference-locks_test.ts`
  - `check:assets-barrel`, `check:publish-assets`, `check:mcp-export-corpus`, `docs:exports-drift`, `arch:check`, `publish:dry-run`, scoped lint/fmt, `maint:leak-check`
  - Hosted CI: `check-test` (8 shards), `quality`, `deps-report`, `scaffold-runtime`, `scaffold-runtime-drizzle`, `scaffold-runtime-sqlite`, `drizzle-postgres-18`, `code-quality`, `close-gate`, `breaking-migration`.

## 4. Gate Set Selected & JSR Readiness Rubric (`jsr-audit`)

- **Universal gates (`packages/aspire`, `packages/config`, `packages/cli`):** F-1..F-12, F-14 (`aspire`/`config`; `n/a` CLI presentation), F-15..F-19, F-21; F-13 `n/a`.
- **Archetype-6 gates (`packages/cli`):** F-CLI-1..F-CLI-31 (`PENDING_SCRIPT` with structural audit + `deno task arch:check`, zero new F-16 crossings).
- **Release / Runtime gates:** `scaffold.runtime` + `scaffold.runtime.drizzle` on hosted CI, plus local DinD PG 18.6 + recorded Aspire 17.0.0 SDK compilation.
- **JSR readiness (`@netscript/aspire`, `@netscript/config`, `@netscript/cli`):** exact `0.0.12` pins, Apache-2.0, `description <= 250`, zero wave codenames in published JSDoc, `doc:lint --root`, `publish:dry-run --member`, `drizzle-kit` confined to control plane, zero `npm:pg` in AppHost manifests.

## 5. Open-Decision Sweep

| Decision | Resolution | Authority |
| --- | --- | --- |
| Studio default on PostgreSQL | Explicit-start `.withPgWeb()` when `Studio` omitted or `'pgweb'`; refuse `'drizzle-studio'` with `db.capability.unsupported` (exit 2) | W0 current receipt (`reruns/48733c85….json`, `studio: "pgweb"`) |
| Browser DTO strategy | Emitted pure-Zod (`emitDto` / `netscript db dto-emit`) | W0 current receipt (`dto: "emitted"`) |
| Transaction boundary | `transaction-port-only` / `rawTransactions: forbidden` for role setup, adopt move, and seed ledger | W0 current receipt |
| Target naming | `<target>` = config key (`main` for Drizzle PG); explicit `ConnectionStrings__<target>` bound on all consumers matching `fromAspire(target)` | RFC 0019 + `capabilities.ts:44-57` |
| `@netscript/config` surface | Remove `zodGenerator`, add `'turso'`; no duplicate Aspire policy fields | RFC 0019 §6 |
| Runtime E2E proof | Keep `scaffold.runtime` green for transitional Prisma + add `scaffold.runtime.drizzle` in `e2e-cli.yml` for full Drizzle PG 18 AppHost proof | Resolves W6 pass threshold without breaking W7/W9 Prisma boundary |
