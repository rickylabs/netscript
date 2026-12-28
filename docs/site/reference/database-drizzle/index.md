---
layout: layouts/base.vto
title: '@netscript/database-drizzle'
---

# `@netscript/database-drizzle`

Use Drizzle on the server to describe the tables your application owns. Generate
a Zod schema for the browser and review SQL changes before applying them. On
Node, use Node 22.18+ or 24.11+ with ESM.

The [database ports](../database/index.md) define how an adapter reaches the database, and the dialect
adapters execute them against
[PostgreSQL 18](../database-drizzle-postgres/index.md),
[MySQL](../database-drizzle-mysql/index.md),
[SQL Server](../database-drizzle-mssql/index.md),
[SQLite](../database-drizzle-sqlite/index.md) and
[Turso](../database-drizzle-turso/index.md).

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/database-drizzle` | `./mod.ts` | [Declare spaces and dependencies](#spaces). |
| `@netscript/database-drizzle/dto` | `./src/dto/mod.ts` | [Validate values and page through rows](#requests-and-pages). |
| `@netscript/database-drizzle/hooks` | `./src/hooks/mod.ts` | [Enforce query policy](#hooks). |
| `@netscript/database-drizzle/telemetry` | `./src/telemetry/mod.ts` | [Measure database queries](#telemetry). |
| `@netscript/database-drizzle/migrations` | `./src/migrations/mod.ts` | [Review and apply a plan](#migrations). |
| `@netscript/database-drizzle/control-plane` | `./src/control-plane/mod.ts` | [Generate files and run Kit](#generation-and-kit). |
| `@netscript/database-drizzle/prisma-source` | `./src/prisma-source/mod.ts` | [Read the files of a Prisma schema](#prisma-files). |

## Spaces

A target names one database. A space owns a schema or a table prefix inside it.
Give each PostgreSQL space a schema with the same name. To adopt tables in `public`,
set `adoptPublic: true` on a single space. That space can use every table and column name
that PostgreSQL accepts in quotes, such as `Customer`, up to 63 bytes. In all other spaces
a name starts with a lower-case letter and has only lower-case letters, digits and `_`.
If other software keeps tables in `public`, list them in `unmanagedTables`, so that
`netscript db check --live` does not report them. Write these names and the ones in `dependsOn` as
strings in the call, because the commands read the file and do not run it. A prefix alone grants no
access control.
Pass your application's two Drizzle schema modules to this function.

```ts
import { defineDbSpace, orderSpaces } from '@netscript/database-drizzle';

