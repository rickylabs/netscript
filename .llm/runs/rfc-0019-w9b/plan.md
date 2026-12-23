# Plan — RFC 0019 W9b (`Refs #2799`): Default Drizzle CLI Scaffold, Legacy Prisma CLI Removal & Core E2E Migration

## Goal & Scope
Switch default NetScript CLI scaffolding (`netscript init`, `netscript db add`, Aspire config/helpers, service & plugin scaffolding) from Prisma to Drizzle ORM v1 across all five engines (`postgres`, `mysql`, `mssql`, `sqlite`, `turso`), delete obsolete CLI Prisma templates/generators/scanners/writers/consumer-refresh glue while retaining `netscript db adopt`, and migrate all core CLI E2E suites (`scaffold.runtime`, `scaffold.runtime.sqlite`, `scaffold.static`, `scaffold.plugins`, `scaffold.runtime.drizzle`) onto default Drizzle scaffolding.

**Explicit Non-Goals (owned by W9c, `Closes #2799`):**
- No deletion of `packages/prisma-adapter-mysql/` or changes to root `deno.json` / maintained lockfiles (`deno.lock`, `packages/cli/e2e/fixtures/*/deno.lock`).
- No removal of Prisma shims or `DatabaseAdapter<TClient>` from `packages/database/`, `packages/service/`, `packages/plugin*`, `plugins/*`, `packages/auth-better-auth/`, `packages/telemetry/`, or `packages/config/`.
- No changes to `.llm/harness/debt/arch-debt.md` or `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`.
- No edits to frozen `packages/mcp/benchmarks/questions/`.

---

## Step 1 — Switch Default CLI Scaffolding & Aspire Helpers to Drizzle-Only

1. **Domain & engine providers:**
   - `packages/cli/src/kernel/domain/db-engine.ts`: narrow `DatabaseDriver = 'drizzle'` and `DB_DRIVERS = ['drizzle'] as const`; remove `PrismaProvider`, `prismaProvider`, and Prisma-only `EngineCapabilities` (`hasZodGeneration`, `hasPrismaFormat`, `clientEntrypoint`).
   - `packages/cli/src/kernel/adapters/database/providers/{postgres,mysql,mssql,sqlite,turso}.provider.ts`: remove `prismaProvider` and legacy Prisma `capabilities`.
2. **Init, `db add`, workspace, and service scaffolding:**
   - `packages/cli/src/kernel/application/scaffold/validate-init.ts`: default `databaseDriver = 'drizzle'`; fail closed with clear migration message (`netscript db adopt`) if `'prisma'` is passed; rename `PRISMA_MODEL_NAME_PATTERN` → `MODEL_NAME_PATTERN`.
   - `packages/cli/src/public/features/init/run-init-command.ts`, `packages/cli/src/maintainer/features/init/init-command.ts`, `packages/cli/src/public/features/db/add/add-db-command.ts`, `packages/cli/src/public/features/db/add/plan-db-add.ts`: reject `--database-driver prisma` fail-closed with actionable `netscript db adopt` message; default `'drizzle'` and `configKey: 'main'`.
   - `packages/cli/src/kernel/application/scaffold/workspace-init.ts`, `packages/cli/src/kernel/templates/workspace/deno-json.ts`, `packages/cli/src/kernel/templates/service/generate-service-deno-json.ts`, `packages/cli/src/kernel/adapters/service/scaffolder.ts`: always emit Drizzle `@database/dto` + `@database/zod`, Drizzle service `deno.json` (active engine adapter only), `generateDrizzleServiceMain`, and `generateDrizzleServiceRepository`.
   - `packages/cli/src/kernel/templates/drizzle/generate-drizzle-service.ts`: move `toDtoRow(...)` (`entitySchema.parse`) outside `database.spaces.app.execute(...)` across all dialect branches so validation errors are not wrapped in `DbError`.
   - `packages/cli/src/kernel/adapters/database/scaffolder.ts`: delegate directly to `DrizzleScaffolder`; remove all legacy Prisma placeholder/schema/script generation.
   - `packages/cli/src/kernel/adapters/database/workspace-mutator.ts`: always emit Drizzle `appsettings.json` database blocks (`AutoMigrate`, `AutoSeed`, `RoleScoped` on server engines, `DataPath`, zero `Tools['prisma-studio']`).
