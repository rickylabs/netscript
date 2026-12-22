# RFC 0019 W6 Plan — PG 18 CLI Verbs, `db adopt`, `AutoSeed` Convention & Aspire 17 AppHost

- **Tracking Issue:** `#2796` (Part of `#2789`, Milestone `37`: `Drizzle v1 Database Architecture`)
- **Branch / Base:** `feat/drizzle-w6-cli-aspire` off `origin/next` (`2e34647acdba761f7ddc8fee27c0fe567e4b7f9a`)
- **Archetypes Touched:**
  - `packages/aspire` — Archetype 2 (Integration)
  - `packages/config` — Archetype 1 (Core / Contract)
  - `packages/cli` — Archetype 6 (CLI / Tooling v2)

## 1. Architectural Decisions & Invariants

1. **Zero `npm:pg` in AppHost manifests:** Remove `npm:pg` from BOTH `generate-apphost-deno-json.ts` and `generate-apphost-package-json.ts` (and `SCAFFOLD_VERSIONS.APPHOST_PG`). Migrate `_apphost-postgres-readiness.ts.template` to pure-TS `drizzle-orm/postgres/client` (`connect` + `query('SELECT 1')` + `end()`), pinning `drizzle-orm@1.0.0-rc.6` (`SCAFFOLD_VERSIONS.APPHOST_DRIZZLE_ORM`). Preserve exact SQLSTATE/socket failure classification (`auth`/`database`/`starting`/`server`/`listener`/`timeout`/`client`), 2,000 ms timeout, and zero credential material in descriptions/data. Extend `fake-postgres-server.ts` to answer PostgreSQL v3 extended query frames (`P`/`B`/`D`/`E`/`S`) alongside simple query (`Q`).
2. **W0-Locked Studio & DTO Defaults:**
   - Per W0 receipt, `.withPgWeb({ configureContainer: async (pgweb) => { await pgweb.withExplicitStart(); } })` is the PostgreSQL default when `Studio: 'pgweb'` is set on a Container Postgres entry.
   - `generate-register-tools.ts` supports explicit-start `drizzle-studio` (generic workspace resolution, `.withExplicitStart()`) while preserving transitional `prisma-studio` handling for legacy `NetScript.Tools['prisma-studio']` entries until W9 removes Prisma.
   - Pure-Zod `@database/dto` emission (`dto: "emitted"` per W0) is wired through `netscript db dto-emit`, `netscript db generate`, and `DrizzleDatabaseScaffolder` using `@netscript/database-drizzle/control-plane`'s `emitDto` / `emitSpace`.
3. **Three-Principal Credential Hygiene (`RoleScoped: true`):**
   - Container PostgreSQL with `RoleScoped: true` registers `${name}-password` (`migration_owner`), `${name}-runtime-password` (`netscript_tenant_runtime`), and optional `${name}-cdc-password` (`netscript_replication_reader`, when `CdcProjections > 0`).
   - Only `db-migrate-${name}` and `${name}-cli` receive `.withReference(db)` (owner/migration credentials).
   - Services, non-`streams` plugins (`RequiresDb`), and background processors (`RequiresDb`) do **not** call `.withReference(db)`; they receive `refExpr`-interpolated role-scoped `ConnectionStrings__<target>`, `DATABASE_URL`, and `<TARGET>_URI` (inheriting Aspire secret masking automatically) and call `.waitFor(db)` (plus `.waitForCompletion(startupMigrator)` under `AutoMigrate: 'on-start' | 'watch'`). `streams` receives `netscript_replication_reader` when configured.
