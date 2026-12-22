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
  - `deno task docs:tagline:check`, `deno task check:publish-assets`, `deno task check:mcp-export-corpus`, `deno task check:agent-docs-prose`, `deno task arch:check`, `deno task check:scaffold-versions`, `deno task check:scaffold-provider-boundary`, `deno task check:netscript-jsr-specifiers`, `deno task docs:copy`, `deno task docs:jsdoc-examples`, `deno task docs:accuracy`, `deno task docs:readme-fences`, `deno task deps:check`: ALL PASS.
  - Zero `prisma` hits in `packages/cli/src/kernel/{assets,adapters}/starters/`, zero wave codenames in shipped source, zero leaked DinD containers.