3. **Aspire `appsettings.json` & helpers:**
   - `packages/cli/src/kernel/templates/aspire/generate-appsettings.ts`, `generate-standalone-appsettings.ts`, `packages/cli/src/kernel/application/scaffold/render-ts-apphost.ts`: remove Prisma `buildDatabaseBlock` and `prisma-studio` tool branches; always emit Drizzle database blocks (`key: 'main'`) and `Tools: {}`.
   - `packages/cli/src/kernel/templates/aspire/helpers/helpers-generator-pipeline.ts`: default `databaseDriver = 'drizzle'`, always compute `databaseWritePaths`, remove `hasLegacyPrismaStudio`.
   - `packages/cli/src/kernel/templates/aspire/helpers/register/database-permissions.ts`: remove legacy Prisma SQLite `--allow-ffi` branch (only Turso `Local`/`Sync` adds `--allow-ffi`).
   - `packages/cli/src/kernel/templates/aspire/helpers/register/register-infrastructure-database.ts`: remove `hasLegacyPrismaStudio` parameter (Postgres always emits explicit-start `.withPgWeb()` unless `Studio: 'none'`).
   - `packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-tools.ts` & `packages/cli/src/kernel/assets/generated/aspire/helpers/generate-register-tools-1.ts.template`: remove `prisma-studio` special case (`resolvePrismaStudioWorkdir`).
   - `packages/cli/src/kernel/assets/generated/aspire/helpers/generate-db-cli-mode-1.ts.template` & `packages/cli/src/kernel/assets/aspire/helpers/run-tool.ts.template`: remove `PRISMA_DB_CLI_COMMANDS` and `NETSCRIPT_PRISMA_*` keys; emit Drizzle commands & `NETSCRIPT_DB_OPERATION` / `NETSCRIPT_DB_TARGET` / `NETSCRIPT_DB_MIGRATION_NAME` cleanly, and resolve `db:${taskOperation}` directly in `run-tool.mts`.

---

## Step 2 — Drizzle Initial Kit Snapshot & Representative Seed / Handoff Parity

1. **Authentic Drizzle Kit v1 initial snapshot (`0001_init`):**
   - `packages/cli/src/kernel/templates/drizzle/generate-drizzle-workspace.ts`: add deterministic `buildInitialKitSnapshotJson(engine, tableName)` returning authentic Drizzle Kit v1 snapshot JSON (`postgres` v10 with `footprints` + `ddl`, `sqlite`/`turso` v7, `mysql` v6, `mssql` v2) and return `kitSnapshotJson` in `DrizzleAppSpaceBundle`.
   - `packages/cli/src/kernel/adapters/database/drizzle/drizzle-scaffolder.ts`: write `spaces/app/migrations/0001_init/migration.sql` and `spaces/app/migrations/0001_init/snapshot.json` during scaffold.
   - Verify via unit test that `runKit({ operation: 'generate', ... })` returns `no_changes` immediately after scaffold and emits clean `ALTER TABLE ... ADD COLUMN` after adding a column to `spaces/app/schema.ts` across `postgres`, `sqlite`, `mysql`, and `mssql`.
2. **Representative sample records (`Seed <Model>`) + `.netscript/sample-seed.json` handoff:**
   - `packages/cli/src/kernel/templates/drizzle/generate-drizzle-scripts.ts` & `generate-drizzle-non-pg-scripts.ts`: embed `createSampleRecords()` (40 deterministic rows from `TEMPLATE_KEYS.serviceSampleRecords`, reversed so newest gets highest ID, preserving `createdAt` timestamps and `Seed ${modelName}` as the representative record) into generated `scripts/seed.ts`.
   - After committing the seed (or observing `already_seeded` during manual `db seed` / fresh seed during `on-empty`), atomically publish `../../../.netscript/sample-seed.json` (`{ version: 1, seedId: crypto.randomUUID() }` via temp file + `Deno.link` no-clobber + UUID v4 validation), preserving existing `__ns_seeds` idempotency, `CI`/`production` skip behavior on `on-empty`, and JSON `SeedRunResult` output.
   - `packages/cli/src/kernel/adapters/database/drizzle/role-and-seed-adapter.ts`: include `'--allow-write=.netscript'` in `runWorkspaceSeed` for server engines (`'--allow-write'` for file-backed engines) so `scripts/seed.ts` can publish `.netscript/sample-seed.json`.
   - Update `packages/cli/tests/drizzle-w6-postgres_live_test.ts` seed row assertion (`rtCount === 40`, verifying `'Seed Order'` exists) and migrate `packages/cli/src/kernel/adapters/database/sample-records_test.ts` onto `generateDrizzleSeedScript`.

---

## Step 3 — Drizzle CLI Verb Mapping, Plugin Space Installation & Legacy Prisma Deletion

