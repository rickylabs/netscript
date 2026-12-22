# RFC 0019 W7 Plan — Multi-Engine Adapters & Cross-Dialect Promotion (`#2797`)

- **Issue:** `#2797` (Part of `#2789`, Milestone `37` `"Drizzle v1 Database Architecture"`, supersedes `#2605`)
- **Base Commit:** `origin/next` (`abb2b0e1317df8c4e5d199e1c52be540a19c88e9`)
- **Branch:** `feat/drizzle-w7-multi-engine`

## Archetypes & Package Classification

| Package / Path | Archetype | Role in W7 |
| --- | :---: | --- |
| `packages/database-drizzle-mysql` (`@netscript/database-drizzle-mysql`) | **2 — Integration** | New MySQL 8.0/8.4 `mysql2` adapter, `${space}__` scoping, `mysqlView`, `GET_LOCK` migrations, `/testing`. |
| `packages/database-drizzle-mssql` (`@netscript/database-drizzle-mssql`) | **2 — Integration** | New SQL Server 2022+ `node-mssql` adapter, `mssqlSchema`, `mssqlView`, `sp_getapplock` migrations, gated `RQBv2` refusal, `/testing`. |
| `packages/database-drizzle-sqlite` (`@netscript/database-drizzle-sqlite`) | **2 — Integration** | New zero-npm-driver `node:sqlite` adapter, WAL + `busy_timeout`, `${space}__` scoping, `sqliteView`, `BEGIN IMMEDIATE` migrations, `/testing`. |
| `packages/database-drizzle-turso` (`@netscript/database-drizzle-turso`) | **2 — Integration** | New Turso `Local` (`@tursodatabase/database`), `Sync` (`@tursodatabase/sync` + remote-primary DDL + offline refusal), `External` (`@tursodatabase/serverless`, zero FFI), explicit WASM refusal, `sqliteView`, `/testing`. |
| `packages/database-drizzle` (`@netscript/database-drizzle`) | **2 — Integration** | Cross-dialect migration baseline/splitter (`mysql`, `mssql`, `sqlite`, `turso`), `SpaceEmission.dialect`, `KitRequest.dialect`. |
| `packages/auth-better-auth` (`@netscript/auth-better-auth`) | **2 — Integration** | Cross-dialect Drizzle bridges (`pg`, `mysql`, `sqlite`/`turso`) + conformance-tested MSSQL Drizzle QB Better Auth adapter. |
| `plugins/{auth,sagas,workers,triggers}` | **5 — Plugin** | Cross-dialect `./database/{mysql,mssql,sqlite}` subpaths (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`), multi-dialect `DatabaseSpaceContribution` declarations, dialect-native claims/leases & `tags` indexing. |
| `packages/cli` (`@netscript/cli`) | **6 — CLI/Tooling** | Multi-engine `DrizzleScaffolder`, `tursoProvider`, Aspire `addMySql`/`addSqlServer`/Turso/SQLite wiring + `--allow-ffi` rules, `plugin db emit --dialect <dialect>`, `db sync [pull\|push\|status]`, `db doctor` multi-writer Local warning, `packages/cli/e2e/tests/drizzle-engine-matrix_test.ts`. |

> **Explicitly Gated / Deferred Out of W7:**
> - **`packages/database-drizzle-pglite`:** NOT created/published. Empirical probe on `@electric-sql/pglite@0.4.3` + `drizzle-orm@1.0.0-rc.6/postgres/pglite` fails `db.transaction(...)` with `TypeError: s is not a function`, and `0.6.4` is inside Deno's `minimumDependencyAge` window. Remains gated and fails closed with `DbError('db.capability.unsupported')`.
> - **MSSQL `RQBv2` (`db.query.*`):** NOT enabled. `drizzle-orm@1.0.0` GA is not yet published (`rc: 1.0.0-rc.6`). Fails closed with `DbError('db.capability.unsupported')` and fallback `QB/joins`. Re-probed via `.llm/runs/rfc-0019-w0/probe-mssql-rqb.ts --orm 1.0.0`.
> - **Bun Tier-1 claim:** Explicitly omitted (no Bun portability matrix in W7).
> - **W8 (`#2798`), W9 (`#2799`), W10 (`#2800`), `#3075`:** Strictly deferred to their respective waves. Legacy Prisma runtime and `packages/prisma-adapter-mysql` remain intact until W9.

## Gate Set Selected

| Gate | Scope | Verification Command / Evidence |
| --- | --- | --- |
| `F-1`..`F-12`, `F-14`..`F-19`, `F-21` | All touched Archetype 2, 5, 6 units (`F-13` n/a — no UI tokens) | `deno task arch:check`, `deno task quality:gate`, `deno task quality:cli` |
| `F-3` / `F-7` | Zero `drizzle-kit` in runtime closure; zero `effect` outside `*/effect`; zero leaked driver handles; `<= 400` LOC per file; `<= 20` public symbols per entrypoint | Dedicated `graph_test.ts`, `manifest_test.ts`, `declarations_test.ts` on all 4 new packages + `deno task arch:check` |
| `isolatedDeclarations: true` + JSR `doc:lint` | All 4 new packages + 4 updated plugins + `database-drizzle` + `auth-better-auth` | `deno task --cwd <pkg> check`, `deno task doc:lint --root <pkg>`, `deno task publish:dry-run --member <pkg>` |
| Cold external consumer check | All 4 new dialect packages + 4 promoted plugins | Temp external workspace `deno check` + `deno info --json` proving zero unresolved imports, zero private-type leaks, zero `drizzle-kit` transitive pull-in |
| Docs & generated asset parity | Reference pages, READMEs, taglines, JSDoc examples, CLI commands, MCP corpus, publish assets, Aspire surface manifest, reference locks | `deno task docs:exports-drift`, `deno task docs:copy`, `deno task docs:links`, `deno task docs:accuracy`, `deno task docs:readme:check`, `deno task docs:tagline:check`, `deno task docs:jsdoc-examples`, `deno task docs:readme-fences`, `deno task check:mcp-export-corpus`, `deno task check:publish-assets`, `deno task check:agent-docs-prose`, `deno task check:assets-barrel`, `deno task check:aspire-version-parity`, `deno task check:scaffold-versions`, `deno task check:scaffold-provider-boundary`, `deno task deps:check` |
| Live multi-engine matrix (`#2797`) | PG 18, MySQL 8.x, SQL Server 2022, SQLite (`node:sqlite`), Turso (`Local`/`Sync`/`External`) | `deno test --allow-all --unstable-kv packages/cli/e2e/tests/drizzle-engine-matrix_test.ts` (live DinD containers locally + hosted CI service matrix) |
| MSSQL `RQBv2` probe (`#2797`) | `drizzle-orm@1.0.0` GA check + preview comparison | `deno run --allow-all .llm/runs/rfc-0019-w0/probe-mssql-rqb.ts --orm 1.0.0` |
| `deno compile` MSSQL TCP/TLS check | Single binary compiling `@netscript/database-drizzle-mssql` connecting over TCP/TLS to SQL Server 2022 | `packages/database-drizzle-mssql/tests/verify-compiled.ts` |
| Full Aspire runtime smoke (`#2797`) | Generated workspace Aspire 17 runtime across PG, Drizzle PG 18, and SQLite | Hosted CI `scaffold-runtime`, `scaffold-runtime-drizzle`, `scaffold-runtime-sqlite` (and local `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`) |

## JSR Readiness Rubric (`jsr-audit`)

Every new package (`@netscript/database-drizzle-{mysql,mssql,turso,sqlite}`) and every modified published package (`@netscript/database-drizzle`, `@netscript/auth-better-auth`, `@netscript/plugin-{auth,sagas,workers,triggers}`, `@netscript/cli`):
1. `deno.json` sets `"version": "0.0.12"`, `"license": "Apache-2.0"`, `"description"` `<= 250` bytes (`docs:tagline:check`), explicit `"exports"`, explicit `"publish": { "include": [...], "exclude": [...] }`, and uses `"catalog:"` for all npm deps (`drizzle-orm`, `mysql2`, `mssql`, `@tursodatabase/database`, `@tursodatabase/sync`, `@tursodatabase/serverless`, `@opentelemetry/api`, `zod`) and exact `jsr:@netscript/*@0.0.12` for internal deps.
2. Zero slow types under strict `isolatedDeclarations: true`; `deno task doc:lint --root <pkg>` exits `0` with `0` errors, `0` missing JSDoc, `0` private-type refs.
3. Zero wave codenames (`W0`–`W10`) in shipped JSDoc (`check-public-jsdoc-codenames_test.ts`).
4. Every entrypoint exports `<= 20` own symbols, with runnable `@example` blocks passing `docs:jsdoc-examples`.
5. `README.md` names Archetype 2 + required Deno permissions (`--allow-net`, `--allow-env`, `--allow-read`/`--allow-write`, `--allow-ffi` for SQLite / Turso Local & Sync only), passes `docs:readme:check`, `docs:readme-fences`, and `docs:copy`.
6. `deno task publish:dry-run` passes across all workspace members (`54` publishable members / `55` Doctrine paths).

## Open-Decision Sweep

| Decision | Resolution | Rationale |
| --- | --- | --- |
| PGlite adapter creation | **Deferred / Gated** | Empirical probe failed on `@electric-sql/pglite@0.4.3` (`TypeError: s is not a function` in `db.transaction`) and `0.6.4` violates `minimumDependencyAge`. Fails closed with `db.capability.unsupported`. |
| MSSQL `RQBv2` | **Deferred / Gated** | `drizzle-orm@1.0.0` GA is not published yet. `mssqlCapabilities` reports `rqbV2` disabled; accessing `db.query` fails closed with `DbError('db.capability.unsupported')` + `nextAction` pointing to QB/joins. |
| Better Auth MSSQL provider | **Ship conformance-tested Drizzle QB adapter in `@netscript/auth-better-auth`** | Verified `@better-auth/drizzle-adapter@1.7.31` only accepts `'pg' \| 'mysql' \| 'sqlite'`. Implemented via `@better-auth/core/db/adapter` `createAdapterFactory` over `drizzle-orm/mssql-core` + `space.execute(...)` and proved live against SQL Server 2022. |
| Turso `Mode: 'Sync'` offline DDL vs local reads/writes | **Remote primary DDL (`@tursodatabase/serverless`) + local pull (`sync()`)** | `createTursoMigrationPort` executes DDL against `syncUrl` + `authToken` and pulls to the local embedded replica. When remote is unreachable offline, DDL fails closed with `DbError('db.connection.unavailable')` while local reads and app-scoped offline writes continue cleanly. |
| Plugin dialect subpath for Turso | **Reuse `./database/sqlite` across both `sqlite` and `turso`** | Matches RFC 0019 §9 ("Per-dialect subpaths `/database/{postgres,mysql,mssql,sqlite}`"); `defineDbSpace` uses identical SQLite DDL & `${space}__` prefix scoping for `sqlite` and `turso`. Plugin manifests declare contributions for both `dialect: 'sqlite'` and `dialect: 'turso'` pointing to `./database/sqlite` (or dialect adapter binding). |
| Public CLI count | **Add `netscript db sync` (`130 -> 131`)** | Explicitly required by RFC 0019 §9 (`netscript db sync [pull\|push\|status]` for Turso `Mode: 'Sync'`). Documented in `docs/site/reference/cli/commands.md` and updated in `check-accuracy-and-discoverability.ts`. |
| `drizzle-seed` vs deterministic `__ns_seeds` ledger | **Use deterministic `__ns_seeds` ledger across all dialects; omit unpinned `drizzle-seed@1.0.0-rc.5` from runtime closures** | `drizzle-seed@1.0.0-rc.6` does not exist on npm (`rc` tag is `1.0.0-rc.5` vs `drizzle-orm@1.0.0-rc.6`), and W6's idempotent `__ns_seeds` ledger already provides deterministic cross-dialect seeding without extra RC dependency drift. |

## Public Symbol Budget (`<= 20` Symbols per Entrypoint)

| Package / Entrypoint | Exported Symbols | Count |
| --- | --- | :---: |
| `@netscript/database-drizzle-mysql` (`.`) | `defineDbSpace`, `mysql`, `defineDatabase`, `defineAppDatabase`, `unwrapDrizzle`, `fromAspire`, `mysqlCapabilities`, `mapMysqlError`, `MysqlTargetOptions`, `MysqlTargetConfig`, `MysqlDatabaseDefinition`, `MysqlDatabaseHandle`, `MysqlSpaceHandle`, `MysqlAppDatabaseConfig`, `MysqlRuntimeAdapters` | **15** |
| `@netscript/database-drizzle-mysql/migrations` | `createMysqlMigrationPort`, `createMysqlMigrationStore`, `MysqlMigrationPortOptions`, `MysqlMigrationStoreOptions` | **4** |
| `@netscript/database-drizzle-mysql/testing` | `createTestMysqlDatabase`, `TestMysqlDatabase`, `TestMysqlDatabaseOptions` | **3** |
| `@netscript/database-drizzle-mssql` (`.`) | `defineDbSpace`, `mssql`, `defineDatabase`, `defineAppDatabase`, `unwrapDrizzle`, `fromAspire`, `mssqlCapabilities`, `mapMssqlError`, `MssqlTargetOptions`, `MssqlTargetConfig`, `MssqlDatabaseDefinition`, `MssqlDatabaseHandle`, `MssqlSpaceHandle`, `MssqlAppDatabaseConfig`, `MssqlRuntimeAdapters` | **15** |
| `@netscript/database-drizzle-mssql/migrations` | `createMssqlMigrationPort`, `createMssqlMigrationStore`, `MssqlMigrationPortOptions`, `MssqlMigrationStoreOptions` | **4** |
| `@netscript/database-drizzle-mssql/testing` | `createTestMssqlDatabase`, `TestMssqlDatabase`, `TestMssqlDatabaseOptions` | **3** |
| `@netscript/database-drizzle-sqlite` (`.`) | `defineDbSpace`, `sqlite`, `defineDatabase`, `defineAppDatabase`, `unwrapDrizzle`, `fromAspire`, `sqliteCapabilities`, `mapSqliteError`, `SqliteTargetOptions`, `SqliteTargetConfig`, `SqliteDatabaseDefinition`, `SqliteDatabaseHandle`, `SqliteSpaceHandle`, `SqliteAppDatabaseConfig`, `SqliteRuntimeAdapters` | **15** |
| `@netscript/database-drizzle-sqlite/migrations` | `createSqliteMigrationPort`, `createSqliteMigrationStore`, `SqliteMigrationPortOptions`, `SqliteMigrationStoreOptions` | **4** |
| `@netscript/database-drizzle-sqlite/testing` | `createTestSqliteDatabase`, `TestSqliteDatabase`, `TestSqliteDatabaseOptions` | **3** |
| `@netscript/database-drizzle-turso` (`.`) | `defineDbSpace`, `turso`, `defineDatabase`, `defineAppDatabase`, `unwrapDrizzle`, `fromAspire`, `tursoCapabilities`, `mapTursoError`, `TursoMode`, `TursoSyncPolicy`, `TursoSyncHandle`, `TursoSyncStatus`, `TursoTargetOptions`, `TursoTargetConfig`, `TursoDatabaseDefinition`, `TursoDatabaseHandle`, `TursoSpaceHandle`, `TursoAppDatabaseConfig` | **18** |
| `@netscript/database-drizzle-turso/migrations` | `createTursoMigrationPort`, `createTursoMigrationStore`, `TursoMigrationPortOptions`, `TursoMigrationStoreOptions` | **4** |
| `@netscript/database-drizzle-turso/testing` | `createTestTursoDatabase`, `TestTursoDatabase`, `TestTursoDatabaseOptions` | **3** |

## Implementation Slices (6 Slices Total)

### Slice 1 — Core Cross-Dialect Support (`@netscript/database-drizzle`) & Root Catalog Pins
- **Files:**
  - `deno.json` (add `"mssql": "^12.8.9"`, `"@tursodatabase/database": "0.8.4"`, `"@tursodatabase/sync": "0.8.4"`, `"@tursodatabase/serverless": "1.4.1"` to `catalog`) + refresh `deno.lock` via `deno install`
  - `packages/database-drizzle/src/domain/split.ts` (add `splitSqlForDialect(dialect, source)` supporting `postgres`, `mysql`, `mssql` (`GO` + `[...]`), `sqlite`/`turso`; retain `splitPostgresSql` unchanged)
  - `packages/database-drizzle/src/application/migration-baseline.ts` (unlock `mysql`, `mssql`, `sqlite`, `turso` spaces with homogeneous-dialect validation, prefix vs schema namespace enforcement, non-PG `extensions`/`adoptPublic` refusal, and `splitSqlForDialect`)
  - `packages/database-drizzle/src/control-plane/emit.ts` (optional `dialect?: SpaceDialect` on `SpaceEmission`, dialect-aware `space.generated.ts` emission, PG-only `rls: true` refusal, `splitSqlForDialect`)
  - `packages/database-drizzle/src/ports/kit-runner.ts`, `src/control-plane/{request,stage}.ts` (optional `dialect` on `KitRequest`, conditional `schemaFilter`)
  - `packages/database-drizzle/tests/{split,migration,emit,kit}_test.ts` (add cross-dialect unit coverage; keep existing PG assertions green)
- **Slice 1 Gate:** `deno task --cwd packages/database-drizzle check && deno test --allow-all --unstable-kv packages/database-drizzle/tests/ && deno task doc:lint --root packages/database-drizzle`

### Slice 2 — Four New Archetype-2 Dialect Packages (`mysql`, `mssql`, `sqlite`, `turso`)
- **Files:**
  - `packages/database-drizzle-sqlite/` (`deno.json`, `README.md`, `mod.ts`, `src/{domain,ports,application,adapters,migrations,testing}/`, `tests/{manifest,graph,declarations,sqlite_unit,sqlite_live}_test.ts`)
  - `packages/database-drizzle-turso/` (`deno.json`, `README.md`, `mod.ts`, `src/{domain,ports,application,adapters,migrations,testing}/`, `tests/{manifest,graph,declarations,turso_unit,turso_live}_test.ts` covering `Local`, `Sync` + offline DDL refusal + local read/write continuation, `External` pure-TS HTTP, and explicit WASM refusal)
  - `packages/database-drizzle-mysql/` (`deno.json`, `README.md`, `mod.ts`, `src/{domain,ports,application,adapters,migrations,testing}/`, `tests/{manifest,graph,declarations,mysql_unit,mysql_live}_test.ts` including `mysqlView`, `sslMode`, `GET_LOCK`, `FOR UPDATE SKIP LOCKED`, and multi-valued JSON `tags` index)
  - `packages/database-drizzle-mssql/` (`deno.json`, `README.md`, `mod.ts`, `src/{domain,ports,application,adapters,migrations,testing}/`, `tests/{manifest,graph,declarations,mssql_unit,mssql_live}_test.ts`, `tests/verify-compiled.ts` proving `mssqlView`, `sp_getapplock`, `WITH (UPDLOCK, READPAST)`, `RQBv2` fail-closed refusal, and `deno compile` TCP/TLS binary execution)
  - `docs/architecture/doctrine/06-archetypes.md`, `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md` (`51 -> 55`), `.llm/tools/fitness/check-doctrine_test.ts`, `.llm/tools/fitness/check-doctrine-docs_test.ts`
- **Slice 2 Gate:** Per-package `check`, `doc:lint`, `test` (unit + live against SQLite, Turso, DinD MySQL 8.x & SQL Server 2022), `verify-compiled.ts` on MSSQL, `publish:dry-run --member`, and `deno task arch:check`.

### Slice 3 — Cross-Dialect Better Auth (`@netscript/auth-better-auth`) & All 4 First-Party Plugins
- **Files:**
  - `packages/auth-better-auth/{deno.json,src/drizzle-bridge.ts,src/mssql-drizzle-adapter.ts,src/better-auth.ts,tests/better-auth-drizzle_test.ts,tests/better-auth-cross-dialect_live_test.ts}`
  - `plugins/auth/{deno.json,src/adapter/plugin.ts,database/{mysql,mssql,sqlite}/{schema,emission,dto,space.generated,migrations.generated,mod}.ts,tests/database-dialects_test.ts}`
  - `plugins/sagas/{deno.json,src/adapter/plugin.ts,database/{mysql,mssql,sqlite}/{schema,emission,dto,space.generated,migrations.generated,codec,store,projection,mod}.ts,tests/database-dialects_test.ts}`
  - `plugins/workers/{deno.json,src/adapter/plugin.ts,database/{mysql,mssql,sqlite}/{schema,emission,dto,space.generated,migrations.generated,store,idempotency-store,mod}.ts,tests/database-dialects_test.ts}`
  - `plugins/triggers/{deno.json,src/adapter/plugin.ts,database/{mysql,mssql,sqlite}/{schema,emission,dto,space.generated,migrations.generated,store,mod}.ts,tests/database-dialects_test.ts}`
- **Slice 3 Gate:** `check`, `doc:lint`, `verifyEmission` across all `4 plugins × 4 dialects = 16` spaces, `publish:dry-run`, live Better Auth + Sagas + Workers + Triggers conformance tests across PG 18, MySQL 8.x, SQL Server 2022, SQLite, and Turso!

### Slice 4 — Aspire 17 Multi-Engine Wiring & CLI Multi-Dialect Scaffolding / Verbs
- **Files:**
  - `packages/cli/deno.json` (declare `@netscript/database-drizzle-{mysql,mssql,turso,sqlite}`)
  - `packages/cli/src/kernel/constants/{jsr-specifiers.ts,scaffold/scaffold-packages.ts,scaffold/scaffold-workspace-packages.ts,scaffold/scaffold-app-catalog.ts}` & `packages/cli/src/kernel/adapters/scaffold/import-resolver.ts`
  - `packages/cli/src/kernel/domain/db-engine.ts`, `packages/cli/src/kernel/adapters/database/providers/{turso.provider.ts,database-providers.ts,mssql.provider.ts}`
  - `packages/cli/src/kernel/templates/aspire/helpers/register/{database-permissions.ts,register-infrastructure-database.ts,generate-register-infrastructure.ts,generate-register-services.ts,generate-register-plugins.ts,generate-register-background.ts}` & `helpers-generator-pipeline.ts`
  - `packages/cli/src/kernel/adapters/database/drizzle/{drizzle-scaffolder.ts,plugin-emit-adapter.ts,control-plane-adapter.ts,role-and-seed-adapter.ts}` & `packages/cli/src/kernel/templates/drizzle/{generate-drizzle-config.ts,generate-drizzle-workspace.ts,generate-drizzle-scripts.ts,generate-drizzle-service.ts}`
  - `packages/cli/src/kernel/application/database/run-drizzle-db-operation.ts`, `packages/cli/src/public/features/db/{db-group.ts,operations/drizzle-verb-commands.ts,operations/drizzle-cli-runtime.ts}` (adding `netscript db sync [pull|push|status]` and multi-writer Local `db doctor` warning)
  - Unit tests in `packages/cli/src/kernel/templates/aspire/helpers/tests/` & `packages/cli/tests/drizzle-w7-cli_test.ts`
- **Slice 4 Gate:** `deno test --allow-all --unstable-kv packages/aspire/tests/ packages/cli/src/kernel/templates/aspire/ packages/cli/tests/drizzle-w6-cli_test.ts packages/cli/tests/drizzle-w7-cli_test.ts && deno task quality:cli`.

### Slice 5 — Cross-Dialect Engine Matrix E2E (`drizzle-engine-matrix_test.ts`), Probes & CI Wiring
- **Files:**
  - `packages/cli/e2e/tests/drizzle-engine-matrix_test.ts` (full 4-lane matrix: PG 18, MySQL 8.x, SQL Server 2022, SQLite + Turso Local/Sync/External — scaffold + check + migrate + seed + views + all 4 plugins + contention claims/leases + MySQL `tags` multi-valued index + MSSQL `mssqlView` & custom Better Auth QB + Turso offline DDL refusal + PG-only RLS/CDC refusal + WASM refusal + multi-writer Local warning)
  - `.github/workflows/command-postgres.yml` (add `drizzle-engine-matrix` job with PG 18, MySQL 8.4, and SQL Server 2022 service containers running `drizzle-engine-matrix_test.ts` and `packages/database-drizzle-{mysql,mssql,sqlite,turso}/tests/`)
- **Slice 5 Gate:** Live execution of `drizzle-engine-matrix_test.ts` against local DinD PG 18 + MySQL 8.x + SQL Server 2022 + SQLite + Turso (`0` skipped cases, raw exit `0`) + `.llm/runs/rfc-0019-w0/probe-mssql-rqb.ts --orm 1.0.0`.

### Slice 6 — Reference Docs, Lockfiles, Generated Corpora, Cold Consumer & Full Verification Pass
- **Files:**
  - `docs/site/reference/database-drizzle-{mysql,mssql,turso,sqlite}/index.md`, `docs/site/_data.ts` (or reference nav), `docs/site/reference/cli/commands.md` (`db sync`), `.llm/tools/docs/check-exports-drift.ts`, `.llm/tools/docs/check-accuracy-and-discoverability.ts` (`130 -> 131`)
  - Refresh maintained reference locks (`deno task deps:refresh:desktop-lock`, `deno task deps:refresh:readme-lock`, `resources/examples/expo-streams/deno.lock` if needed)
  - Regenerate `agent-docs-prose.generated.ts`, `publish-assets.generated.ts`, `export-surface-corpus.generated.ts`, `aspire-surface-manifest.tsv`, CLI asset barrel
- **Slice 6 Gate:** Full `quality` suite (`deps:check`, `docs:exports-drift`, `docs:copy`, `docs:links`, `docs:accuracy`, `docs:readme:check`, `docs:tagline:check`, `docs:jsdoc-examples`, `docs:readme-fences`, `check:mcp-export-corpus`, `check:publish-assets`, `check:agent-docs-prose`, `check:assets-barrel`, `check:aspire-version-parity`, `check:scaffold-versions`, `check:scaffold-provider-boundary`, `quality:cli`, `arch:check`, `quality:gate`, `publish:dry-run`, `check-public-jsdoc-codenames_test.ts`, cold consumer check on all 4 new packages + 4 plugins).
