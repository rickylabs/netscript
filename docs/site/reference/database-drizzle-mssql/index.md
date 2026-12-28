---
layout: layouts/base.vto
title: '@netscript/database-drizzle-mssql'
---

# `@netscript/database-drizzle-mssql`

Connect NetScript spaces to SQL Server 2022 and later over pure-TCP/TLS `node-mssql` with zero FFI
or native ODBC dependencies. Map spaces 1:1 to SQL Server schemas (`mssqlSchema`), serialize atomic
DDL migrations with session-owned `sp_getapplock`, and isolate real-engine test databases. See
[database ports](../database/index.md) for the kernel contracts and
[Drizzle core](../database-drizzle/index.md) for space definitions, DTO schemas, hooks and
telemetry.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/database-drizzle-mssql` | `./mod.ts` | [Targets, databases, transactions and error mapping](#targets-and-transactions). |
| `@netscript/database-drizzle-mssql/migrations` | `./src/migrations/mod.ts` | [Transactional `sp_getapplock` migration store and port](#migrations). |
| `@netscript/database-drizzle-mssql/testing` | `./src/testing/mod.ts` | [Disposable isolated SQL Server test databases](#testing-kit). |

## Targets and transactions

Declare targets with `mssql` and bind spaces with `defineDatabase` or `defineAppDatabase`. Use
`fromAspire` to read `ConnectionStrings__<target>` lazily and normalize ADO.NET or URI settings
without echoing credentials on failure.

```ts
import {
  defineAppDatabase,
  defineDbSpace,
  fromAspire,
  mssql,
} from '@netscript/database-drizzle-mssql';

const orders = defineDbSpace('orders', { schema: {} });
const database = defineAppDatabase({
  target: mssql({ connection: fromAspire('main'), max: 10 }),
  space: orders,
});
```

Each transaction pins one `node-mssql` connection, opens `BEGIN TRANSACTION` (or `SAVE TRANSACTION`
when nested), and checks `DbTransactionHandle` liveness before every query. On signal abort,
timeout, lost socket or uncertain commit, the adapter retires the physical connection. Drizzle's
Query Builder and joins are supported; relational `db.query` access and PostgreSQL-only features
(`rls`, `extensions`, `cdc`, `pipeline`, and `parallel`) fail closed with
`db.capability.unsupported`.

| Symbol | Purpose |
| --- | --- |
| `mssql`, `MssqlTargetOptions`, `MssqlTargetConfig` | Configure a SQL Server 2022+ target with ADO.NET or URI connection source, pool limit, hooks and telemetry. |
| `fromAspire` | Read `ConnectionStrings__<target>` lazily and normalize ADO.NET or URI settings without leaking secrets. |
| `defineDbSpace` | Declare a validated space defaulting to `dialect: 'mssql'` mapped 1:1 to a SQL Server schema. |
| `defineDatabase`, `MssqlDatabaseDefinition`, `MssqlDatabaseHandle` | Bind explicit targets and spaces at the composition root and open pooled connections on `connect()`. |
| `defineAppDatabase`, `MssqlAppDatabaseConfig` | Single-space composition helper wrapping `defineDatabase` on a target defaulting to `main`. |
| `MssqlSpaceHandle` | Per-space execution handle (`execute`) exposed on `db.spaces`. |
| `unwrapDrizzle` | Unwrap a lifetime-fenced Drizzle `NodeMsSqlDatabase` for one authorized space inside an active transaction. |
| `mssqlCapabilities` | Static verified `DbCapabilities` record for the SQL Server adapter (`schemas: true`, `skipLocked: true`). |
| `mapMssqlError` | Map `mssql`/`tedious` error numbers and codes (constraints, data errors, outages, Azure SQL transients, timeouts, deadlocks and schema faults) and lost commits into sanitized `DbError` instances. |

## Migrations

Use `createMssqlMigrationStore` or `createMssqlMigrationPort` with owner credentials. `withLock`
acquires a session-owned `sp_getapplock` on a pinned connection and retires that connection on
abort or fault. Each step splits `GO` batches and commits DDL together with the
`[<space>].[__ns_migrations]` journal row inside a single SQL Server transaction.

| Symbol | Purpose |
| --- | --- |
| `createMssqlMigrationStore`, `MssqlMigrationStoreOptions` | Build a live SQL Server `MigrationStore` with `sp_getapplock` locking and atomic DDL commits. |
| `createMssqlMigrationPort`, `MssqlMigrationPortOptions` | Combine `@netscript/database-drizzle/migrations` planning with `createMssqlMigrationStore`. |

## Testing kit

Use `@netscript/database-drizzle-mssql/testing` against a live SQL Server 2022+ instance. Each
helper creates a disposable database, runs every registered space migration through
`createMssqlMigrationPort`, and drops the database (`SET SINGLE_USER WITH ROLLBACK IMMEDIATE`) on
`cleanup()` or `await using` disposal.

| Symbol | Purpose |
| --- | --- |
| `createTestMssqlDatabase`, `TestMssqlDatabaseOptions`, `TestMssqlDatabase` | Create an isolated real SQL Server test database with automatic `DROP DATABASE` teardown. |
