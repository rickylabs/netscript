# Worklog — RFC 0019 W9a (`Refs #2799`)

## 2026-12-22 — Research & Plan Phase (Pass 1)
- Cut branch `feat/drizzle-w9a-starters` from `origin/next` (`079f1caba92234c9ffd8f4193798d178b3924636`).
- Authored `.llm/runs/rfc-0019-w9a/{research,plan,drift,worklog}.md`, committed at `1dae398bc`, opened Draft PR `#3231` (`Refs #2799`, `--base next`).
- Ran Pass-1 Plan-Gate on Claude Opus 5.6 (`xhigh`): `[PHASE: PLAN-EVAL] [VERDICT: CHANGES_REQUIRED]` with 5 blocking findings (`B1`–`B5`) and 10 recommendations (`N1`–`N10`).

## 2026-12-22 — Plan Revision (Pass 2)
- Verified `runKit` live on both SQLite and PostgreSQL (`drizzle-kit/cli` requires lowercase letter-leading `name`, stages `*/snapshot.json` alongside `*/migration.sql`, and emits bare `CREATE SCHEMA "app";` on PG while `createPostgresMigrationPort.commit()` creates the schema first).
- Resolved ALL 5 blocking findings (`B1`–`B5`) and all 10 recommendations (`N1`–`N10`) in `plan.md` and `drift.md`:
  - `B1`: Added single `resolveSqliteTargetUrl` used in BOTH resource registration and command handler of `generate-db-cli-mode-1.ts.template`, plus tests for both.
  - `B2`: Replaced literal-comparison templates with engine-selected `drizzle-db.{sqlite,postgres}.ts.template` and `setup-steps.{sqlite,postgres}.ts.template` (zero TS2367 / TS2339).
  - `B3`: Replaced `db check`-only claim with mandatory `getTableConfig` vs migrated database catalog parity tests across all 6 starter × engine combinations + `runKit -> no_changes` verification.
  - `B4`: Added full `netscript db generate` repair (letter-leading `name`, staging `migrations/*/{migration.sql,snapshot.json}`, PG `CREATE SCHEMA IF NOT EXISTS`, refreshing top-level `snapshot.json`, starter `migrations/0001_init/{migration.sql,snapshot.json}`, README `db generate` -> `db migrate`, and real incremental migration test).
  - `B5`: Made live PostgreSQL 18 execution of `shop-database_test.ts`, `analytics-database_test.ts`, and `assistant-database_test.ts` (plus `getTableConfig` vs `pg_catalog` parity and `db generate -> db migrate -> db check --live`) mandatory gates.
  - `N1`–`N10`: Added `probe-database.ts`, `$defaultFn`/`$onUpdate` + explicit `updatedAt`, `onConflictDoNothing` customer reuse, outside-`inTx` constraint catches, no `GREATEST` / no raw `Date` in `sql`, explicit `NOT NULL` / no apostrophes in schema comments, `render-ts-apphost.ts` `buildDatabaseBlock` alignment, CI Postgres setup note, expanded test gates, and DTO / variable cleanup.
- Next: commit Pass-2 plan revision, push, and invoke Pass-2 Plan-Gate on Gemini Helium (`thought_level: "high"`).

## 2026-12-22 — Plan-Gate Pass 2 Approved (`f4198fc78`) & W9a Implementation
- Pass-2 Plan-Gate on Gemini Helium (`thought_level: "high"`) returned `[PHASE: PLAN-EVAL] [VERDICT: APPROVED]` on `f4198fc78`.
- Posted `PLAN-EVAL` summary comment on PR `#3231` and switched label `status:plan` → `status:implementing`.
- **Step A (CLI, Control-Plane, Aspire & Shared Starter Plumbing):**
  - Enforced `databaseDriver: 'drizzle'` in `packages/cli/src/kernel/domain/scaffold/starters.ts` (rejecting non-drizzle drivers).
  - Updated `generate-service-deno-json.ts` / `scaffolder.ts` to emit `drizzle-orm`, `@netscript/database/contracts`, and only the active engine Drizzle adapter package.
  - Updated `control-plane-adapter.ts` (`readDrizzleCliContext` local `DataPath` resolution, `normalizeKitMigrationName`, `normalizeGeneratedMigrationSql`, `buildSpaceSnapshotJson`, full `runDrizzleGenerate` repair), `catalog-matcher.ts` (table-level composite `PRIMARY KEY` `notNull`), and `generate-drizzle{,-non-pg}-scripts.ts`.
  - Updated `generate-db-cli-mode.ts` + `generate-db-cli-mode-1.ts.template` (`resolveSqliteTargetUrl` unified across registration and command handler) and `render-ts-apphost.ts` (`buildDatabaseBlock` alignment).
  - Created `packages/cli/src/kernel/adapters/starters/shared/database-space.ts`, engine-specific `drizzle-db.{sqlite,postgres}.ts.template`, and `setup-steps.{sqlite,postgres}.ts.template` (with idempotent `restoreAspireSdk()`), migrated `sign-in.ts.template` onto Drizzle `database.spaces.app`, and widened `packages/cli/src/kernel/assets/plugins/service-context.ts.template` for dual Prisma/Drizzle handle compatibility.
