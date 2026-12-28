---
layout: layouts/base.vto
title: Database & Drizzle
description: Drizzle ORM v1 spaces, seven narrow database ports, three-principal PostgreSQL RLS, and zero client codegen.
templateEngine: [vento, md]
order: 1
---

# Database & Drizzle

NetScript composes relational persistence from TypeScript Drizzle ORM v1 spaces behind seven narrow
database ports, with Aspire provisioning local containers and connection strings.

Application workspaces run Drizzle directly against TypeScript table definitions with zero client
codegen. First-party plugins (`workers`, `sagas`, `triggers`, `auth`) ship compiled Drizzle spaces
(`ns_workers`, `ns_sagas`, `ns_triggers`, `ns_auth`) that join the same primary database target
(`main`) under explicit schema or table-prefix isolation.

Use SQL databases for durable relational records shared across services and plugins. Use
[KV, queues & cron](/data-persistence/kv-queues-cron/) for counters, locks, rate limits, work
queues, and scheduled ticks. PostgreSQL can also back the work queue when configured with
`provider: 'postgres'`.

{{ comp.diagram({
  src: "/assets/diagrams/database-schema-aggregation.svg",
  alt: "Application and plugin Drizzle spaces (app, ns_workers, ns_sagas, ns_triggers, ns_auth) compose inside defineDatabase and connect through one of five dialect adapters: postgres, mysql, mssql, sqlite, or turso.",
  caption: "One composed database handle, isolated spaces. Application and plugin Drizzle spaces bind to a single target through the selected dialect package."
}) }}

> [!IMPORTANT]
> Start Aspire before running `netscript db` commands against a containerized engine (`postgres`,
> `mysql`, or `mssql`). Run `cd aspire && aspire start` with Docker or Podman available so the
> resident AppHost provisions the `main` database container and injects role-scoped connection
> strings. [Orchestration with Aspire](/explanation/aspire/) explains why the AppHost owns local
> containers.

## How persistence is wired

Select the primary database engine at scaffold time with `--db`:
`netscript init my-app --db postgres|mysql|mssql|sqlite|turso`. PostgreSQL is the primary dialect
used across tutorials. `postgres`, `mysql`, and `mssql` run as Aspire container resources; `sqlite`
and local `turso` targets are file-backed and require no container.

```tree
my-app/
├── appsettings.json              # NetScript.Databases.main (PrimaryDatabase: "main", DataPath: ".data/main")
├── netscript.config.ts           # databases.config stays empty for Aspire-managed targets
└── database/
    ├── registry.ts               # Composes primary and secondary database handles
    └── postgres/
        ├── drizzle.config.ts     # Drizzle Kit v1 configuration for migration generation
        ├── scripts/              # migrate.ts, seed.ts
        └── spaces/
            ├── app/
            │   ├── schema.ts     # Application Drizzle tables (for example ExampleRecord)
            │   ├── dto.ts        # Browser-safe Zod DTO barrel (@database/dto and @database/zod)
            │   └── migrations/   # Committed SQL migrations (0001_init/migration.sql, snapshot.json)
            └── plugins/          # Installed plugin Drizzle spaces (ns_workers, ns_sagas, ns_triggers, ns_auth)
```

Three rules govern the default layout:

- **`appsettings.json` owns target declarations.** `PrimaryDatabase` defaults to `"main"`, and
  `NetScript.Databases.main` stores `Engine`, `Mode`, `DatabaseName`, `DataPath` (`.data/main`),
  `AutoMigrate` (`"on-start"` in local dev), and `AutoSeed` (`"on-empty"` or `"manual"`). Aspire
  reads this block to provision the container and inject `ConnectionStrings__main`.
- **Spaces isolate ownership inside one database.** Each space declares its schema or table prefix
  via `defineDbSpace`. On PostgreSQL and SQL Server, spaces map to distinct SQL schemas; on MySQL,
  SQLite, and Turso, spaces map to deterministic table prefixes. Cross-space foreign keys are
  permitted only along declared `dependsOn` edges.
- **Zero application client codegen.** Editing `database/postgres/spaces/app/schema.ts` updates
  TypeScript query types immediately without a generated client step. `netscript db generate` runs
  Drizzle Kit v1 to emit versioned SQL migrations and snapshot metadata.