4. **All Four `AutoMigrate` Policies & `AutoSeed: 'on-empty' | 'manual'`:**
   - `'on-start'`: emits one-shot `db-migrate-<target>` (`addDenoApp`) + registers in `infrastructure.databaseStartupMigrators`; consumers call `.waitForCompletion(startupMigrator)`.
   - `'watch'`: emits one-shot `db-migrate-<target>` (in `databaseStartupMigrators`) + long-lived `db-watch-<target>` (`addDenoApp` with `--watch` waiting on `db-migrate-<target>`).
   - `'explicit'`: emits `db-migrate-<target>` with `.withExplicitStart()`, omitted from `databaseStartupMigrators` so consumers call `.waitFor(db)` only (zero startup deadlock).
   - `'off'` / omitted: no migrator resource; consumers call `.waitFor(db)`.
   - `AutoSeed: 'on-empty' | 'manual'` forwarded via `NETSCRIPT_DB_AUTO_SEED`. First `on-empty` run executes idempotent seeders and records `<space>.__ns_seeds` ledger; second `on-empty` startup writes **0** rows. In production/CI (`CI=true` or `NETSCRIPT_ENV=production`) or under `'manual'`, automatic startup seeding skips and requires explicit `netscript db seed`.
5. **Isolated-Start Data Isolation & Logical WAL `.withArgs([...])`:**
   - Guard `.withDataBindMount(...)` in `generate-register-infrastructure.ts` with `if (!isolatedStart)` so parallel `aspire start --isolated` runs never contend on a shared bind-mounted directory.
   - When `CdcProjections > 0` on Container PostgreSQL, emit `.withArgs(['-c', 'wal_level=logical', '-c', 'max_replication_slots=' + slots, '-c', 'max_wal_senders=' + slots])` where `slots = Math.max(10, cdcCount * 2 + 4)`.
6. **Deterministic CLI Exit Codes `0`–`4`, `--json` Receipts & `--mode auto|aspire|direct`:**
   - `0` = clean/applied, `1` = internal bug, `2` = typed `DbError` operational/policy refusal, `3` = interactive confirmation abort, `4` = completed inspection with findings.
   - All JSON receipts go to `stdout` (`outputJson`) so `stdout` stays valid JSON even on exit codes `2`/`3`/`4`.
   - `--mode auto|aspire|direct` stops assuming a running AppHost merely because `aspire/apphost.mts` exists on disk: `auto` checks live AppHost via `aspire ps --format Json` and cleanly falls back to direct `MigrationPort` execution in headless CI/standalone environments.
7. **Offline `< 200 ms` `netscript db check` & `--live` Drift Check:**
   - Bare `netscript db check` runs 100% offline in-process (zero Docker, zero network, zero `drizzle-kit` subprocesses): validates space discovery, unique `pgSchema` (at most one adopted `public`), acyclic `dependsOn` DAG + cross-space FK target enforcement, SHA-256 migration digest integrity (`migrationDigest(normalizeSql(sql))`), committed schema/snapshot alignment, and `drizzle.config.ts` presence.
   - `netscript db check --live` adds read-only PostgreSQL verification via `createPostgresMigrationStore.inspect()` + `verifyNoDrift()`.
8. **Strict Doctrine / Archetype-6 / JSR Discipline:**
   - Every new source file `< 350` LOC (`< 500` hard cap); presentation commands `<= 150` LOC; zero `Deno.*` in `src/public/features/**`; zero `console.log`/`error`/`warn` outside output renderers; zero backtick strings `>= 20` lines outside `kernel/assets/**`; zero `deno-lint-ignore` suppressions; zero internal wave codenames (`W0`–`W10`) in published JSDoc; `packages/aspire/config.ts` stays at/below current LOC by placing new database schema definitions in `packages/aspire/src/domain/database-config.ts`; new Drizzle CLI subcommands live in `packages/cli/src/public/features/db/drizzle/` and adapters in `packages/cli/src/kernel/adapters/database/drizzle/` (respecting `F-16` folder cardinality).

## 2. Explicit Scope & Deferred Boundaries

