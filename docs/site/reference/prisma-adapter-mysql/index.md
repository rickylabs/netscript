---
layout: layouts/base.vto
title: "@netscript/prisma-adapter-mysql"
---

# `@netscript/prisma-adapter-mysql`

Prisma driver adapter for MySQL and MariaDB on Deno. Use it when a Prisma client connects to MySQL
or MariaDB; it imports the npm `mysql2/promise` driver at runtime for connection pooling, query
execution and Node.js-compatible socket streams.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/prisma-adapter-mysql` | `./mod.ts` | The [`PrismaMySql` factory](#adapter-factory), the [connected adapter](#connected-adapter), and query, result and configuration types. |

`PrismaMySql` is the factory you construct with a connection configuration and pass to Prisma.
Prisma calls `connect()` and owns the resulting `PrismaMySqlConnectedAdapter` until `$disconnect()`.
A direct `connect()` caller owns that result and must call `dispose()`.

## Adapter factory

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `PrismaMySql` | class | `new PrismaMySql(config: MySqlConnectionConfig, options?: PrismaMySqlOptions)` | Factory for creating Prisma MySQL adapter instances. Exposes `provider: "mysql"`, `adapterName: string`, and `connect(): Promise<PrismaMySqlConnectedAdapter>`. |
| `PrismaMySqlAdapterFactory` | class | `PrismaMySqlAdapterFactory` | Re-export alias of `PrismaMySql`. |
| `inferCapabilities` | function | `function inferCapabilities(version: unknown): MySqlCapabilities` | Infer server capabilities from a version string. |

## Connected adapter

| Symbol | Kind | Description |
| --- | --- | --- |
| `PrismaMySqlConnectedAdapter` | interface | Connected MySQL adapter returned by `PrismaMySql.connect()`. Provides `queryRaw`, `executeRaw`, `executeScript`, `getConnectionInfo`, `startTransaction`, `dispose`, and `underlyingDriver`. |
| `PrismaMySqlTransactionAdapter` | interface | Connected transaction adapter returned by `startTransaction`. Provides `queryRaw`, `executeRaw`, `commit`, and `rollback`. |
| `PrismaMySqlConnectionInfo` | interface | Connection details reported to Prisma (`schemaName?`, `supportsRelationJoins`). |

## Query and result types

| Symbol | Kind | Description |
| --- | --- | --- |
| `PrismaMySqlQuery` | interface | A Prisma query: `sql: string`, `args: unknown[]`, and `argTypes` metadata for each argument. |
| `PrismaMySqlResultSet` | interface | Result set from raw queries: `columnNames`, `columnTypes`, `rows`, and optional `lastInsertId`. |
| `PrismaMySqlIsolationLevel` | type alias | `"READ UNCOMMITTED" \| "READ COMMITTED" \| "REPEATABLE READ" \| "SNAPSHOT" \| "SERIALIZABLE"` — isolation levels accepted by the adapter. |

## Configuration types

| Symbol | Kind | Description |
| --- | --- | --- |
| `MySqlConnectionConfig` | interface | Structured MySQL connection configuration: `hostname?`, `port?`, `username?`, `password?`, `db?`, `poolSize?` (default `10`), `timeout?`, `allowPublicKeyRetrieval?` (default `true`), and `tls?`. |
| `MySqlTlsConfig` | interface | Structured MySQL TLS options: `mode?` (`'disabled' \| 'preferred' \| 'required' \| 'verify_ca' \| 'verify_identity'`), `caCerts?`, `rejectUnauthorized?`, `verifyIdentity?`, `cert?`, `key?`, `passphrase?`, `pfx?`, `crl?`, `ciphers?`, `minVersion?`, and `maxVersion?`. |
| `PrismaMySqlOptions` | interface | Adapter options: `database?` (reported schema name) and `onConnectionError?` (contained connection-failure observer). |
| `MySqlCapabilities` | interface | Capabilities of the connected MySQL server (`supportsRelationJoins`). |

## Runtime and deployment constraints

- **Dependency:** imports `mysql2/promise` from npm at runtime.
- **Node compatibility:** the deployment must provide Deno npm resolution and Node-compatible
  socket APIs; database access requires `--allow-net`.
- **Pool ownership:** pass the `PrismaMySql` factory to Prisma. Prisma owns the connected `mysql2`
  pool and closes it through `$disconnect()`. Only callers that invoke `connect()` directly own the
  returned adapter and call `dispose()` themselves.
- **Timeout:** `timeout` maps only to mysql2 `connectTimeout`, the initial connection-establishment
  deadline. It is not a query, transaction, queue, idle, or total-operation timeout; mysql2
  supplies its default when omitted.
- **Connection strings:** this low-level factory accepts only the individual
  `MySqlConnectionConfig` fields. Higher-level NetScript database configuration may normalize other
  input forms separately.

### Public-key retrieval (`allowPublicKeyRetrieval`)

`allowPublicKeyRetrieval` defaults to `true` so unencrypted local and development databases (such as
a scaffolded Aspire MySQL container) connect without extra configuration; this deliberately differs
from `mysql2` >= 3.26, whose own default is `false`.

> [!WARNING]
> On an unencrypted connection, the RSA public key is fetched from the server, so a
> man-in-the-middle on the network path can substitute its own key and capture the password. In
> production, use certificate-verifying TLS — `tls.mode: "verify_ca"`, `tls.mode: "verify_identity"`
> (with `caCerts` and `verifyIdentity: true`), or `rejectUnauthorized: true` — where public-key
> retrieval is never used, or set `allowPublicKeyRetrieval: false` (also
> `?allowPublicKeyRetrieval=false` or `<PREFIX>_ALLOW_PUBLIC_KEY_RETRIEVAL=false`). Note that
> `tls.mode: "required"` and `"preferred"` default `rejectUnauthorized: false`, which encrypts
> traffic without authenticating the server certificate.

- **Time zones (`TIMESTAMP`):** The adapter configures `mysql2` with `timezone: "Z"`, which parses
  wire timestamps as UTC without issuing `SET time_zone`; because MySQL interprets `TIMESTAMP`
  columns in the server session time zone, keep the server or session in UTC (the Docker default).

### TLS modes and legacy `verify_identity`

Non-CA TLS options (`mode: "required" | "preferred" | "verify_ca"`, `rejectUnauthorized`,
`verifyIdentity`, `cert`, `key`, `passphrase`, `pfx`, `crl`, `ciphers`, `minVersion`, `maxVersion`)
are forwarded into `mysql2` `ssl`. `tls.mode: "preferred"` behaves like `"required"` and errors if
the server lacks TLS rather than falling back to plaintext. `tls.mode: "verify_identity"` remains
deprecated because its legacy standalone behavior does not match its name.

> [!CAUTION]
> - When `tls.mode: "verify_identity"` is used alone without `caCerts` or other TLS options,
>   mysql2 `ssl` is left unset and the connection is plaintext.
> - With only non-empty `caCerts`, only their newline-joined value is forwarded as `ssl.ca`. mysql2
>   hostname identity verification is not enabled unless `verifyIdentity: true` is also set.

## Examples

### Connect Prisma Client to MySQL

```typescript
import { PrismaClient } from "../../schema/.generated/client.server.ts";
import { PrismaMySql } from "@netscript/prisma-adapter-mysql";