## Generated schemas feed public contracts

Application spaces ship a browser-safe DTO barrel at `database/<engine>/spaces/app/dto.ts`, mapped
in both the workspace root `deno.json` and `contracts/deno.json` under `@database/dto` (with
`@database/zod` aliased to the same file). Build DTOs from Drizzle tables with `crudSchemas`,
`wireCodec`, and `cursorPage` from `@netscript/database-drizzle/dto`, then narrow or extend them in
versioned contract modules:

```ts
import { UserSchema as DatabaseUserSchema } from '@database/zod';
import { z } from 'zod';

export const UsersListItemSchemaV1 = DatabaseUserSchema
  .pick({ id: true, name: true })
  .extend({
    status: z.enum(['active', 'invited']),
  });
```

`crudSchemas(table, { idSchema, entitySchema, createSchema, updateOmit? })` returns
`{ idSchema, entitySchema, createSchema, updateSchema }` without importing `drizzle-orm` or
server-only drivers into browser islands.
[Contracts & type flow](/explanation/contracts/#where-the-public-shape-begins) explains how versioned
contracts select public fields and compose relations explicitly.

## Define a space and run a query

Define tables with standard Drizzle column builders inside `defineDbSpace`, bind the space with
`defineAppDatabase`, and query inside scoped transactions or space handles.

{{ comp.tabbedCode({ tabs: [
  {
    label: "spaces/app/schema.ts",
    lang: "ts",
    code: "import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';\nimport { defineDbSpace } from '@netscript/database-drizzle';\n\nexport const members = pgTable('members', {\n  id: uuid('id').defaultRandom().primaryKey(),\n  name: text('name').notNull(),\n  email: text('email').notNull().unique(),\n  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),\n});\n\nexport const appSpace = defineDbSpace('app', {\n  schema: { members },\n});"
  },
  {
    label: "query.ts",
    lang: "ts",
    code: "import { desc } from 'drizzle-orm';\nimport { defineAppDatabase, fromAspire, postgres } from '@netscript/database-drizzle-postgres';\nimport { appSpace, members } from './spaces/app/schema.ts';\n\nconst database = defineAppDatabase({\n  target: postgres({ connection: fromAspire('main') }),\n  space: appSpace,\n});\n\nconst handle = await database.connect();\ntry {\n  const { created, recent } = await handle.spaces.app.execute(async (db) => {\n    const [inserted] = await db\n      .insert(members)\n      .values({ name: 'Ada Lovelace', email: 'ada@acme.example' })\n      .returning();\n    const latest = await db\n      .select()\n      .from(members)\n      .orderBy(desc(members.createdAt))\n      .limit(10);\n    return { created: inserted, recent: latest };\n  });\n  console.log(created.id, recent.length);\n} finally {\n  await handle.close();\n}"
  }
] }) }}

- **Shared handle vs. standalone connection:** In workspace services, import the connected `db`
  exported by `@database` (`database/mod.ts`) rather than calling `connect()` and `close()` per
  request. Use `defineAppDatabase` with `connect()` and `close()` (or
  `await using handle = await database.connect()`) in standalone scripts for a single space, and
  `defineDatabase({ targets, spaces })` when composing multiple spaces (such as app and plugin
  spaces) on a target.
- **Standalone queries vs. transactions:** `spaces.<name>.execute(fn)` runs on a pooled connection
  and wraps in a transaction only when RLS is enabled on that space. Wrap multi-statement writes
  that must commit atomically in `handle.withSpaces([appSpace], async ({ app }) => ...)` or
  `handle.transaction(...)` (both run at the engine's default isolation level).

## Three-principal PostgreSQL RLS and isolation guarantees

On PostgreSQL, NetScript separates database privileges into three login principals and one
non-login execution role (`@netscript/database-drizzle-postgres/rls`):

| Identity | Kind | Responsibility |
| --- | --- | --- |
| `migration_owner` | Login principal | Runs DDL migrations, creates schemas, tables, policies, and views. |
| `tenant_runtime` | Login principal | Executes application queries; never owns tables and cannot bypass `FORCE ROW LEVEL SECURITY`. |
| `replication_reader` | Login principal | Reads PostgreSQL logical replication slots for `DbCdcPort` (`REPLICATION`, `BYPASSRLS`, and `SELECT` on published tables only). |
| `netscript_app_tenant` | `NOLOGIN` role (`TENANT_ROLE_NAME`) | Assumed via `SET LOCAL ROLE netscript_app_tenant` inside every tenant-scoped transaction alongside `set_config('netscript.tenant_id', tenantId, true)`. |

Mark tenant-owned tables with `tenantColumn` and `tenantIsolation`, and verify live principal
separation at startup or in tests with `verifyRlsPrincipals`.

- **Transaction scoping:** `TransactionPort.transaction(fn, opts?)` passes an opaque
  `DbTransactionHandle` that refuses post-commit reuse and cross-scope mixing with
  `DbError('db.tx.context_mismatch')`.
- **Fail-closed defaults:** A query against an RLS-enabled space without an active tenant in
  `withDbExecutionContext` fails before reaching PostgreSQL rather than returning unfiltered rows.
  Declaring RLS on MySQL, SQL Server, SQLite, or Turso fails closed with
  `DbError('db.capability.unsupported')`.
- **Cost:** Standalone queries on RLS-enabled spaces open a short transaction (`BEGIN`,
  `SET LOCAL ROLE`, `set_config`, query, `COMMIT`). Wrap multi-query flows in one explicit
  `transaction(...)` call to amortize those setup statements.

## The database workflow

Run `netscript db` commands from the workspace root while `aspire start` runs from `aspire/`.
Pass `--db <target>` to select a non-primary target (or `--db all`), and `--project-root <path>` in
CI scripts.

| Command | Purpose |
| --- | --- |
| `netscript db init --name init` | Applies the initial Drizzle migration ledger for the target. |
| `netscript db generate` | Runs Drizzle Kit v1 to generate SQL migrations and snapshot metadata from changed TypeScript spaces. |
| `netscript db plan` | Prints pending migration steps and lock requirements without mutating the database. |
| `netscript db migrate` | Applies pending migrations under a per-engine distributed lock (PostgreSQL advisory lock, MySQL `GET_LOCK`, SQL Server `sp_getapplock`). |
| `netscript db check [--live]` | Verifies space declarations and migration checksums offline, or compares live schema state with `--live`. |
| `netscript db seed` | Runs idempotent workspace seed scripts (`database/<engine>/scripts/seed.ts`). |
| `netscript db status` | Reports applied and pending migrations for the target. |
| `netscript db doctor` | Checks target wiring, driver availability, single-writer SQLite/Turso hazards, and principal configuration. |
| `netscript db dto-emit` | Regenerates browser-safe `@database/dto` files from Drizzle spaces. |
| `netscript db adopt` | Temporary, only in the beta versions. Converts a Prisma PostgreSQL workspace and its database into Drizzle spaces. See [Adopt a Prisma database](/reference/cli/commands/#adopt-a-prisma-database). |

[Migrate the database](/data-persistence/how-to/database-migration/) covers the full command list,
`AutoMigrate` policies (`on-start`, `watch`, `explicit`, `off`), and `AutoSeed` behavior.

## Plugins contribute compiled spaces

Installing a first-party plugin registers a `DatabaseSpaceContribution` pointing to compiled
per-dialect Drizzle modules (`./database/postgres`, `./database/mysql`, `./database/mssql`,
`./database/sqlite`). Plugin tables migrate inside the same target as application spaces.

{{ comp.apiTable({
  caption: "First-party plugin Drizzle spaces (composed into the primary target)",
  rows: [
    { name: "workers", type: "ns_workers (@netscript/plugin-workers)", desc: "Job and schedule definitions backing the durable background-job runtime across all five SQL engines." },
    { name: "sagas", type: "ns_sagas (@netscript/plugin-sagas)", desc: "Durable saga instances, transitions, correlations, and projections when NETSCRIPT_SAGA_STORE=database." },
    { name: "triggers", type: "ns_triggers (@netscript/plugin-triggers)", desc: "Trigger definitions, delivery records, and idempotent (event.pk, lsn) deduplication across all five SQL engines." },
    { name: "auth", type: "ns_auth (@netscript/plugin-auth)", desc: "Better Auth users, sessions, accounts, and verifications when NETSCRIPT_AUTH_BACKEND=better-auth." }
  ]
}) }}

> [!NOTE]
> `ns_auth` tables are required only when `NETSCRIPT_AUTH_BACKEND=better-auth`. The `kv-oauth`
> backend stores sessions in KV and `workos` uses sealed cookies, so neither queries `ns_auth`.

## Dialect adapters and seven narrow ports

All database access flows through seven narrow ports from `@netscript/database/ports` backed by five
per-dialect Drizzle packages. Each dialect package ships independently so a PostgreSQL service never
loads MySQL, SQL Server, SQLite, or Turso drivers.

{{ comp.apiTable({
  caption: "Drizzle dialect adapter packages",
  rows: [
    { name: "@netscript/database-drizzle-postgres", type: "defineDatabase / defineAppDatabase + postgres({ connection })", desc: "PostgreSQL 18 pure-TS adapter with three-principal RLS, extensions, Realtime CDC, Effect preview, and test kit." },
    { name: "@netscript/database-drizzle-mysql", type: "defineDatabase / defineAppDatabase + mysql({ connection })", desc: "MySQL 8 adapter over mysql2 with table-prefix space isolation, GET_LOCK migrations, and test kit." },
    { name: "@netscript/database-drizzle-mssql", type: "defineDatabase / defineAppDatabase + mssql({ connection })", desc: "SQL Server adapter over node-mssql with mssqlSchema isolation, sp_getapplock migrations, and test kit." },
    { name: "@netscript/database-drizzle-sqlite", type: "defineDatabase / defineAppDatabase + sqlite({ connection })", desc: "Zero-FFI node:sqlite adapter with serialized async transactions, space prefixing, migrations, and test kit." },
    { name: "@netscript/database-drizzle-turso", type: "defineDatabase / defineAppDatabase + turso({ mode, connection })", desc: "Turso Local (multiprocess_wal), Sync, and zero-FFI External adapter with space prefixing, migrations, and test kit." }
  ]
}) }}

{{ comp.apiTable({
  caption: "Seven narrow ports (@netscript/database/ports)",
  rows: [
    { name: "DbConnectionPort", type: "target / capabilities / close()", desc: "Exposes target identity, static DbCapabilities, and idempotent teardown (close() and Symbol.asyncDispose)." },
    { name: "TransactionPort", type: "transaction(fn, opts?)", desc: "Executes a callback inside a scoped DbTransactionHandle that refuses cross-scope or post-settlement reuse." },
    { name: "DbHealthPort", type: "checkHealth(opts?)", desc: "Bounded readiness probe returning { target, healthy, durationMs?, code? } (code is set only when unhealthy)." },
    { name: "MigrationPort", type: "plan() / apply() / verifyNoDrift()", desc: "Plans, applies, and drift-checks Drizzle space migrations under per-engine distributed locks." },
    { name: "SeedPort", type: "seed(target, spaceIds?, options?)", desc: "Runs idempotent space seed jobs in topological dependency order and returns applied/skipped receipts." },
    { name: "DbTelemetryPort", type: "snapshotMetrics()", desc: "Exposes aggregate query counts, latency measurements, and failure counters without exporting raw SQL or parameter values." },
    { name: "DbCdcPort", type: "start(spec, handlers) -> handle.stop()", desc: "Streams PostgreSQL logical WAL commits to ack-gated durable sinks before advancing confirmed_flush_lsn." }
  ]
}) }}

See [MSSQL and database engines](/data-persistence/mssql-and-engines/) for dialect-specific defaults
and limits, [Extensions and views](/data-persistence/extensions-and-views/) for `pgvector`, PostGIS,
and cross-dialect views, [Drizzle Realtime and SDK caching](/data-persistence/realtime-and-caching/)
for `DbCdcPort` and cache invalidation, and
[Use a second database](/data-persistence/how-to/use-a-second-database/#connect-an-external-database-by-hand)
for multi-target and external datasources.

## Failure behavior, limits, and alternatives

- **Failure modes:** Connection outages, lock or statement timeouts, serialization failures
  (`40001`), deadlocks (`40P01`), constraint violations, invalid data values (`22003`, `22P02`), and
  schema or unclassified query faults (`42xxx`, `P0001`) map to typed `DbError` codes
  (`db.connection.unavailable`, `db.connection.timeout`, `db.tx.serialization_failure`,
  `db.constraint.unique`, `db.query.invalid_input`, `db.query.failed`, `db.capability.unsupported`)
  that `@netscript/telemetry`'s error plugin translates to stable HTTP and oRPC statuses without
  leaking SQL text. Only HTTP 503 and 504 codes mark `retryable: true`.
- **Limits:** PostgreSQL `rls` and `DbCdcPort` are PostgreSQL-only and fail closed on other
  dialects. `PGlite` remains gated until upstream stream support stabilizes. On SQL Server, `RQBv2`
  (`db.query.*`) stays gated pending Drizzle GA while Query Builder, joins, views, migrations,
  seeding, and all four first-party plugins are supported. The optional
  `@netscript/database-drizzle-postgres/effect` subpath runs an independent pool and refuses mixed
  Promise/Effect ambient transactions with `db.tx.context_mismatch`.
- **Testing kits:** Every dialect package exports `./testing` for isolated integration tests
  without shared mutable state: `@netscript/database-drizzle-postgres/testing` exports
  `createTestDatabase`, `withRollback`, `withDbExecutionContext`, and `provisionTestPrincipals`;
  the MySQL, SQL Server, SQLite, and Turso `./testing` subpaths export `createTestMysqlDatabase`,
  `createTestMssqlDatabase`, `createTestSqliteDatabase`, and `createTestTursoDatabase`.
- **When to choose an alternative:** Use `@netscript/kv` for sub-millisecond ephemeral lookups or
  distributed locks, `@netscript/plugin-streams` for append-only event logs across non-PostgreSQL
  databases, or a hand-wired upstream Drizzle driver when integrating a single external service that
  does not participate in NetScript migrations.

## Query telemetry and tracing

A project records a span for each database query, in development and in production. The span is part
of the trace of its request. It has the target, the space, the command, the table, the duration and
the code of an error, and its name has the command and the table, for example `SELECT members`. It
contains no value of a row or a request.

In development the span also has the statement. Run the project, open **Traces** in the Aspire
dashboard, select a request and select a database span. `db.query.text` has the statement:

```sql
select "id", "name" from "app"."members" where "status" = $1 limit $2
```

Placeholders stay in the statement. A literal value appears as `?`, and comments are removed. The
generated AppHost sets `NETSCRIPT_ENV=development` for services, plugins and background processors in
a local run. Only a process with this setting adds the statement, and another environment name, such
as `NODE_ENV=production`, leaves it out.

In production a process sends its spans and metrics to the collector in
`OTEL_EXPORTER_OTLP_ENDPOINT` when `OTEL_DENO` is `true`. `OTEL_TRACES_SAMPLER` selects the share of
the traces that it sends. [Observability](/observability/telemetry/) has the settings.

`database/<engine>/mod.ts` has two switches for the databases of an engine. `enabled: false` turns
their spans and metrics off in each environment. `queryText: false` leaves the statement out in
development:

```ts
export function databaseTelemetry(options: DatabaseTelemetryOptions) {
  return recordSpans({ enabled: false, queryText: true, ...options });
}
```

`instrument` from `@netscript/database-drizzle/telemetry` records spans and metrics for the operations
that you register. A query inside its `observe` has one span when both use the same target.
[Spans and metrics of a query](/reference/database-drizzle/#spans-and-metrics-of-a-query) lists the
attributes, and [Statements in development](/reference/database-drizzle/#statements-in-development)
has the rules for the statement.

Bind request identity at the service boundary with
`ServiceBuilder.withDbExecutionContext(resolver)` or `withDbExecutionContext` from
`@netscript/database/runtime` so every SQL query runs under the active trace and verified
tenant/actor context. Inspect live latency and query counts with MCP `analyze_db_bottlenecks` or
`netscript db doctor`.
