# RFC 0019 W3 Plan — `@netscript/database-drizzle-postgres` (#2793)

Target branch: `next` (base `7a89af14dd91ec2e97dd82f285d0a269f181963d`), feature branch `feat/drizzle-w3-postgres`.
Archetype: **Archetype 2 (Integration)** per `docs/architecture/doctrine/06-archetypes.md`.
Independent evaluator: opposite-family session (`claudeAgent` / `claude-opus-5-6`, `effort: "high"`) per `harness.config.json`, followed by iterative verification if revisions are requested.

## Scope & Public Surface

Create `packages/database-drizzle-postgres` (`@netscript/database-drizzle-postgres@0.0.12`, Apache-2.0, `isolatedDeclarations: true`) with five focused entrypoints (each `<= 20` named exports, zero `default` exports, complete `@module` + JSDoc + `@example` blocks):

| Subpath | File | Responsibility |
| --- | --- | --- |
| `.` | `./mod.ts` | `postgres`, `fromAspire`, `defineDatabase`, `defineAppDatabase`, `unwrapDrizzle`, `defineDbSpace`, `createPostgresMigrationStore`, `createPostgresMigrationPort`, `createSystemDbCapability`, `createPostgresAuditSink`, `postgresCapabilities`, `mapPostgresError`, plus core types |
| `./extensions` | `./src/extensions/mod.ts` | `pgVectorExtension`, `postgisExtension`, `citextExtension`, `citext`, custom `SQLWrapper` helpers (`cosineSimilarity`, `l2Similarity`, `stSrid`, `stX`, `stY`, `stIntersects`, `stDWithin`, `stMakeEnvelope`) |
| `./rls` | `./src/rls/mod.ts` | `TENANT_ROLE_NAME`, `TENANT_SETTING_KEY`, `tenantColumn`, `tenantIsolation`, `buildPrincipalProvisioningSql`, `verifyRlsPrincipals`, plus RLS policy/report types |
| `./effect` | `./src/effect/mod.ts` | Optional Effect 4.2.0 subpath (`DbExecutionContextService`, `NetScriptEffectDb`, `makeNetScriptEffectDbLayer`, `withEffectDbExecutionContext`) — the ONLY subpath permitted to import `effect`, `@effect/sql-pg`, or `drizzle-orm/effect-postgres` |
| `./testing` | `./src/testing/mod.ts` | Real-engine PG 18 test kit (`createTestDatabase`, `withRollback`, `withDbExecutionContext`, `provisionTestPrincipals`) |

### Strict Layering & Transitive Graph Invariants

Following Doctrine 05:
- `src/domain/`: pure constants, SQL identifier quoting, error classification (`mapPostgresError`), audit operation policy, principal DDL builders, RLS policy descriptors — ZERO `drizzle-orm`, ZERO `effect`, ZERO I/O.
- `src/ports/`: internal narrow ports (`PostgresPoolPort`, `PostgresClientPort`, `SystemDbAuditSink`) importing `domain/` and `@netscript/database` only.
- `src/application/`: database composition root (`defineDatabase`, `defineAppDatabase`), transaction & RLS coordinator (`DbTransactionScope`, 3-principal `SET LOCAL ROLE` + `set_config`, physical connection retirement on abort/timeout/uncertain state, hooks, sanitized telemetry), and `SystemDbCapability` audited executor — importing `domain/`, `ports/`, `@netscript/database`, and `@netscript/database-drizzle` only.
- `src/adapters/`: Drizzle pure-TS wire driver (`drizzle-orm/postgres`), guarded `Connection` proxy (enforcing `DbTransactionScope.assertActive`, `tx.signal` cancellation, hooks, telemetry, and sanitized error mapping on every `query`/`bulkInsert`/`bulkUpdate`/`transaction`), `PostgresMigrationStore` (advisory lock `pg_advisory_lock`, non-mutating `inspect`, `pg_extension`/`pg_available_extensions` preflight, identifier-quoted `CREATE EXTENSION` under `migration_owner`, atomic DDL + `<namespace>.__ns_migrations` commit, `db.tx.unknown_commit_outcome` on connection loss), and durable PG audit table sink (`pool.outsideTransaction`).
- Zero `drizzle-kit` anywhere in `@netscript/database-drizzle-postgres`.
- Zero `effect` or `@effect/*` outside `src/effect/`.
- Root `pipeline()` and `parallel()` refuse execution inside an active transaction (`db.tx.context_mismatch`) and on RLS-enabled spaces (`db.capability.unsupported`).
- Standalone queries on RLS-enabled spaces automatically wrap in `BEGIN` -> `SET LOCAL ROLE netscript_app_tenant` + `SELECT set_config('netscript.tenant_id', $1, true)` -> work -> `COMMIT`/`ROLLBACK` on one checked-out connection; missing `DbExecutionContext.tenantId` fails closed with `DbError('db.rls.denied')` before touching the pool.

