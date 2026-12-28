---
layout: layouts/base.vto
title: MSSQL and database engines
description: SQL Server, MySQL, SQLite, Turso modes, capability gates, and Aspire provisioning for Drizzle ORM v1.
templateEngine: [vento, md]
order: 3
---

# MSSQL and database engines

NetScript ships five separate Drizzle ORM v1 dialect packages so each service loads only the driver
and capabilities its target engine requires.

Every dialect package exports `defineDatabase`, `defineAppDatabase`, `defineDbSpace`, `fromAspire`,
`unwrapDrizzle`, dialect capability metadata, a `./migrations` subpath, and a `./testing` subpath.
PostgreSQL is covered in [Database & Drizzle](/data-persistence/database/). This guide covers SQL
Server (MSSQL), MySQL, SQLite, Turso, and gated engine refusals.

## Engine capability matrix and defaults

| Engine | Package | Driver | Space isolation | Migration lock | Aspire helper | Default limits |
| --- | --- | --- | --- | --- | --- | --- |
| PostgreSQL | `@netscript/database-drizzle-postgres` | `postgres` (pure TS) | `pgSchema` | Advisory lock | `addPostgres` | Primary dialect; three-principal RLS and `DbCdcPort` supported |
| SQL Server (MSSQL) | `@netscript/database-drizzle-mssql` | `drizzle-orm/node-mssql` | `mssqlSchema` | `sp_getapplock` | `addSqlServer` | `RQBv2` (`db.query.*`) gated until Drizzle GA; Query Builder and joins supported |
| MySQL | `@netscript/database-drizzle-mysql` | `mysql2` | Table prefix | `GET_LOCK` | `addMySql` | No native RLS or logical WAL CDC |
| SQLite | `@netscript/database-drizzle-sqlite` | `node:sqlite` (zero FFI) | Table prefix | Serialized queue | File-backed (`Local`) | Single-writer file; serialized async transactions |
| Turso | `@netscript/database-drizzle-turso` | `@tursodatabase/*` | Table prefix | Lease / remote authority | `Local`, `Sync`, `External` | Local/Sync need `--allow-ffi`; External is zero-FFI |

