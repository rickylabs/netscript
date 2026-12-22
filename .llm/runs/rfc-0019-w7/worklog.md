# RFC 0019 W7 Worklog (`#2797`)

## 2026-12-22 — Research, Pass-1 Plan-Gate & Pass-2 Remediation
- Merged W6 (`#3219`) into `origin/next` (`abb2b0e13`), closed `#2796` (`status:shipped`), logged W6 in `lanes.md`.
- Cut `feat/drizzle-w7-multi-engine` from `origin/next`, authored initial W7 run artifacts (`54893180a`), opened Draft PR `#3226` (Milestone `37`).
- **Pass-1 Plan-Gate (Claude Opus 5.6 `xhigh`):** `[PHASE: PLAN-EVAL] [VERDICT: CHANGES_REQUIRED]` with 10 blocking findings (`B1`–`B10`) and 14 recommendations (`N1`–`N14`).
- **Pass-2 Remediation:**
  - Restored clean `deno.lock` (`N1`).
  - Re-ran and archived all 4 empirical probes under `.llm/runs/rfc-0019-w7/probes/`:
    - `b1-pglite.json`: `createPool(pg)` works on `0.4.3` (PG 17.5, no `uuidv7()`, `wal_level=replica`) and `0.6.1` (unreleased PG 19.0, `wal_level=replica`); PGlite gated on verified PG 18 parity + logical WAL + WASM compile boundary (`B1`).
    - `b5-sqlite-proxy.json`: `node:sqlite` + `drizzle-orm/sqlite-proxy` serialized async queue passed under `--deny-ffi` (`INSERT ... RETURNING`, async rollback, 10 concurrent tx, `B5`/`B6`).
    - `b9-turso-sync-external.json`: live pinned `ghcr.io/tursodatabase/libsql-server@sha256:3254717c...` (`@tursodatabase/serverless@1.4.1`) + live pinned `tursodb 0.8.4 --sync-server` (`SHA-256: 8d30a4eb...`, `@tursodatabase/sync@0.8.4` DDL/`pull`/`push`/`stats`/offline refusal, `B9`/`N4`).
    - `b10-turso-multiprocess.json`: default mode fails with `File is locked by another process`; `{ experimental: ['multiprocess_wal'] }` + `PRAGMA busy_timeout = 5000` passed 2-process contention (`40 + 40 = 80` rows, `0` errors, `0` retries, `B10`).
  - Updated `research.md`, `plan.md`, and `drift.md` resolving `B1`–`B10` and `N1`–`N14` in full (including `packages/plugin` `dialectModules` + `ns<Plugin>TursoSpace`, `B3` core files + `tablesFilter`, `B4` MySQL `pending`/`applied` DDL protocol, `B6` engine+mode+driver FFI & scoped write paths, `B7` `packages/aspire` `RoleScoped` on MySQL/MSSQL, `B8` all remaining PG-only CLI & Sagas gates, `N2` W3 companion checklist, `N5`–`N14`).
  - Ready for Pass-2 Plan-Gate on Gemini Helium (`thought_level: "high"`).

## 2026-12-22 — Plan-Gate Pass 2 Approved & Slice 1 Completed
- **Pass-2 Plan-Gate (Gemini Helium `high`):** `[PHASE: PLAN-EVAL] [VERDICT: APPROVED]` on `3c7272f91`.
- **Slice 1 (`@netscript/database-drizzle` cross-dialect support & root catalog pins):**
  - Added `mssql`, `@tursodatabase/database`, `@tursodatabase/sync`, `@tursodatabase/serverless` to root `deno.json` catalog.
  - Updated `define-space.ts`, `split.ts` (`splitSqlForDialect`), `migration-plan.ts`, `migration-baseline.ts`, `create-migration-port.ts`, `migration-store.ts`, `emit.ts`, `pull.ts`, `kit-runner.ts`, `request.ts`, `stage.ts`, and `migrations/mod.ts`.
  - Gate passed: `deno task --cwd packages/database-drizzle check` (exit 0), `deno test --allow-all --unstable-kv packages/database-drizzle/tests/` (83 passed, 0 failed), `doc:lint` (0 errors across all 6 entrypoints), `run-deno-lint` (0 findings), `run-deno-fmt` (0 findings).

