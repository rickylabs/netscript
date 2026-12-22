# @netscript/database-drizzle-turso

Connect NetScript spaces to Turso across Local (multiprocess WAL), Sync (embedded replica with
explicit pull/push) and zero-FFI External (serverless HTTP) modes.

## Install

In this workspace, import `@netscript/database-drizzle-turso` from a server module. For a separate
project, wait for the package to appear on JSR, then run
`deno add jsr:@netscript/database-drizzle-turso`.

## Quick start

```ts
import { defineAppDatabase, defineDbSpace, turso } from '@netscript/database-drizzle-turso';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const items = sqliteTable('catalog__items', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
});
const catalogSpace = defineDbSpace('catalog', {
  dialect: 'turso',
  schema: { items },
});

export const database = defineAppDatabase({
  target: turso({ mode: 'Local', connection: './data/app.db' }),
  space: catalogSpace,
});
```

## Choose an import

Use
[the workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
with ESM and strict isolated declarations. Physical tables, indexes, constraints, views and triggers
in a Turso space must carry the `<space>__` prefix.

| To                                                                | Import from                                    | Call                                                            |
| ----------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------- |
| Connect Local, Sync or External Turso spaces                      | `@netscript/database-drizzle-turso`            | `defineDatabase`, `defineAppDatabase`, `turso`, `unwrapDrizzle` |
| Apply reviewed migrations across Local, Sync and External targets | `@netscript/database-drizzle-turso/migrations` | `createTursoMigrationStore`, `createTursoMigrationPort`         |
| Run isolated real Turso Local tests                               | `@netscript/database-drizzle-turso/testing`    | `createTestTursoDatabase`                                       |

## Embedded Sync and External zero-FFI modes

```ts
import {
  defineAppDatabase,
  defineDbSpace,
  fromAspire,
  turso,
} from '@netscript/database-drizzle-turso';

const space = defineDbSpace('orders', { schema: {} });
const synced = defineAppDatabase({
  target: turso({
    mode: 'Sync',
    connection: './data/replica.db',
    sync: { remoteUrl: fromAspire('main') },
  }),
  space,
});
await using db = await synced.connect();
await db.sync?.pull();
await db.sync?.push();
```

## Modes and permissions

- **`Mode: 'External'` (zero `--allow-ffi`):** loads only `@tursodatabase/serverless` over
  HTTP/HTTPS Hrana v2 and runs cleanly under `--deny-ffi` with `--allow-net=<host>:<port>`.
- **`Mode: 'Local'`:** loads `@tursodatabase/database` (native N-API binding), enables
  `experimental: ['multiprocess_wal']` and `PRAGMA busy_timeout = 5000` for file-backed databases,
  and requires `--allow-ffi` plus scoped `--allow-read=<dbDir>` and `--allow-write=<dbDir>`.
- **`Mode: 'Sync'`:** loads `@tursodatabase/sync`, exposes explicit `pull()`, `push()` and
  `status()` handles, requires `--allow-ffi`, `--allow-net=<remoteHost>`, and scoped
  `--allow-read=<dbDir>` / `--allow-write=<dbDir>`. Schema migrations in `Sync` mode execute against
  the remote primary (`pull` -> DDL -> `push`) and fail closed with `db.connection.unavailable` when
  offline.
- **WASM refusal:** `@tursodatabase/database-wasm` is explicitly refused at init with
  `db.capability.unsupported`.
- **`fromAspire(target)`:** requires `--allow-env=ConnectionStrings__<target>`.

## Docs

This integration follows Archetype 2. See the
[Turso Drizzle reference](https://github.com/rickylabs/netscript/blob/next/docs/site/reference/database-drizzle-turso/index.md),
the
[Drizzle core reference](https://github.com/rickylabs/netscript/blob/next/docs/site/reference/database-drizzle/index.md),
the [database ports](https://github.com/rickylabs/netscript/blob/next/packages/database/README.md),
and the
[adapter architecture](https://github.com/rickylabs/netscript/blob/next/packages/database-drizzle-turso/docs/architecture.md).
