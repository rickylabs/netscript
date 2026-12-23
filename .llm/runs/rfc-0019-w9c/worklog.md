# RFC 0019 W9c Worklog

- **2026-12-23 (Research & Plan):**
  - Cut `feat/drizzle-w9c-prisma-purge` from `origin/next` (`19b6fb9594d0195f7956e45abd03c4f9896dcab4`) after W9b (`#3234`) merged cleanly.
  - Completed live repository inventory across all RFC 0019 Decommissioning Ledger items (#1–#14), `packages/prisma-adapter-mysql` provenance (`0ef13de359b1eb1cdd653ab4400ae57fd19644f6`, ancestor of `main` & `next`), `packages/database` `check-doctrine.ts` baseline (`FAIL=0 WARN=8 INFO=1`, all 8 warnings from Prisma-era files), `command-postgres` conformance suite, lockfiles, and docs/carrier gates.
  - Authored `.llm/runs/rfc-0019-w9c/{research,plan,drift,worklog}.md` (`86ec5b9fc`) and opened Draft PR `#3238` (`Closes #2799`, `Part of #2789`, Milestone `37`).
- **2026-12-23 (Plan-Gate Pass 1 Remediation):**
  - Claude Opus 5.6 (`xhigh`) Plan-Gate Pass 1 returned `[PHASE: PLAN-EVAL] [VERDICT: CHANGES_REQUIRED]` with 8 blocking findings (`B1`–`B8`) and 12 non-blocking items (`N1`–`N12`).
  - Merged `origin/next` (`16ff73a49`, `#3237`) into `feat/drizzle-w9c-prisma-purge`.
  - Remediated all `B1`–`B8` and `N1`–`N12` across `plan.md`, `research.md`, `drift.md` (updated `D1` with shipped `createPostgresCommandClient`, added `D4` for `buildFilterWhere`/`QueryModelDelegate`), and PR `#3238` `## Breaking change and migration` body:
    - `B1`: Restricted `postgresCommandCode` strictly to authentic `PostgresError` (`name === 'PostgresError'`, `typeof severity === 'string'`, 5-char SQLSTATE, directly or via `DrizzleQueryError`/`DbError` `.cause`) and `DbError` (`40001`/`40P01`), preserving unnamed business-error pass-through and `phase === 'begin'`-only admission retry.
    - `B2`: Added `FilteredSagaInstanceProjection` wrapping Drizzle KV projection archival with `retention.archiveToDb(sagaId)` + ported retention test.
    - `B3`: Extended `SagaInstanceOrderBy` & `createDrizzleSagaServiceDatabaseClient` across all dialects for multi-key `(updatedAt ASC, correlationId ASC)` ordering + `> 100`-row pagination test.
    - `B4`: Migrated dollar-quoted `DO` block fixtures locally into `packages/database-drizzle` & `packages/database-drizzle-postgres` before deleting `command-outbox.migration.sql`, and added `postgres_live_test.ts` to live PG 18 verification.
    - `B5`: Added all 7 missed callers (`jsdoc-example-corpus_test.ts`, `mysql-adapter_test.ts` → `mysql-connection-string_test.ts`, `_fixtures/docs-examples_test.ts`, `provider-process_test.ts`, `plugins/workers/mod.ts`, `docs.spec.ts`, `README.md`) plus 3 deleted command fixture files.
    - `B6` + `N3`: Shipped first-party `createPostgresCommandClient` directly from `@netscript/database/commands/postgres` (with validated `searchPath`), eliminating test-only bridge duplication.
    - `B7`: Renamed `buildPrismaWhere` → `buildFilterWhere` and `PrismaModelDelegate` → `QueryModelDelegate` across `packages/contracts/`, docs, and `jsdoc-example-compiler_test.ts` (recorded in `drift.md` `D4`).
    - `B8`: Removed `$disconnect` from `packages/cli/src/kernel/assets/plugins/service-context.ts.template`, updated `generate-plugin-service_test.ts`, updated command-store root guard keys, and added `\$disconnect|\$queryRaw\b` to the final W9c grep audit.
    - `N1`–`N12`: Incorporated all 12 non-blocking items (`packages/service` remaining sites, `packages/database/deno.json` metadata/tasks/publish, `searchPath`, Aspire `'prisma'` refusal with `nextAction`, MCP `'legacy-prisma'`/`'unknown'` detection, extra docs/README files, doctrine docs, `arch-debt.md` remaining entries & `DB-GENERATE-ASPIRE-COUPLING` closure, `samples.js` regeneration, `public-surfaces.json` rationale, `workers/admin.ts:53`, and `scaffold-e2e-test.ts`).
  - Ready for Plan-Gate Pass 2 (Gemini Helium `thought_level: "high"`).