// 1. Connection configuration
const config = {
  hostname: "localhost",
  port: 3306,
  username: "root",
  password: "password",
  db: "mydb",
  poolSize: 5,
  timeout: 10000,
};

// 2. Construct the adapter factory with options
const adapterFactory = new PrismaMySql(config, {
  database: "mydb",
  onConnectionError(error) {
    console.error("MySQL connection error:", error);
  },
});

// 3. Pass the factory to Prisma Client; Prisma opens the pool on connect.
const prisma = new PrismaClient({ adapter: adapterFactory });

try {
  // 4. Run a query
  const result = await prisma.$queryRawUnsafe("SELECT 1 + 1");
  console.log("Query Result:", result);
} finally {
  // 5. Deterministically disconnect Prisma and close its connection pool.
  await prisma.$disconnect();
}
```

The literal host and port are for illustration. In a NetScript workspace, Aspire assigns the
database endpoint, and `@netscript/database/adapters/mysql` reads it from the environment
(`getMysqlConfigFromEnv`).

> [!NOTE]
> `onConnectionError` observes errors classified as connection failures: fatal handshake/transport errors, server-capacity errors 1040/1203, and the adapter's closed set of transport/pool codes. Authentication, access, and missing-database errors 1045/1044/1049 fire only when driver-fatal. Callback failure is contained and never replaces the primary error.
