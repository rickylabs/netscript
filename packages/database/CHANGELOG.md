# Changelog

## Unreleased

- **Breaking:** an error that a transaction callback throws reaches the caller as the same object. A
  transaction whose `COMMIT` PostgreSQL answers with a rollback rejects. `createPostgresCommandClient`
  rejects with a `DbError` instead of the raw `postgres` error, and its `timeout` covers `COMMIT`.

- Add the getters `sqlState` and `constraint` to `DbError`, the type `DbDriverErrorMapper` for the
  option `mapError` of `createPostgresCommandClient` and `postgres()`, and the subpath
  `@netscript/database/driver` for the authors of a database adapter. `classifySqlstate` is part of it.

- Add `schema` to `PostgresCommandStoreOptions` and `bindPostgresCommandOutbox` for command tables
  outside the `search_path` of the connection. The stores check the name and quote it in every
  statement.
- A relay without `recovery` skips parked outbox rows.
- Add `db.query.invalid_input` (HTTP 400 `BAD_REQUEST`, non-retryable) and `db.query.failed`
  (HTTP 500 `INTERNAL_SERVER_ERROR`, non-retryable) to `DbErrorCode` so invalid data inputs,
  schema faults, raised SQL exceptions, and unclassified query failures no longer collapse into
  retryable `db.connection.unavailable` responses.
- Add `db.rls.snapshot_filtered` (HTTP 403 `FORBIDDEN`, non-retryable) to `DbErrorCode`. CDC with an
  initial snapshot and embedded realtime fail with it at the start when row-level security applies to
  the database role.

- Prisma transaction admission failures with code `P2028` and no SQLSTATE are retryable
  before callback entry. The same code at commit remains non-retryable.

- **Breaking:** Tightened `PostgresDriverAdapter` so `provider` (`'postgres'`), `adapterName`
  (`string`), and the connected `PostgresConnectedDriverAdapter` return shape of `connect()` are
  now required to match Prisma 7's `SqlDriverAdapterFactory`. Test fakes or custom adapters written
  against the previous loose shape must supply those fields:

  ```ts
  // Before
  const fake: PostgresDriverAdapter = {
    provider: 'pg',
    connect: () => Promise.resolve({}),
  };

  // After
  const fake: PostgresDriverAdapter = {
    provider: 'postgres',
    adapterName: '@prisma/adapter-pg',
    connect: () => Promise.resolve(connectedAdapter), // satisfies PostgresConnectedDriverAdapter
  };
  ```

- Forward `poolSize` (as `pg.PoolConfig.max`), `timeout`, `applicationName`, `schema`, and
  `adapterName` cleanly in `PostgresAdapter`.
- Parse `allowPublicKeyRetrieval=true|false|1|0` in `parseMysqlConnectionString` and
  `<PREFIX>_ALLOW_PUBLIC_KEY_RETRIEVAL` in `getMysqlConfigFromEnv` (throwing a configuration error
  on unrecognized or empty values), and forward `allowPublicKeyRetrieval` through `MysqlAdapter` to
  `@netscript/prisma-adapter-mysql`. **Security warning:** On an unencrypted MySQL connection,
  fetching the server RSA public key allows a man-in-the-middle to substitute its own key and
  capture the password. `@netscript/prisma-adapter-mysql` defaults `allowPublicKeyRetrieval` to
  `true` (deliberately differing from `mysql2` >= 3.26, whose default is `false`) so unencrypted
  local and dev databases such as a scaffolded Aspire MySQL container connect without extra config.
  In production, use certificate-verifying TLS (`tls.mode: 'verify_ca'`, `tls.mode: 'verify_identity'`
  with `caCerts`/`verifyIdentity: true`, or `rejectUnauthorized: true`, since `required`/`preferred`
  default `rejectUnauthorized: false`), where public-key retrieval is never used, or set
  `allowPublicKeyRetrieval: false` (`?allowPublicKeyRetrieval=false` /
  `<PREFIX>_ALLOW_PUBLIC_KEY_RETRIEVAL=false`).
- Refuse duplicate PostgreSQL connection-string keys, case variants and aliases, including identical
  repeated values, with credential-safe `PostgresConnectionStringError` reason `duplicate-key`.
  Accept libpq `verify-ca`/`verify-full` TLS mode spellings and canonicalize decimal ports.
- Install immutable plugin SQL migration sidecars before Prisma deployment; add bounded outbox
  `pruneSettled` with primary-key progress and delete-time eligibility checks.

- Add dependency-free PostgreSQL connection-string normalization at
  `@netscript/database/connection-strings/postgres`, preserving explicit TLS modes and refusing
  unsupported settings with `PostgresConnectionStringError`.
- Share quoted ADO.NET tokenization with MSSQL. Malformed segments and unterminated or trailing
  quoted values now throw the public `AdoNetConnectionStringSyntaxError` from
  `@netscript/database/adapters/mssql` instead of being ignored.
- Add raw command relay leases, fenced settlement and normalized checked acceptance metadata with
  PostgreSQL conformance.
- Add the opt-in `./commands/postgres` adapter with safe receipt claims and callback-bound
  audit/outbox writes.
- Preserve the callback transaction-client type in `withTransaction` and expose
  `TransactionClientPort` through `./commands`.
- Add the focused `@netscript/database/commands` transaction-bound command store contract.
- Classify PostgreSQL command failures by Prisma error shape, so lock-timeout and serialization
  failures from a separately loaded `@prisma/client` stay busy or retryable.