## Core Technical Contracts

1. **Three-Principal Fail-Closed RLS & Views (`./rls`):**
   - `migration_owner` owns schemas, roles, extensions, and DDL; `tenant_runtime` is strictly `NOSUPERUSER NOBYPASSRLS` with explicit membership in `NOLOGIN` role `netscript_app_tenant`; `replication_reader` has `REPLICATION` only.
   - `tenantIsolation(t)` emits `pgPolicy` for `netscript_app_tenant` (`using` & `withCheck`) and marks the table for `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`.
   - `verifyRlsPrincipals(client, options)` inspects live `pg_roles`, `pg_auth_members`, `pg_class` (`relrowsecurity`, `relforcerowsecurity`, `reloptions`), `pg_policy`, and `has_table_privilege` to prove:
     - `tenant_runtime` cannot bypass RLS and holds `netscript_app_tenant` membership;
     - every RLS table enforces `FORCE ROW LEVEL SECURITY` with an active policy;
     - every regular `pgView` sets `security_invoker=true` (failing closed with `db.rls.denied` on `security_definer`);
     - every `cross-tenant` materialized view denies `SELECT` to `tenant_runtime` and `netscript_app_tenant`.
2. **Extensions & Custom `SQLWrapper` Helpers (`./extensions`):**
   - `pgVectorExtension()` bundles `vector`, `halfvec`, `sparsevec`, `bit`, Drizzle distance helpers (`l2Distance`, `l1Distance`, `innerProduct`, `cosineDistance`, `hammingDistance`, `jaccardDistance`), custom `cosineSimilarity` / `l2Similarity` accepting `number[] | string[] | SQLWrapper | string`, Zod DTO codecs, and `kitFilter`.
   - `postgisExtension()` bundles `geometry`, spatial helpers (`stSrid`, `stX`, `stY`, `stIntersects`, `stDWithin`, `stMakeEnvelope`), Zod GeoJSON/XY schemas, and `kitFilter`.
   - `citextExtension()` bundles `citext` `customType` column builder, case-insensitive helpers, Zod string schema, and `kitFilter`.
3. **Transaction Fencing, Cancellation & Physical Retirement:**
   - Every transaction acquires a physical `Connection` via `pool.acquire()`, enters W1 `DbTransactionScope.run(conn, spaceIds, ...)`, opens `BEGIN` (or `SAVEPOINT` for nested same-target compatible-tenant transactions), applies `SET LOCAL ROLE` + `set_config` when any selected space enables RLS, and binds `unwrapDrizzle(db, space, tx)` to a guarded `Connection` proxy.
   - Any query after callback return/reject, after `AbortSignal` fires, on a wrong space/target, or after tenant change throws `DbError('db.tx.context_mismatch')` before writing to the socket.
   - If the transaction is aborted, times out, fails rollback, or loses the connection (`isConnectionLost` / `conn.inTransaction`), the adapter calls `await conn.end().catch(() => {})` before `pool.release(conn)` so the backend connection is physically destroyed and never returned to the pool.
   - Uncertain commit outcome after `COMMIT` is sent maps to `DbError('db.tx.unknown_commit_outcome')` without automatic retry.
   - `DbHooks` synchronous `query` interceptors and async `connection`/`transaction`/`migration` observers plus W2 `instrument()` sanitized telemetry attach per reserved connection and invoke `shutdown()` (`MeterPort.forceFlush()`) on `close()`.
