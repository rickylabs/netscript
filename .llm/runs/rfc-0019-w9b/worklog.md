# Worklog — RFC 0019 W9b (`Refs #2799`)

## 2026-12-23 — Research & Plan Phase (Pass 1)
- Cut branch `feat/drizzle-w9b-cli-default` from `origin/next` (`1e56cd6ecce44000589ea07c422a500a8a47c677`, after W9a PR `#3231` squash-merged).
- Audited all 169 CLI files referencing `prisma`, all `databaseDriver` sites, `DrizzleScaffolder`, `generate-drizzle-workspace.ts`, `generate-drizzle-scripts.ts`, `db-integration.ts`, `operation-runner.ts`, `deploy/compile/*`, and core E2E suites (`scaffold.runtime`, `scaffold.runtime.sqlite`, `scaffold.static`, `scaffold.plugins`, `scaffold.runtime.drizzle`, `clean-clone-readme`).
- Probed live `runKit` (`drizzle-kit@1.0.0-rc.6`) across `postgres`, `sqlite`, `mysql`, and `mssql` to capture exact Drizzle Kit v1 initial snapshot schemas (`v10` PG, `v7` SQLite, `v6` MySQL, `v2` MSSQL) for `spaces/app/migrations/0001_init/snapshot.json`.
- Committed `.llm/runs/rfc-0019-w9b/{research,plan,drift,worklog}.md` at `df4550f48` and opened Draft PR `#3234` (`Refs #2799`, `--base next`, Milestone `37`).
- Ran Plan-Gate Pass 1 on Claude Opus 5.6 (`xhigh`) in `[RFC 0019 W9b Plan-Gate Pass 1 (Claude Opus 5.6)](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3Aef7811a5-41c4-4180-9b5d-5ae1bfd72b1e%3Adelegate-task%3Arfc-0019-w9b-plan-eval-opus-1)`: `[PHASE: PLAN-EVAL] [VERDICT: CHANGES_REQUIRED]` (9 blocking findings `B1`–`B9`, 11 non-blocking recommendations `N1`–`N11`).

## 2026-12-23 — Plan Revision (Pass 2)
- Resolved ALL 9 blocking findings (`B1`–`B9`) and all 11 recommendations (`N1`–`N11`) in `plan.md` and `drift.md`:
  - `B1`: Added generated `database/<engine>/spaces/registry.generated.ts` exporting `registeredSpaces` consumed by `database/<engine>/mod.ts`, `database/registry.ts`, `scripts/migrate.ts` (AutoMigrate, `main-cli`, reset, role grants), updated on both `plugin install` and `plugin remove` (with rollback snapshotting), plus a live PG 18 verification test proving `ns_sagas` / `ns_triggers` creation, `netscript_tenant_runtime` DML, `db.spaces.ns_sagas`, and `plugin remove` cleanup.
  - `B2`: Passed absolute `resolve(workspaceDir, '..', '..', '.netscript')` to `--allow-write=...` in `role-and-seed-adapter.ts` `runWorkspaceSeed` (plus `--allow-sys` for MSSQL, `N4`).
  - `B3`: Added `service-client-runtime-probe.ts` (`assertGeneratedServiceSchemaReady`) and `service-client-runtime-probe_test.ts` to Step 4 using Drizzle `spaces/app/dto.ts`.
  - `B4`: Split `databaseResource` (`'main'`) vs `databaseEngine` (`'postgres' | 'sqlite'`) in `resource-command.ts` / `runtime-gates.ts`, and aligned `listener-unreachable-fixture.ts:287-290` (`assertOwnedListenerFaultExpectation`) onto `main` / `main_listener`.
  - `B5`: Defaulted `plan-db-add.ts` to `'main'` only for the first DB and `engine` (or `--name`) thereafter, moved collision validation before writes, added `regenerateDatabaseFacade` for multi-DB `database/registry.ts` & `database/mod.ts` composition, and shared `findConfiguredDatabase` across `workspace-resolver.ts` and `db-integration.ts`.
  - `B6`: Corrected `drift.md` D4 (`scaffold.userland-install` uses `--local-path`), fixed `requiresPackageSchemaFragments` so local plugins declaring `hasDatabaseMigrations` resolve Drizzle spaces, and preserved strict fail-closed errors when declared spaces are missing.
  - `B7`: Forwarded `migrationName` and `spaceId` through `DbOperationRequest` → `NETSCRIPT_DB_MIGRATION_NAME` / `NETSCRIPT_DB_SPACE` → `run-tool.ts.template` → `scripts/migrate.ts` (`--generate` reads CLI flags or env fallbacks) and verified under a running AppHost.
  - `B8`: Changed `GATE.DATABASE_CODEGEN` to plain `netscript db check` (already offline by default; no `--offline` flag).
  - `B9`: Added `packages/cli/src/public/features/plugins/new/new-plugin-use-case.ts` to emit Drizzle `database/postgres/space.ts` and `'database/**/*.ts'` publish include instead of `.prisma`.
  - `N1`–`N11`: Added fail-closed `db resolve`, `--db all` multi-target loop, dialect-typed `createdAt` + 40-row fallback seed parity, MSSQL `--allow-sys`, 5-engine Turso `runKit` test, canonical `snapshot.json` in `generateDrizzleAppSpaceBundle`, full `SagaStoreBackend` file inventory, `'main'` in `invocation-diagnostic.ts`, `wasmEngines` removal in `compile-runner.ts`, `D5` README/quickstart W10 follow-up, and `.github/scripts/ci-test-shards.json` refresh.