1. **Unified Drizzle CLI verbs & resolver:**
   - `packages/cli/src/public/features/db/operations/db-operation-command.ts` & `drizzle-cli-runtime.ts`:
     - Add `init` (maps to Drizzle `migrate`), `validate` (maps to offline Drizzle `check`), and `introspect` (maps to Drizzle `pull`) to Drizzle dispatch alongside `plan`, `generate`, `migrate`, `deploy`, `push`, `check`, `status`, `seed`, `reset`, `pull`, `sync`, `dto-emit`, `doctor`, `studio`.
     - When `init` / `migrate` routes through a running Aspire AppHost (`routeViaAspire`), preserve `DbOperationRunner`'s bounded `ASPIRE_CLI_START_TIMEOUT` health wait on `database.configKey` (required by `#1720 A4` / `verify-typed-db-phase-b.ts`).
     - Update command help descriptions in `init-db-command.ts`, `generate-db-command.ts`, `studio-db-command.ts` to Drizzle wording (keeping `db adopt` Prisma migration copy intact).
   - `packages/cli/src/kernel/adapters/database/workspace-resolver.ts`: match `configKey` first, `databaseName` second, and unambiguously unique `engine` third (when exactly one enabled database uses that engine); remove `'prisma'` driver fallback (`driver: 'drizzle'`).
