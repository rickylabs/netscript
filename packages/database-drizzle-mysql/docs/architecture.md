# MySQL Drizzle adapter architecture

This package follows Archetype #2 for integrations.

`@netscript/database-drizzle-mysql` connects NetScript spaces to MySQL 8.0 and 8.4 via
`mysql2/promise` and `drizzle-orm/mysql2` (`MySql2Database`), enforcing `<space>__` physical naming,
Aspire `sslMode` policy preservation, `GET_LOCK` migration serialization, and explicit pending-step
DDL failure recovery.

## Layer boundaries

- `src/domain/`: pure capability descriptors, identifier quoting, connection string normalization
  via `@netscript/database/connection-strings/mysql`, and sanitized `DbError` classification.
  Imports no ORM, driver, or I/O modules.
- `src/ports/`: narrow adapter-internal pool and client ports. Imports `domain/` and
  `@netscript/database` only.
- `src/application/`: target/space composition root, pooled transaction and savepoint coordinator,
  and lifetime-fenced `unwrapDrizzle`. Imports `domain/`, `ports/`, `@netscript/database`, and
  `@netscript/database-drizzle` only.
- `src/adapters/`: `mysql2/promise` pool, lifetime-fenced connection proxy, and `GET_LOCK`
  `MysqlMigrationStore` with `pending`/`applied` DDL markers.
- `src/{migrations,testing}/`: 1:1 public subpath modules. `drizzle-kit` and `effect` never appear
  in any subpath.

## Isolation and retirement

- Any aborted, timed-out, failed-rollback, or commit-uncertain connection is destroyed before
  release so tainted sessions never re-enter the pool.
- Multi-statement DDL migrations record `status = 'pending'` before executing DDL and fail closed on
  mid-step errors with `db.tx.unknown_commit_outcome`.
