---
layout: layouts/base.vto
title: '@netscript/database'
---

# `@netscript/database`

Use database ports to separate application code from the driver. Handle a missing record in the
browser, bind a transaction to one server request, parse Aspire connection settings, allocate
PostgreSQL connection pools, or wire transactional command stores and outbox relays.

To declare a Drizzle space, generate a browser schema or review a migration,
see the [Drizzle integration](../database-drizzle/index.md) and the dialect adapters for
[PostgreSQL 18](../database-drizzle-postgres/index.md),
[MySQL](../database-drizzle-mysql/index.md),
[SQL Server](../database-drizzle-mssql/index.md),
[SQLite](../database-drizzle-sqlite/index.md) and
[Turso](../database-drizzle-turso/index.md).

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/database` | `./mod.ts` | Root surface: [ports](#ports), [browser-safe errors](#database-errors), [pool allocation](#root-helpers-and-pool-allocation), and URI helpers. |
| `@netscript/database/contracts` | `./src/contracts/mod.ts` | [Browser-safe errors and row selection](#database-errors). |
| `@netscript/database/ports` | `./ports/mod.ts` | [Narrow database kernel ports and shared types](#ports). |
| `@netscript/database/ports/operations` | `./src/ports/operations.ts` | [Port inputs and results](#ports). |
| `@netscript/database/runtime` | `./src/runtime/mod.ts` | [Server identity and transaction scopes](#transaction-scopes). |
| `@netscript/database/connection-strings/postgres` | `./connection-strings/postgres.ts` | [Dependency-free PostgreSQL connection-string normalization](#postgresql-connection-strings). |
| `@netscript/database/connection-strings/mysql` | `./connection-strings/mysql.ts` | [MySQL connection settings](#mysql-and-sql-server-connection-strings). |
| `@netscript/database/connection-strings/mssql` | `./connection-strings/mssql.ts` | [SQL Server connection settings](#mysql-and-sql-server-connection-strings). |
| `@netscript/database/pg-fast` | `./pg-fast.ts` | [Opt-in high-throughput `postgres` client (`createPgFastClient`, PgBouncer-safe config)](#opt-in-pg-fast-client). |
| `@netscript/database/commands` | `./commands.ts` | [Bound command port and logical rows](#command-persistence). |
| `@netscript/database/commands/postgres` | `./commands-postgres.ts` | [Callback-bound PostgreSQL command client, store, and outbox relay](#postgresql-command-adapter). |

## Database errors

Import `DbError` and `requireRow` from `@netscript/database/contracts` in the browser or on the
server. The module loads no drivers. `requireRow(rows)` returns the first row. An empty array
raises a `DbError` with code `db.query.not_found`, HTTP status 404 and RPC code `NOT_FOUND`.
When reported by the database server, `DbError` also carries optional validated `sqlState` (five
characters matching `[0-9A-Z]`) and `constraint` (a bounded schema identifier) for server-side
branching. Table names, column names, `detail`, `hint`, and raw driver messages are excluded, and
wire error handlers omit `sqlState` and `constraint` from client responses. Use `nextAction` for
guidance. If the commit outcome is unknown, check whether the change committed before retrying.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `DbError` | class | `class DbError extends Error` | Structured database error carrying code, HTTP status, RPC code, optional server-side `sqlState` and `constraint`, and next action. |
| `DbErrorCode` | type alias | `type DbErrorCode` | Closed vocabulary of framework database error codes. |
| `DbErrorDetails` | interface | `interface DbErrorDetails` | Optional structured diagnostics attached to a `DbError`, including `sqlState` and `constraint`. |
| `DbErrorPhase` | type alias | `type DbErrorPhase` | Driver-boundary phase (`'acquire' \| 'begin' \| 'query' \| 'transaction' \| 'commit' \| 'rollback'`). |
| `DbErrorBoundaryContext` | interface | `interface DbErrorBoundaryContext` | Frozen phase, target, space, `sqlState`, `constraint`, and `defaultError` passed to a `DbDriverErrorMapper`. |
| `DbDriverErrorMapper` | type alias | `type DbDriverErrorMapper` | Synchronous opt-in hook `(raw: unknown, context: DbErrorBoundaryContext) => Error \| undefined` run at the driver boundary before raw driver details are discarded. |
| `DbRpcCode` | type alias | `type DbRpcCode` | Closed RPC status code mapping for `DbError`. |
| `requireRow` | function | `function requireRow<T>(rows: readonly T[]): T` | Return the first row or throw `DbError('db.query.not_found')`. |

### Error codes

Every `DbError` carries one code from the closed `DbErrorCode` union. `retryable` is `true` only
for HTTP 503 and 504 codes. On `db.query.failed`, `retryable: false` means there is no known
reason why repeating the same call would succeed later. Unclassified driver errors, schema faults,
server expression faults and raised SQL exceptions map to `db.query.failed`.

| Code | HTTP | RPC code | Retryable | When returned |
| --- | --- | --- | --- | --- |
| `db.query.not_found` | 404 | `NOT_FOUND` | `false` | `requireRow` received an empty array. |
| `db.query.invalid_input` | 400 | `BAD_REQUEST` | `false` | The database rejected a supplied value for its type, range, length, encoding or JSON syntax. |
| `db.query.failed` | 500 | `INTERNAL_SERVER_ERROR` | `false` | The query failed due to a schema or binding fault, syntax error, expression fault (such as division by zero), raised SQL exception, data corruption or an unclassified error; `retryable: false` means there is no known reason why repeating the same call would succeed later. |
| `db.constraint.unique` | 409 | `CONFLICT` | `false` | A unique index, primary key or exclusion constraint rejected the write. |
| `db.constraint.foreign_key` | 400 | `BAD_REQUEST` | `false` | A foreign-key or restrict constraint rejected the write. |
| `db.constraint.check` | 400 | `BAD_REQUEST` | `false` | A check, not-null or generic integrity constraint rejected the write. |
| `db.tx.serialization_failure` | 503 | `SERVICE_UNAVAILABLE` | `true` | A concurrent transaction conflicted under serializable or snapshot isolation. |
| `db.tx.deadlock_detected` | 503 | `SERVICE_UNAVAILABLE` | `true` | The database aborted a transaction to break a deadlock. |
| `db.tx.context_mismatch` | 500 | `INTERNAL_SERVER_ERROR` | `false` | A transaction handle was used outside its callback, on the wrong space or across Promise and Effect pools. |
| `db.tx.unknown_commit_outcome` | 500 | `INTERNAL_SERVER_ERROR` | `false` | The connection dropped, timed out, or hit data corruption during `COMMIT`, or a non-transactional DDL step stopped mid-way. |
| `db.connection.unavailable` | 503 | `SERVICE_UNAVAILABLE` | `true` | The database, pool, socket or storage path was unreachable, overloaded, read-only, or missing a prepared statement. |
| `db.connection.timeout` | 504 | `GATEWAY_TIMEOUT` | `true` | Pool acquisition, lock acquisition, statement execution, transaction deadline or idle-in-transaction wait exceeded its limit. |
| `db.rls.denied` | 403 | `FORBIDDEN` | `false` | Row-level security rejected the query or the required tenant context was missing. |
| `db.rls.snapshot_filtered` | 403 | `FORBIDDEN` | `false` | Row-level security remained active on a CDC snapshot reader that requires `BYPASSRLS`. |
| `db.capability.unsupported` | 500 | `INTERNAL_SERVER_ERROR` | `false` | The target dialect or driver does not support the requested operation. |
| `db.policy.denied` | 403 | `FORBIDDEN` | `false` | Authentication, database privileges, read-only storage or a query interceptor refused the operation. |
| `db.migration.stale_plan` | 500 | `INTERNAL_SERVER_ERROR` | `false` | The database state changed after the migration plan was computed. |
| `db.migration.digest_mismatch` | 500 | `INTERNAL_SERVER_ERROR` | `false` | The migration bundle checksum did not match the journal or approved plan. |

PostgreSQL `25006` (`read_only_sql_transaction`), `26000` (`invalid_sql_statement_name`), and
`0A000` with `RevalidateCachedQuery`, MySQL `1290` (`ER_OPTION_PREVENTS_STATEMENT`), `1836`
(`ER_READ_ONLY_MODE`), and `1615` (`ER_NEED_REPREPARE`), and SQL Server `ELOGIN` errors without a
server error number share `db.connection.unavailable` so failover and cached-plan recovery retry
within configured limits. Because the drivers do not separate failover from an application
read-only transaction, an unknown statement name, or a server option restriction, those cases also
map to `db.connection.unavailable`.

## Ports

Import the smallest interface your operation needs from `@netscript/database/ports`.
The `DbOperations` namespace groups the input and result types. You can also import those
types individually from `@netscript/database/ports/operations`.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `DbConnectionPort` | interface | `interface DbConnectionPort` | Read target capabilities and close the connection. |
| `TransactionPort` | interface | `interface TransactionPort` | Run a callback with a `DbTransactionHandle`. |
| `DbHealthPort` | interface | `interface DbHealthPort` | Check readiness within a deadline. |
| `MigrationPort` | interface | `interface MigrationPort` | Plan and apply migrations and check for drift. |
| `SeedPort` | interface | `interface SeedPort` | Run seed jobs for selected spaces. |
| `DbCdcPort` | interface | `interface DbCdcPort` | Deliver committed changes to a subscriber. |
| `DbTelemetryPort` | interface | `interface DbTelemetryPort` | Read aggregate query measurements. |
| `DbCapabilities` | interface | `interface DbCapabilities` | Engine capability flags reported by a database target. |
| `DbDialect` | type alias | `type DbDialect` | Supported Drizzle SQL dialects (`postgres`, `mysql`, `mssql`, `sqlite`, `turso`). |
| `DbOperations` | type alias | `type DbOperations` | Grouped input and result types for port operations. |
| `DbTransactionHandle` | interface | `interface DbTransactionHandle` | Branded transaction token scoped to one callback. |
| `TX_BRAND` | const | `const TX_BRAND: unique symbol` | Runtime symbol branding active `DbTransactionHandle` instances. |
| `TransactionClientPort` | interface | `interface TransactionClientPort<TTx>` | Minimal interactive transaction callback bridge. |
| `TransactionOptions` | interface | `interface TransactionOptions` | Transaction isolation level and timeout options. |
| `DatabaseProvider` | type alias | `type DatabaseProvider` | Relational provider identifiers supported by command stores. |
| `IsolationLevel` | type alias | `type IsolationLevel` | SQL transaction isolation levels. |

### Transaction scopes

At the server boundary, pass the verified tenant and actor to `withDbExecutionContext` from
`@netscript/database/runtime`. The adapter creates one authority with `createTransactionScope`
per transaction port. It checks the handle, connection and space before each operation.
Only the current callback can use its handle. A copied or expired handle raises
`db.tx.context_mismatch`. Await nested callbacks before using the parent handle again.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `withDbExecutionContext` | function | `function withDbExecutionContext<T>(ctx, fn): Promise<T>` | Bind verified tenant and actor identity for the duration of a callback. |
| `currentDbExecutionContext` | function | `function currentDbExecutionContext(): DbExecutionContext \| undefined` | Read the active request database execution context. |
| `createTransactionScope` | function | `function createTransactionScope(target): DbTransactionScope` | Create a handle authority enforcing single-callback transaction ownership. |
| `DbExecutionContext` | interface | `interface DbExecutionContext` | Request-scoped tenant and actor metadata bound to database calls. |
| `DbTransactionScope` | interface | `interface DbTransactionScope` | Authority validating active transaction handles against connection and space. |

## Root helpers and pool allocation

Call `allocateConnections` before opening pools. Use the same plan across replicas and assign
each pool a distinct zero-based index within its role. A plan with `total: 32`, `web: 4`,
`relays: 1`, `relayTotal: 2` and `reserve: 1` gives the web pools 8, 7, 7 and 7 connections.
The relay gets two and one slot remains available for a listener. Pass
`limits.limitFor('web', index)` as the pool maximum. Drain a pool before reusing its index.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `allocateConnections` | function | `function allocateConnections(plan: ConnectionPlan): Allocation` | Divide one budget across simultaneous pool owners. |
| `ConnectionPlan` | interface | `interface ConnectionPlan` | Required total and owner counts, optional reserve and combined relay limit. |
| `Allocation` | interface | `interface Allocation` | Frozen per-role maxima and a checked `limitFor(role, index)` lookup. |
| `withTransaction` | function | `function withTransaction(client, fn, options): Promise` | Execute operations within an interactive `TransactionClientPort` callback. |
| `parseConnectionString` | function | `function parseConnectionString(connectionString)` | Parse a PostgreSQL, MySQL, or SQL Server URI connection string. |
| `buildPostgresConnectionString` | function | `function buildPostgresConnectionString(parts): string` | Build a PostgreSQL URI connection string from parts. |
| `buildMssqlConnectionString` | function | `function buildMssqlConnectionString(parts): string` | Build a SQL Server connection string from parts. |

## Connection strings

### PostgreSQL connection strings

Exported from `@netscript/database/connection-strings/postgres`, without loading a database driver.
`normalizePostgresConnectionString` preserves PostgreSQL URIs byte-for-byte and translates Npgsql
key/value strings, including explicit TLS modes and encoded credentials. Unsupported settings and
malformed input throw `PostgresConnectionStringError` with a typed
`PostgresConnectionStringErrorReason`: `duplicate-key`, `unsupported-key`, `unsupported-value`, or
`invalid-format`. Duplicate keys, case variants and aliases are refused even when their values are
identical; the error's `key` identifies the canonical lowercase option, and its message omits
values. TLS modes accept both Npgsql `VerifyCA`/`VerifyFull` and libpq `verify-ca`/`verify-full`
spellings, case-insensitively. Decimal ports are canonicalized (`Port=05432` becomes `:5432`).
Quoted delimiters and doubled quote escapes are preserved. Certificate settings and `SSL Mode=Allow`
are refused.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `normalizePostgresConnectionString` | function | `function normalizePostgresConnectionString(input: string): string` | Normalize PostgreSQL URIs and Npgsql ADO.NET strings into a canonical URI. |
| `PostgresConnectionStringError` | class | `class PostgresConnectionStringError extends Error` | Typed parser error omitting sensitive connection values. |
| `PostgresConnectionStringErrorReason` | type alias | `type PostgresConnectionStringErrorReason` | Closed failure reason union for PostgreSQL connection-string parsing. |
| `AdoNetConnectionStringSyntaxError` | class | `class AdoNetConnectionStringSyntaxError extends Error` | Malformed ADO.NET key/value syntax error omitting sensitive values. |

### MySQL and SQL Server connection strings

Both parsers accept ADO.NET key-value pairs. Supply the host, database, login and password.
Quote values containing semicolons. The parsers reject unknown and duplicate keys, including
aliases. Keep the returned settings private because they include the password.

- `normalizeMysqlConnectionString` returns `MysqlConnectionSettings` with a default port of 3306.
  If you supply `SslMode=VerifyFull`, the result includes `sslMode: 'verify-full'`.
- `normalizeMssqlConnectionString` returns `MssqlConnectionSettings` with a default port of 1433.
  It accepts `Server=tcp:db,1433` or a separate `Port` setting. Supplying both ports fails.
  Encryption and certificate validation are on by default.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `normalizeMysqlConnectionString` | function | `function normalizeMysqlConnectionString(input: string): MysqlConnectionSettings` | Parse Aspire MySQL ADO.NET settings without loading a driver. |
| `MysqlConnectionSettings` | interface | `interface MysqlConnectionSettings` | Validated MySQL host, port, database, credentials, and TLS mode. |
| `normalizeMssqlConnectionString` | function | `function normalizeMssqlConnectionString(input: string): MssqlConnectionSettings` | Parse Aspire SQL Server ADO.NET settings without loading a driver. |
| `MssqlConnectionSettings` | interface | `interface MssqlConnectionSettings` | Validated SQL Server host, port, database, credentials, and encryption options. |

## Command persistence

`@netscript/database/commands` exports `createCommandStoreCapabilities`, `CommandStoreCapabilities`,
`CommandTransactionRequest`, `CommandStorePort`, `CommandTransaction`, `ReceiptClaim`,
`ReceiptClaimResult`, `ReceiptCompletion`, `StoredCommandReceipt`, `CommandReceiptRow`,
`StoredCommandAudit` and `StoredCommandOutbox`.

- The raw port has no service dependency.
- All side-record methods share the provider callback's business handle. The provider must
  construct that binding and invoke work at most once.
- Capability metadata alone does not certify atomicity.
- Busy is terminal until rollback.

`CommandStoreError` is the exported raw provider failure class, with `CommandStoreFailure` carrying
bounded store phase/retryability, cancellation or receipt corruption. It has no dependency on
service errors. Its JSON form omits cause, message and stack; adapters keep driver-specific codes
and messages solely in the trusted cause and preserve arbitrary callback errors.

### PostgreSQL command adapter

`@netscript/database/commands` also exports `TransactionClientPort<TTx>`. `withTransaction`
preserves this callback type independently of the root type without a root-client assertion.

`@netscript/database/commands/postgres` exports `createPostgresCommandClient`,
`PostgresCommandClientHandle`, `PostgresCommandClientOptions`, `createPostgresCommandStore`,
`PostgresCommandStoreOptions` and `PostgresCommandClient`. Call `createPostgresCommandClient` with
a PostgreSQL connection string (and optional `searchPath`) to obtain a lazy pooled client with
`transactions` (for callback-bound stores), `root` (for LISTEN/NOTIFY and recovery probes), and
`close()` / `[Symbol.asyncDispose]()`. Supply `client.transactions` and a finite
`transactionTimeoutMs` to `createPostgresCommandStore` or `createPostgresCommandOutboxRelayStore`.
The fixture in `packages/database/tests/fixtures/command-store/` provides the SQL checks and
indexes. See the [command store](/services-sdk/commands/#put-every-database-write-on-the-supplied-transaction)
and [outbox relay](/services-sdk/command-relay/#compose-one-relay-in-your-existing-backend) guides.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `createPostgresCommandClient` | function | `function createPostgresCommandClient(options): PostgresCommandClientHandle` | Construct a lazy `postgres` command client with callback-bound transactions and explicit close. |
| `PostgresCommandClientHandle` | interface | `interface PostgresCommandClientHandle` | Lifecycle handle exposing `transactions`, `root`, `close()`, and `[Symbol.asyncDispose]()`. |
| `PostgresCommandClientOptions` | interface | `interface PostgresCommandClientOptions` | Connection string, pool sizing, `searchPath`, timeout, and optional `mapError` options. |
| `createPostgresCommandStore` | function | `function createPostgresCommandStore(transactions, options): CommandStorePort` | Create a PostgreSQL command store bound to a `TransactionClientPort`. |
| `PostgresCommandStoreOptions` | interface | `interface PostgresCommandStoreOptions` | Finite `transactionTimeoutMs` and optional lock/claim controls. |
| `PostgresCommandClient` | interface | `interface PostgresCommandClient` | Raw SQL execution surface passed inside a command transaction callback. |

Every claim, completion, audit and outbox insert uses that same callback. Receipt claims use
`ON CONFLICT DO NOTHING RETURNING` and one indexed winner read. Claim wait must be 1–60,000
milliseconds; PostgreSQL's unbounded zero setting is refused. Successful claims restore local lock
timeout; busy causes rollback with no later side query. A locally claimed receipt must be complete
before commit. Serialization/deadlock failures are retryable without callback retries. Cooperative
cancellation checks framework boundaries, and `createPostgresCommandClient` enforces both `maxWait`
admission timeouts and finite transaction `timeout` deadlines (`statement_timeout`,
`idle_in_transaction_session_timeout`, and callback deadline). Supply an optional synchronous
`mapError?: DbDriverErrorMapper` on `createPostgresCommandClient` to distinguish `acquire` wait
timeouts, `transaction` deadlines, `begin` setup errors, `query` statement timeouts (`57014`), and
`commit` failures by `context.phase`; returning `undefined` or throwing keeps the default behavior.
Raw diagnostics stay in the trusted
cause. Note: when passing pre-stringified JSON into `$queryRawUnsafe` / `$executeRawUnsafe` over
`postgres@4.3.0`, cast `($1::text)::jsonb` (or pass the structured JS value directly) so the driver
does not double-encode the string into a JSONB scalar.

Package import and construction run no DDL and have no queue dependency.

### Command outbox relay

The raw `CommandOutboxRelayStore` contains no decoded payload, service, worker or queue type.
`createPostgresCommandOutboxRelayStore` uses the consumer-owned migration and true transaction
callback. It claims due unpublished/nonterminal rows with bounded SKIP LOCKED leases; publication
and release fence the live token and expiry. Publication and normalized acceptance identity/time
share one CAS write. The consumer must apply the incremental acceptance migration;
framework code never runs DDL. Retry/terminal rows retain stable IDs. Sink acceptance precedes
settlement, so crashes redeliver and downstream operations must remain idempotent.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `COMMAND_RELAY_FAILURE_CLASSES` | const | `readonly tuple` | Six closed persistence failure classes. |
| `CommandRelayFailureClass` | type alias | `type CommandRelayFailureClass` | Finite failure vocabulary. |
| `ClaimedCommandOutboxRow` | type alias | `type ClaimedCommandOutboxRow` | Raw leased outbox row. |
| `CommandOutboxAcceptance` | type alias | `type CommandOutboxAcceptance` | Checked normalized identity and time. |
| `CommandOutboxClaim` | type alias | `type CommandOutboxClaim` | Bounded explicit clock and generation request. |
| `CommandOutboxPublication` | type alias | `type CommandOutboxPublication` | One live-token publication and receipt write. |
| `CommandOutboxRelease` | type alias | `type CommandOutboxRelease` | Retry or retained terminal state. |
| `CommandOutboxRelayStore` | interface | `interface CommandOutboxRelayStore` | Raw claim/mark/release port. |
| `createPostgresCommandOutboxRelayStore` | function | `function createPostgresCommandOutboxRelayStore(root, options): CommandOutboxRelayStore & CommandOutboxRetentionStore` | Callback-bound PostgreSQL lease and settlement adapter. |
| `createPostgresOutboxNotifier` | function | `function createPostgresOutboxNotifier(root, channel): PostgresOutboxNotifier` | Publish PostgreSQL `NOTIFY` wakeups for new outbox rows. |
| `createPostgresRelayListener` | function | `function createPostgresRelayListener(options): PostgresRelayListener` | Listen for PostgreSQL outbox notifications on a dedicated connection. |

### Bounded outbox retention

The sagas plugin ships `netscript_command_outbox` and its SQL `CHECK` constraints inside the
compiled `ns_sagas` Drizzle space migrations. Apply migrations through `netscript db migrate`.
Construction and retention perform no DDL.

The PostgreSQL relay store also implements the separate `CommandOutboxRetentionStore` contract.
Call `pruneSettled({ now, limit, completedRetentionDays, afterId })` from the host's background
maintenance job. Days default to seven; `limit` must be 1–100. A primary-key page examines at most
that many rows, including pending rows, and deletes only selected published/terminal records
strictly older than the cutoff with both lease fields empty. Every predicate is repeated at deletion.
Persist `nextAfterId` for the next invocation; absence finishes the sweep, and the next scheduled
sweep starts without a cursor. `scanned` and `deleted` report actual work. All leases, including
expired leases, protect rows. No cleanup timer or runtime DDL is created.

| Symbol | Kind | Description |
| --- | --- | --- |
| `COMMAND_RETENTION_DEFAULT_DAYS` | const | Seven-day completed-record default. |
| `COMMAND_RETENTION_MAX_PAGE_SIZE` | const | Maximum 100 examined rows per family. |
| `CommandOutboxRetentionRequest` | type alias | Explicit clock, page size, window and primary-key cursor. |
| `CommandOutboxRetentionResult` | type alias | Scanned/deleted counts and next primary-key cursor. |
| `CommandOutboxRetentionStore` | interface | Optional bounded `pruneSettled` contract independent of relay fakes. |

### Bound PostgreSQL command writer

| Symbol | Kind | Description |
| --- | --- | --- |
| `bindPostgresCommandOutbox` | function | Binds the outbox append SQL to a live callback client without a nested transaction. |
| `PostgresCommandOutboxWriter` | interface | Detached outbox-only append boundary. |

Atomic producers such as the saga transition store bind this writer inside their existing physical
transaction. Root/lifecycle handles are refused. The consumer owns the callback lifetime and
migration; import and construction perform no I/O or DDL.

## Opt-in `pg-fast` client

Exported from `@netscript/database/pg-fast` for opt-in high-throughput SQL workloads over
`postgres@4.3.0`. Enforces `prepare: false` automatically when PgBouncer transaction mode
(`poolingMode: 'transaction'` or `?pgbouncer=true`) is active.

| Symbol | Kind | Description |
| --- | --- | --- |
| `createPgFastClient` | function | Creates an opt-in `PgFastSqlClient` backed by `postgres@4.3.0` with normalized TLS and PgBouncer transaction-mode guards. |
| `resolvePgFastConfig` | function | Resolves connection string, TLS, and prepared-statement safety settings cleanly without opening a socket. |
| `PgFastOptions` | interface | Connection and pool configuration accepted by `createPgFastClient`. |
| `PgFastParameter` | type alias | Parameter value type accepted in tagged template and parameterised SQL calls. |
| `PgFastPoolingMode` | type alias | Pooling mode selector (`'session' \| 'transaction'`). |
| `PgFastResolvedConfig` | interface | Normalized configuration returned by `resolvePgFastConfig`. |
| `PgFastRow` | type alias | Default record shape returned for decoded SQL rows. |
| `PgFastSqlClient` | interface | Query, transaction, tagged-template, and `end()` handle returned by `createPgFastClient`. |
| `PgFastSslOption` | type alias | TLS verification mode supported by `@netscript/database/pg-fast`. |
