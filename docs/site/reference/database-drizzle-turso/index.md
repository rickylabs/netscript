---
layout: layouts/base.vto
title: '@netscript/database-drizzle-turso'
---

# `@netscript/database-drizzle-turso`

Connect NetScript spaces to Turso across `Local` (multiprocess WAL), `Sync` (embedded replica with
explicit `pull`, `push`, and `status`), and zero-FFI `External` (serverless HTTP) modes. Each mode
loads only its own driver dynamically and refuses WASM drivers fail-closed. See
[database ports](../database/index.md) for the kernel contracts and
[Drizzle core](../database-drizzle/index.md) for space definitions, DTO schemas, hooks and
telemetry.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/database-drizzle-turso` | `./mod.ts` | [Targets, modes, sync handles, transactions and error mapping](#targets-and-transactions). |
| `@netscript/database-drizzle-turso/migrations` | `./src/migrations/mod.ts` | [Local, remote-primary Sync and External migration store and port](#migrations). |
| `@netscript/database-drizzle-turso/testing` | `./src/testing/mod.ts` | [Disposable temporary Turso Local test databases](#testing-kit). |

## Targets and transactions

Declare targets with `turso` and bind spaces with `defineDatabase` or `defineAppDatabase`. Select
`mode: 'Local'` for an embedded native file with `experimental: ['multiprocess_wal']` and 5,000 ms
`busy_timeout`, `mode: 'Sync'` for a local embedded replica synchronized with a remote Turso
primary, or `mode: 'External'` for zero-FFI HTTPS/Hrana execution without native bindings.

```ts
import {
  defineAppDatabase,
  defineDbSpace,
  turso,
} from '@netscript/database-drizzle-turso';

const orders = defineDbSpace('orders', { schema: {} });
const database = defineAppDatabase({
  target: turso({ mode: 'Local', connection: ':memory:' }),
  space: orders,
});
```

On `Sync` targets, connected handles expose `sync` and `syncTargets[name]` with explicit `pull()`,
`push()`, and `status()` methods. Setting `driver: 'wasm'` or enabling PostgreSQL-only features
(`rls`, `adoptPublic`, `extensions`, `cdc`, `pipeline`, and `parallel`) fails closed with
`db.capability.unsupported`.

| Symbol | Purpose |
| --- | --- |
| `turso`, `TursoTargetOptions`, `TursoTargetConfig`, `TursoMode` | Configure a Turso `Local`, `Sync`, or zero-FFI `External` target, refusing WASM drivers fail-closed. |
| `TursoSyncPolicy`, `TursoSyncHandle`, `TursoSyncStatus` | Configure embedded-replica sync policy (`remoteUrl`, `authToken`, `pullOnConnect`, `pushOnWrite`) and run explicit `pull()`, `push()`, and `status()`. |
| `fromAspire` | Read `ConnectionStrings__<target>` lazily without echoing credentials or tokens on failure. |
| `defineDbSpace` | Declare a validated space defaulting to `dialect: 'turso'` with `<space>__` table prefix enforcement. |
| `defineDatabase`, `TursoDatabaseDefinition`, `TursoDatabaseHandle` | Bind explicit targets and spaces at the composition root and open mode-appropriate connections on `connect()`. |
| `defineAppDatabase`, `TursoAppDatabaseConfig` | Single-space composition helper wrapping `defineDatabase` on a target defaulting to `main`. |
| `TursoSpaceHandle` | Per-space execution handle (`execute`) exposed on `db.spaces`. |
| `unwrapDrizzle` | Unwrap a lifetime-fenced Drizzle `SqliteRemoteDatabase` for one authorized space inside an active transaction. |
| `tursoCapabilities` | Static verified `DbCapabilities` record for the Turso adapter (`returning: true`, `embeddedSync: true`). |
| `mapTursoError` | Map Turso native, sync and serverless HTTP errors (constraints, data errors, outages, auth, timeouts, corruption and schema faults) into sanitized `DbError` instances. |

## Migrations

Use `createTursoMigrationStore` or `createTursoMigrationPort` across all three modes. On `Local`
and `External` targets, steps commit DDL and `<space>__ns_migrations` atomically. On `Sync`
targets, migrations apply against the remote primary before pulling the updated replica and fail
closed with `db.connection.unavailable` if the remote primary is unreachable.

| Symbol | Purpose |
| --- | --- |
| `createTursoMigrationStore`, `TursoMigrationStoreOptions` | Build a live Turso `MigrationStore` for `Local`, remote-primary `Sync` and zero-FFI `External` targets. |
| `createTursoMigrationPort`, `TursoMigrationPortOptions` | Combine `@netscript/database-drizzle/migrations` planning with `createTursoMigrationStore`. |

## Testing kit

Use `@netscript/database-drizzle-turso/testing` to provision an isolated temporary Turso `Local`
database with `multiprocess_wal`, apply every registered space migration through
`createTursoMigrationPort`, and clean up the temporary directory on `cleanup()` or `await using`
disposal.

| Symbol | Purpose |
| --- | --- |
| `createTestTursoDatabase`, `TestTursoDatabaseOptions`, `TestTursoDatabase` | Provision an isolated temporary Turso `Local` test database with automatic directory cleanup. |