- **In Scope (W6):** Everything in `#2796` and RFC 0019 W6 (PostgreSQL 18 CLI verbs, `plugin db emit`, L3 `drizzle.config.ts`, `db adopt`, `AutoSeed` convention & ledger, `@netscript/aspire` & `@netscript/config` W6 extensions, Aspire 17 `waitForCompletion` / 4 `AutoMigrate` policies / 3-principal `ConnectionStrings__<target>` / `.withArgs([...])` / isolated-start data dir isolation / `<target>-cli` 9-verb catalog / `.withPgWeb()` + opt-in `drizzle-studio`, `npm:pg` removal from AppHost manifests, live PG 18.6 integration suite, and full `scaffold.runtime` green pass).
- **Explicitly Deferred (Later Waves):**
  - **W7 (`#2797`):** Non-PostgreSQL Drizzle engine adapters (`mysql`, `mssql`, `turso`, `sqlite`), non-PG Aspire resource wiring activation (`Turso` parameters, `--allow-ffi` Turso permissions), cross-dialect plugin promotion, and SQLite/starter scaffold cutover.
  - **W8 (`#2798`):** Single-policy governed `@netscript/mcp` DB tool surface and `analyze_db_bottlenecks` upgrade.
  - **W9 (`#2799`):** Complete Prisma decommissioning (deleting legacy Prisma templates, `prisma-studio`, `packages/prisma-adapter-mysql`, `DatabaseAdapter<TClient>`, updating `verify-credential-rejection.ts` from `prisma-studio` to PgWeb, and closing AP-17 / AP-3).
  - **W10 (`#2800`):** Full docs corpus rewrite (including `docs/site/orchestration-runtime/how-to/add-a-plugin.md`), consumer skills, and guarded runtime release gate.

## 3. Slice Plan (5 Slices)

### Slice 1 — `@netscript/aspire` & `@netscript/config` W6 Contracts & Builder Port
- **Files:**
  - `packages/aspire/src/domain/database-config.ts` (new, `< 220` LOC): `DatabaseEngine` (adding `'Turso'`), `DatabaseMode` (`'Container' | 'External' | 'Local' | 'Sync'`), `DatabaseAutoMigratePolicy`, `DatabaseAutoSeedPolicy`, `ApprovedExtensionEntry`, `DatabaseSyncConfig`, `DatabaseStudioTool`, `DatabaseEntry` + `DatabaseEntryZod` with `superRefine` cross-field engine/mode validation.
  - `packages/aspire/config.ts`: re-export the W6 database schemas/types from `./src/domain/database-config.ts` without growing `config.ts`; keep `ResourceMode` & `ResourceModeSchema` intact.
  - `packages/aspire/types.ts`: re-export new database config types.
  - `packages/aspire/src/ports/aspire-builder-port.ts`: add `waitForCompletion(from: string, to: string): void`.
  - `packages/aspire/src/testing/memory-aspire-builder.ts` & `packages/aspire/src/adapters/aspire-typescript-builder.ts`: implement `waitForCompletion` preserving `MemoryAspireReference.waitFor`.
  - `packages/aspire/tests/_fixtures/appsettings.json`: add valid W6 defaults (`AutoMigrate`, `AutoSeed`, `ApprovedExtensions`) compatible with existing tests.
  - `packages/aspire/tests/{config_test,schema_test,types_test}.ts` & `packages/aspire/tests/adapters/aspire-typescript-builder_test.ts`: comprehensive tests for every valid/invalid engine×mode×field combination, draft-7 JSON Schema output, and `waitForCompletion`.
  - `packages/config/src/domain/config-section-types.ts`, `packages/config/src/domain/schemas/{database-schema,netscript-config-schema}.ts`, `packages/config/tests/schema/netscript_config_test.ts`: remove `zodGenerator`, add `'turso'` + W6 database config fields with validation tests.
- **Slice 1 Gates:** `deno task --cwd packages/aspire check`, `deno test --allow-all --unstable-kv packages/aspire/tests/ packages/config/tests/`, `deno task doc:lint --root packages/aspire`, `deno task doc:lint --root packages/config`, `deno task publish:dry-run --member packages/aspire`, `deno task publish:dry-run --member packages/config`.