## 2026-12-22 — Slice 2 Completed (Four New Archetype-2 Dialect Packages)
- **`@netscript/database-drizzle-sqlite` (`packages/database-drizzle-sqlite`):**
  - Implemented `node:sqlite` + `drizzle-orm/sqlite-proxy` serialized FIFO async queue (`B5`), zero `--allow-ffi` (`B6`), `${space}__` prefix scoping, `sqliteView`, `BEGIN IMMEDIATE` migrations, `/testing`.
  - Gate passed: `check` PASS, `doc:lint` 0 errors, `lint`/`fmt` 0, `check-doctrine` FAIL=0 WARN=0 INFO=0, `test` 12/12 PASSED (including live `--deny-ffi` subprocess proof, async rollback, 10-way concurrent tx).
- **`@netscript/database-drizzle-turso` (`packages/database-drizzle-turso`):**
  - Implemented lazy per-mode adapters: `Local` (`@tursodatabase/database@0.8.4` with `experimental: ['multiprocess_wal']` + `PRAGMA busy_timeout = 5000`, `B10`), `Sync` (`@tursodatabase/sync@0.8.4` `pull()`/`push()`/`status()` + remote-primary DDL + offline refusal, `B9`/`N4`), `External` (`@tursodatabase/serverless@1.4.1`, zero `--allow-ffi`), explicit WASM refusal, `sqliteView`, `/testing`.
  - Gate passed: `check` PASS, `doc:lint` 0 errors, `lint`/`fmt` 0, `check-doctrine` FAIL=0 WARN=0 INFO=0, `test` 13/13 PASSED LIVE (Local 2-process 42-row contention, External live `libsql-server` under `--deny-ffi`, Sync live `tursodb 0.8.4 --sync-server` DDL + 2-replica pull/push + offline refusal).
- **`@netscript/database-drizzle-mysql` (`packages/database-drizzle-mysql`):**
  - Implemented `mysql2` adapter reusing `@netscript/database/connection-strings/mysql`, `${space}__` scoping, `mysqlView`, `GET_LOCK` + `pending`/`applied` non-transactional DDL journal (`B4`), `/testing`.
  - Gate passed: `check` PASS, `doc:lint` 0 errors, `lint`/`fmt` 0, `check-doctrine` FAIL=0 WARN=0 INFO=0, `test` 10/10 PASSED LIVE against DinD `mysql:8.4` (`mysqlView`, multi-valued JSON index + `MEMBER OF`, `FOR UPDATE SKIP LOCKED`, savepoints, and `B4` mid-step DDL failure/recovery).
- **`@netscript/database-drizzle-mssql` (`packages/database-drizzle-mssql`):**
  - Implemented `node-mssql` (`tedious`) pure-TCP/TLS adapter reusing `@netscript/database/connection-strings/mssql`, `mssqlSchema`, `mssqlView`, `sp_getapplock` + atomic DDL transactions, `SAVE TRANSACTION` savepoints, `WITH (UPDLOCK, READPAST)`, fail-closed RQBv2 `db.query` refusal, `/testing`, and `tests/verify-compiled.ts`.
  - Gate passed: `check` PASS, `doc:lint` 0 errors, `lint`/`fmt` 0, `check-doctrine` FAIL=0 WARN=0 INFO=0, `test` 10/10 PASSED LIVE against DinD SQL Server 2022, AND `verify-compiled.ts` PASSED LIVE (149 MB standalone binary compiled with `--deny-ffi --allow-read --allow-env --allow-sys=hostname,osRelease --allow-net=<host>,...` returning `{ ok: true, healthy: true, serverVersion: 16, rqbRefusedCode: "db.capability.unsupported" }`).
- **Doctrine, Census & Publish Dry-Run:** Updated `docs/architecture/doctrine/{06-archetypes,10-codebase-verdict-and-handoff}.md` (`51 -> 55`), `.llm/tools/fitness/check-doctrine{,-docs}_test.ts`, `.llm/tools/quality/check-root-coverage_test.ts` (`57/56/54`), refreshed root `deno.lock`; all 18/18 doctrine & coverage tests PASS and `publish-workspace.ts --dry-run --allow-dirty --member` passes on all 4 new packages.

