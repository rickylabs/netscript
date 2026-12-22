# SQL Server Drizzle adapter architecture

This package follows Archetype #2 for integrations.

`@netscript/database-drizzle-mssql` connects NetScript spaces to SQL Server 2022+ over pure-JS
TCP/TLS `mssql` (`tedious`) and `drizzle-orm/node-mssql` (`NodeMsSqlDatabase`), mapping each space
1:1 to a SQL Server schema (`mssqlSchema('<space>')`), serializing transactional DDL under
session-owned `sp_getapplock`, and failing closed on gated `db.query.*` RQBv2 access.

## Layer boundaries

- `src/domain/`: pure capability descriptors, identifier quoting, connection string normalization
  via `@netscript/database/connection-strings/mssql`, and sanitized `DbError` classification.
  Imports no ORM, driver, or I/O modules.
- `src/ports/`: narrow adapter-internal pool and transaction ports. Imports `domain/` and
  `@netscript/database` only.
- `src/application/`: target/space composition root, transaction and `SAVE TRANSACTION` savepoint
  coordinator, and lifetime-fenced `unwrapDrizzle`. Imports `domain/`, `ports/`,
  `@netscript/database`, and `@netscript/database-drizzle` only.
- `src/adapters/`: `mssql` `ConnectionPool` adapter, lifetime-fenced `NodeMsSqlDatabase` proxy (with
  fail-closed `db.query` gate), and dedicated single-session `sp_getapplock` transactional
  `MssqlMigrationStore`.
- `src/{migrations,testing}/`: 1:1 public subpath modules. `drizzle-kit` and `effect` never appear
  in any subpath.

## Isolation and transactions

- Every explicit transaction creates a dedicated `mssql.Transaction` pinned to one physical TDS
  connection; nested transactions issue `SAVE TRANSACTION` and `ROLLBACK TRANSACTION <savepoint>` on
  that pinned connection.
- `createMssqlMigrationStore` opens a dedicated `max: 1` session pool for `withLock`, acquiring
  `sp_getapplock` with `@LockOwner = 'Session'` before executing per-step atomic DDL transactions
  into `[<space>].[__ns_migrations]`.
