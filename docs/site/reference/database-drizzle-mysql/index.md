---
layout: layouts/base.vto
title: '@netscript/database-drizzle-mysql'
---

# `@netscript/database-drizzle-mysql`

Connect NetScript spaces to MySQL 8.0 and 8.4 over `mysql2`. Enforce `<space>__` physical table
prefixes, preserve Aspire `sslMode` settings, run `GET_LOCK`-serialized migrations with explicit
pending-step recovery markers, and isolate real-engine test databases. See
[database ports](../database/index.md) for the kernel contracts and
[Drizzle core](../database-drizzle/index.md) for space definitions, DTO schemas, hooks and
telemetry.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/database-drizzle-mysql` | `./mod.ts` | [Targets, databases, transactions and error mapping](#targets-and-transactions). |
| `@netscript/database-drizzle-mysql/migrations` | `./src/migrations/mod.ts` | [`GET_LOCK` migration store and port with pending-step recovery](#migrations). |
| `@netscript/database-drizzle-mysql/testing` | `./src/testing/mod.ts` | [Disposable isolated MySQL test databases](#testing-kit). |

## Targets and transactions

Declare targets with `mysql` and bind spaces with `defineDatabase` or `defineAppDatabase`. Use
`fromAspire` to read `ConnectionStrings__<target>` lazily and normalize URI or Aspire ADO.NET
strings without echoing credentials on failure.

```ts
import {
  defineAppDatabase,
  defineDbSpace,
  fromAspire,
  mysql,
} from '@netscript/database-drizzle-mysql';

const orders = defineDbSpace('orders', { schema: {} });
const database = defineAppDatabase({
  target: mysql({ connection: fromAspire('main'), max: 10 }),
  space: orders,
});
```

Each transaction checks out one pooled `mysql2` connection, opens `BEGIN` (or a `SAVEPOINT` when
nested), and checks `DbTransactionHandle` liveness before every query. On signal abort, timeout,
lost socket or uncertain commit, the adapter destroys the physical connection before releasing the
pool slot. PostgreSQL-only features (`rls`, `adoptPublic`, `extensions`, `cdc`, `pipeline`, and
`parallel`) fail closed with `db.capability.unsupported`.

| Symbol | Purpose |
| --- | --- |
| `mysql`, `MysqlTargetOptions`, `MysqlTargetConfig` | Configure a MySQL 8.0 or 8.4 target with connection source, pool limit, hooks and telemetry. |
| `fromAspire` | Read `ConnectionStrings__<target>` lazily and normalize URI or ADO.NET strings without leaking secrets. |
| `defineDbSpace` | Declare a validated space defaulting to `dialect: 'mysql'` with `<space>__` table prefix enforcement. |
| `defineDatabase`, `MysqlDatabaseDefinition`, `MysqlDatabaseHandle` | Bind explicit targets and spaces at the composition root and open pooled connections on `connect()`. |
| `defineAppDatabase`, `MysqlAppDatabaseConfig` | Single-space composition helper wrapping `defineDatabase` on a target defaulting to `main`. |
| `MysqlSpaceHandle` | Per-space execution handle (`execute`) exposed on `db.spaces`. |
| `unwrapDrizzle` | Unwrap a lifetime-fenced Drizzle `MySql2Database` for one authorized space inside an active transaction. |
| `mysqlCapabilities` | Static verified `DbCapabilities` record for the MySQL 8.0 and 8.4 adapter (`skipLocked: true`, `schemas: false`). |
| `mapMysqlError` | Map `mysql2` and Drizzle errors, SQLSTATE/errno codes (constraints, data errors, outages, timeouts, deadlocks and schema faults) and lost commits into sanitized `DbError` instances. |

## Migrations

MySQL DDL statements commit implicitly, so a multi-statement migration step cannot roll back on
mid-step failure. `createMysqlMigrationStore` acquires a deterministic session `GET_LOCK`, records
`status = 'pending'` in `<space>__ns_migrations` before running statements, and updates the row to
`'applied'` after every statement succeeds. On mid-step failure, the `'pending'` row remains,
`commit` throws `db.tx.unknown_commit_outcome`, and subsequent `inspect`, `plan`, and `apply` calls
fail closed until operator recovery.

| Symbol | Purpose |
| --- | --- |
| `createMysqlMigrationStore`, `MysqlMigrationStoreOptions` | Build a live MySQL `MigrationStore` with `GET_LOCK` locking and pending/applied recovery journals. |
| `createMysqlMigrationPort`, `MysqlMigrationPortOptions` | Combine `@netscript/database-drizzle/migrations` planning with `createMysqlMigrationStore`. |

## Testing kit

Use `@netscript/database-drizzle-mysql/testing` against a live MySQL 8.0 or 8.4 server. Each helper
creates a disposable database, runs every registered space migration through
`createMysqlMigrationPort`, and drops the database on `cleanup()` or `await using` disposal.

| Symbol | Purpose |
| --- | --- |
| `createTestMysqlDatabase`, `TestMysqlDatabaseOptions`, `TestMysqlDatabase` | Create an isolated real MySQL test database with automatic `DROP DATABASE` teardown. |