4. **`SystemDbCapability` with Durable Audit:**
   - Never exposed on regular tenant handles; constructed explicitly at composition root via `createSystemDbCapability({ pool, allowedOperations, auditSink })`.
   - Refuses unregistered operation IDs or blank actor IDs with `DbError('db.policy.denied')`.
   - Writes an immutable audit entry (`operation`, `actor`, `target`, `startedAt`, `outcome`, `reason`) to the durable `SystemDbAuditSink` BEFORE/OUTSIDE the callback transaction (via `pool.outsideTransaction` for the built-in PG audit sink) so audit records survive callback rollbacks; if the durable audit sink fails, execution fails closed without running privileged work.
5. **Optional Effect 4 Subpath (`./effect`):**
   - Uses `effect@4.2.0`, `@effect/sql-pg@4.2.0`, and `drizzle-orm/effect-postgres`.
   - Reads `DbExecutionContext` strictly from `DbExecutionContextService` (Effect context, never ambient ALS).
   - Registers an Effect-active probe and checks W1's `@netscript/database.transaction` probe so mixed Promise/Effect ambient transactions fail closed with `DbError('db.tx.context_mismatch')` in both directions.
   - Enforces escaped-fiber refusal (invalidating a transaction scope token in `Effect.ensuring`) so forked child fibers cannot use a closed transaction handle.
   - Clean `Fiber.interrupt` rollback, `poolStats.used === 0`, zero leaked tenant GUC, and sanitized `DbError` error channel.
6. **Testing Kit (`./testing`):**
   - `createTestDatabase({ adminUrl, template?, prefix? })`: creates an isolated DB (`CREATE DATABASE ... TEMPLATE ...`), exposes `url`, `databaseName`, `drop()`, and `[Symbol.asyncDispose]()`.
   - `withRollback(db, spaces, fn)`: runs `fn` inside a real transaction and rolls back unconditionally via private sentinel while returning `fn`'s value.
   - `provisionTestPrincipals(adminUrl, options)`: creates isolated 3-principal test roles with random per-run passwords and cleans them up on dispose.

## Ordered Slices & Verification Gates

1. **Slice 1 — Package scaffold, catalog/locks, domain, ports, core adapter, RLS, extensions, migration store, SystemDbCapability:**
   - Create `packages/database-drizzle-postgres/` (`deno.json`, `mod.ts`, `src/{domain,ports,application,adapters,extensions,rls}/`, `README.md`, `docs/architecture.md`).
   - Add `@effect/sql-pg@4.2.0` and `effect@4.2.0` to root `deno.json` catalog and mirror in the 3 standalone consumer fixtures; refresh affected locks cleanly (`deno.lock`, `fresh-ui/deno.lock`, `desktop-native/deno.lock`, `expo-streams/deno.lock`).
   - Update Doctrine 06 & 10 verdict tables (50 -> 51) and census tests.
2. **Slice 2 — Optional `/effect` subpath & `/testing` kit:**
   - Implement `src/effect/{mod,runtime}.ts` and `src/testing/{mod,database,principals}.ts`.