function orderShop<C extends object, S extends object>(products: C, orders: S) {
  const catalog = defineDbSpace('catalog', { schema: products });
  const sales = defineDbSpace('sales', { schema: orders, dependsOn: ['catalog'] });
  return orderSpaces([sales, catalog]);
}
```

Here `catalog` comes first because `sales` references it. Declare each direct
dependency. Ordering checks ownership, foreign keys and declared view sources.
For a regular PostgreSQL view, enforce the caller's rights with `security_invoker`.
For a materialized view, identify the unique index for concurrent refresh. The
adapter must still verify the live grants and tenant filters.

| Symbol | Purpose |
| --- | --- |
| `defineDbSpace`, `SpaceOptions`, `DbSpaceDescriptor` | Capture schema bindings, required extensions, views and journal entries. |
| `SpaceDialect` | Select the ownership rules for the engine. |
| `SpaceMigration` | Bundle an ID, SQL text and digest. |
| `orderSpaces` | Reject missing dependencies and cycles. Choose the smallest available ID at each step. |
| `defineView`, `ViewOptions`, `ViewDescriptor` | Bind a view to its validation schema and read policy. A view across tenants cannot grant tenant reads. |
| `ViewSource` | Identify a source by owning space and physical relation name. |
| `pgExtension`, `PgExtensionOptions`, `PgExtension` | Describe columns, helpers, validation and installation requirements. The operator approves installation separately. |
| `classifySqlstate` | Classify a five-character SQLSTATE code (with optional server routine) into a `DbErrorCode` using the table shared by telemetry and the PostgreSQL adapter. |

## Requests and pages

Use `/dto` on the server. In a browser, import the generated `dto.ts` file.
Its only dependency is Zod. Send decimal strings to preserve precision. Use UTC
dates and timestamps with millisecond precision. The server decodes these fields
to `Date` at the top level and keeps their string representation inside JSON.

| Symbol | Purpose |
| --- | --- |
| `crudSchemas`, `CrudSchemas`, `PatchSchema` | Derive a strict partial update from the create schema. `updateOmit` can repeat keys already excluded from creation. Missing keys never acquire field defaults. |
| `wireCodec`, `WireCodec` | Decode a wire payload and encode a server row with the same rules. |
| `WireField`, `WireFields` | Describe scalar fields, enums, arrays and nested objects. Give JSON fields an explicit shape. |
| `cursorPage`, `CursorOptions`, `CursorPage` | Build a PostgreSQL seek predicate, sort expressions and a page limit. |

Choose one to eight non-null columns from the same table, one direction and a
limit from 1 to 1,000. Include a full primary key or unique constraint. For example,
if the key is `(tenant_id, id)`, order by `created_at`, `tenant_id` and `id`.
Timestamp comparisons truncate finer precision to milliseconds. Use an exact key
to break ties. Pass the last row's native values to `next` in column order.
Combine `where` with the caller's access predicates on every request, including
the first page when `where` is undefined.

## Hooks

| Symbol | Purpose |
| --- | --- |
| `createDbHooks`, `DbHookRegistration`, `DbHooks` | Order named hooks using their `after` dependencies. |
| `DbHookContext`, `DbQueryContext` | Identify the target and space. Query hooks also receive structural facts such as `hasWhere`. In a space with `adoptPublic`, `adopted` is `true` and `collection` can have upper-case letters. |
| `DbQueryInterceptor` | Run synchronously. Return `false` from `beforeQuery` to deny a query before dispatch. |
| `DbConnectionObserver` | Finish initialization before lending a connection. |
| `DbTransactionObserver` | Observe an acknowledged commit or confirmed rollback. |
| `DbMigrationObserver` | Check a migration before it runs and observe the durable result. |

Await lifecycle observers. A rejected `onConnect` or `beforeMigrate` stops the
operation. After completion, inspect the failed hook names returned by `observe`.
An observer failure leaves the database outcome unchanged.

## Telemetry

| Symbol | Purpose |
| --- | --- |
| `databaseTelemetry`, `DatabaseTelemetryOptions`, `ObservedSpace`, `SpaceDialect` | Record a span and the duration of each query. The tables in `spaces` name the spans. With `enabled: false` it returns `undefined`. |
| `instrument`, `DbTelemetryOptions`, `DbInstrumentation` | Register a tracer, meter, operations, an optional `dialect` and an optional log callback for a target. |
| `DbOperation`, `DbQueryScope` | Choose a registered operation and capture the parent context, row security state and transaction depth. |
| `InstrumentedConnection` | Install one plugin per physical connection. Wrap the awaited query with `run` during an exclusive checkout. |
| `DbQueryRecord` | Read a completion summary with a bounded error classification. |

Keep raw SQL, parameter values and credentials out of registered operation names.
Instrumentation omits driver messages. Use `snapshotMetrics` for totals and await
`shutdown` to drain work and flush the meter once.

Pass `dialect` on `DbTelemetryOptions` to set `db.system.name` on spans and metrics: `postgres`
maps to `postgresql`, `mysql` maps to `mysql`, `mssql` maps to `microsoft.sql_server`, and
`sqlite` and `turso` map to `sqlite`. When `dialect` is omitted, `instrument()` defaults to
`postgresql`, and the MySQL, SQL Server, SQLite and Turso adapters automatically bind their own
dialect when the instrumentation is attached to a target.

### Spans and metrics of a query

A generated project passes `databaseTelemetry` to each of its databases. The function records the
queries of a target in each environment. A span has the kind `CLIENT` and these attributes:

| Attribute | Value |
| --- | --- |
| `db.query.summary` | The command and the table, such as `SELECT members`. This is also the name of the span. |
| `db.operation.name` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` or `OTHER` |
| `db.collection.name` | The table or view. A statement without a known table has the name of its space. |
| `db.namespace` | The target and the schema, such as `main.app` |
| `db.system.name` | `postgresql`, `mysql`, `microsoft.sql_server` or `sqlite` |
| `netscript.db.target`, `netscript.db.space` | The target and the space |
| `netscript.db.rls_active` | Whether the row security of a tenant is active for the query |
| `netscript.db.tx_depth` | How many transactions surround the transaction of the query. `0` without one. |
| `error.type` | The `DbError` code of a failed query, such as `db.constraint.unique`, `db.query.invalid_input` or `db.query.failed`, or `unknown` when no recognized code is present |
| `db.query.text` | The statement, in development |

