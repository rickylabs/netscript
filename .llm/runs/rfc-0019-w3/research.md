# RFC 0019 W3 research — `@netscript/database-drizzle-postgres`

## Inputs verified on `next` (`7a89af14dd91ec2e97dd82f285d0a269f181963d`)

- W0 (`#2790`, PR `#2984`) merged at `adc57f381` — locked `drizzle-orm@1.0.0-rc.6`, `drizzle-kit@1.0.0-rc.6`, PG 18.7 wire verification, offline PgWeb fallback, and no-compat law.
- W1 (`#2791`, PR `#3194`) merged at `c419fdbef` — shipped `@netscript/database` narrow ports (`DbConnectionPort`, `TransactionPort`, `DbHealthPort`, `MigrationPort`, `SeedPort`, `DbCdcPort`, `DbTelemetryPort`), `DbError`, `requireRow`, `withDbExecutionContext`, `currentDbExecutionContext`, `createTransactionScope`, RFC 0011 async-context probes, and dependency-free `normalizePostgresConnectionString`. Note: W1 registers probes on `Symbol.for('@netscript/async-context/active-store-probes')` and does not inspect external probes inside `createTransactionScope.run()`, so W3's native transaction/auto-tx entrypoints inspect the global probe registry directly for active Effect transactions.
- W2 (`#2792`, PR `#3197`) merged at `7a89af14d` — shipped `@netscript/database-drizzle` (`defineDbSpace`, `orderSpaces`, `pgExtension`, `defineView`, `/dto`, `/hooks`, `/telemetry`, `/migrations` with `MigrationStore`/`MigrationSession`, `/control-plane`).

## Upstream RC.6 & Effect 4.2.0 empirical findings

1. **Pure-TS PG wire driver (`drizzle-orm@1.0.0-rc.6/postgres`):**
   - `createPool(config)` returns `Pool` with `acquire(): Promise<Connection<{ pooled: true }>>`, `release(conn)`, `end()`, `size`, `idleCount`, `waiting`, `outsideTransaction(fn)`.
   - `Pool.reclaim(conn)` destroys and removes a connection whenever `conn.state === 'closed'`. Calling `await conn.end().catch(() => {})` before `pool.release(conn)` guarantees physical retirement on cancellation, abort, timeout, or uncertain rollback/commit state.
   - `Connection` exposes `query(sql, params, opts)`, `bulkInsert`, `bulkUpdate`, `transaction`, `end()`, `state`, `inTransaction`, `txStatus`, `backendKey`, and `cancelSettled`.
   - `PgError` carries `code`, `severity`, `detail`, `hint`, `constraint`, `column`, and `isConnectionLost(err)` detects lost-socket / unknown-commit-outcome faults.
   - `PostgresSession` calls `this.client.query`, `this.client.bulkInsert`, `this.client.bulkUpdate`, and `this.client.transaction`, plus `pool.batch`/`pool.pipeline`/`pool.parallel`. Setting `paramsInErrors: false` prevents Drizzle from embedding parameter values in `DrizzleQueryError`.
   - Compiled binary permission preflight (`/home/agent/projects/netscript/artifacts/2026-12-21-drizzle-w3/extension-check/binary/README.md`) proved `drizzle-orm/postgres` reads `DRIZZLE_POSTGRES_CODEGEN_DEBUG`, `VERCEL`, and `VERCEL_ENV` during module/pool init; `verify-compiled.ts` documents and exercises those exact env allowances.
2. **PostgreSQL 18.7 extension & operator support:**
   - Local `netscript-dind` (`DOCKER_HOST=tcp://netscript-dind:2375`) image `sha256:4d36ff5a8711c72d2af118a03f813dbf1842e03bcb9993b3bf96fef97f520fe5` derives from approved `W0_POSTGRES` (`PostgreSQL 18.7`) with `postgresql-18-pgvector=1.0.0-1.pgdg24.04+1`, `postgresql-18-postgis-3=3.7.0+dfsg-3.pgdg24.04+1`, and `citext 1.8`.
   - `drizzle-orm/pg-core` exports `vector`, `halfvec`, `sparsevec`, `bit`, `geometry`, `customType`, `pgPolicy`, `pgRole`, `pgSchema`, `pgView`, `pgMaterializedView`, `getViewConfig`, `getMaterializedViewConfig`.
   - `drizzle-orm` exports `l2Distance`, `l1Distance`, `innerProduct`, `cosineDistance`, `hammingDistance`, `jaccardDistance`, `sql`, `is`, `SQL`, `SQLWrapper`, `AnyColumn`.
3. **Effect 4.2.0 (`effect@4.2.0`, `@effect/sql-pg@4.2.0`, `drizzle-orm/effect-postgres`):**
   - Verified in W3 transport preflight: `effect@4.2.0` + `@effect/sql-pg@4.2.0` + `makeWithDefaults()` cleanly interrupt 12 consecutive observed `pg_sleep` transactions via `Fiber.interrupt` with `poolStats.used === 0`, rolled-back inserts, and zero leaked tenant GUCs.
   - `drizzle-orm/effect-postgres` uses `@effect/sql-pg/PgClient` (separate physical pool from native `drizzle-orm/postgres`), so mixed Promise/Effect ambient transactions MUST fail closed (`db.tx.context_mismatch`) in both directions.
   - Effect 4.2.0 uses `Context.Service`, `Layer`, `Effect`, `Fiber`, `Ref`, `Redacted`, `Cause`, `Exit`, `Scope`.

## Repo census & inventory impact of adding `packages/database-drizzle-postgres`

Adding one publishable package under `packages/` and two root npm catalog pins (`@effect/sql-pg: 4.2.0`, `effect: 4.2.0`) requires updating:
- `deno.json` (`catalog`: 55 -> 57) & `deno.lock`
- Standalone consumer catalogs & reference locks: `resources/examples/expo-streams/deno.json` + `.lock`, `packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json`, `packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json`, `packages/cli/e2e/fixtures/desktop-native/deno.lock`, `packages/fresh-ui/deno.lock`
- Doctrine inventories: `docs/architecture/doctrine/06-archetypes.md`, `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md` (verdict table 50 -> 51 AND `## Doctrine gate coverage` sentence `"exactly the 51 paths in the verdict table above"`)
- Reference docs & Explorer: `docs/site/reference/database-drizzle-postgres/index.md`, links in `database/index.md` and `database-drizzle/index.md`, `.llm/tools/docs/check-exports-drift.ts`, `apps/docs/content/explorer-graph.ts`, `tools/fresh-ui-browser/docs-tests/explorer.spec.ts` (49 -> 50)
- Census regression tests: `.llm/tools/fitness/check-doctrine{,-docs}_test.ts` (50 -> 51), `.llm/tools/quality/check-root-coverage_test.ts` (52/51/49 -> 53/52/50), `.llm/tools/docs/jsdoc-example-compiler_test.ts` (49 -> 50), `.llm/tools/docs/snippet-compiler_test.ts` (52 -> 53, catalog 55 -> 57)
- Generated carriers: `gen:assets-barrel`, `gen:agent-docs-prose`, `gen:mcp-export-corpus`, `gen:publish-assets`, `aspire-surface-manifest.ts`.
