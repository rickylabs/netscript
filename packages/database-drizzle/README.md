# @netscript/database-drizzle

Define database spaces, typed views and extensions for Drizzle. Validate ownership and dependency order before running migrations.

## Install

In this workspace, import `@netscript/database-drizzle` from a server module.
For a separate project, wait for the package to appear on JSR, then run
`deno add jsr:@netscript/database-drizzle`.

## Quick start

```ts
import { defineDbSpace, orderSpaces } from '@netscript/database-drizzle';
import { integer, pgSchema } from 'drizzle-orm/pg-core';

const catalog = pgSchema('catalog');
const items = catalog.table('items', { id: integer().primaryKey() });
const space = defineDbSpace('catalog', { schema: { items } });
const ordered = orderSpaces([space]);
```

## Order dependent spaces

Declare every direct dependency. NetScript checks the actual foreign keys and orders
the spaces before any migration runs. `orderSpaces` returns frozen snapshots and
uses the smallest available space ID at each step.

For PostgreSQL, use a schema named after the space. Set `adoptPublic` to `true`
only when adopting an existing public schema. This allows one space on the target
to own `public`, including a space named `public`. Its tables and columns can have any
quoted name, such as `Customer`. List tables of other software in `unmanagedTables`. Names beginning
with `pg_` and the name `information_schema` remain reserved.

```ts
import { defineDbSpace, orderSpaces } from '@netscript/database-drizzle';
import { integer, pgSchema } from 'drizzle-orm/pg-core';

const users = pgSchema('accounts').table('users', { id: integer().primaryKey() });
const invoices = pgSchema('billing').table('invoices', {
  owner: integer().references(() => users.id),
});
const accounts = defineDbSpace('accounts', { schema: { users } });
const billing = defineDbSpace('billing', { schema: { invoices }, dependsOn: ['accounts'] });
const ordered = orderSpaces([billing, accounts]);
```

## Choose an import

Use [the workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
or Node 22.18+ or 24.11+ with ESM support. The examples use the workspace
import map. Node 22.18+ runs TypeScript source files natively without extra flags;
resolve the same package exports when running under Node.

| To | Import from | Call |
| --- | --- | --- |
| Declare tables, views and extensions | `@netscript/database-drizzle` | `defineDbSpace`, `defineView`, `pgExtension` |
| Classify a SQLSTATE into a `DbErrorCode` | `@netscript/database-drizzle` | `classifySqlstate` |
| Validate requests and page through PostgreSQL rows | `@netscript/database-drizzle/dto` | `crudSchemas`, `wireCodec`, `cursorPage` |
| Check a query before it runs | `@netscript/database-drizzle/hooks` | `createDbHooks` |
| Record a span for each query | `@netscript/database-drizzle/telemetry` | `databaseTelemetry` |
| Measure a reserved connection | `@netscript/database-drizzle/telemetry` | `instrument` |
| Review changes for one target | `@netscript/database-drizzle/migrations` | `createMigrationPort` |
| Generate browser schemas and migration files | `@netscript/database-drizzle/control-plane` | `emitSpace`, `runKit`, `recordMigrations` |
| Find the files of a Prisma schema | `@netscript/database-drizzle/prisma-source` | `readPrismaSource` |

Keep Drizzle and Kit on the server. Import the generated `dto.ts` in the browser.
It uses only Zod. Use `wireCodec` on the server to convert wire values to native
types and back. For example, keep a decimal amount as text to preserve its scale.

```ts
import { wireCodec } from '@netscript/database-drizzle/dto';

const price = wireCodec({ amount: { kind: 'decimal', precision: 9, scale: 2 } });
const row = price.parse({ amount: '12.50' });
const payload = price.encode(row);
```

## Spans of the queries

Pass `databaseTelemetry()` to a target. Each query then has a span with the target, the space, the
command, the table, the duration and the code of an error, and a metric with its duration. A span
contains no value of a row or a request. `enabled: false` turns both off. When registering explicit
operations with `instrument()`, pass `dialect` to set `db.system.name` (`postgresql`, `mysql`,
`microsoft.sql_server` or `sqlite`); when `dialect` is omitted, `instrument()` defaults to
`postgresql` and dialect adapters bind their own dialect automatically.

In development the span also has the statement in `db.query.text`. Placeholders stay, a literal value
appears as `?`, and comments are removed. `queryText: false` leaves the statement out. A process runs
in development when `NETSCRIPT_ENV` is `development` and none of `DENO_ENV`, `NODE_ENV`,
`ASPIRE_ENVIRONMENT`, `DOTNET_ENVIRONMENT` and `ASPNETCORE_ENVIRONMENT` names another environment.

```ts
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import { databaseTelemetry } from '@netscript/database-drizzle/telemetry';

function telemetry(spaces: readonly DbSpaceDescriptor[]) {
  return databaseTelemetry({ target: 'main', spaces });
}
```

## Permissions

The root, `/dto` and `/hooks` run in memory. The telemetry exporter and migration
store need permissions for their configured destinations. Only the adapter needs
database access to apply a reviewed plan. It must lock the target and commit each
migration and journal entry together. For a concurrent PostgreSQL index, it writes
the journal entry after it has checked the index.

In `/control-plane`, the emitters return text in memory. Kit executes trusted
schema code and needs environment access and read and write access to temporary
files. For live `pull` or `push`, grant network access to the database host and
set `live: true`. A push can change the database. Restrict the database role to
one owned schema. Resolve rename decisions during generation.

## Docs

This integration follows Archetype 2. See the
[Drizzle API reference](https://rickylabs.github.io/netscript/next/reference/database-drizzle/)
for planning and recovery, and the
[database ports](https://github.com/rickylabs/netscript/blob/next/packages/database/README.md)
for adapter contracts. See also the
[integration architecture](https://github.com/rickylabs/netscript/blob/next/packages/database-drizzle/docs/architecture.md)
for ownership and view policy.
