# @netscript/database-drizzle-mysql

Connect NetScript spaces to MySQL 8.0 and 8.4 over `mysql2` with space-prefixed tables, `GET_LOCK`
non-transactional DDL recovery journals, `FOR UPDATE SKIP LOCKED` and real-engine tests.

## Install

In this workspace, import `@netscript/database-drizzle-mysql` from a server module. For a separate
project, wait for the package to appear on JSR, then run
`deno add jsr:@netscript/database-drizzle-mysql`.

## Quick start

```ts
import {
  defineAppDatabase,
  defineDbSpace,
  fromAspire,
  mysql,
} from '@netscript/database-drizzle-mysql';
import { int, mysqlTable, varchar } from 'drizzle-orm/mysql-core';

const items = mysqlTable('catalog__items', {
  id: int('id').primaryKey(),
  name: varchar('name', { length: 128 }).notNull(),
});
const catalogSpace = defineDbSpace('catalog', {
  dialect: 'mysql',
  schema: { items },
});

export const database = defineAppDatabase({
  target: mysql({ connection: fromAspire('main') }),
  space: catalogSpace,
});
```

## Choose an import

Use
[the workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
with ESM and strict isolated declarations. Physical tables, indexes, constraints, views and triggers
in a MySQL space must carry the `<space>__` prefix.

| To                                                                    | Import from                                    | Call                                                            |
| --------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------- |
| Connect MySQL 8 spaces and pooled transactions                        | `@netscript/database-drizzle-mysql`            | `defineDatabase`, `defineAppDatabase`, `mysql`, `unwrapDrizzle` |
| Apply reviewed migrations under `GET_LOCK` with pending-step recovery | `@netscript/database-drizzle-mysql/migrations` | `createMysqlMigrationStore`, `createMysqlMigrationPort`         |
| Run isolated real MySQL test databases                                | `@netscript/database-drizzle-mysql/testing`    | `createTestMysqlDatabase`                                       |

## Migrations and transactional claims

```ts
import { createMysqlMigrationPort } from '@netscript/database-drizzle-mysql/migrations';
import {
  defineAppDatabase,
  defineDbSpace,
  fromAspire,
  mysql,
  unwrapDrizzle,
} from '@netscript/database-drizzle-mysql';

const space = defineDbSpace('orders', { schema: {} });
await using port = createMysqlMigrationPort({
  target: 'main',
  connection: fromAspire('main'),
  spaces: [space],
});
const plan = await port.plan('main');
await port.apply(plan, { expectedDigest: plan.digest });

await using db = await defineAppDatabase({
  target: mysql({ connection: fromAspire('main') }),
  space,
}).connect();
await db.transaction(async (tx) => {
  unwrapDrizzle(db, space, tx);
});
```

## Non-transactional DDL recovery

Because MySQL DDL statements commit implicitly, `createMysqlMigrationStore` serializes under
`GET_LOCK`, inserts a `status = 'pending'` marker in `<space>__ns_migrations` before running DDL
statements, and promotes the row to `'applied'` upon completion. If a statement fails mid-step, the
`'pending'` marker stays recorded, `commit` throws `db.tx.unknown_commit_outcome`, and subsequent
`inspect` / `plan` / `apply` calls fail closed until explicit operator recovery.

## Permissions

- **Zero `--allow-ffi` required:** `mysql2` communicates over pure TCP/TLS sockets.
- **Root `.`, `/migrations`, `/testing`:** require `--allow-net=<host>:<port>` for the configured
  MySQL server.
- **`fromAspire(target)`:** requires `--allow-env=ConnectionStrings__<target>`.

## Docs

This integration follows Archetype 2. See the
[MySQL Drizzle reference](https://github.com/rickylabs/netscript/blob/next/docs/site/reference/database-drizzle-mysql/index.md),
the
[Drizzle core reference](https://github.com/rickylabs/netscript/blob/next/docs/site/reference/database-drizzle/index.md),
the [database ports](https://github.com/rickylabs/netscript/blob/next/packages/database/README.md),
and the
[adapter architecture](https://github.com/rickylabs/netscript/blob/next/packages/database-drizzle-mysql/docs/architecture.md).
