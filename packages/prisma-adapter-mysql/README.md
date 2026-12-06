# @netscript/prisma-adapter-mysql

[![JSR](https://jsr.io/badges/@netscript/prisma-adapter-mysql)](https://jsr.io/@netscript/prisma-adapter-mysql)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**A Prisma 7 driver adapter that connects Prisma Client to MySQL and MariaDB through the dynamically
imported npm `mysql2/promise` driver.**

Prisma's official MariaDB adapter rides on the npm `mariadb` package, which reaches into Node socket
internals that Deno's compatibility layer does not provide — the run dies on
`Symbol(Deno.internal.rid)` before the first query. `@netscript/prisma-adapter-mysql` uses mysql2
instead: one `PrismaMySql` factory dynamically loads `mysql2/promise`, opens a connection pool when
Prisma connects, and serves MySQL and MariaDB through the Prisma 7 driver-adapter interface. The
deployment must provide Deno npm resolution, Node-compatible socket APIs, and network access. It is
the engine behind `@netscript/database`'s MySQL support.

## Why teams use it

- **mysql2 driver** — dynamically imports npm `mysql2/promise` instead of npm `mariadb`, avoiding
  the `Symbol(Deno.internal.rid)` failure while still relying on Deno's npm and Node-compat layers.
- **MySQL and MariaDB from one factory** — `PrismaMySql` serves both engines; `inferCapabilities`
  reads the server version to report whether relation joins are supported.
- **Pooled connections** — Prisma receives the factory and owns the connected pool through
  `$disconnect()`. A caller that invokes `connect()` directly owns the returned
  `PrismaMySqlConnectedAdapter` and must call `dispose()`.
- **Fully typed surface** — configuration, query, result, and isolation-level types
  (`MySqlConnectionConfig`, `PrismaMySqlQuery`, `PrismaMySqlResultSet`, `PrismaMySqlIsolationLevel`)
  are exported from the package root.

## Install

```bash
deno add jsr:@netscript/prisma-adapter-mysql@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

Prerequisites: a running MySQL or MariaDB server and a generated Prisma 7 client for your schema.
The generated client also needs `@prisma/client` resolvable through your Deno import map or an
`npm:` specifier; the workspace catalog alone is not an import map.

```typescript
import { PrismaClient } from './schema/.generated/client.server.ts';
import { PrismaMySql } from '@netscript/prisma-adapter-mysql';

// Construct the adapter factory from a MySQL/MariaDB connection config.
const adapter = new PrismaMySql({
  hostname: 'localhost',
  port: 3306,
  username: 'root',
  password: 'password',
  db: 'app',
  poolSize: 5,
  timeout: 10_000,
}, {
  onConnectionError(error) {
    console.error('MySQL connection error:', error);
  },
});

// Hand the adapter to Prisma Client; the pool opens on connect.
const prisma = new PrismaClient({ adapter });

try {
  const result = await prisma.$queryRawUnsafe('SELECT 1');
  console.log(result);
} finally {
  await prisma.$disconnect();
}
```

## Public surface

| Symbol                                                        | What it gives you                                 |
| ------------------------------------------------------------- | ------------------------------------------------- |
| `PrismaMySql`                                                 | The driver-adapter factory Prisma Client consumes |
| `PrismaMySqlConnectedAdapter`                                 | The connected adapter: raw queries, transactions  |
| `inferCapabilities`                                           | Server-version capability probe (relation joins)  |
| `MySqlConnectionConfig`, `MySqlTlsConfig`, `PrismaMySqlOptions` | Connection, TLS, and adapter configuration types  |
| `PrismaMySqlQuery`, `PrismaMySqlResultSet`                    | Query and result-set shapes                       |
| `PrismaMySqlIsolationLevel`                                   | Supported transaction isolation levels            |

The always-current symbol list is
[`deno doc jsr:@netscript/prisma-adapter-mysql@<version>`](https://jsr.io/@netscript/prisma-adapter-mysql/doc)
(pin `<version>` on the pre-release line, as above).

## Docs

- **Reference — adapter options and exports**:
  [rickylabs.github.io/netscript/reference/prisma-adapter-mysql/](https://rickylabs.github.io/netscript/reference/prisma-adapter-mysql/)
- **Data & Persistence — the NetScript data layer around it**:
  [rickylabs.github.io/netscript/data-persistence/](https://rickylabs.github.io/netscript/data-persistence/)
- **API docs on JSR**:
  [jsr.io/@netscript/prisma-adapter-mysql/doc](https://jsr.io/@netscript/prisma-adapter-mysql/doc)

## Compatibility

This package is a temporary Prisma 7 integration boundary ahead of the Prisma 8 / Prisma-next
database-layer rewrite. It dynamically imports npm `mysql2/promise`, so Deno deployments need npm
resolution, Node-compatible socket APIs, and `--allow-net`. The low-level factory accepts only the
structured `MySqlConnectionConfig` fields; it does not parse connection strings.

`poolSize` maps to mysql2 `connectionLimit` and defaults to `10` (matching mysql2's documented
`PoolOptions.connectionLimit` default). `timeout` maps only to the initial mysql2 `connectTimeout`;
it is not a query, transaction, queue, idle, or total-operation timeout.

`allowPublicKeyRetrieval` defaults to `true` so unencrypted local and development databases (such as
a scaffolded Aspire MySQL container) connect without extra configuration; this deliberately differs
from `mysql2` >= 3.26, whose own default is `false`.

> **Security warning:** On an unencrypted connection, the RSA public key is fetched from the server,
> so a man-in-the-middle on the network path can substitute its own key and capture the password. In
> production, use certificate-verifying TLS — `tls.mode: 'verify_ca'`, `tls.mode: 'verify_identity'`
> (with `caCerts` and `verifyIdentity: true`), or `rejectUnauthorized: true` — where public-key
> retrieval is never used, or set `allowPublicKeyRetrieval: false` (also
> `?allowPublicKeyRetrieval=false` or `<PREFIX>_ALLOW_PUBLIC_KEY_RETRIEVAL=false` through
> `@netscript/database/adapters/mysql`). Note that `tls.mode: 'required'` and `'preferred'` default
> `rejectUnauthorized: false`, which encrypts traffic without authenticating the server certificate.

Non-CA TLS options on `MySqlTlsConfig` (`mode: 'required' | 'preferred' | 'verify_ca'`,
`rejectUnauthorized`, `verifyIdentity`, `cert`, `key`, `passphrase`, `pfx`, `crl`, `ciphers`,
`minVersion`, `maxVersion`) are forwarded directly into mysql2 `ssl`. `tls.mode: 'preferred'`
behaves like `'required'` and errors if the server lacks TLS rather than falling back to plaintext.
`tls.mode: 'verify_identity'` remains deprecated and retains its legacy behavior when used alone
without other TLS fields: without non-empty `caCerts`, mysql2 `ssl` is left unset; with only
non-empty `caCerts`, only their newline-joined value is forwarded as `ssl.ca`.

Result-returning queries (including `WITH ... SELECT` / `WITH RECURSIVE ... SELECT` CTEs) execute
with mysql2 `rowsAsArray: true`, `jsonStrings: true`, `timezone: 'Z'`, `supportBigNumbers: true`,
and `bigNumberStrings: true`, and use real `[rows, fields]` column metadata so 0-row results,
NULL-heavy columns, duplicate column aliases, JSON columns, large `BIGINT` values, and UTC
`DATE`/`DATETIME` values remain accurate across host timezones. With `timezone: 'Z'`, `mysql2`
parses wire timestamps as UTC without issuing `SET time_zone`; because MySQL converts `TIMESTAMP`
columns using the server session time zone, keep the server or session in UTC (the Docker default).

Works against MySQL 8.x (including 8.4) and MariaDB servers.

## License

Apache-2.0 — see [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.