- **Step B (All 3 Shipped Starters — `shop`, `analytics`, `assistant`):**
  - Generated authentic Drizzle Kit v1 `schema.ts`, `0001_init/migration.sql`, `0001_init/snapshot.json`, and browser-safe `dto.ts` for all 6 starter × engine combinations (14 Shop tables, 16 Analytics tables, 10 Assistant tables).
  - Migrated all 3 `seed.ts.template`, 3 `main.ts.template`, 3 `README.md.template`, and all 20 adapter templates (`prisma-*.ts.template` → `drizzle-*.ts.template`), deleted all 24 obsolete Prisma starter templates, updated `manifest.ts`, and regenerated `embedded.generated.ts`.
- **Step C (Drizzle Proxy Codecs Fix, Showcase E2E, Unit Tests & Live PG 18 Acceptance):**
  - Fixed missing Drizzle v1 `codecs` on `drizzle-orm/sqlite-proxy` and `drizzle-orm/mysql-proxy` across `packages/database-drizzle-sqlite`, `packages/database-drizzle-turso`, and `packages/auth-better-auth`, with regression tests in `sqlite_live_test.ts` and `turso_live_test.ts`.
  - Wired `GATE.SHOWCASE_DATABASE` (`shop-database_test.ts.template`), migrated `analytics-database_test.ts.template`, `assistant-database_test.ts.template`, and `probe-database.ts`.
  - Migrated `starter_test.ts` (including `B3` `getTableConfig` parity + `runKit -> no_changes` + `B4` live `db generate` -> `db migrate` -> `db check --live`), `setup_test.ts`, `rendered-{shop,analytics,assistant}.ts`, `shop_sign_in_test.ts`, and `sign_in_people_test.ts`.
  - Added permanent checked-in `packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts` and wired it into `.github/workflows/command-postgres.yml` (`drizzle-postgres-18`).

## 2026-12-22 — Verification Evidence
- `deno test -A --unstable-kv packages/cli/src/public/features/init/starter_test.ts`: **8 passed, 0 failed** (2m30s; all 6 starter × engine combinations, live SQLite parity, `runKit -> no_changes`, live `db generate -> db migrate -> db check --live`).
- `packages/cli/tests/{starters,showcase,analytics,assistant,showcase-ai}` + `generate-plugin-service_test.ts` + `packages/database-drizzle-{sqlite,turso}/tests/` + `packages/auth-better-auth/tests/`: **ALL PASSED (0 failed)** including new SQLite & Turso proxy codec regression tests.
- **All 3 Live SQLite + Aspire 17 E2E Starter Suites (27/27 gates PASS):**
  - `deno task e2e:cli run scaffold.showcase --cleanup --format pretty`: **passed=9 failed=0 skipped=0** (`showcase.database` 5.1s, `showcase.walkthrough` 17.3s).
  - `deno task e2e:cli run scaffold.analytics --cleanup --format pretty`: **passed=9 failed=0 skipped=0** (`analytics.database` 4.0s, `analytics.walkthrough` 60.2s).
  - `deno task e2e:cli run scaffold.assistant --cleanup --format pretty`: **passed=9 failed=0 skipped=0** (`assistant.database` 4.2s, `assistant.walkthrough` 22.9s).
- **Mandatory Live PostgreSQL 18 Acceptance (`postgres:18-alpine@sha256:8b91ad9f...`):**
  - `DRIZZLE_POSTGRES_URL=... deno test -A --unstable-kv packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts`: **3 passed, 0 failed** (4m1s — `shop` 1m10s, `analytics` 1m18s, `assistant` 1m32s; strict PG `deno check`, `db migrate`, `db seed` x2, `db check --live`, full `getTableConfig` ↔ `pg_catalog` parity, starter concurrency/behavior suites + Better Auth sign-in round-trip, and incremental `schema.ts -> db generate --name add_audit_note -> db migrate -> db check --live`).
- **Hygiene & Repo Gates:**
  - `deno task quality:cli`: PASS (0 lint, 0 fmt findings).
  - `deno task check`: PASS (6,141 files checked, 0 errors).
  - `deno task lint`: PASS (4,591 files checked, 0 errors).
  - `deno task publish:dry-run`: PASS (all 55 workspace packages dry-run clean).
  - `deno task docs:tagline:check`, `deno task check:publish-assets`, `deno task check:mcp-export-corpus`, `deno task check:agent-docs-prose`, `deno task arch:check`, `deno task check:scaffold-versions`, `deno task check:scaffold-provider-boundary`, `deno task check:netscript-jsr-specifiers`, `deno task docs:copy`, `deno task docs:jsdoc-examples`, `deno task docs:accuracy`, `deno task docs:readme-fences`, `deno task deps:check`: ALL PASS.
  - Zero `prisma` hits in `packages/cli/src/kernel/{assets,adapters}/starters/`, zero wave codenames in shipped source, zero leaked DinD containers.

