# PostgreSQL Drizzle adapter architecture

This package follows Archetype #2 for integrations.

`@netscript/database-drizzle-postgres` implements the PostgreSQL 18 wire adapter,
three-principal row-level security helpers, PostgreSQL extension descriptors and
typed SQL helpers, locked PostgreSQL migration storage, optional Effect 4 runtime
bindings, and a real-engine PostgreSQL test kit behind `@netscript/database` and
`@netscript/database-drizzle` contracts.

## Layer boundaries

- `src/domain/`: pure constants, SQL identifier quoting, error classification,
  principal DDL builders, audit request validation, and active-store probe keys.
  Imports no ORM, driver, Effect, or I/O modules.
- `src/ports/`: narrow adapter-internal ports for physical pools, connections,
  and durable audit sinks. Imports `domain/` and `@netscript/database` only.
- `src/application/`: target/space composition root, transaction and RLS
  coordinator, and audited `SystemDbCapability` executor. Imports `domain/`,
  `ports/`, `@netscript/database`, and `@netscript/database-drizzle` only.
- `src/adapters/`: Drizzle `drizzle-orm/postgres` pure-TS wire pool, lifetime-
  fenced connection proxy, `PostgresMigrationStore` using dedicated session
  advisory locks, and out-of-transaction durable PostgreSQL audit sink.
- `src/{migrations,extensions,rls,effect,realtime,testing}/`: 1:1 public subpath modules.
  Only `src/effect/` may import `effect`, `@effect/sql-pg`, or
  `drizzle-orm/effect-postgres`. Only `src/realtime/` may import `drizzle-pulse`,
  `@drizzle-team/minipg`, `drizzle-orm/postgres/cdc`, or `@netscript/kv/singleflight`.
  `drizzle-kit` never appears in any subpath.

## Isolation and retirement

- Tenant-scoped spaces require a verified `DbExecutionContext.tenantId` before
  acquiring a connection, then run `SET LOCAL ROLE netscript_app_tenant` and
  `set_config('netscript.tenant_id', $1, true)` inside one transaction.
- Any aborted, timed-out, failed-rollback, or lost-socket connection is ended
  via `conn.end()` before pool release so tainted backends never re-enter the pool.
- Mixed Promise and Effect ambient transactions fail closed in both directions
  by inspecting `Symbol.for('@netscript/async-context/active-store-probes')`.