### Slice 2 — Remove `npm:pg` from AppHost Manifests & Pure-TS Drizzle Readiness Probe
- **Files:**
  - `packages/cli/src/kernel/constants/scaffold/scaffold-versions.ts`: replace `APPHOST_PG` with `APPHOST_DRIZZLE_ORM: '1.0.0-rc.6'`.
  - `packages/cli/src/kernel/templates/aspire/{generate-apphost-deno-json,generate-apphost-package-json}.ts`: remove `npm:pg` / `pg` completely; emit `'drizzle-orm/postgres/client': 'npm:drizzle-orm@1.0.0-rc.6/postgres/client'` in `aspire/deno.json` and `'drizzle-orm': '1.0.0-rc.6'` in `aspire/package.json`.
  - `packages/cli/src/kernel/assets/aspire/helpers/_apphost-postgres-readiness.ts.template`: migrate from `'pg'` to pure-TS `'drizzle-orm/postgres/client'` `connect(...)` + `query('SELECT 1')` + `end()`, keeping identical `HealthCheckResult`, failure classification (`auth`, `database`, `starting`, `server`, `listener`, `timeout`, `client`), 2,000 ms timeout, and zero secret exposure.
  - `packages/cli/src/kernel/templates/aspire/helpers/tests/fake-postgres-server.ts`: support PostgreSQL v3 extended query protocol (`P`/`B`/`D`/`E`/`S`) alongside `Q`.
  - Update unit tests: `generate-apphost-deno-json_test.ts`, `generate-apphost-package-json_test.ts`, `workspace-mutator_apphost-deps_test.ts`, `apphost-package-dependencies_test.ts`, `workspace-mutator_test.ts`, `aspire-check-command_test.ts`, `aspire-compat-health-checks_test.ts`, `generated-helpers-compile_test.ts`.
- **Slice 2 Gates:** `deno test --allow-all --unstable-kv packages/cli/src/kernel/templates/aspire/ packages/cli/src/kernel/adapters/aspire/ packages/cli/src/kernel/adapters/database/workspace-mutator_apphost-deps_test.ts packages/cli/src/public/features/generate/aspire/aspire-check-command_test.ts`.

### Slice 3 — Aspire 17 AppHost Primitives (`AutoMigrate` 4 Policies, 3-Principal `ConnectionStrings__<target>`, `.withArgs([...])`, Isolated Data Dirs, `<target>-cli` 9-Verb Catalog, `.withPgWeb()` & `drizzle-studio`)
- **Files:**
  - `packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-infrastructure.ts` & `packages/cli/src/kernel/assets/generated/aspire/helpers/generate-register-infrastructure-1.ts.template`:
    - Isolated-start guard on `.withDataBindMount(...)` (`if (!isolatedStart)`).
    - Logical WAL `.withArgs(['-c', 'wal_level=logical', ...])` when `CdcProjections > 0`.
    - `.withPgWeb({ configureContainer: async (pgweb) => { await pgweb.withExplicitStart(); } })` when `Studio === 'pgweb'`.
    - 3-principal secrets & `refExpr`-interpolated `databaseRuntimeConnectionStrings` (`netscript_tenant_runtime`) + `databaseReplicationConnectionStrings` (`netscript_replication_reader`) when `RoleScoped === true`.
    - All 4 `AutoMigrate` policies (`on-start`, `watch`, `explicit`, `off`) with `db-migrate-<target>` / `db-watch-<target>`, `NETSCRIPT_DB_AUTO_SEED`, and `databaseStartupMigrators` map.
  - `packages/cli/src/kernel/templates/aspire/helpers/register/{generate-register-services,generate-register-plugins,generate-register-background}.ts`:
    - Consume role-scoped `ConnectionStrings__<target>` without `.withReference(db)` when `RoleScoped` is enabled (`streams` uses replication reader when configured); call `.waitForCompletion(startupMigrator)` when a startup migrator is present.
  - `packages/cli/src/kernel/templates/aspire/helpers/generate-db-cli-mode.ts` & `packages/cli/src/kernel/assets/generated/aspire/helpers/generate-db-cli-mode-1.ts.template`:
    - Extend `DB_CLI_COMMANDS` to the 9-verb unified catalog (`plan`, `generate`, `migrate`, `check`, `status`, `seed`, `reset`, `pull`, `doctor`) with `--timeout`, `reset --confirm true`, `.withExplicitStart()`, `.excludeFromMcp()`.
  - `packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-tools.ts` & `packages/cli/src/kernel/assets/generated/aspire/helpers/generate-register-tools-1.ts.template`:
    - Generic explicit-start `drizzle-studio` support alongside transitional `prisma-studio` support.
  - `packages/cli/src/kernel/templates/aspire/helpers/tests/{generate-register-infrastructure_test,generate-db-cli-mode_test,generators-service-plugin_test,generators-tools-db-index_test,generated-helpers-compile_test}.ts`:
    - Full unit & Aspire 17.0.0 SDK compile proof across all 4 `AutoMigrate` policies, `RoleScoped: true`, `CdcProjections: 2`, `Studio: 'pgweb'`, `drizzle-studio`, `AutoSeed: 'on-empty' | 'manual'`, and isolated data-mount suppression.