The exception of a failed query has the same code in place of the message of the driver.

| Metric | Records |
| --- | --- |
| `db.client.operation.duration` | The duration of each query in seconds, with target, space, command and error code |
| `db.client.connection.use_time` | The time that a call of `execute` or a transaction holds its connection, in seconds |
| `db.client.connection.count`, `db.client.connection.pending_requests` | The open connections of a PostgreSQL pool, and the callers that wait for one |

`enabled: false` turns the spans and the metrics of a target off. A query inside `observe` of an
`instrument` with the same target has only the span of `instrument`.

### Statements in development

In development each query span has its statement in the attribute `db.query.text`:

```sql
select "id", "name" from "app"."members" where "status" = $1 and "age" > ?
```

| Part of the statement | In `db.query.text` |
| --- | --- |
| A placeholder: `$1`, `?`, `@p1`, `:name` | Unchanged |
| The name of a table, a column or another object | Unchanged |
| A string, number, boolean, binary value or dollar-quoted text | `?` |
| A double-quoted word in SQLite or Turso | Unchanged when its place shows that it is a name, otherwise `?` |
| A comment | Removed |
| Everything after 4,096 characters | Left out. ` …` follows the last complete word or sign. |

A statement that NetScript cannot read to its end has no `db.query.text`. Metrics, log records
and error attributes never contain a statement.

