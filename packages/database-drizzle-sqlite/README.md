# @netscript/database-drizzle-sqlite

Connect NetScript spaces to embedded SQLite via Deno's built-in `node:sqlite` driver with zero FFI,
serialized async transactions, space-prefixed tables, migrations and real-engine tests.

## Install

In this workspace, import `@netscript/database-drizzle-sqlite` from a server module. For a separate
project, wait for the package to appear on JSR, then run
`deno add jsr:@netscript/database-drizzle-sqlite`.

## Quick start

```ts
import { defineAppDatabase, defineDbSpace, sqlite } from '@netscript/database-drizzle-sqlite';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const items = sqliteTable('catalog__items', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
});
const catalogSpace = defineDbSpace('catalog', {
  dialect: 'sqlite',
  schema: { items },
});

export const database = defineAppDatabase({
  target: sqlite({ connection: './data/app.db' }),
  space: catalogSpace,
});
```

## Choose an import

Use
[the workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
with ESM and strict isolated declarations. Physical tables, indexes, constraints, views and triggers
in a SQLite space must carry the `<space>__` prefix.

| To                                                      | Import from                                     | Call                                                             |
| ------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------- |
| Connect SQLite spaces and serialized async transactions | `@netscript/database-drizzle-sqlite`            | `defineDatabase`, `defineAppDatabase`, `sqlite`, `unwrapDrizzle` |
| Apply reviewed migrations under `BEGIN IMMEDIATE`       | `@netscript/database-drizzle-sqlite/migrations` | `createSqliteMigrationStore`, `createSqliteMigrationPort`        |
| Run isolated real SQLite tests                          | `@netscript/database-drizzle-sqlite/testing`    | `createTestSqliteDatabase`                                       |

## Serialized transactions and migrations

```ts
import { createSqliteMigrationPort } from '@netscript/database-drizzle-sqlite/migrations';
import {
  defineAppDatabase,
  defineDbSpace,
  sqlite,
  unwrapDrizzle,
} from '@netscript/database-drizzle-sqlite';

const space = defineDbSpace('orders', { schema: {} });
await using port = createSqliteMigrationPort({
  target: 'main',
  connection: './data/app.db',
  spaces: [space],
});
const plan = await port.plan('main');
await port.apply(plan, { expectedDigest: plan.digest });

await using db = await defineAppDatabase({
  target: sqlite({ connection: './data/app.db' }),
  space,
}).connect();
await db.transaction(async (tx) => {
  unwrapDrizzle(db, space, tx);
});
```

## Permissions

- **Zero `--allow-ffi` required:** this adapter uses Deno's built-in `node:sqlite` (`DatabaseSync`)
  behind `drizzle-orm/sqlite-proxy` and runs cleanly under `--deny-ffi`.
- **File-backed databases (`.`, `/migrations`, `/testing`):** require scoped `--allow-read=<dbDir>`
  and `--allow-write=<dbDir>` for the SQLite file and its `-wal` / `-shm` sidecar files. `:memory:`
  databases require no filesystem access.
- **`fromAspire(target)`:** requires `--allow-env=ConnectionStrings__<target>`.

## Docs

This integration follows Archetype 2. See the
[SQLite Drizzle reference](https://github.com/rickylabs/netscript/blob/next/docs/site/reference/database-drizzle-sqlite/index.md),
the
[Drizzle core reference](https://github.com/rickylabs/netscript/blob/next/docs/site/reference/database-drizzle/index.md),
the [database ports](https://github.com/rickylabs/netscript/blob/next/packages/database/README.md),
and the
[adapter architecture](https://github.com/rickylabs/netscript/blob/next/packages/database-drizzle-sqlite/docs/architecture.md).