- **Slice 3 Gates:** `deno task gen:assets-barrel`, `deno test --allow-all --unstable-kv packages/aspire/tests/ packages/cli/src/kernel/templates/aspire/`.

### Slice 4 — Unified Drizzle PG 18 CLI Verbs, `plugin db emit`, L3 `drizzle.config.ts`, `db adopt`, & `AutoSeed` Ledger
- **Files:**
  - `packages/cli/deno.json`: add `@netscript/database`, `@netscript/database-drizzle`, `@netscript/database-drizzle-postgres` (`jsr:@netscript/*@0.0.12`).
  - `packages/cli/src/kernel/constants/{jsr-specifiers.ts, scaffold/scaffold-packages.ts}` & `packages/cli/src/kernel/adapters/scaffold/import-resolver.ts`: register `@netscript/database-drizzle` & `@netscript/database-drizzle-postgres` specifiers.
  - `packages/cli/src/kernel/domain/db-engine.ts`: extend `DbOperation` with `'plan' | 'push' | 'check' | 'adopt' | 'pull' | 'dto-emit' | 'doctor'`, add `DbExecutionMode = 'auto' | 'aspire' | 'direct'`, and structured `DbCliExitCode` (`0 | 1 | 2 | 3 | 4`).
  - `packages/cli/src/kernel/templates/database/drizzle/` (new folder, `<= 6` files, each `< 250` LOC):
    - `generate-drizzle-config.ts`: L3 `drizzle.config.ts` generator (`dialect: 'postgresql'`, `schema`, `out`, `schemaFilter`, normalized `ConnectionStrings__<target>` / `<TARGET>_URI` / `DATABASE_URL`).
    - `generate-drizzle-workspace.ts`: `database/registry.ts`, `database/mod.ts`, `database/postgres/deno.json`, sample space (`schema.ts`, emitted pure-Zod `dto.ts`, `space.ts`, `migrations.generated.ts`), and `database/scripts/{migrate.ts, seed.ts}` with 3-principal provisioning + idempotent `__ns_seeds` ledger honoring `AutoSeed: 'on-empty' | 'manual'`.
  - `packages/cli/src/kernel/adapters/database/drizzle/` (new folder, `<= 10` focused files, each `< 350` LOC):
    - `workspace-inspector.ts`: fast in-process Drizzle space discovery, `pgSchema` uniqueness, `dependsOn` DAG & cross-space FK validation, SHA-256 digest verification (`< 200 ms` offline!).
    - `exit-codes.ts`: maps `DbError` -> `2`, abort -> `3`, findings -> `4`, internal -> `1`, clean -> `0` + sanitized `--json` receipt emitter.
    - `control-plane-runner.ts`: executes `plan`, `generate`, `migrate`, `push` (ephemeral-only guard!), `check [--live]`, `status`, `seed` (idempotent `__ns_seeds` ledger + `AutoSeed`), `pull` (confined staging + `normalizePull`), `dto-emit`, `doctor`, `reset`, `resolve`.
    - `prisma-schema-parser.ts`: pure-TS `.prisma` parser extracting models, fields, `@default(cuid())`, `@updatedAt`, `@map`, `@@map`, `@relation`, enums, and `Decimal` columns.
    - `adopt-runner.ts`: dual-input `.prisma` + optional live PG introspection, atomic `ALTER TABLE public.<tbl> SET SCHEMA ns_<plugin>` catalog move, `<space>.__ns_migrations` baseline seeding, `NETSCRIPT_SAGA_STORE=prisma` -> `database` cutover, `Decimal` checklist, interactive confirmation (`exit 3` on decline).
    - `plugin-emit-runner.ts`: `netscript plugin db emit [--verify]` adapter calling `emitSpace` / `verifyEmission` from `@netscript/database-drizzle/control-plane`.
  - `packages/cli/src/kernel/adapters/database/operations/select-operation-executor.ts`: add `--mode auto|aspire|direct` (live AppHost probe for `auto`, direct fallback in headless CI).
  - `packages/cli/src/public/features/db/db-group.ts` & `packages/cli/src/public/features/db/drizzle/` (presentation commands, each `<= 150` LOC, zero `Deno.*` calls): `plan`, `push`, `check`, `adopt`, `pull`, `dto-emit`, `doctor`, plus upgrading `generate`, `migrate`, `deploy`, `seed`, `status`, `reset`, `resolve`, `studio` to support `--json`, `--mode`, and Drizzle-first dispatch with legacy Prisma fallback.
  - `packages/cli/src/public/features/plugins/{plugins-group.ts, db/plugin-db-command.ts}`: wire `netscript plugin db emit [--verify] [--plugin <path>] [--dialect postgres] [--json]`.