## 2026-12-22 — Pass-1 Final PR IMPL-EVAL (`3c415cfdf`) & Remediation
- Pass-1 Final PR `IMPL-EVAL` ran on Claude Opus 5.6 (`xhigh`) in `[RFC 0019 W9a Final PR IMPL-EVAL Pass 1 (Claude Opus 5.6)](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A7d3a452f-d095-44a2-b335-3fd10a35cabb%3Adelegate-task%3Arfc-0019-w9a-impl-eval-opus-1)`: `[PHASE: IMPL-EVAL] [VERDICT: CHANGES_REQUIRED]` (1 blocking finding `B1`, 7 non-blocking observations `N1`–`N7`).
- **Remediations applied:**
  - **`B1` (generated `scripts/migrate.ts --generate` missing `snapshot.json` refresh + stale snapshot repair on `no_changes`):**
    - Updated `packages/cli/src/kernel/templates/drizzle/generate-drizzle-scripts.ts` and `generate-drizzle-non-pg-scripts.ts` to emit canonical `buildSpaceSnapshotJson()` (with dialect-normalized SQL types and alphabetically sorted table keys), write `spaces/<space>/snapshot.json` on `result.status === 'ok'`, and auto-repair a stale/missing `snapshot.json` on `result.status === 'no_changes'`.
    - Updated `packages/cli/src/kernel/adapters/database/drizzle/catalog-matcher.ts` (`normalizePgTypeName` / `normalizeTypeNameForDialect` collapsing `\s+\(` so Drizzle `getSQLType()` values such as `timestamp (3) with time zone`, bare `timestamp`, `time`, `char(N)`, `float4`/`float8`, and MySQL `serial` match live catalog `format_type()`/`information_schema` identically) and `control-plane-adapter.ts` (alphabetical table ordering in `buildSpaceSnapshotJson` + stale `snapshot.json` auto-repair on `no_changes` in `runDrizzleGenerate`).
    - Added end-to-end regression tests exercising scaffolded `deno task db:generate --name ...` → `snapshot.json` refresh → `db migrate` → `db check` / `db check --live` → stale `snapshot.json` recovery on `no_changes` in `packages/cli/src/public/features/init/starter_test.ts` (SQLite + PG) and `packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts` (live PG 18 across all 3 starters).
  - **`N1` & `N3` (Shop report/order store):** Replaced unbounded `inArray(orderLines.orderId, orderIds)` in `packages/cli/src/kernel/assets/starters/shop/service/adapters/drizzle-report-store.ts.template` with an `innerJoin(orders, eq(orders.id, orderLines.orderId)).where(orderFilter)` query; moved `OrderStatusSchema.parse(...)` and `Order ${id} was not found.` throws outside `database.spaces.app.execute(...)` in `drizzle-report-store.ts.template` and `drizzle-shop-store.ts.template` so domain errors are not wrapped in `DbError`. Regenerated `embedded.generated.ts`.
  - **`N4` (Proxy codecs coverage & MySQL binary decoder):** Added `decodeMysqlBinary` (`binary`, `varbinary`, `blob`, `tinyblob`, `mediumblob`, `longblob`) to `MYSQL_PROXY_CODECS` in `packages/auth-better-auth/src/drizzle-dialect-bridges.ts`, and expanded `sqlite_live_test.ts` & `turso_live_test.ts` codec regression tests to cover `timestamp_ms`, `timestamp`, `boolean`, `json`, `blob`, `blob:bigint`, `numeric`, and `null` across both `select()` and `returning()`.
  - **`N5` & `N6` (Run artifacts):** Updated `.llm/runs/rfc-0019-w9a/plan.md` non-goal sentence to point to `drift.md` D5–D9 and recorded full workspace `check`/`lint`/`publish:dry-run` + remediation verification evidence here (`N2` interrupted auto-seed noted as accepted dev-seed behavior; `N7` `packages/bench/README.md` is untouched pre-existing drift outside W9a scope).
- **Post-Remediation Verification Evidence:**
  - Focused remediation suite (`database-drizzle-sqlite/tests/`, `database-drizzle-turso/tests/`, `auth-better-auth/tests/`, `drizzle-w6-cli_test.ts`, `drizzle-w7-cli_test.ts`, `starter_test.ts`, `shop_sign_in_test.ts`, `sign_in_people_test.ts`, `setup_test.ts`): **91 passed (13 steps), 0 failed**.
  - Live PostgreSQL 18 acceptance (`drizzle-starters-postgres_live_test.ts` with `deno task db:generate --name add_script_note` + `db check --live`): **3 passed, 0 failed** (`shop` 1m07s, `analytics` 1m17s, `assistant` 1m22s).
  - `starter_test.ts` + `drizzle-w6-cli_test.ts` + `drizzle-w7-cli_test.ts` re-run after PG type-normalizer fix: **27 passed, 0 failed**.
  - `scaffold.showcase` live SQLite + Aspire 17 E2E re-run: **passed=9 failed=0 skipped=0** (`showcase.database` 4.9s, `showcase.walkthrough` 16.6s).
  - `deno task quality:cli`: PASS (0 lint, 0 fmt findings); `deno task check`: PASS (6,141 files, 0 errors); `deno task lint`: re-verified prior to commit.