A process runs in development when `NETSCRIPT_ENV` is `development` and none of
`DENO_ENV`, `NODE_ENV`, `ASPIRE_ENVIRONMENT`, `DOTNET_ENVIRONMENT` and
`ASPNETCORE_ENVIRONMENT` names another environment. The generated AppHost sets `NETSCRIPT_ENV` for services, plugins and
background processors in a local run. `isDevelopmentRun` in
[`@netscript/telemetry/config`](/reference/telemetry/#configuration-netscripttelemetryconfig)
returns the result.

SQLite and Turso read a double-quoted word as a string when no name fits. The text keeps the
word where only a name can stand, such as a table, an alias or a column behind its table. In an
expression it keeps the columns of the table when the query reads only one.
`databaseTelemetry` takes the columns from `spaces`.

Set `queryText: false` to leave the statement out in development. `databaseTelemetry` and
`instrument` both have the option.

## Migrations

Call `plan` with a target and review the returned changes. Pass that plan to
`apply` with the reviewed `expectedDigest`. The port checks the plan again under
the target lock. For interactive or automatic runs without an approved digest,
call `applyLatest` to plan and apply pending steps under one target lock. The
storage adapter must commit each step with its journal entry.

A PostgreSQL migration whose first line is `-- @netscript-no-transaction` holds one
statement that builds, drops or rebuilds an index concurrently. Its step has
`concurrent`, and the adapter writes the journal entry after it has checked the
index. The plan names the migration in `withoutTransaction`. The receipt names it in
`alreadyBuilt` when an earlier run had built the index and only the entry was missing.
The digest covers the first line. The guide lists the
[accepted statements](/data-persistence/how-to/database-migration/#build-an-index-concurrently-on-postgresql).

| Symbol | Purpose |
| --- | --- |
| `createMigrationPort`, `DrizzleMigrationPort`, `MigrationRegistration` | Bind approved extensions, spaces and a store to one target. `DrizzleMigrationPort` extends `MigrationPort` with `applyLatest` for single-lock planning and application. |
| `MigrationPort`, `DbOperations` | Use the kernel interface and its plan, receipt and drift types. |
| `MigrationSpace` | Select a space with its dependencies and migration history. |
| `MigrationReader`, `MigrationState` | Read the catalog fingerprint and ordered journal without writing. |
| `MigrationStore`, `MigrationSession`, `MigrationStep` | Hold the target lock while installing extensions and committing ordered statements. |
| `ConcurrentIndexStatement` | Read the action, the index and the table of a step that runs outside a transaction. |
| `ExtensionRequirement`, `ApprovedExtension` | Compare a requested extension with operator policy. Use `preProvisioned` to require an existing installation. |
| `ExtensionState`, `ExtensionInstall` | Check privileges and resolve the selected version and schema. |
| `migrationDigest` | Hash UTF-8 SQL with SHA-256 after converting CRLF to LF. |
| `splitPostgresSql` | Split PostgreSQL statements while preserving quoted text, comments and dollar-quoted bodies. |
| `splitSqlForDialect` | Split migration SQL according to dialect rules (`GO` batches for SQL Server, `BEGIN ... END` trigger bodies for SQLite, Turso and MySQL, and dollar-quoted bodies for PostgreSQL). |

If you receive `db.migration.stale_plan`, inspect the current state and plan again.
A PostgreSQL migration can refuse a database with `RAISE EXCEPTION` in a `DO` block. The migration
port rolls it back, writes no journal entry, and throws an error with the migration id, the text and
its `HINT`. The error leaves out the text of a trigger or function that the migration starts, because
it can contain values of a row.

For `db.migration.digest_mismatch`, compare the bundle, journal and approved plan
before proceeding. For `db.tx.unknown_commit_outcome`, inspect the durable journal
and replan all affected spaces before retrying.

## Generation and Kit

| Symbol | Purpose |
| --- | --- |
| `emitDto`, `WireFields` | Generate a standalone Zod schema from the same field metadata as the server codec. |
| `emitSpace`, `SpaceEmission`, `GeneratedSpace` | Return `space.generated.ts`, `dto.ts` and `migrations.generated.ts` as text in memory. |
| `migrationMode`, `MigrationMode` | Read from the SQL text whether a migration runs in a transaction, runs one concurrent index statement outside of it, or cannot run. |
| `recordMigrations`, `MigrationFiles`, `RecordedMigrations` | Bring the entries of `migrations.generated.ts` in line with the `migration.sql` files. A new folder needs the form `YYYYMMDDHHMMSS_name`, and an edited text returns a warning. |
| `verifyEmission` | Reject missing, extra or changed generated text. |
| `normalizePull`, `StagedFiles` | Normalize TypeScript module references in the files returned by a pull. |
| `runKit`, `KitRequest`, `KitResult` | Run a PostgreSQL Kit operation in temporary storage and inspect the result before saving files. |
| `KitDecision` | Supply an explicit creation or rename choice to `generate`. |

Keep `schema.ts` beside the generated files. Give exported tables explicit
type annotations for isolated declarations. If you enable `bindings`, export
`extensions` and `views` from `bindings.ts`.

Only run Kit with trusted schema source. Kit executes that code. Give it access
to the environment and temporary files. For live `pull` and `push`, set `live: true`
and allow network access to the database host. Use credentials restricted to
the owned schema. A push changes the database and cannot target `public` or
system schemas. If Kit reports `missing_hints`, resolve the choices with
`generate`. This Kit preview rejects hint arrays on push.

## Prisma files

`readPrismaSource` finds the files that
[`netscript db adopt`](/reference/cli/commands/#adopt-a-prisma-database) converts and removes. It parses
`prisma.config.*` and does not run it. A path that is only known when the config runs is a problem in
the result.

| Symbol | Purpose |
| --- | --- |
| `readPrismaSource`, `PrismaSource`, `PrismaSourceFile`, `PrismaSourceProblem` | Return the files of the schema with their text, the `.prisma` files that Prisma does not read, and the config files that decide where the schema is. |
| `describePrismaCleanup`, `PRISMA_CLEANUP_FILE`, `PrismaCleanup` | Write and read the list of converted files with their SHA-256 hashes, so that a stopped run can continue. |
| `describePlaceProblem` | Says why a file cannot be removed: it is a link, or its folder is outside the project. |
