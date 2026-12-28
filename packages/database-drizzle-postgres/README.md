# @netscript/database-drizzle-postgres

Connect NetScript spaces to PostgreSQL 18 over a pure-TypeScript wire driver with three-principal RLS, extensions, migrations, optional Effect 4 and real-database tests.

## Install

In this workspace, import `@netscript/database-drizzle-postgres` from a server module.
For a separate project, wait for the package to appear on JSR, then run
`deno add jsr:@netscript/database-drizzle-postgres`.

## Quick start

```ts
import {
  defineDatabase,
  defineDbSpace,
  fromAspire,
  postgres,
} from '@netscript/database-drizzle-postgres';
import { integer, pgSchema } from 'drizzle-orm/pg-core';

const catalog = pgSchema('catalog');
const items = catalog.table('items', { id: integer().primaryKey() });
const catalogSpace = defineDbSpace('catalog', { schema: { items } });

export const database = defineDatabase({
  targets: {
    main: postgres({ connection: fromAspire('main') }),
  },
  spaces: {
    main: [catalogSpace],
  },
});
```

## Choose an import

Use [the workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
with ESM and strict isolated declarations. Keep database connections and Drizzle
queries on the server; import browser schemas from your generated `@database/dto`
module.

| To | Import from | Call |
| --- | --- | --- |
| Connect spaces, transactions and audited system access | `@netscript/database-drizzle-postgres` | `defineDatabase`, `defineAppDatabase`, `unwrapDrizzle`, `createSystemDbCapability` |
| Apply reviewed migrations under a PostgreSQL lock | `@netscript/database-drizzle-postgres/migrations` | `createPostgresMigrationStore`, `createPostgresMigrationPort` |
| Use `pgvector`, PostGIS, `citext` and typed operators | `@netscript/database-drizzle-postgres/extensions` | `pgVectorExtension`, `postgisExtension`, `citextExtension`, `cosineSimilarity` |
| Define three-principal RLS and verify view invoker rights | `@netscript/database-drizzle-postgres/rls` | `tenantColumn`, `tenantIsolation`, `buildPrincipalProvisioningSql`, `verifyRlsPrincipals` |
| Run PostgreSQL queries in Effect 4 fibers | `@netscript/database-drizzle-postgres/effect` | `makeNetScriptEffectDbLayer`, `NetScriptEffectDb`, `withEffectDbExecutionContext` |
| Stream logical WAL realtime collections, CDC projections and materialized views | `@netscript/database-drizzle-postgres/realtime` | `defineRealtimeQueries`, `createEmbeddedRealtime`, `defineCdcStreamProjection`, `createPostgresCdcPort`, `createMaterializedViewRefresher` |
| Isolate PostgreSQL test databases and rollbacks | `@netscript/database-drizzle-postgres/testing` | `createTestDatabase`, `withRollback`, `provisionTestPrincipals` |

## Build an index without blocking writes

PostgreSQL refuses `CREATE INDEX CONCURRENTLY` inside a transaction. Start the
migration with this line, and the migration store runs its one statement outside
a transaction:

```sql
-- @netscript-no-transaction
CREATE INDEX CONCURRENTLY IF NOT EXISTS members_email ON members (email);
```

The store records the migration only after `pg_index` reports the index as valid
and ready. After an interrupted build, the next run stops and names the
`DROP INDEX CONCURRENTLY` command that removes the invalid index. When only the
entry is missing, the next run compares the index with the statement and records
the migration without another build.

## Enforce tenant isolation

Declare a tenant column and policy with `/rls`, provision `migration_owner`,
`tenant_runtime` (`NOBYPASSRLS`) and `replication_reader` (`REPLICATION` and
`BYPASSRLS` for initial CDC snapshots), then verify live catalog settings with
`verifyRlsPrincipals`. `verifyRlsPrincipals` also rejects any `SET ROLE` path
from `tenant_runtime` to a `SUPERUSER` or `BYPASSRLS` role. Regular PostgreSQL
views must set `security_invoker = true`; cross-tenant materialized views must
grant no read privilege to `tenant_runtime` or `netscript_app_tenant`.

```ts
import { tenantColumn, tenantIsolation } from '@netscript/database-drizzle-postgres/rls';
import { pgSchema, primaryKey, uuid } from 'drizzle-orm/pg-core';

const ordersSchema = pgSchema('orders');
export const orders = ordersSchema.table(
  'orders',
  {
    ...tenantColumn(),
    id: uuid('id').defaultRandom().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] }), tenantIsolation(t)],
);
```

## Driver errors

An error that a callback throws reaches the caller as the same object. A driver error becomes one
`DbError` with the `sqlState` and the `constraint` of the server, and its raw message stays inside
the adapter. The value of a callback returns only after PostgreSQL confirmed `COMMIT`. A `COMMIT`
without an answer rejects with `db.tx.unknown_commit_outcome`, which is not retryable.

`mapError` on `postgres({ ... })` replaces a `DbError` with an error of your application. It is
synchronous and gets the raw driver error, the phase and the default error. See
[Driver errors](https://rickylabs.github.io/netscript/reference/database-drizzle-postgres/#driver-errors).

## Permissions

- **Root `.`, `/migrations`, `/rls`:** require `--allow-net` for the configured
  PostgreSQL host and port. `fromAspire` reads `ConnectionStrings__<target>`
  from the environment.
- **Compiled binaries (`deno compile`):** `drizzle-orm/postgres` inspects
  `DRIZZLE_POSTGRES_CODEGEN_DEBUG`, `VERCEL` and `VERCEL_ENV` during module and
  pool initialization. Grant `--allow-env=DRIZZLE_POSTGRES_CODEGEN_DEBUG,VERCEL,VERCEL_ENV`
  plus your target connection variable and `--allow-net=<host>:<port>`.
- **`/extensions`:** runs in memory and needs no network or filesystem permissions.
- **`/effect`:** imports `effect` and `@effect/sql-pg` exclusively on this subpath
  and requires `--allow-net` to the PostgreSQL host. Mixed Promise and Effect
  ambient transactions fail closed with `db.tx.context_mismatch`.
- **`/realtime`:** imports `drizzle-pulse`, `@drizzle-team/minipg` and
  `@netscript/kv/singleflight` exclusively on this subpath and requires
  `--allow-net` to a PostgreSQL 18 host running with `wal_level = logical`.
- **`/testing`:** requires administrative `--allow-net` access to create and drop
  isolated databases and test principals.

## Docs

This integration follows Archetype 2. See the
[PostgreSQL Drizzle reference](https://rickylabs.github.io/netscript/next/reference/database-drizzle-postgres/),
the [Drizzle core reference](https://rickylabs.github.io/netscript/next/reference/database-drizzle/),
the [database ports](https://github.com/rickylabs/netscript/blob/next/packages/database/README.md),
and the [adapter architecture](https://github.com/rickylabs/netscript/blob/next/packages/database-drizzle-postgres/docs/architecture.md).
