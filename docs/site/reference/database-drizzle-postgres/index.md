---
layout: layouts/base.vto
title: '@netscript/database-drizzle-postgres'
---

# `@netscript/database-drizzle-postgres`

Connect NetScript spaces to PostgreSQL 18 over a pure TypeScript wire transport.
Bind targets and spaces explicitly, enforce three-principal row-level security,
run advisory-locked migrations, and isolate optional Effect bindings in a dedicated subpath.
See [database ports](../database/index.md) for the kernel contracts and
[Drizzle core](../database-drizzle/index.md) for space definitions, DTO schemas, hooks and telemetry.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/database-drizzle-postgres` | `./mod.ts` | [Targets, databases, transactions and audited system access](#targets-and-transactions). |
| `@netscript/database-drizzle-postgres/migrations` | `./src/migrations/mod.ts` | [Advisory-locked PostgreSQL migration store and port](#migrations). |
| `@netscript/database-drizzle-postgres/extensions` | `./src/extensions/mod.ts` | [Vector, PostGIS and citext extension helpers](#extensions). |
| `@netscript/database-drizzle-postgres/rls` | `./src/rls/mod.ts` | [Three-principal row-level security and catalog checks](#row-level-security). |
| `@netscript/database-drizzle-postgres/effect` | `./src/effect/mod.ts` | [Optional Effect 4 runtime layer and fiber-scoped RLS](#effect-runtime). |
| `@netscript/database-drizzle-postgres/realtime` | `./src/realtime/mod.ts` | [Embedded realtime collections, logical WAL `DbCdcPort` and materialized-view refresh](#realtime-cdc-and-materialized-views). |
| `@netscript/database-drizzle-postgres/testing` | `./src/testing/mod.ts` | [Template databases, rollbacks and test principals](#testing-kit). |

## Targets and transactions

Declare targets with `postgres` and bind spaces with `defineDatabase` or `defineAppDatabase`.
Use `fromAspire` to read `ConnectionStrings__<target>` lazily and normalize ADO.NET key/value
syntax without echoing credentials on failure.

```ts
import {
  defineAppDatabase,
  defineDbSpace,
  fromAspire,
  postgres,
} from '@netscript/database-drizzle-postgres';

