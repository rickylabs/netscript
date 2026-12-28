# @netscript/database

Narrow database ports, browser-safe error contracts, Aspire connection-string normalization, PostgreSQL pool allocation, high-throughput `pg-fast` SQL access, and PostgreSQL command/outbox stores for NetScript.

Concrete SQL composition and Drizzle dialect adapters live in `@netscript/database-drizzle` and the per-dialect packages (`@netscript/database-drizzle-postgres`, `@netscript/database-drizzle-mysql`, `@netscript/database-drizzle-mssql`, `@netscript/database-drizzle-turso`, `@netscript/database-drizzle-sqlite`).

## Install

```sh
deno add jsr:@netscript/database
```

<a id="connection-budgeting"></a>

## Quick example

Use `allocateConnections` to split a deployment-wide PostgreSQL connection budget across web isolates, relay workers, and dedicated `LISTEN` slots:

```ts
import { allocateConnections } from '@netscript/database';

const limits = allocateConnections({
  total: 32,
  web: 4,
  relays: 1,
  relayTotal: 2,
  reserve: 1,
});
const webMax = limits.limitFor('web', 0); // 8
```

## Subpaths

| Subpath | Purpose |
| --- | --- |
| `.` | Narrow ports (`DbHealthPort`, `DbConnectionPort`, `TransactionPort`), `DbError` / `requireRow`, `allocateConnections`, `withTransaction`, and URI helpers |
| `./contracts` | Browser-safe `DbError`, `DbErrorCode`, `DbDriverErrorMapper`, `DbRpcCode`, and `requireRow` |
| `./driver` | For the authors of a database adapter: `createDriverErrors`, `settleTransaction`, `classifySqlstate`, and the classification of PostgreSQL errors |
| `./ports` | Database kernel ports (`DbHealthPort`, `DbCapabilities`, `TransactionPort`, `MigrationPort`, `SeedPort`, `DbOperations`, `TransactionOptions`) |
| `./ports/operations` | Narrow `DbOperations` contract for service-layer data access |
| `./runtime` | Request-scoped database execution context helpers |
| `./connection-strings/postgres` | Dependency-free PostgreSQL URI and Npgsql ADO.NET connection-string normalization (`normalizePostgresConnectionString`) |
| `./connection-strings/mysql` | Dependency-free Aspire MySQL ADO.NET connection-string parser (`normalizeMysqlConnectionString`) |
| `./connection-strings/mssql` | Dependency-free Aspire SQL Server ADO.NET connection-string parser (`normalizeMssqlConnectionString`) |
| `./pg-fast` | Opt-in direct PostgreSQL client (`createPgFastClient`) over `postgres@4.3.0` with PgBouncer transaction-mode guards |
| `./commands` | Transaction-bound command store, outbox relay, retention, and recovery contracts |
| `./commands/postgres` | PostgreSQL command store, outbox relay store, LISTEN/NOTIFY wakeup, `allocateConnections`, and first-party `createPostgresCommandClient` |

## PostgreSQL Command & Outbox Stores

Use `createPostgresCommandClient` to wire `createPostgresCommandStore`, `createPostgresCommandOutboxRelayStore`, and `createPostgresOutboxNotifier` over a single lazy pool without exposing root lifecycle methods inside transaction callbacks:

```ts
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
  createPostgresCommandStore,
  createPostgresOutboxNotifier,
} from '@netscript/database/commands/postgres';

const client = createPostgresCommandClient({
  connectionString: 'postgres://postgres:postgres@127.0.0.1:5432/app',
  searchPath: 'public',
});

const store = createPostgresCommandStore(client.transactions, {
  transactionTimeoutMs: 5000,
});
const relay = createPostgresCommandOutboxRelayStore(client.transactions, {
  transactionTimeoutMs: 5000,
  recovery: true,
  root: client.root,
});
const notify = createPostgresOutboxNotifier(client.root, 'command_outbox');

await notify.close();
await client.close();
```

The command store, the relay store and `bindPostgresCommandOutbox` take an optional `schema` for
command tables outside the `search_path` of the connection. For the outbox of the sagas plugin pass
`nsSagasSpace.namespace` from `@netscript/plugin-sagas/database/postgres`; its migrations also
create the columns and indexes that `recovery: true` needs. A value that is not one PostgreSQL
identifier throws a `TypeError` before the first query.

`mapError` on `createPostgresCommandClient` replaces a `DbError` with an error of your application.
It gets the raw driver error, the phase (`acquire`, `begin`, `query`, `transaction` or `commit`) and
the default error.

## Aspire Connection Strings

Normalize Aspire ADO.NET key/value settings without pulling in database drivers:

```ts
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { normalizeMysqlConnectionString } from '@netscript/database/connection-strings/mysql';
import { normalizeMssqlConnectionString } from '@netscript/database/connection-strings/mssql';

const pgUrl = normalizePostgresConnectionString(
  'Host=localhost;Port=5432;Database=app;Username=app;Password=secret;SSL Mode=VerifyFull',
);
const mysqlCfg = normalizeMysqlConnectionString(
  'Server=db;Database=shop;UID=app;Pwd="a;b";SslMode=VerifyFull',
);
const mssqlCfg = normalizeMssqlConnectionString(
  'Server=tcp:db,1433;Initial Catalog=shop;User ID=app;Password="a;b"',
);
```

## Direct PostgreSQL Access (`pg-fast`)

```ts
import { createPgFastClient } from '@netscript/database/pg-fast';

const sql = createPgFastClient({
  connectionString: 'postgres://user:pass@127.0.0.1:6432/app?pgbouncer=true',
});
await sql.end({ timeoutSeconds: 0 });
```

## Permissions

- **Root `.`, `./contracts`, `./ports`, `./ports/operations`, `./runtime`, `./connection-strings/*`, `./commands`:** run in memory and require no Deno permissions.
- **`./pg-fast` and `./commands/postgres`:** require `--allow-net=<host>:<port>` for the PostgreSQL host and `--allow-env` (the underlying `postgres` driver reads `PG*` defaults such as `PGPORT` during client initialization even when given an explicit connection string).

## Docs

- [Data persistence overview](https://rickylabs.github.io/netscript/data-persistence/)
- [API docs on JSR](https://jsr.io/@netscript/database/doc)