3. **Slice 3 — Comprehensive Unit, Live PG 18.7, Live Effect 4.2.0 & `deno compile` Proof Suites:**
   - `tests/{manifest,graph,declarations,postgres_unit,postgres_live,effect_live}_test.ts` + `tests/verify-compiled.ts`.
   - Run full live PG 18.7 tests against `sha256:4d36ff5a8711c72d2af118a03f813dbf1842e03bcb9993b3bf96fef97f520fe5` on `netscript-dind` (with zero skipped mandatory cases!) covering: PG 18 version check, 3-principal RLS, `FORCE ROW LEVEL SECURITY`, `security_invoker` `pgView`, `cross-tenant` MV denial, pool-of-1 two-tenant cancellation + physical connection retirement, `pgvector` + `PostGIS` + `citext` + custom `SQLWrapper` operators, live `PostgresMigrationStore` (advisory lock, extensions, tamper/stale refusal, dollar-quoted sagas migration, `unknown_commit_outcome`), `SystemDbCapability` durable audit surviving rollback, sanitized OTel/hooks, Effect 4.2.0 parity + `Fiber.interrupt` + escaped fiber + mixed-tx refusal, `createTestDatabase` + `withRollback`, standalone RLS auto-transaction overhead measurement, and `verify-compiled.ts` compiled binary execution on PG 18.7.
4. **Slice 4 — Docs, Explorer, Generated Carriers, Quality/Publish/Runtime Gates & Independent IMPL-EVAL:**
   - Add `docs/site/reference/database-drizzle-postgres/index.md` + backlinks + `check-exports-drift.ts` (`mode: 'complete'`) + `apps/docs/content/explorer-graph.ts` + `tools/fresh-ui-browser/docs-tests/explorer.spec.ts`.
   - Run all generators (`gen:assets-barrel`, `gen:agent-docs-prose`, `gen:mcp-export-corpus`, `gen:publish-assets`, `aspire-surface-manifest.ts`).
   - Verify: `deno task --cwd packages/database-drizzle-postgres check`, `deno test --allow-all --unstable-kv packages/database-drizzle-postgres/tests/`, `verify-compiled.ts`, `deno task doc:lint --root packages/database-drizzle-postgres`, `deno task publish:dry-run --member packages/database-drizzle-postgres`, `deno task publish:dry-run`, `deno task quality:gate`, `deno task docs:copy`, `deno task docs:links`, `deno task docs:exports-drift`, `deno task docs:tagline:check`, `deno task deps:check`, `deno task check:agent-docs-prose`, `deno task check:assets-barrel`, `deno task check:mcp-export-corpus`, `deno task check:publish-assets`, `deno task check:aspire-version-parity`, and `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`.
   - Independent opposite-family IMPL-EVAL PASS before marking PR ready and merging into `next`.

## Risk Register

| Risk | Mitigation |
| --- | --- |
| `DrizzleQueryError` leaks raw SQL or `PgError.detail` | Set `paramsInErrors: false`, intercept at guarded connection + transaction/query boundaries to unwrap and map every error to sanitized `DbError` |
| Cancelled or timed-out pooled connection retains `SET LOCAL ROLE` / tenant GUC or open tx | Call `await conn.end().catch(() => {})` before `pool.release(conn)` on any abort, timeout, or failed/uncertain rollback; prove on `max: 1` pool across two alternating tenants |
| `effect` or `drizzle-kit` leaks into default runtime graph | Confine `effect`/`@effect/sql-pg`/`drizzle-orm/effect-postgres` strictly to `src/effect/`; prove with `deno info --json --frozen` in `tests/graph_test.ts` |
| `isolatedDeclarations: true` or `deno doc --lint` fails on Drizzle/Effect inferred types | Use explicit named interfaces and return types at every public boundary; prove with `declarations_test.ts` and `deno task doc:lint` |
| Compiled binary fails under strict Deno permissions | Document and exercise minimal env/net allowances in `verify-compiled.ts` against live PG 18.7 |
| Sibling lanes move `next` during W3 | Sync via `take-next.sh`, coordinate via `lanes.md`, preserve all sibling catalog pins and locks |
