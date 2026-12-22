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