2. **Plugin Drizzle space installation (Ledger #7):**
   - **DELETE** `packages/cli/src/kernel/adapters/plugin/prisma-declaration-scanner.ts` and `prisma-schema-writer.ts`.
   - Update `packages/cli/src/kernel/adapters/plugin/db-integration.ts`, `packages/cli/src/public/features/plugins/install/{install-plugin,plugin-schema-fragments}.ts`, `packages/cli/src/local/features/plugins/install/install-local-plugin.ts`, and `packages/cli/src/public/infra/jsr/verify-jsr-package-integrity.ts`:
     - `provisionDatabaseIfNeeded` provisions a Drizzle database (`driver: 'drizzle'`, `configKey: 'main'`).
     - Replace `.prisma` fragment copying with `installPluginDatabaseSpace(...)`: resolves `database/<dialect>/{schema.ts,dto.ts,migrations.generated.ts,space.generated.ts}` (mapping `turso -> sqlite`) from local plugin sources or `0.1.0+` JSR packages (with SHA-256 verification), copies them into `database/<engine>/spaces/<spaceId>/` plus canonical `snapshot.json`, and rejects conflicting `spaceId` definitions. For pre-`0.1.0` JSR tarballs lacking `database/<dialect>/space.generated.ts` (such as published `0.0.12` plugins in `scaffold.userland-install`), safely return `[]` without writing `.prisma` files.
   - Update `packages/cli/src/kernel/templates/plugins/{generate-plugin-db-schema,generate-plugin-mod}.ts` and `packages/cli/src/kernel/adapters/plugin/scaffolder.ts`: scaffold Drizzle `database/space.ts` (`defineDbSpace('ns_<snake>', ...)`) and emit `.withDatabaseSpaces(...)` in `mod.ts`.
   - Update `--saga-store-backend` in `install-plugin-command.ts` and `install-local-plugin-command.ts` to accept `'kv' | 'database'` and fail closed on `'prisma'` with clear guidance.
3. **Delete legacy CLI Prisma templates, scripts, and consumer-refresh glue (Ledger #8, #9, #14):**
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
     - Rewrite `packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts` (or move coverage into Drizzle PG normalizer verification) to test `generateDrizzleMigrateScript` / `generateDrizzleSeedScript` / `generateDrizzleDatabaseDenoJson` against `@netscript/database/connection-strings/postgres` without any Prisma client stubs!
   - **DELETE** `packages/cli/src/kernel/adapters/database/operations/refresh-generated-client-consumers{,_test}.ts`; remove consumer refresh from `operation-runner.ts`; update `operation-runner-helpers.ts`, `workspace-task-runner.ts`, and their tests to use Drizzle `db:<op>` tasks and `NETSCRIPT_DB_*` env vars (replacing `databaseUrlEnvKey` import with `drizzleTargetEnvKey`).
   - **Clean deploy/compile & Windows modules (Ledger #9):**
     - Retain `compile-bundler.ts` (`bundleTarget`); update comments in `compile-bundler.ts`, `compile-profiles.ts`, `compile-runner.ts`, `v8-profiles.ts`, `servy-environment.ts`.
     - Remove `scanPrismaWasmEngines` / `wasmEngines` from `compile-bundler.ts`, `compile-worker-includes.ts`, `compile-target.ts`, and remove generated-Prisma staging rewrite from `service-graph.ts`; update `compile_container_test.ts`, `compile-service_test.ts`, `service-graph_test.ts`.
   - Update `packages/cli/src/kernel/assets/manifest.ts`, regenerate `embedded.generated.ts` via `deno task gen:assets-barrel`, and refresh `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv`.
   - **RETAIN intact:** `prisma-schema-parser.ts`, `adopt-reconciler.ts`, `adopt-sql-builder.ts`, `plugin-adopt-catalog.ts`, `adopt-prisma-database.ts`, `adopt-db-command.ts`, and all `db adopt` tests.

---

## Step 4 — Migrate Core E2E Suites & CLI Tests to Default Drizzle

1. **Core E2E target & readiness alignment (`packages/cli/e2e/`):**
   - `packages/cli/e2e/src/domain/cli-surface.ts` & `runtime-gates.ts` & `listener-readiness-gates.ts` & `prepare-readiness-fixture.ts`: align PostgreSQL runtime resource key to `'main'` (`main_listener`, `main_auth`, `main-cli`) when scaffolding with default Drizzle, preserving `ASPIRE_RESOURCE` / `runtimeResources` invariants and updating `suite-registry_test.ts`, `listener-readiness-gates_test.ts`, `listener-unreachable-fixture_test.ts`, `prepare-readiness-fixture_test.ts`, `readiness-disagreement_test.ts`.
   - `packages/cli/e2e/src/application/gates/scaffold/runtime/{credential-readiness-gates,credential-secret-surfaces,dashboard-resource-masking,verify-credential-rejection}.ts`: default `target: 'main'`, `roleScoped: true`, `hasPrismaStudio: false`; remove dead `prisma-studio` `/bff` assertions while preserving `#1726` wrong-credential rejection, `#2259` Dashboard masking on `users`, and `/proc/<pid>/environ` `netscript_tenant_runtime` verification. Update `credential-readiness_test.ts`.
   - `packages/cli/e2e/src/application/gates/scaffold/runtime/{verify-typed-db-phase-b,runtime-scripts}.ts`, `verify-live-db-endpoint.ts`, `verify-db-status-preserves-apphost.ts`: resolve logical target `'main'` (`main-cli`, `main` topology resource, `RoleScoped` runtime `DATABASE_URL` port check on `users`).
   - `packages/cli/e2e/src/application/gates/scaffold/database-gates.ts` & `verify-db-migration-artifacts.ts`:
     - `GATE.DATABASE_CODEGEN`: runs `netscript db check --offline` (zero-codegen Drizzle verification).
     - `GATE.DATABASE_MIGRATION_ARTIFACTS`: mutates `database/postgres/spaces/app/schema.ts`, runs headless + TTY `netscript db generate --name ...` + `netscript db migrate`, verifies `db deploy` no-op control, verifies no-change `db generate` returns `no_changes` with zero new artifacts, and verifies `db check --live` + `db status`.
   - `packages/cli/e2e/suites/scaffold/capability-suites.ts`: verify `scaffold.runtime`, `scaffold.runtime.sqlite`, `scaffold.service`, `scaffold.contracts`, `scaffold.infrastructure`, `scaffold.plugins` all run cleanly against default Drizzle scaffolding.
2. **CLI unit & integration tests:**
   - Update affected tests across `packages/cli/src/**` and `packages/cli/tests/**` (e.g., `scaffolder_test.ts`, `workspace-mutator_remove_test.ts`, `db-integration_test.ts`, `layered-scaffold_test.ts`, `init-command_test.ts`, `install-plugin_test.ts`, `remove-plugin_test.ts`, `update-plugin-command_test.ts`, `doctor-plugin-command_test.ts`, `generators_test.ts`, `aspire/helpers/tests/*`, `drizzle-w6-cli_test.ts`, `drizzle-w7-cli_test.ts`) to match the Drizzle-only default contract.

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
   - `DRIZZLE_POSTGRES_URL=... deno test -A --unstable-kv packages/cli/tests/drizzle-w6-postgres_live_test.ts packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts`
   - `deno task e2e:cli run scaffold.service --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.contracts --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.plugins --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.runtime.sqlite --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` (full Postgres + Aspire 17 merge-readiness gate!)
   - `deno task e2e:cli run scaffold.runtime.drizzle --cleanup --format pretty`
   - Clean-clone README fixture check (`packages/cli/e2e/src/application/gates/scaffold/verify-clean-clone-readme.ts`)
3. **Scoped CLI grep audit:**
   - Verify remaining `prisma` hits in `packages/cli/src/` are strictly confined to `db adopt` (`prisma-schema-parser.ts`, `adopt-reconciler.ts`, `adopt-sql-builder.ts`, `plugin-adopt-catalog.ts`, `adopt-prisma-database.ts`, `adopt-db-command.ts`), fail-closed rejection messages (`--database-driver prisma`, `--saga-store-backend prisma`), and `W9c`-deferred `prisma-adapter-mysql` release-package inventory constants.
4. **Evaluator passes:**
   - Plan-Gate Pass 1: Claude Opus 5.6 (`xhigh`) → Pass 2+ (if needed): Gemini Helium (`high`).
   - Final PR `IMPL-EVAL` Pass 1: Claude Opus 5.6 (`xhigh`) → Pass 2+ (if needed): Gemini Helium (`high`).
   - Hosted CI (`ci:full`): 100% green across all required + scaffold + PostgreSQL conformance lanes, 0 unanswered review threads before squash-merge into `next`.