- **Slice 4 Gates:** Unit tests for every verb, exit code `0`–`4`, offline `db check` timing `< 200 ms`, `db push` refusal, `db adopt` parser/confirm/SQL generation, `plugin db emit --verify`, and `deno task --cwd packages/cli check`.

### Slice 5 — Live PostgreSQL 18.6 Integration Suite, Reference Lock & Asset Sync, and Full Verification
- **Files:**
  - `packages/cli/tests/drizzle-w6-postgres_live_test.ts`: comprehensive live PostgreSQL 18.6 suite exercising the candidate CLI binary against a generated PG 18 Drizzle workspace (warm `< 200 ms` offline `db check --json`, tampered digest exit `4`, `db plan --exit-code` exit `4`, `db migrate --mode direct` + stale `--plan-hash` exit `2`, `db check --live --json` exit `0` & drift exit `4`, `db seed` 1st startup writes rows & 2nd `on-empty` startup writes `0` rows & `manual`/`CI` skips auto-seed, `db push` non-ephemeral exit `2`, `db adopt` decline exit `3` & confirmed atomic catalog move `public.auth_users`/`public.saga_instances` -> `ns_auth`/`ns_sagas` + `Decimal` checklist + post-adopt `db check --live` exit `0`, `plugin db emit --verify` exit `0` & drift exit `4` + `isolatedDeclarations` typecheck, 3-principal role isolation + pure-TS `drizzle-orm/postgres/client` readiness check accepting real password and rejecting wrong password with `28P01` and zero secret bytes).
  - `.github/workflows/command-postgres.yml`: wire `packages/cli/tests/drizzle-w6-postgres_live_test.ts` into the `drizzle-postgres-18` CI job and add `packages/cli/**` / `packages/aspire/**` / `packages/config/**` triggers so hosted CI proves W6 live on PostgreSQL 18!
  - Synchronize generated assets & locks:
    - `deno task gen:assets-barrel`
    - `deno task gen:publish-assets`
    - `deno task gen:mcp-export-corpus`
    - `deno task deps:refresh:readme-lock` (if scaffolded workspace imports changed)
- **Slice 5 Gates:**
  - `deno test --allow-all --unstable-kv packages/aspire/tests/ packages/cli/src/kernel/templates/aspire/`
  - Live PG 18.6 run of `packages/cli/tests/drizzle-w6-postgres_live_test.ts`
  - `deno test --allow-all --unstable-kv .llm/tools/fitness/check-public-jsdoc-codenames_test.ts`
  - `deno test --allow-all --unstable-kv packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages_test.ts`
  - `deno test --allow-all --unstable-kv .llm/tools/deps/check-reference-locks_test.ts`
  - `deno task check:assets-barrel`, `deno task check:publish-assets`, `deno task check:mcp-export-corpus`, `deno task docs:exports-drift`, `deno task arch:check`, `deno task publish:dry-run` on touched members, scoped lint/fmt, and `deno task maint:leak-check`.
  - Hosted GitHub Actions CI: `check-test` (all 8 shards), `quality`, `deps-report`, `scaffold-runtime` (full PG 18 Aspire E2E), `scaffold-runtime-sqlite` (+ `showcase`, `assistant`, `analytics`), `drizzle-postgres-18`, `code-quality`, `close-gate`, `breaking-migration`.

