---
layout: layouts/base.vto
title: '@netscript/database-drizzle-sqlite'
---

# `@netscript/database-drizzle-sqlite`

Connect NetScript spaces to embedded SQLite through Deno's built-in `node:sqlite` driver with zero
`--allow-ffi` requirement. Enforce `<space>__` physical table prefixes, serialize async
transactions over `drizzle-orm/sqlite-proxy` with `BEGIN IMMEDIATE` and `SAVEPOINT` rollback, and
isolate temporary file test databases. See [database ports](../database/index.md) for the kernel
contracts and [Drizzle core](../database-drizzle/index.md) for space definitions, DTO schemas,
hooks and telemetry.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/database-drizzle-sqlite` | `./mod.ts` | [Targets, databases, serialized transactions and error mapping](#targets-and-transactions). |
| `@netscript/database-drizzle-sqlite/migrations` | `./src/migrations/mod.ts` | [Atomic `BEGIN IMMEDIATE` migration store and port](#migrations). |
| `@netscript/database-drizzle-sqlite/testing` | `./src/testing/mod.ts` | [Disposable temporary SQLite file test databases](#testing-kit). |

## Targets and transactions

Declare targets with `sqlite` and bind spaces with `defineDatabase` or `defineAppDatabase`. Use
`fromAspire` to read `ConnectionStrings__<target>` lazily without echoing file paths or credentials
on failure.

```ts
import {
  defineAppDatabase,
  defineDbSpace,
  sqlite,
} from '@netscript/database-drizzle-sqlite';

const orders = defineDbSpace('orders', { schema: {} });
const database = defineAppDatabase({
  target: sqlite({ connection: ':memory:' }),
  space: orders,
});
```

File-backed databases configure `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, and
`PRAGMA busy_timeout` (default 5,000 ms). Because `node:sqlite` executes synchronously, the adapter
wraps it behind a FIFO serialized async queue and `drizzle-orm/sqlite-proxy` so `async` callbacks
preserve `BEGIN IMMEDIATE`, nested `SAVEPOINT`, and rollback semantics under `--deny-ffi`.
PostgreSQL-only features (`rls`, `adoptPublic`, `extensions`, `cdc`, `pipeline`, and `parallel`)
fail closed with `db.capability.unsupported`.

| Symbol | Purpose |
| --- | --- |
| `sqlite`, `SqliteTargetOptions`, `SqliteTargetConfig` | Configure a zero-FFI `node:sqlite` target with file path or `:memory:`, busy timeout, hooks and telemetry. |
| `fromAspire` | Read `ConnectionStrings__<target>` lazily and normalize `Data Source=` or `file:` paths without leaking secrets. |
| `defineDbSpace` | Declare a validated space defaulting to `dialect: 'sqlite'` with `<space>__` table prefix enforcement. |
| `defineDatabase`, `SqliteDatabaseDefinition`, `SqliteDatabaseHandle` | Bind explicit targets and spaces at the composition root and open `node:sqlite` handles on `connect()`. |
| `defineAppDatabase`, `SqliteAppDatabaseConfig` | Single-space composition helper wrapping `defineDatabase` on a target defaulting to `main`. |
| `SqliteSpaceHandle` | Per-space execution handle (`execute`) exposed on `db.spaces`. |
| `unwrapDrizzle` | Unwrap a lifetime-fenced Drizzle `SqliteRemoteDatabase` for one authorized space inside an active transaction. |
| `sqliteCapabilities` | Static verified `DbCapabilities` record for the `node:sqlite` adapter (`returning: true`, `schemas: false`). |
| `mapSqliteError` | Map SQLite constraint, data, busy, lock, storage outage, corruption, read-only, schema and timeout errors into sanitized `DbError` instances. |

## Migrations

Use `createSqliteMigrationStore` or `createSqliteMigrationPort` to plan, apply and verify
migrations. Each step runs inside a serialized `BEGIN IMMEDIATE` transaction that commits DDL and
the `<space>__ns_migrations` journal row atomically, rolling back cleanly if any statement fails.

| Symbol | Purpose |
| --- | --- |
| `createSqliteMigrationStore`, `SqliteMigrationStoreOptions` | Build a live zero-FFI `node:sqlite` `MigrationStore` with atomic `BEGIN IMMEDIATE` DDL commits. |
| `createSqliteMigrationPort`, `SqliteMigrationPortOptions` | Combine `@netscript/database-drizzle/migrations` planning with `createSqliteMigrationStore`. |

## Testing kit

Use `@netscript/database-drizzle-sqlite/testing` to create an isolated temporary file database,
apply every space migration through `createSqliteMigrationPort`, and delete the directory and
WAL/SHM sidecars on `cleanup()` or `await using` disposal.

| Symbol | Purpose |
| --- | --- |
| `createTestSqliteDatabase`, `TestSqliteDatabaseOptions`, `TestSqliteDatabase` | Provision an isolated temporary SQLite file database with automatic directory cleanup. |