## 2026-12-22 — Slice 3 Completed (Multi-Dialect Plugin Contributions, Better Auth & 4 First-Party Plugins)
- **`@netscript/plugin`:** Added `DatabaseSpaceDialectBinding`, `dialectModules` on `DatabaseSpaceContribution`, and `resolveDatabaseSpaceDialectBinding` preserving `id`-keyed cross-plugin uniqueness (`B2`); extended `verifyPlugin` `ExpectedDatabaseSpace` with optional `dialects`.
- **`@netscript/auth-better-auth`:** Added zero-driver proxy bridges for MySQL (`drizzle-orm/mysql-proxy`) and SQLite/Turso (`drizzle-orm/sqlite-proxy`, `B5`), plus conformance-tested SQL Server 2022 Drizzle QB adapter (`createMssqlDrizzleBetterAuthAdapter`, `createAdapterFactory`, `OUTPUT INSERTED.*`/`DELETED.*`, `hydrateMssqlJoins`, zero `mssql` driver imports, `N5`/`N6`). Fixed Drizzle `mssql-core` insert `.output().values(...)` ordering discovered live on SQL Server 2022.
- **`plugins/{auth,sagas,workers,triggers}`:** Added emitted `./database/{mysql,mssql,sqlite}` subpaths (`ns<Plugin>TursoSpace` in `./database/sqlite` with `requires: []`, `B2`), split stores/idempotency files `<= 400` LOC (`N8`), multi-dialect `dialectModules` in `src/public/mod.ts`, updated `verify-plugin.ts`, and multi-dialect sagas runtime/services dispatch (`B8`).
- **Slice 3 Gate:** Live 5-engine DinD conformance sweep (`PG 18`, `MySQL 8.4`, `SQL Server 2022`, `SQLite node:sqlite`, `Turso Local`): **30 passed, 0 failed** (`packages/plugin`, `packages/auth-better-auth`, `plugins/{auth,sagas,workers,triggers}`); `verify-plugin.ts` `{ ok: true }` on all 4 plugins; `deno doc --lint` 0 errors across all 12 new plugin subpaths; `run-deno-fmt`/`run-deno-lint` 0 findings; `publish-workspace.ts --dry-run --allow-dirty --member` PASS on all 6 packages; `check-doctrine.ts` FAIL=0.

## 2026-12-22 — Slice 4 Completed (Aspire 17 Multi-Engine Wiring & Multi-Dialect CLI Verbs)
- **`@netscript/aspire` (`B7`):** Permitted `RoleScoped` on `Postgres`, `Mysql`, and `Mssql` in `database-config.ts` (keeping `ApprovedExtensions`, `CdcProjections`, `Studio` Postgres-only); updated `config_test.ts`.
- **Aspire 17 Helpers & Permissions (`B6`, `B7`):**
  - Updated `database-permissions.ts` (`withDatabasePermissions` + `resolveDatabaseWritePaths`) so `--allow-ffi` is granted ONLY for legacy Prisma SQLite and Turso `Local`/`Sync` modes, NEVER for Drizzle SQLite (`node:sqlite`) or Turso `External`, with scoped `--allow-write=<dir>` for file-backed targets on services, plugins, background processors, and `db-migrate-<target>`.
  - Updated `register-infrastructure-database.ts` for MySQL & SQL Server `RoleScoped` (`netscript_app` runtime passwords + `refExpr`), SQLite `AutoMigrate`, and Turso `Local`/`Sync`/`External` wiring (keeping `Studio: 'drizzle-studio'` and `Turso Container` failing closed).
- **Multi-Engine CLI & Lazy Control Plane (`B8`, `N6`, `N9`, `N13`):**
  - Added `@netscript/database-drizzle-{mysql,mssql,turso,sqlite}` to `packages/cli/deno.json`, `jsr-specifiers.ts`, `scaffold-packages.ts`, `scaffold-workspace-packages.ts`, `scaffold-app-catalog.ts`, and `import-resolver.ts`.
  - Added `'turso'` to `DbEngine` & `DB_ENGINE_CHOICES` (`prismaProvider?: PrismaProvider` optional), created `tursoProvider`, unlocked all PG-only CLI scaffold/init/add/emit/check/control-plane gates, added lazy per-dialect `dialect-port-loader.ts`, added MySQL/MSSQL `RoleScoped` DML-only provisioning and RFC 0019 §9 `db doctor` multi-writer Local advisory warnings (`B10`), and added **`netscript db sync [pull|push|status]`**.