All four first-party plugin spaces (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`) ship
compiled dialect modules for PostgreSQL, MySQL, SQL Server, and SQLite/Turso.

## SQL Server (MSSQL)

`@netscript/database-drizzle-mssql` targets SQL Server through `drizzle-orm/node-mssql`. Spaces
map to distinct SQL schemas through `mssqlSchema` from `drizzle-orm/mssql-core`, and migrations
acquire a database-scoped `sp_getapplock` before applying statements.

```ts
import { int, mssqlSchema, nvarchar } from 'drizzle-orm/mssql-core';
import {
  defineAppDatabase,
  defineDbSpace,
  fromAspire,
  mssql,
} from '@netscript/database-drizzle-mssql';

const billingSchema = mssqlSchema('billing');

export const invoices = billingSchema.table('invoices', {
  id: int('id').identity().primaryKey(),
  accountCode: nvarchar('account_code', { length: 64 }).notNull(),
  amountCents: int('amount_cents').notNull(),
});

const billingSpace = defineDbSpace('billing', {
  schema: { invoices },
});

const billingDef = defineAppDatabase({
  target: mssql({ connection: fromAspire('billing') }),
  space: billingSpace,
});

// Connect once at module or service startup; call billingDb.close() on shutdown.
export const billingDb = await billingDef.connect();

export function listInvoices(): Promise<readonly { id: number; accountCode: string }[]> {
  return billingDb.spaces.billing.execute((db) =>
    db
      .select({ id: invoices.id, accountCode: invoices.accountCode })
      .from(invoices)
  );
}
```

- **Connection strings:** `mssql({ connection })` accepts URI strings, ADO.NET semicolon
  key-value strings from Aspire (`Server=...;Database=...;User Id=...;Password=...`), or
  `fromAspire('<target>')` (parsed by `normalizeMssqlConnectionString` in `@netscript/database`;
  use `buildMssqlConnectionString` to assemble a string from parts).
- **Views and plugins:** Define views with `mssqlView` from `drizzle-orm/mssql-core` wrapped in
  `defineView` from `@netscript/database-drizzle`. First-party `ns_auth` uses a dedicated SQL Server
  Better Auth Drizzle adapter; `ns_sagas`, `ns_workers`, and `ns_triggers` use `nvarchar(max)` with
  `CHECK (ISJSON(...) = 1)` for structured tag and JSON columns.
- **Limits:** Relational Query Builder (`db.query.*`) remains gated on SQL Server until upstream
  Drizzle GA enables `RQBv2` on `node-mssql`. Calling an unsupported relational path fails closed
  with `DbError('db.capability.unsupported')`. Use Drizzle Query Builder (`db.select()`, explicit
  joins, inserts, updates, deletes) for all SQL Server workloads.

## MySQL

`@netscript/database-drizzle-mysql` connects over `mysql2`, isolates spaces with deterministic table
prefixes, and coordinates concurrent migrations with `GET_LOCK`. Aspire provisions local containers
with `addMySql` (`netscript init my-app --db mysql` or `netscript db add mysql`).

- **JSON and tag indexes:** `ns_workers` and `ns_triggers` store tag collections as validated JSON
  backed by MySQL multi-valued indexes.
- **Limits:** MySQL does not support PostgreSQL-style `FORCE ROW LEVEL SECURITY` or logical WAL
  `DbCdcPort`; declaring either capability fails closed at startup with
  `DbError('db.capability.unsupported')`.

## SQLite (`node:sqlite`)

`@netscript/database-drizzle-sqlite` uses Deno's built-in `node:sqlite` module with zero FFI and no
native npm binaries. It requires no Docker container and no Aspire container resource.

- **Guarantees and defaults:** Async transaction callbacks execute through a per-connection
  serialized queue so overlapping `transaction(...)` calls never interleave statements on the same
  SQLite handle. WAL journaling is enabled on file-backed targets.
- **Limits:** Local SQLite files suit single-writer services, starters, local development, and
  offline desktop apps. Multiple concurrent Aspire writer processes sharing one SQLite file
  trigger a `netscript db doctor` warning recommending a single writer, remote Turso, or PostgreSQL.

## Turso (`Local`, `Sync`, and `External`)

`@netscript/database-drizzle-turso` supports three explicit modes configured through
`turso({ mode, connection })`:

| Mode | Runtime requirements | Migrations (`db migrate`) | Typical use |
| --- | --- | --- | --- |
| `Local` | Native binding (`--allow-ffi`), `multiprocess_wal` | Local file | Single-writer local or desktop workspace |
| `Sync` | Native binding (`--allow-ffi`) + `NETSCRIPT_DB_SYNC_URL` | Always executed against remote primary; fails closed offline | Local-first embedded replica syncing to a remote Turso primary |
| `External` | Zero FFI (`@tursodatabase/serverless`) | Remote HTTP/libSQL primary | Edge or multi-replica server workloads |

Manage sync state with `netscript db sync pull`, `netscript db sync push`, and
`netscript db sync status`. In `Sync` mode, local reads continue when the remote primary is
unreachable, while DDL (`netscript db migrate`) fails closed with
`DbError('db.connection.unavailable')` until the remote primary can authorize schema changes.

## Failure behavior, limits, and gated drivers

- **Typed error mapping:** Each dialect package exports `mapMysqlError`, `mapMssqlError`,
  `mapSqliteError`, or `mapTursoError` to normalize driver codes into closed `DbError` values
  (`db.connection.unavailable`, `db.connection.timeout`, `db.constraint.unique`,
  `db.query.invalid_input`, `db.query.failed`, `db.tx.serialization_failure`,
  `db.capability.unsupported`). Data errors return HTTP 400 (`db.query.invalid_input`) and schema
  or unclassified failures return HTTP 500 (`db.query.failed`), both with `retryable: false`.
- **Refused drivers:** `@tursodatabase/database-wasm` fails closed at Turso adapter
  initialization. `pglite` is not an adapter target and fails closed in `@netscript/auth-better-auth` with
  `DbError('db.capability.unsupported')`. Do not wire either into production targets.
- **Operation:** Monitor every engine identically through `DbHealthPort.checkHealth`,
  `DbTelemetryPort.snapshotMetrics`, `netscript db check --db <target> --live`,
  `netscript db doctor --db <target>`, and MCP `analyze_db_bottlenecks`.
- **Cost:** Each secondary container engine (`mysql` or `mssql`) adds one Docker container in local
  Aspire development and an independent connection pool and migration ledger in production.
- **Alternative:** If a workload needs row-level tenant isolation enforced by the database engine or
  logical WAL CDC, place that space on [PostgreSQL](/data-persistence/database/). If an external
  engine is not among these five dialects, wire the upstream Drizzle driver directly as shown in
  [Use a second database](/data-persistence/how-to/use-a-second-database/#unsupported-by-netscript-supported-by-drizzle-custom-external-driver-example).
