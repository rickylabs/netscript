# @netscript/database-drizzle-mssql

Connect NetScript spaces to SQL Server 2022+ over pure-TCP/TLS `node-mssql` with native
`mssqlSchema` isolation, transactional `sp_getapplock` migrations, `WITH (UPDLOCK, READPAST)` claims
and real-engine tests.

## Install

In this workspace, import `@netscript/database-drizzle-mssql` from a server module. For a separate
project, wait for the package to appear on JSR, then run
`deno add jsr:@netscript/database-drizzle-mssql`.

## Quick start

```ts
import {
  defineAppDatabase,
  defineDbSpace,
  fromAspire,
  mssql,
} from '@netscript/database-drizzle-mssql';
import { int, mssqlSchema, nvarchar } from 'drizzle-orm/mssql-core';

const catalog = mssqlSchema('catalog');
const items = catalog.table('items', {
  id: int('id').primaryKey(),
  name: nvarchar('name', { length: 128 }).notNull(),
});
const catalogSpace = defineDbSpace('catalog', {
  dialect: 'mssql',
  schema: { items },
});

export const database = defineAppDatabase({
  target: mssql({ connection: fromAspire('main') }),
  space: catalogSpace,
});
```

## Choose an import

Use
[the workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
with ESM and strict isolated declarations. SQL Server spaces map 1:1 to SQL Server schemas
(`mssqlSchema('<space>')`) with transactional DDL.

| To                                                            | Import from                                    | Call                                                            |
| ------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------- |
| Connect SQL Server 2022+ spaces and transactions              | `@netscript/database-drizzle-mssql`            | `defineDatabase`, `defineAppDatabase`, `mssql`, `unwrapDrizzle` |
| Apply reviewed transactional migrations under `sp_getapplock` | `@netscript/database-drizzle-mssql/migrations` | `createMssqlMigrationStore`, `createMssqlMigrationPort`         |
| Run isolated real SQL Server test databases                   | `@netscript/database-drizzle-mssql/testing`    | `createTestMssqlDatabase`                                       |

## Transactional migrations and savepoints

```ts
import { createMssqlMigrationPort } from '@netscript/database-drizzle-mssql/migrations';
import {
  defineAppDatabase,
  defineDbSpace,
  fromAspire,
  mssql,
  unwrapDrizzle,
} from '@netscript/database-drizzle-mssql';

const space = defineDbSpace('orders', { schema: {} });
await using port = createMssqlMigrationPort({
  target: 'main',
  connection: fromAspire('main'),
  spaces: [space],
});
const plan = await port.plan('main');
await port.apply(plan, { expectedDigest: plan.digest });

await using db = await defineAppDatabase({
  target: mssql({ connection: fromAspire('main') }),
  space,
}).connect();
await db.transaction(async (tx) => {
  unwrapDrizzle(db, space, tx);
});
```

## Relational query builder (RQBv2) gate

Relational `db.query.*` access on SQL Server fails closed with
`DbError('db.capability.unsupported')` until `drizzle-orm@1.0.0` GA ships verified MSSQL RQBv2
support. Use standard Drizzle query-builder `select()` / `join()` / `insert()` / `update()` /
`delete()` statements, which are fully supported and tested against SQL Server 2022.

## Permissions

- **Zero `--allow-ffi` required:** `mssql` (`tedious`) communicates over pure TCP/TLS sockets and
  compiles cleanly with
  `deno compile --deny-ffi --allow-read --allow-env --allow-sys=hostname,osRelease --allow-net=<host>`.
- **Root `.`, `/migrations`, `/testing`:** require `--allow-net=<host>` for DNS lookup and TCP/TLS
  connections to the configured SQL Server instance.
- **`fromAspire(target)`:** requires `--allow-env=ConnectionStrings__<target>`.

## Docs

This integration follows Archetype 2. See the
[SQL Server Drizzle reference](https://github.com/rickylabs/netscript/blob/next/docs/site/reference/database-drizzle-mssql/index.md),
the
[Drizzle core reference](https://github.com/rickylabs/netscript/blob/next/docs/site/reference/database-drizzle/index.md),
the [database ports](https://github.com/rickylabs/netscript/blob/next/packages/database/README.md),
and the
[adapter architecture](https://github.com/rickylabs/netscript/blob/next/packages/database-drizzle-mssql/docs/architecture.md).