- Next: commit Pass-2 plan revision, push, and invoke Plan-Gate Pass 2 on Gemini Helium (`thought_level: "high"`).

## 2026-12-23 — Plan-Gate Pass 2 Approved & Implementation Start
- Committed Pass-2 plan revision at `622fb2f2adf89184b5c1411f67f6cac24f2f5278` and pushed to `origin/feat/drizzle-w9b-cli-default`.
- Ran Plan-Gate Pass 2 on Gemini Helium (`thought_level: "high"`) in `[RFC 0019 W9b Plan-Gate Pass 2 (Gemini Helium)](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A017125bc-1d69-4cf1-a35f-a3fb0c31f6e3%3Adelegate-task%3Arfc-0019-w9b-plan-eval-helium-2)`: **`[PHASE: PLAN-EVAL] [VERDICT: APPROVED]`** with 5 non-blocking implementation watch-outs (`I1`–`I5`):
  - `I1`: Alias plugin `export const space` vs starter `export const appSpace` in `database/<engine>/spaces/registry.generated.ts`, and snapshot `registry.generated.ts` in `plugin-removal-plan.ts`.
  - `I2`: Persist installed plugin `spaceIds` in both `install-plugin.ts` and `install-local-plugin.ts` (`scaffold.plugin.json`).
  - `I3`: Handle heterogeneous multi-DB workspaces in `regenerateDatabaseFacade` (group/declare per-dialect `defineDatabase` instances while preserving `database` / `db` / `spaces` primary facade).
  - `I4`: Wire `regenerateDatabaseFacade` into `remove-db-command.ts` / `DatabaseWorkspaceMutator.removeDatabaseWorkspaceMember`.
  - `I5`: Align `operation-runner-helpers.ts`, `generate-db-cli-mode-1.ts.template`, and `run-tool.ts.template` on `NETSCRIPT_DB_OPERATION` / `NETSCRIPT_DB_TASK_OPERATION` / `NETSCRIPT_DB_TARGET` / `NETSCRIPT_DB_MIGRATION_NAME` / `NETSCRIPT_DB_SPACE`.
- Transitioned PR `#3234` from `status:plan` → `status:implementing`, posted `PLAN-EVAL` summary comment, and began Step 1 implementation.

## 2026-12-23 — Implementation Complete & Local Verification
- **Steps 1–3 (`B1`, `B2`, `B5`, `B6`, `B7`, `B9`, `N1`–`N7`, `N9`, `I1`–`I5`):**
  - Switched default CLI scaffolding (`init`, `db add`, `appsettings.json`, standalone `appsettings.json`, Aspire helpers, services, plugins, `plugin new`) to Drizzle ORM v1 across all 5 engines (`postgres`, `mysql`, `mssql`, `sqlite`, `turso`) and made legacy `--database-driver prisma` / `--saga-store-backend prisma` / `db resolve` fail closed with actionable migration messages (`netscript db adopt` / `--saga-store-backend database`).
  - Implemented `B1` / `I1` / `I2` end-to-end plugin Drizzle space composition (`database/<engine>/spaces/registry.generated.ts`, runtime `db.spaces` mounting, `AutoMigrate` + `RoleScoped` grants across all registered spaces, `scaffold.plugin.json` `databaseSpaces`/`spaceIds` persistence, and `plugin remove` space directory + registry cleanup with rollback snapshotting).
  - Implemented `B5` / `I3` / `I4` multi-DB `main`/engine default keys, pre-write collision rejection, heterogeneous `database/registry.ts` facade regeneration on both `db add` and `db remove`, unique container `DatabaseName` derivation (`D10`), and shared `findConfiguredDatabase`.
  - Implemented `B2` / `N3` / `N4` 40-row `Seed <Model>` sample records + atomic `.netscript/sample-seed.json` handoff parity + absolute `--allow-write=<handoffDir>` & MSSQL `--allow-sys` permissions + fallback model name derivation in `role-and-seed-adapter.ts`.
  - Implemented `N5` / `N6` authentic Drizzle Kit v1 `0001_init/snapshot.json` and canonical `snapshot.json` across all 5 engines (`runKit` reports `no_changes` on fresh scaffold with byte-identical `snapshot.json`, and clean incremental `ALTER TABLE`).
  - Implemented `B7` / `I5` `NETSCRIPT_DB_OPERATION` / `NETSCRIPT_DB_TASK_OPERATION` / `NETSCRIPT_DB_TARGET` / `NETSCRIPT_DB_MIGRATION_NAME` / `NETSCRIPT_DB_SPACE` forwarding across `operation-runner-helpers.ts`, `generate-db-cli-mode-1.ts.template`, `run-tool.ts.template`, and `scripts/migrate.ts`.
  - Deleted 28 obsolete CLI Prisma files (`prisma-declaration-scanner.ts`, `prisma-schema-writer.ts`, `refresh-generated-client-consumers{,_test}.ts`, 13 `.template` assets, 6 legacy `templates/database/*.ts` generators, 5 legacy Prisma test files), removed `scanPrismaWasmEngines`/`wasmEngines` from `deploy/compile/*` and Prisma staging alias from `service-graph.ts`, retained `db adopt` and `postgres-connection-string.ts.template` (`D2`), and refreshed `embedded.generated.ts`, `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv`, and `.github/scripts/ci-test-shards.json` (`N11`).