const orders = defineDbSpace('orders', { schema: {}, rls: { enabled: true } });
const database = defineAppDatabase({
  target: postgres({ connection: fromAspire('main'), max: 10 }),
  space: orders,
});
```

Each transaction checks out one physical connection, opens `BEGIN` (or a `SAVEPOINT` when nested),
and checks `DbTransactionHandle` liveness before every query. On an RLS space, the adapter requires
a non-empty `tenantId` in `DbExecutionContext` before checking out a connection, then runs
`SET LOCAL ROLE netscript_app_tenant` and `SELECT pg_catalog.set_config('netscript.tenant_id', $1, true)`.
On signal abort, timeout, lost socket or uncertain commit, the adapter closes the physical backend
before releasing the slot back to the pool.

`pipeline()` and `parallel()` refuse calls inside an active transaction with `db.tx.context_mismatch`
and on RLS spaces with `db.capability.unsupported`.

| Symbol | Purpose |
| --- | --- |
| `postgres`, `PostgresTargetOptions`, `PostgresTargetConfig` | Configure a PostgreSQL 18 target with connection source, pool limits, hooks, telemetry, `mapError`, and tenant role. |
| `fromAspire` | Read `ConnectionStrings__<target>` lazily and normalize URI or ADO.NET strings without leaking secrets. |
| `defineDbSpace` | Re-exported helper that declares a validated space with schema, dependencies, views, extensions and migrations. |
| `defineDatabase`, `PostgresDatabaseDefinition`, `PostgresDatabaseHandle` | Bind explicit targets and spaces at the composition root and open pooled connections on `connect()`. |
| `defineAppDatabase`, `PostgresAppDatabaseConfig` | Single-space composition helper wrapping `defineDatabase` on a target defaulting to `main`. |
| `PostgresSpaceHandle` | Per-space execution handle (`execute`, `pipeline`, `parallel`) exposed on `db.spaces`. |
| `unwrapDrizzle` | Unwrap a lifetime-fenced Drizzle `PostgresDatabase` for one authorized space inside an active transaction. |
| `postgresCapabilities` | Static verified `DbCapabilities` record for the PostgreSQL 18 pure TypeScript transport. |
| `mapPostgresError` | Map driver errors, SQLSTATE codes (constraints, data errors, outages, timeouts, schema faults and raised SQL exceptions) and lost commits into sanitized `DbError` instances carrying optional validated `sqlState` and `constraint` without raw SQL or details. |
| `createSystemDbCapability`, `SystemDbCapability`, `SystemDbRunOptions` | Run allowlisted cross-tenant operations with mandatory non-empty actor and fail-closed durable auditing. |
| `createPostgresAuditSink`, `SystemDbAuditSink`, `SystemDbAuditEntry` | Commit durable audit records out-of-band via `outsideTransaction` so entries survive callback rollbacks. |

### Error boundaries

Application errors thrown inside `transaction()`, `withSpaces()`, `space.execute()`, `pipeline()`,
`parallel()`, or nested savepoints pass through unchanged (preserving both `instanceof` and object
identity) after rollback. If `ROLLBACK` itself fails, the adapter retires the physical connection
and still rethrows the caller's error. Driver-originated errors, including driver errors caught and
rethrown by the callback, stay mapped through the driver boundary.

`DbError` attaches optional server-side `sqlState` (five characters matching `[0-9A-Z]`) and
`constraint` (a bounded schema identifier) when PostgreSQL reports them. Table names, column names,
`detail`, `hint`, and raw error messages stay out, and wire transports omit `sqlState` and
`constraint` from client responses.

A failure at `COMMIT` produces one of three distinct outcomes:

- **Server refused (`SQLSTATE` received):** nothing committed. The adapter maps the SQLSTATE
  normally with its `sqlState` and `constraint` (for example a deferred `P0001` or `23000`
  constraint trigger), not `db.tx.unknown_commit_outcome`.
- **Outcome unknown (socket lost or deadline hit after `COMMIT` was sent):** the adapter retires
  the connection and throws `db.tx.unknown_commit_outcome` (HTTP 500, `retryable: false`).
- **Failed before `COMMIT` was sent (connection already closed or signal already aborted):**
  `COMMIT` is not sent; the adapter retires the connection and throws `db.connection.unavailable`
  (HTTP 503, `retryable: true`) or `db.connection.timeout` (HTTP 504, `retryable: true`).

To distinguish two driver errors that share an SQLSTATE (such as a `57014` statement timeout versus
`pg_cancel_backend`, or two `P0001` triggers), pass a synchronous `mapError?: DbDriverErrorMapper`
on `postgres({ ... })`. One shared boundary resolver invokes `mapError(raw, context)` across pool
acquisition, `BEGIN`, queries (`execute`, `prepare`, `pipeline`, `parallel`), and `COMMIT` before
raw driver details are discarded. `context` provides `phase`, `target`, `space`, `sqlState`,
`constraint`, and `defaultError`. Return an application `Error` to replace `defaultError`, or
`undefined` to keep it. If `mapError` throws, returns a non-`Error`, or returns a Promise, the
adapter falls back to `defaultError`. Raw driver errors never reach telemetry, logs, or wire
responses.

## Migrations

Use `createPostgresMigrationStore` or `createPostgresMigrationPort` with `migration_owner`
credentials. `withLock` acquires a deterministic PostgreSQL session advisory lock from SHA-256 of
the target name and terminates the backend if aborted or faulted so locks never linger on pooled
connections. While another runner holds the lock, `withLock` asks again at random intervals between
50 and 500 ms and throws `db.connection.timeout` when `lock_timeout` or `statement_timeout` of the
session ends. The connection must be direct or go through a pooler in session mode, because the lock
belongs to one session. `inspect` reads `pg_catalog` without creating schemas or tables. `commit`
runs DDL and writes `<space>.__ns_migrations` atomically, classifying a lost connection during
`COMMIT` as `db.tx.unknown_commit_outcome` without retrying.

A step with `concurrent` runs its index statement outside a transaction on the connection that holds
the lock. `commit` reads `pg_index` before and after the statement and writes the journal entry only
when the index is valid and ready. For an invalid index it throws a `DbError` whose `message` and
`nextAction` contain the `DROP INDEX CONCURRENTLY` command. When an index with the name already
exists, `commit` compares it with the statement. It resolves with `already-built` for the same
definition and throws a `DbError` with both definitions for another one.
[Build an index concurrently](/data-persistence/how-to/database-migration/#build-an-index-concurrently-on-postgresql)
shows the migration file.

| Symbol | Purpose |
| --- | --- |
| `createPostgresMigrationStore`, `PostgresMigrationStoreOptions` | Build a live PostgreSQL 18 `MigrationStore` with session advisory locking, extension checks and atomic commits. |
| `createPostgresMigrationPort` | Combine `@netscript/database-drizzle/migrations` planning with `createPostgresMigrationStore`. |

## Extensions

Extension descriptors set `generatesCreateExtension: false`. Operators approve installation
separately through the migration port.

| Symbol | Purpose |
| --- | --- |
| `pgVectorExtension`, `PgExtensionConfig` | Bundle `vector`, `halfvec`, `sparsevec`, `bit`, Drizzle's six distance operators, custom similarity helpers and Zod DTO validators. |
| `cosineSimilarity`, `l2Similarity` | Parameterized similarity helpers accepting arrays, literals or Drizzle `SQLWrapper` subqueries. |
| `postgisExtension`, `GeoPoint`, `GeoEnvelope` | Bundle Drizzle's `geometry` column builder, spatial operators, Zod point validator and Kit exclusions for PostGIS system relations. |
| `stSrid`, `stX`, `stY`, `stIntersects`, `stDWithin`, `stMakeEnvelope` | Parameterized PostGIS geometry expressions defaulting `ST_MakeEnvelope` to SRID 4326. |
| `citextExtension`, `citext` | Bundle the case-insensitive `citext` column builder, `eqIgnoreCase` helper and Zod text validator. |

## Row-level security

NetScript separates PostgreSQL traffic into three principals: `migration_owner`, `tenant_runtime`
(`NOSUPERUSER NOBYPASSRLS` with `SET` membership in `netscript_app_tenant`), and
`replication_reader` (`REPLICATION`, `BYPASSRLS`, and `SELECT` on published tables). Run
`verifyRlsPrincipals` at startup or after migrations to verify `pg_catalog` state fail-closed.

| Symbol | Purpose |
| --- | --- |
| `TENANT_ROLE_NAME`, `TENANT_SETTING_KEY` | Canonical NOLOGIN role (`netscript_app_tenant`) and transaction-local setting (`netscript.tenant_id`). |
| `tenantColumn`, `TenantColumnOptions` | Declare a non-null `tenant_id` column (`uuid` or `text`) defaulting to `current_setting('netscript.tenant_id', true)`. |
| `tenantIsolation`, `TenantIsolationOptions` | Emit a permissive Drizzle `pgPolicy` enforcing both `USING` and `WITH CHECK` for `netscript_app_tenant`. |
| `buildPrincipalProvisioningSql`, `PrincipalProvisioningOptions` | Generate idempotent, identifier-quoted DDL for distinct roles, schema grants, table grants and `FORCE ROW LEVEL SECURITY`. |
| `verifyRlsPrincipals`, `RlsVerificationOptions`, `RlsVerificationReport` | Audit runtime and tenant role flags, `SET` membership, `SET ROLE` and `ADMIN OPTION` escalation paths, `FORCE` RLS tables, `security_invoker=true` regular views and revoked cross-tenant materialized views. |

## Effect runtime

Import `@netscript/database-drizzle-postgres/effect` only in services that use Effect 4. Default
entrypoints never load `effect` or `@effect/sql-pg`. Tenant identity flows through
`DbExecutionContextService` in Effect fiber context rather than ambient `AsyncLocalStorage`.
Because the Effect driver owns a separate `@effect/sql-pg` pool, mixing native Promise and Effect
transactions fails closed with `db.tx.context_mismatch` in both directions.

| Symbol | Purpose |
| --- | --- |
| `makeNetScriptEffectDbLayer`, `EffectDbConfig` | Build a scoped Effect `Layer` providing `NetScriptEffectDb` with typed `DbError` mapping. |
| `NetScriptEffectDb`, `EffectDbClient`, `EffectDbTransaction` | Run queries, fenced transactions (`EffectDbTransaction.run`) and read `@effect/sql-pg` `poolStats()`. |
| `DbExecutionContextService`, `withEffectDbExecutionContext` | Bind verified tenant and actor identity per Effect fiber for fail-closed RLS enforcement. |
| `EffectDbQueryOptions`, `EffectDbSpaceSelection` | Per-operation RLS and space metadata options. |
| `EFFECT_TX_PROBE_NAME` | Global active-store probe name used to refuse mixed Promise and Effect ambient transactions. |
| `EffectProgram`, `EffectLayer`, `EffectService` | Typed Effect computation, layer and service key aliases preserving full inference under isolated declarations. |

## Realtime, CDC and materialized views

Import `@netscript/database-drizzle-postgres/realtime` to subscribe to PostgreSQL 18 logical WAL
streams (`wal_level = logical`) without loading `drizzle-pulse`, `@drizzle-team/minipg` or
`@netscript/kv` in default database or compiled-binary entrypoints.

`createEmbeddedRealtime` runs `drizzle-pulse/embedded` strictly in process (`pull: false`) with
zero HTTP polling routes, checks `SELECT` privilege and `row_security_active(c.oid)` on each
configured table during `start()`, bridges synchronous Standard Schema v1 argument validators,
enforces explicit column pruning and refuses composite primary-key tables fail-closed with
`db.capability.unsupported`.

For multi-tenant composite primary-key tables, declare a `CdcStreamProjection` with
`defineCdcStreamProjection` and run `createPostgresCdcPort` over `drizzle-orm/postgres/cdc`. The
port verifies `wal_level = logical`, publication ownership, tenant-carrying `REPLICA IDENTITY`,
`SELECT` privilege and `row_security_active(c.oid)` at preflight and checks `REPLICA IDENTITY` on
every mid-stream relation announce. Exported-snapshot `REPEATABLE READ` backfills execute
`SET LOCAL row_security = off`, fail closed with `db.rls.snapshot_filtered` when RLS applies, and
attempt to drop incomplete slots before failing or stopping. Live streaming assembles chunked
(`done: false`) transactions before delivery, emits paired delete-and-upsert changes on tenant moves
and advances PostgreSQL WAL acknowledgement strictly after `handlers.deliver(commit)` resolves.

For PostgreSQL materialized views, run `ensureMaterializedViewWatermarkTable` under
`migration_owner` credentials and coordinate updates with `createMaterializedViewRefresher`. The
refresher coalesces bursts inside one 100 ms debounce window, caps concurrent refreshes across
replicas through a dedicated `netscript:mv:*` PostgreSQL advisory lock, verifies unique indexes
and cross-tenant zero-grant rules and publishes the updated watermark strictly after
`REFRESH MATERIALIZED VIEW CONCURRENTLY` commits.

| Symbol | Purpose |
| --- | --- |
| `defineRealtimeQueries`, `RealtimeQueryConfig` | Validate single-PK embedded realtime queries, synchronous Standard Schema v1 args and column allowlists. |
| `createEmbeddedRealtime`, `EmbeddedRealtimeRuntime`, `RealtimeCollection`, `RealtimeEvent` | Run in-process PostgreSQL WAL collections and commit-ordered event listeners without HTTP polling routes. |
| `defineCdcStreamProjection`, `CdcStreamProjectionOptions`, `CdcStreamProjection`, `CdcProjectedChange` | Declare tenant-scoped, column-pruned CDC projections with deterministic `ns_<space>_<name>` slots and fail-closed routing keys. |
| `verifyCdcPrerequisites`, `PostgresCdcPreflightReport` | Audit `wal_level = logical`, slot/sender capacity, publication tables, `REPLICA IDENTITY` keys, snapshot `SELECT` and RLS state, and cluster identity fail-closed. |
| `createPostgresCdcPort`, `PostgresCdcPortOptions` | Implement `@netscript/database` `DbCdcPort` over `drizzle-orm/postgres/cdc` with `row_security = off` snapshot backfill, incomplete-slot cleanup, chunk assembly and ack-after-delivery. |
| `ensureMaterializedViewWatermarkTable`, `createMaterializedViewRefresher`, `MaterializedViewRefresher` | Provision `<space>.__ns_mv_watermarks` and run debounced, singleflight- and advisory-locked concurrent materialized-view refreshes. |
| `createCdcFanoutDeliverer`, `CdcDurableSink` | Compose durable downstream sinks so PostgreSQL WAL advances only when every sink reports `{ status: 'delivered' }`. |
| `makeRealtimeIdempotencyKey` | Derive deterministic reconnect-safe `(pk, lsn)` idempotency keys for downstream worker and trigger deduplication. |

## Testing kit

Use `@netscript/database-drizzle-postgres/testing` against a real PostgreSQL 18 server.

| Symbol | Purpose |
| --- | --- |
| `createTestDatabase`, `TestDatabaseOptions`, `TestDatabaseHandle` | Create a disposable PostgreSQL database (optionally cloning a `TEMPLATE`) and terminate/drop it on `drop()` or `await using`. |
| `withRollback` | Run a test inside a real transaction, return its resolved value and unconditionally roll back. |
| `withDbExecutionContext` | Re-exported helper binding verified tenant and actor identity for one test operation. |
| `provisionTestPrincipals`, `TestPrincipalsOptions`, `TestPrincipalsHandle` | Provision isolated per-run `tenant_runtime` and `replication_reader` login roles with random passwords and deterministic cleanup. |
