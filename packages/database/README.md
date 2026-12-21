# @netscript/database

[![JSR](https://jsr.io/badges/@netscript/database)](https://jsr.io/@netscript/database)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

Handle database errors in the browser, scope transactions on the server and parse connection
strings without loading a driver. Existing Prisma applications can keep their adapters and
command stores.

Use `@netscript/database/contracts` in the browser. On the server, accept only the port each
operation needs. A repository can take a transaction handle without depending on the connection
or driver.

```ts
import { requireRow } from '@netscript/database/contracts';
import type { DbTransactionHandle, TransactionPort } from '@netscript/database/ports';

interface Orders {
  recent(tx: DbTransactionHandle): Promise<readonly { id: string }[]>;
}

export function latestOrder(tx: TransactionPort, orders: Orders): Promise<{ id: string }> {
  return tx.transaction(async (handle) => requireRow(await orders.recent(handle)));
}
```

The contracts and connection string parsers require no permissions. Pass verified tenant and
actor identifiers to `withDbExecutionContext` at the server boundary. The adapter calls `createTransactionScope`
once per port and binds each checkout separately. It checks the active handle before each
operation and owns the SQL transaction, savepoints and connection cleanup. A handle expires
at callback exit or cancellation. Keep it inside the callback.

## Existing Prisma applications

A Prisma application supplies its generated client to the adapter for its database.
Import `createPostgresAdapter` from `@netscript/database/adapters/postgres`. SQL Server
and MySQL have separate entry points so a PostgreSQL application can omit those drivers.
Use `registerJsonFields` and `jsonUtils` for JSON serialization, and `enableInstrumentation`
for Prisma tracing with `OTEL_DENO=true`.

Test a custom adapter with `runDatabaseAdapterContract` and `createMockDatabaseAdapter`
from `@netscript/database/testing`.

## Install

```bash
deno add jsr:@netscript/database@<version>
```

Pin `<version>` to match your installed CLI. Pre-release packages require an explicit version.

## Quick example

Start PostgreSQL and generate a Prisma client for your schema before running this example.

```typescript
import { createPostgresAdapter } from '@netscript/database/adapters/postgres';

// In your app this is the generated client:
//   import { PrismaClient } from './generated/client/mod.ts';
declare const PrismaClient: new (options: { adapter: unknown }) => {
  $connect(): Promise<void>;
  $disconnect(): Promise<void>;
  $queryRaw: unknown;
  $queryRawUnsafe: unknown;
  $executeRaw: unknown;
  $executeRawUnsafe: unknown;
};

const adapter = createPostgresAdapter({
  connectionString: 'postgresql://app:secret@localhost:5432/app',
});

const prisma = new PrismaClient({ adapter: adapter.getDriverAdapter() });
adapter.setClient(prisma);

await adapter.connect();
const healthy = await adapter.healthCheck();
await adapter.disconnect();
```

In a scaffolded NetScript project, `netscript db init` generates this wiring. Use the
manual example above for custom hosts and tests.

## Share a PostgreSQL connection budget

Call `allocateConnections` once at startup with the same plan in every process. This example
reserves one connection for a notification listener and gives a dedicated relay two connections.
The four web pools get 8, 7, 7 and 7 connections respectively.

```typescript
import { allocateConnections, createPostgresAdapter } from '@netscript/database/adapters/postgres';

const limits = allocateConnections({ total: 32, web: 4, relays: 1, relayTotal: 2, reserve: 1 });

function adapterFor(connectionString: string, role: 'web' | 'relay', index: number) {
  return createPostgresAdapter({ connectionString, poolSize: limits.limitFor(role, index) });
}
```

Count every pool that can run at the same time, including replicas and isolates. A relay sharing a
web pool adds no pool. By default each dedicated relay gets one slot, or an equal share of all
available slots when there are no web pools. Lower indices get any remainder. Use `reserve` for
connections outside the pools. Existing explicit `poolSize` settings still work independently.

The supervisor assigns a unique zero-based index within each role. Drain the old pool before
reusing its index or budget a separate index for a rolling replacement. The allocator rejects
impossible plans and invalid indices before a client opens. It cannot detect duplicate indices
across processes. Track Redis connections separately.

## Normalize PostgreSQL connection strings

Both PostgreSQL URI schemes pass through unchanged, including TLS query parameters. For Npgsql
key/value strings, use the Postgres adapter helper before constructing a client:

```typescript
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';

const url = normalizePostgresConnectionString(
  'Host=localhost;Database=app;Username=app;Password=secret;SSL Mode=VerifyFull',
);
// postgres://app:secret@localhost:5432/app?sslmode=verify-full
```

The helper maps `Disable`, `Prefer`, `Require`, `VerifyCA`, and `VerifyFull` to their PostgreSQL
`sslmode` values. The libpq spellings `verify-ca` and `verify-full` are also accepted, and all mode
values are case-insensitive. Decimal ports are canonicalized (`Port=05432` becomes `:5432`).
Credentials and database names are percent-encoded. Quoted values may contain semicolons and equals
signs, and doubled quotes escape the enclosing quote. Missing endpoint and credential fields use the
scaffold defaults: `localhost:5432`, database/user `postgres`, and an empty password. Omitting
`SSL Mode` leaves the driver's TLS defaults in effect.

Repeated keys are refused, including case variants, aliases (such as `Host`/`Server`,
`Database`/`DB`, `Username`/`User ID`/`UID`, `Password`/`Pwd`, and `SSL Mode`/`SslMode`), and
identical repeated values. They throw `PostgresConnectionStringError` with reason `duplicate-key`
and the canonical lowercase `key` (for example, `sslmode`), before an option can overwrite an
earlier setting.

Unsupported keys (including certificate options), unsupported values (including `SSL Mode=Allow`),
and malformed input also throw `PostgresConnectionStringError`. Their reasons are `unsupported-key`,
`unsupported-value`, and `invalid-format`; the optional `key` identifies the refused option.
Messages never include option values or credentials. The scaffolded Postgres module and Prisma
config use generated inline code from this same helper, with no runtime package import in Prisma
config. The scaffold wrapper trims environment values before calling the helper.

## Parse MySQL and SQL Server settings

Pass the ADO.NET connection string from Aspire to the parser for your database. Both parsers
require a host, database, login and password. Keep the result private because it contains the
unescaped password. The parsers reject unknown or repeated keys, including aliases.

```ts
import { normalizeMysqlConnectionString } from '@netscript/database/connection-strings/mysql';
import { normalizeMssqlConnectionString } from '@netscript/database/connection-strings/mssql';

const mysql = normalizeMysqlConnectionString(
  'Server=db;Database=orders;UID=app;Pwd="a;b";SslMode=VerifyFull',
);
const mssql = normalizeMssqlConnectionString(
  'Server=tcp:db,1433;Initial Catalog=orders;User ID=app;Password="a;b"',
);
```

MySQL uses port 3306 by default. The example returns `sslMode: 'verify-full'`. Your driver
must enforce the selected TLS policy. SQL Server uses port 1433 by default and requires
encryption and certificate validation unless you explicitly change those settings.

## Public surface

| Entry                           | What it gives you                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `.`                             | The `DatabaseAdapter` contract, `createPostgresAdapter`, connection-string helpers, `jsonUtils`                             |
| `./contracts`                   | Browser-safe `DbError`, transport mapping and `requireRow`                                                                  |
| `./ports/operations`            | Input and result types for the database ports                                                                               |
| `./runtime`                     | Trusted identity binding and transaction scopes for server adapters                                                         |
| `./connection-strings/postgres` | PostgreSQL URL and ADO.NET normalization                                                                                    |
| `./connection-strings/mysql`    | `normalizeMysqlConnectionString` parses Aspire settings for MySQL                                                           |
| `./connection-strings/mssql`    | `normalizeMssqlConnectionString` parses Aspire settings for SQL Server                                                      |
| `./adapters`                    | PostgreSQL adapter and shared Prisma adapter types                                                                              |
| `./ports`                       | Connection, transaction, health, migration, seed, change delivery and telemetry ports                                       |
| `./adapters/postgres`           | `PostgresAdapter` over the official Prisma pg driver adapter and `allocateConnections` for shared budgets                   |
| `./adapters/mssql`              | SQL Server adapter over the official Prisma mssql driver adapter                                                            |
| `./adapters/mysql`              | MySQL/MariaDB adapter over `@netscript/prisma-adapter-mysql`                                                                |
| `./extensions`                  | JSON field registry and serialization utilities                                                                             |
| `./tracing`                     | `enablePrismaTracing` and `attachPrismaTracing` for Prisma OpenTelemetry spans                                              |
| `./commands`                    | Bound command port, logical rows, store errors and true callback-client boundary                                            |
| `./commands/prisma`             | `prismaTransactions` for a stock generated PostgreSQL Prisma client                                                         |
| `./commands/postgres`           | `createPostgresCommandStore` and `createPostgresCommandOutboxRelayStore` over the consumer-owned schema and callback bridge |
| `./testing`                     | `runDatabaseAdapterContract`, `createMockDatabaseAdapter`                                                                   |
| `./scripts`                     | Schema generation and Prisma client utilities                                                                               |
| `./pg-fast`                     | Opt-in PostgreSQL client for transaction pooling                                                                            |

The always-current symbol list is
[`deno doc jsr:@netscript/database@<version>`](https://jsr.io/@netscript/database/doc) (pin
`<version>` on the pre-release line, as above).

## Docs

- **Database reference**:
  [rickylabs.github.io/netscript/reference/database/](https://rickylabs.github.io/netscript/reference/database/)
- **Data and persistence**:
  [rickylabs.github.io/netscript/data-persistence/](https://rickylabs.github.io/netscript/data-persistence/)
- **How-to: database and migration workflow**:
  [rickylabs.github.io/netscript/how-to/database-migration/](https://rickylabs.github.io/netscript/how-to/database-migration/)
- **API docs on JSR**: [jsr.io/@netscript/database/doc](https://jsr.io/@netscript/database/doc)

## Compatibility

The kernel targets the [pinned Deno release](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
and Node.js 22 and 24. The contracts entry point also
runs in a browser. The server runtime uses async context storage and requires no database
permissions. Deno applications using the Prisma adapters need `--allow-net` for connections
and `--allow-env` for environment configuration. Prisma tracing requires an active
OpenTelemetry provider and context manager.

## License

See the Apache-2.0 [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.

## Prisma query attribution

Install the OpenTelemetry context manager and provider first. Select the same detail on
`withRPC` and `enablePrismaTracing`. Omission or `'verbose'` preserves existing diagnostics,
including SQL text. Compact mode creates only SQL spans and omits query text and parameters.
When Prisma identifies PostgreSQL, compact spans retain `db.system.name` and an allowlisted
leading keyword in `db.operation.name` when recognized. A CTE reports `WITH`. Unknown
statements keep the system alone. Other providers retain timing and status without these tags.
Compact mode omits the recovery relay's next-due SQL span only after the store confirms
a single successful empty poll. Failed, cancelled, nonempty and ambiguous polls still trace.
Independent driver spans can still appear.

```ts
import { attachPrismaTracing, enablePrismaTracing } from '@netscript/database/tracing';

declare function createClient(): { $disconnect(): Promise<void> };
declare function serveUntilDrained(client: object): Promise<void>;

enablePrismaTracing({ traceDetail: 'compact' });
const client = createClient();
const attachment = attachPrismaTracing(client);
try {
  await serveUntilDrained(client);
} finally {
  await attachment.dispose();
  await client.$disconnect();
}
```

Attach once before first use on each stock Prisma 7.10.1 client. This optional compatibility
adapter restores each job's captured parent. Independent reads from different parents may
require more SQL statements because they no longer batch together. Same-parent batching and
explicit transaction order are preserved. A transaction batch with multiple parents
runs once in the root tracing context so no one caller owns the shared SQL. Unknown client versions and loader shapes fail at attachment. Stop admitting
queries before disposal, which waits for queued and running loader jobs. The client stays yours.

## Command persistence contracts

`@netscript/database/commands` owns `CommandStorePort<TTx>` and `CommandTransaction<TTx>`,
capability declarations, transaction requests and logical receipt/audit/outbox rows. A provider
constructs all delegates from the actual transaction callback. Root lifecycle and nested transaction
methods stay outside the business handle. The boundary invokes work once; a busy claim requires
rollback before an error surfaces. A capability declaration validates and freezes metadata; it
cannot certify an adapter's physical guarantees. This contract subpath requires no permissions.

`CommandStoreError` and `CommandStoreFailure` provide database-owned bounded provider failure
classification. Adapters classify acquisition, driver and boundary failures themselves; driver
codes/messages stay solely in the trusted cause. The service translates this class and preserves
arbitrary callback business errors. `busy` remains a terminal receipt-claim result requiring
rollback, rather than a retry of the transaction callback.

### True callback client and schema ownership

`withTransaction(root, work)` preserves a separate callback type through
`TransactionClientPort<TTx>`. For stock generated Prisma 7 PostgreSQL clients, bind the root once
with `prismaTransactions` from `@netscript/database/commands/prisma`. For example, call
`createPostgresCommandStore(prismaTransactions(prisma), { transactionTimeoutMs: 5000 })`.
The same bridge works with `createPostgresCommandOutboxRelayStore`. Each role owns its client
and connection lifecycle. No connection opens on import or construction.

Await callback queries inside that callback. A generated query keeps its Prisma type for
selection and relation inference. Submitting it to another transaction, even while the
callback is active, fails at runtime. Use a stock, unextended PostgreSQL client.

The reviewed schema, migration and bridge samples in `tests/fixtures/command-store/` show the
consumer-owned receipt unique key, completion check, audit fields and initial outbox lease fields.
Apply the migration through the application's normal review workflow before running commands.

### PostgreSQL command store

Import `createPostgresCommandStore` from `@netscript/database/commands/postgres`, pass the
transaction bridge, and configure `transactionTimeoutMs`. The store supports
PostgreSQL ReadCommitted, ReadUncommitted (PostgreSQL treats it as ReadCommitted), RepeatableRead
and Serializable. Receipt wait is an integer from 1 to 60,000 milliseconds; zero would disable
PostgreSQL lock_timeout and is refused. The timeout is finite and cancellation is cooperative.

The store sets a bounded lock wait before `INSERT ... ON CONFLICT DO NOTHING RETURNING`.
Only a conflict needs an indexed winner lookup in a fresh statement snapshot. Successful claims
restore the previous transaction-local lock timeout. A lock timeout produces terminal busy, rolls
back the complete callback, and forbids subsequent side-record calls. Serialization and deadlock
errors are retryable provider failures. A Prisma `P2028` without a specific SQLSTATE is also
retryable before callback entry, including a pool admission timeout. The callback is never retried
automatically. Each owned receipt must complete before commit. All audit and outbox SQL derives
from the callback client. The store refuses root business and lifecycle operations.

Pass an optional `notifyCommitted(signal)` to `createPostgresCommandStore` to wake a relay.
The store calls it once after PostgreSQL acknowledges a transaction that inserted outbox rows.
The store checks that PostgreSQL inserted every audit and outbox row. If a trigger
suppresses an insert or a side-record write fails, the store rolls back the whole transaction
even when the callback catches the error. Later store operations rethrow the first write error.
Await every store operation inside the callback. Returning with a claim, completion or
append still in flight forces rollback.
A replay, empty write, rollback or uncertain commit sends no hint. The signal has its own 100 ms
deadline, independent of request cancellation. The timer clears when the hint settles.
The store never waits for a hint or retries a write because a hint failed. Use a bounded
notifier on the existing root pool, retain periodic relay scans and drain the notifier
after writes finish and before disconnecting the pool.

For a new keyed command the executor can use `completeReceiptWithRecords` to write the owned
receipt, audit and outbox together. This takes one statement after the business SQL. The two
claim statements plus this write, `BEGIN`, Prisma's explicit isolation setting and `COMMIT`
total six statements outside business SQL. Separate appends still execute immediately. Providers
without the optional method keep the ordered calls.

The Prisma bridge preserves generated delegates and bound SQL methods. It hides nested
transactions, lifecycle methods and parent references. Await queries inside the callback.
Retained handles expire when it settles. The adapter checks Prisma 7.10.1's extension metadata
and rejects extended clients. TypedSQL and client extensions are outside this contract.
This guard is for trusted application code. The host owns network and environment permissions.

`bash .llm/tools/command-postgres-conformance.sh` runs the native generated-client provider gate
with an isolated temporary Unix socket. The dedicated CI workflow uses the pinned Deno toolchain. A suite skipped
without provider configuration never certifies PostgreSQL support. No database credentials,
connection addresses or operational evidence belong in the public run artifacts.

### PostgreSQL command outbox relay

`createPostgresCommandOutboxRelayStore` from `@netscript/database/commands/postgres` binds the same
true generated callback bridge, with an explicit finite transaction timeout.
`CommandOutboxRelayStore` from `@netscript/database/commands` is raw storage: it owns bounded
due-row claims, live generation/expiry fencing, retry/terminal retention, and one atomic publication
plus normalized acceptance write. It imports no queue, service or worker package and runs no
migration on construction or invocation.

Apply the reviewed `tests/fixtures/command-store/relay-acceptance-migration.sql` through your
consumer's migration workflow when upgrading the C3 table. The complete schema/migration fixture
already contains paired `acceptanceIdentity`/`acceptedAt` columns. Claims require an explicit clock
instant, opaque fresh `claimToken`, 1–64 rows and a 1–60,000 millisecond lease. Publication and
release compare row identity, current token, unexpired lease, unpublished and nonterminal state.
Release's `now` is the actual current instant, distinct from `retryAt`. Retry clears ownership and
advances availability; terminal retains the row; neither changes message ID or dedupe key. Worker
receipts persist only normalized identity/time, never raw transport responses.

The generic relay acknowledges after the sink's documented acceptance boundary. A crash after
acceptance and before settlement redelivers the same stable key. A lease expiration fences
settlement even if nobody has claimed the row again. Consumer operations must remain idempotent;
this is at-least-once delivery. The native PostgreSQL gate runs both command-store and relay-store
generated-client conformance and owns its provider cleanup. Supplied provider operations need
consumer-owned network permissions; framework construction needs none.

### Outbox maintenance

The PostgreSQL relay store also exposes `pruneSettled({ now, limit, completedRetentionDays, afterId })`.
The default window is seven days and a page examines/deletes at most 100 primary-key rows, including
retained rows. Persist `nextAfterId` until the sweep finishes. Only expired published/terminal rows
with no lease are deleted, with eligibility rechecked at deletion. The saga plugin installs the
outbox schema and SQL CHECK sidecar; normal migration tooling appends pending SQL before deploying.
For atomic saga keys, compose `createPrismaSagaCommandRetention` from the saga stores subpath.
See the [outbox reference](https://rickylabs.github.io/netscript/reference/database/#bounded-outbox-retention).

### Opt into PostgreSQL relay recovery

Use the same consumer-owned pool for the root query and the transaction bridge.
With stock Prisma, pass `prismaTransactions(prisma)` as the first argument and `prisma`
as `root`. The recovery store rejects an unbridged Prisma root before the first idle poll.
The recovery protocol needs a separate migration. It never installs schema at startup.

```ts
import {
  createPostgresCommandOutboxRelayStore,
  type PostgresCommandClient,
  type PostgresCommandRecoveryOptions,
  type TransactionClientPort,
} from '@netscript/database/commands/postgres';

declare const transactions: TransactionClientPort<PostgresCommandClient>;
declare const root: PostgresCommandRecoveryOptions['root'];
const store = createPostgresCommandOutboxRelayStore(transactions, {
  transactionTimeoutMs: 5000,
  recovery: true,
  root,
});
const due = await store.nextDue('dead-letter-v1', new AbortController().signal);
```

1. Stop legacy claimers and pruning. Drain or reconcile earlier deliveries with a claim history.
   Earlier releases cannot reconstruct verified failures. Apply the acceptance migration first,
   then review and apply [relay-recovery-migration.sql](https://github.com/rickylabs/netscript/blob/main/packages/database/tests/fixtures/command-store/relay-recovery-migration.sql)
   through the application's migration tooling. Both the upgrade and rollback take a table lock.
2. Start only recovery claimers. Use the same callback policy ID on all replicas. The single
   autocommit due query checks migration and policy compatibility and returns delivery and
   callback delays in milliseconds. PostgreSQL owns lease expiry and retry times. Each settlement
   transaction for delivery returns the exact IDs that still had live ownership. A pending
   callback settles in its own transaction. Concurrent callbacks can occupy one pool slot each.
   Keep the provider's network, query and transaction timeouts finite.
3. Investigate parked IDs against the sink's durable deduplication records. Explicitly reconcile
   the effect before redrive. Terminal callbacks remain pending across restarts until acknowledged.
   Schedule pruning independently. Retain outbox history beyond the downstream deduplication window.
   Pending callbacks, parked work and leases remain protected at deletion.
4. To switch back, stop the runners and reconcile all remaining attempted work, leases, parked
   effects and pending callbacks. Keep historical counts separately if needed before applying
   [relay-recovery-rollback.sql](https://github.com/rickylabs/netscript/blob/main/packages/database/tests/fixtures/command-store/relay-recovery-rollback.sql).
   Start legacy consumers only after rollback succeeds.

If the host stops before a claimed callback starts, use `settlePending(lease, 'unstarted', signal)`
with a separate drain signal. Only a live matching generation can clear the lease and refund
that provisional claim. The callback stays due with its original policy, prior retry count and
due time. An expired generation cannot be refunded. Its replacement reports `replacedExpired`
so the runner can count that interruption once. A callback with an unknown effect must await
lease recovery.

For wake hints, reserve one separate session per active
`createPostgresRelayListener({ connectionString, channel })`. Grant the driver network and
environment permissions. Use a simple channel identifier of at most 63 ASCII characters.
`createPostgresOutboxNotifier(root, channel)` uses the producer's existing pool. Arrange one
call after each acknowledged commit with events. If a store already sends the hint, avoid a
second call. Monitor `notify.dropped` for lost hints and await `notify.close()` after draining
writes and before disconnecting the root. Closing drops and counts each queued or scheduled
batch that has yet to issue SQL, including a same-turn close. Close waits for any physical query
already in flight. A 100 ms timeout releases the caller while the original query continues to
occupy its slot. The periodic scan remains necessary.

The notifier captures the caller's OpenTelemetry context for each pending hint. Repeated
calls from one parent keep that parent and its sampling decision. If several parents share
a pending hint, its single payload-free `pg_notify` uses the root sampler. A root sampler
may record it even when the callers are unsampled, or omit it when the callers are sampled.
The hint wakes a scan for the channel and carries no per-request result. Ordinary Prisma
statements still require their own caller's context. The notifier installs no provider or
context manager and issues no extra queries for tracing.