## 4. Gate Set Selected

Per `.llm/harness/gates/archetype-gate-matrix.md` and RFC 0019:
- **Universal gates (`packages/aspire`, `packages/config`, `packages/cli`):** F-1 (file size), F-2 (no helper reinvention), F-3 (layering), F-4 (inheritance), F-5 (public surface), F-6 (JSR publishability), F-7 (doc-lint), F-8 (workspace lib check), F-9 (permissions), F-10 (test shape), F-11 (forbidden folders), F-12 (naming), F-14 (`packages/aspire` & `packages/config`; `n/a` for CLI presentation output), F-15 (no upstream re-exports), F-16 (folder cardinality), F-17 (abstract co-location), F-18 (no sub-barrels), F-19 (scoped source gates), F-21 (`docs:copy`). F-13 `n/a`.
- **Archetype-6 gates (`packages/cli`):** F-CLI-1..F-CLI-31 (`PENDING_SCRIPT` with manual/structural audit + `deno task arch:check`).
- **Release / Runtime gate:** `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` (executed on hosted CI `scaffold-runtime` runner due to local DinD `aspire doctor` OpenSSL dev-cert caveat, plus local DinD PG 18.6 execution of `drizzle-w6-postgres_live_test.ts` and full recorded Aspire 17.0.0 SDK compilation).

## 5. JSR Readiness Rubric (`jsr-audit`)

Applies to all three touched published packages (`@netscript/aspire`, `@netscript/config`, `@netscript/cli`):
- Scoped name, exact workspace version (`0.0.12`), Apache-2.0 license, description `<= 250` chars, explicit exports.
- `deno task doc:lint --root packages/aspire`, `deno task doc:lint --root packages/config`, `deno task --cwd packages/cli check` (and zero new doc-lint regressions on touched exports; zero internal wave codenames in published JSDoc).
- `deno task publish:dry-run --member packages/aspire`, `--member packages/config`, `--member packages/cli`.
- Transitive graph check: `drizzle-kit` confined to `@netscript/database-drizzle/control-plane` (CLI control plane only, never runtime service graphs); zero `npm:pg` in generated AppHost manifests.

## 6. Open-Decision Sweep

| Decision | Resolution | Rationale |
| --- | --- | --- |
| Studio default on PostgreSQL | `.withPgWeb()` (explicit-start); `drizzle-studio` explicit opt-in only | Locked by W0 offline Studio matrix receipt |
| Browser DTO strategy | Emitted pure-Zod (`emitDto` / `netscript db dto-emit`) | Locked by W0 DTO bundle check (`-6 B` vs `+82 KiB` derived) |
| Legacy `zodGenerator` in `@netscript/config` | Remove in W6 with `## Breaking change and migration` PR note | Explicitly mandated by RFC 0019 §6; verified 0 external callers |
| Transitional Prisma CLI/E2E coexistence | Auto-detect Drizzle vs Prisma workspaces; keep transitional `prisma-studio` and SQLite/legacy scaffolds green until W7/W9 | Keeps `scaffold.runtime`, `scaffold.runtime.sqlite`, `showcase`, `assistant`, `analytics`, and `documented-scaffold` 100% green on `next` until W9 decommissioning |
| `packages/aspire/config.ts` LOC cap | Place new W6 database Zod schemas/refinements in `packages/aspire/src/domain/database-config.ts` and re-export from `config.ts` | Prevents worsening tracked `aspire-config-length-1447` debt |
| `packages/cli/src/public/features/db/` folder cardinality | Group new Drizzle subcommands in `db/drizzle/` and adapters in `kernel/adapters/database/drizzle/` | Avoids growing existing flat `db/` directory past F-16 cardinality |