- **Step 4 (`B3`, `B4`, `B8`, `N8`):**
  - Migrated core E2E gates and tests to default Drizzle (`main`, `main_listener`, `main_auth`, `main-cli`, `spaces/app/dto.ts`, `RoleScoped: true`, removed dead `prisma-studio` assertions while preserving `#1726`, `#2259`, and `/proc/<pid>/environ` `netscript_tenant_runtime` verification).
  - Upgraded `GATE.DATABASE_CODEGEN` (`database-gates.ts`, `D6`) and `verify-db-migration-artifacts.ts` (`B8`, `D9` dialect-aware columns).
  - Added dedicated tests: `packages/cli/tests/drizzle-default-scaffold_test.ts` (`B5`, `B7`, `N5`/`N6` 5-engine `runKit`) and the `B1` live PG 18 plugin space composition test in `packages/cli/tests/drizzle-w6-postgres_live_test.ts`.
- **Step 5 — Local Verification Evidence:**
  - `deno task check`: PASS (6,127 files, 0 errors)
  - `deno task lint`: PASS (4,591 files, 0 errors)
  - `deno task quality:cli`: PASS (1,530 lint files / 0 findings, 1,440 fmt files / 0 findings)
  - `deno task check:assets-barrel`: PASS
  - `deno task check:aspire-version-parity`: PASS (`rows=1242 unmatched=0`)
  - `deno task arch:check`, `check:scaffold-versions`, `check:scaffold-provider-boundary`, `check:netscript-jsr-specifiers`, `deps:check`, `publish:dry-run`, `ci-test-shards`: ALL PASS (12/12)
  - Full CLI unit tests: `packages/cli/src` + `packages/cli/tests` (2,342/2,342 PASS) + `packages/cli/e2e/tests` (539/539 PASS, including Node 24 standalone and Chromium headless browser conformance)
  - Live PostgreSQL 18 tests (DinD `postgres:18-alpine`, cleaned up via `trap`): `drizzle-w6-postgres_live_test.ts` (3/3 PASS including `B1` live PG 18 plugin space + `RoleScoped` DML + `plugin remove`) + `drizzle-starters-postgres_live_test.ts` (3/3 PASS: `shop`, `analytics`, `assistant`)
  - Live `verify-db-migration-artifacts.ts` (headless + TTY `script -qec` + `db migrate` + `db deploy` + no-change `db generate` + `db check --live` + `db status`): PASS on both SQLite and PG 18
  - Core E2E suites run locally: `scaffold.service` (9/9 PASS), `scaffold.contracts` (5/5 PASS), `scaffold.plugins` (18/18 PASS), `verify-clean-clone-readme.ts` (PASS); `scaffold.runtime.sqlite` passed first 26 gates before pre-existing foreign port `5199` collision (`D7`); `deno task maint:leak-check` confirmed 0 worktree-owned leaks. Full hosted Aspire container suites (`scaffold.runtime`, `scaffold.runtime.sqlite`, `scaffold.runtime.drizzle`) will be verified on hosted CI (`ci:full`).
  - Scoped CLI `prisma` grep audit: all remaining production hits in `packages/cli/src/` are strictly confined to `db adopt`, fail-closed legacy rejections, and W9c-deferred `prisma-adapter-mysql` release inventory constants.
- Next: commit implementation, push to `origin/feat/drizzle-w9b-cli-default`, and dispatch Final PR `IMPL-EVAL` Pass 1 on Claude Opus 5.6 (`xhigh`).