- **Slice 4 Gate:** `packages/aspire/tests/`, `database-permissions_test.ts`, `generate-register-infrastructure_test.ts`, `generators-service-plugin_test.ts`, `drizzle-w6-cli_test.ts`, `drizzle-w7-cli_test.ts`, and `deno task quality:cli` all PASS.

## 2026-12-22 — Slice 5 Completed (Cross-Dialect Engine Matrix E2E, Non-PG Runtime Gate & CI Wiring)
- **Non-PG Runtime Verification Helper (`packages/cli/e2e/src/application/gates/drizzle/verify-drizzle-multi-engine.ts`, `N12`):** Added reusable generated-workspace runtime gates for SQLite (`--deny-ffi` + `db doctor` multi-writer Local advisory warning), MySQL 8.4 `RoleScoped` DML-only (`netscript_app` over TLS `?sslMode=required`), and SQL Server 2022 `RoleScoped` DML-only (`netscript_app`).
- **Live 4-Lane Cross-Dialect Engine Matrix (`packages/cli/e2e/tests/drizzle-engine-matrix_test.ts`):**
  - Lane 1 (PostgreSQL 18): migrations, Better Auth round-trip, health check.
  - Lane 2 (MySQL 8.4): `B4` mid-step DDL failure/recovery (`db.tx.unknown_commit_outcome` + drift), multi-valued JSON tags + `FOR UPDATE SKIP LOCKED`, `B7` `RoleScoped` DML-only user, Better Auth, PG-only RLS refusal.
  - Lane 3 (SQL Server 2022): `mssqlSchema`/`mssqlView`, `OPENJSON` tags, `B7` `RoleScoped` DML-only user, Better Auth custom QB adapter (`N5`), fail-closed gated `RQBv2` (`db.query`) refusal, PG-only RLS refusal.
  - Lane 4A (SQLite): generated workspace under strict `--deny-ffi`, `json_each` tags, async rollback, Better Auth, multi-writer `db doctor` advisory warning, PG-only RLS refusal.
  - Lane 4B (Turso `Local`): WASM & PG-only refusal, Better Auth & plugins conformance, 2-process `multiprocess_wal` OS contention (`10 + 10 = 20` rows).
  - Lane 4C (Turso `Sync`): live `tursodb 0.8.4 --sync-server` remote-primary DDL, 2-replica `push`/`status`/`pull` via CLI `runDrizzleSync`, offline DDL refusal.
  - Lane 4D (Turso `External`): live pinned `libsql-server` under strict `--deny-ffi`.
- **Production Bug Caught & Fixed Live:** Live MySQL 8.4 matrix caught `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` after `FLUSH PRIVILEGES` wiped MySQL 8.4's `caching_sha2_password` fast-auth cache; removed unnecessary `FLUSH PRIVILEGES` in `role-and-seed-adapter.ts` and added `?sslMode=required` on MySQL `RoleScoped` runtime connection strings in `register-infrastructure-database.ts` so `netscript_app` authenticates cleanly over encrypted TLS without insecure `allowPublicKeyRetrieval`.
- **CI Wiring (`.github/workflows/command-postgres.yml`):** Expanded `paths:` (`N3`) and added `drizzle-engine-matrix` job running PG 18, MySQL 8.4, SQL Server 2022, pinned `ghcr.io/tursodatabase/libsql-server@sha256:3254717c...`, and SHA-256-verified `tursodb 0.8.4 --sync-server` (`8d30a4eb...`) with `NETSCRIPT_MATRIX_REQUIRE_ALL=1` (0 skips).
- **Slice 5 Gate:** Live 4-lane DinD matrix (`NETSCRIPT_MATRIX_REQUIRE_ALL=1`): **11 passed, 0 failed, 0 ignored (13s)**; re-ran `.llm/runs/rfc-0019-w0/probe-mssql-rqb.ts --orm 1.0.0` (GA still unpublished, RQBv2 stays gated); `quality:cli` exit 0; `generate-register-infrastructure_test.ts` PASS.
