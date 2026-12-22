# SQLite Drizzle adapter architecture

This package follows Archetype #2 for integrations.

`@netscript/database-drizzle-sqlite` connects NetScript spaces to embedded SQLite using Deno's
built-in `node:sqlite` (`DatabaseSync`) bridged through `drizzle-orm/sqlite-proxy`
(`SqliteRemoteDatabase`), with zero `--allow-ffi` requirement and a per-connection serialized async
transaction queue.

## Layer boundaries

- `src/domain/`: pure capability descriptors, identifier validation, connection location
  normalization, and sanitized `DbError` classification. Imports no ORM, driver, or I/O modules.
- `src/ports/`: narrow adapter-internal connection port (`SqliteConnectionPort`). Imports `domain/`
  and `@netscript/database` only.
- `src/application/`: target/space composition root, serialized transaction and savepoint
  coordinator, and lifetime-fenced `unwrapDrizzle`. Imports `domain/`, `ports/`,
  `@netscript/database`, and `@netscript/database-drizzle` only.
- `src/adapters/`: `node:sqlite` driver wrapper with FIFO async queue, guarded
  `drizzle-orm/sqlite-proxy` session bridge, and `BEGIN IMMEDIATE` migration store.
- `src/{migrations,testing}/`: 1:1 public subpath modules. `drizzle-kit` and `effect` never appear
  in any subpath.

## Isolation and transactions

- Every space enforces `<space>__` physical naming for tables, indexes, unique constraints,
  triggers, and `sqliteView` definitions.
- Transactions acquire exclusive ownership of the per-connection promise queue before issuing
  `BEGIN IMMEDIATE`, keeping awaited async callbacks atomic and guaranteed to `ROLLBACK` on throw or
  abort.
- Nested transactions execute `SAVEPOINT` / `RELEASE SAVEPOINT` / `ROLLBACK TO SAVEPOINT` on the
  active queue lease.
