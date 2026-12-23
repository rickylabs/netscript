---
layout: layouts/base.vto
title: Use a second database
description: Add a second PostgreSQL, MySQL, SQL Server, SQLite, or Turso target alongside the primary database.
templateEngine: [vento, md]
order: 102
oldUrl: /how-to/use-a-second-database/
---

# Use a second database

This recipe adds a second SQL target, such as a MySQL, SQL Server, Turso, SQLite, or second
PostgreSQL instance, alongside the workspace's primary `main` target.

The default scaffold composes application and plugin Drizzle spaces into one primary target (`main`,
see [Migrate the database](/data-persistence/how-to/database-migration/)). Adding a different SQL
engine with `netscript db add <engine>` scaffolds a separate per-engine directory
(`database/<engine>/`) with its own Drizzle spaces, migration ledger, and `drizzle.config.ts`.
Adding a second target of the **same** engine (for example a second PostgreSQL container via
`netscript db add postgres --name analytics`) registers a separate Aspire container and
`NetScript.Databases.<name>` entry while sharing `database/<engine>/`; place isolated tables for
that target in a dedicated space or connect it directly with `@netscript/database-drizzle-postgres`.

`netscript db add <engine>` supports all five engines (`postgres`, `mysql`, `mssql`, `sqlite`, and
`turso`). Container engines (`postgres`, `mysql`, `mssql`) run as Aspire resources (`addPostgres`,
`addMySql`, `addSqlServer`). `sqlite` and local `turso` targets are file-backed and need no
container.

Two paths serve different needs:

- **Scaffold a managed target (`netscript db add`):** NetScript owns the target's Drizzle spaces,
  migrations, seed scripts, `database/registry.ts` entry, and Aspire container wiring.
- **Wire an external database by hand:** Connect a managed external database directly in application
  code with `@netscript/database-drizzle-*` when another system owns its migrations. See
  [Connect an external database by hand](#connect-an-external-database-by-hand).

## Prerequisites

{{ comp.apiTable({ caption: "Prerequisites", rows: [
  { name: "A scaffolded workspace", type: "with primary target main", desc: "An existing NetScript workspace with NetScript.Databases.main registered in appsettings.json." },
  { name: "netscript CLI", type: "on PATH", desc: "Install with deno install --global --allow-all --name netscript jsr:@netscript/cli" + releaseSpecifier + " and confirm netscript db add --help prints." },
  { name: "Aspire CLI + Docker", type: "for container engines", desc: "Required for containerized postgres, mysql, and mssql targets (addPostgres, addMySql, addSqlServer). Skip for sqlite, local turso, or hand-wired external databases." },
  { name: "Deno", type: "2.x", desc: "Runs Drizzle schema checks, migrations, and seed scripts." }
] }) }}

> [!IMPORTANT]
> Add a second target only for an isolated data domain: a different SQL engine beside `main`, a
> separate migration cadence, or independent backup and scaling boundaries. For a new table in the
> same domain, add a table or Drizzle space to `main` instead.
> {{ comp.xref({ key: "cap:database", text: "Database & Drizzle" }) }} explains single-target space
> composition.

## Step 1: Scaffold the second database

Run `netscript db add <engine>` from the workspace root with `postgres`, `mysql`, `mssql`,
`sqlite`, or `turso`. `--name` sets the target key under `NetScript.Databases.<name>` and defaults
to the engine name.

{{ comp.tabbedCode({ tabs: [
  {
    label: "MySQL beside Postgres",
    lang: "bash",
    code: "# Add a MySQL 8 target registered under NetScript.Databases.mysql,\n# scaffolded into database/mysql/, provisioned by Aspire addMySql.\nnetscript db add mysql"
  },
  {
    label: "A second Postgres",
    lang: "bash",
    code: "# Add a second Postgres target with a distinct key so it does not collide with main.\nnetscript db add postgres --name analytics"
  },
  {
    label: "SQL Server",
    lang: "bash",
    code: "# Add a SQL Server target provisioned by Aspire addSqlServer.\nnetscript db add mssql --name reporting"
  }
] }) }}

In one pass, `netscript db add`:

- when `<engine>` is not yet present in the workspace, creates `database/<engine>/` with
  `drizzle.config.ts`, `spaces/app/schema.ts`, `spaces/app/dto.ts`,
  `spaces/app/migrations/0001_init/migration.sql`, and `scripts/{migrate,seed}.ts`;
- when `<engine>` already exists (for example adding a second `postgres` target named `analytics`),
  reuses `database/<engine>/` without overwriting existing space files (`Created 0 database files`);
- registers `NetScript.Databases.<target>` in `appsettings.json` without changing
  `PrimaryDatabase`;
- updates `database/registry.ts` so services can resolve both `main` and `<target>` handles;
- regenerates Aspire helper files so containerized targets join the resource graph on the next
  `aspire start`.

> [!NOTE]
> `netscript db add` writes the starter space and initial migration template without executing
> migrations. Run the migration loop for the new target in Step 3.

## Step 2: Start the new resource with Aspire

Restart or start the AppHost so Aspire provisions the newly registered container resource:

```bash
cd aspire
aspire start
aspire wait mysql --status healthy --timeout 60
```

Open the Aspire dashboard URL printed by `aspire start` and confirm the new target (`mysql`,
`analytics`, or `reporting`) is healthy beside `main` and the cache resource.

> [!WARNING]
> Let `netscript db add` update `appsettings.json` and Aspire helpers. Adding a target by hand to
> `appsettings.json` without running `netscript generate aspire` leaves the AppHost without the new
> resource.

## Step 3: Migrate and verify the second target

Pass `--db <target>` to run commands against a secondary target from the workspace root while Aspire
is running. Multi-target fan-out (`--db all`) is supported by lifecycle operation verbs (`init`,
`generate`, `migrate`, `deploy`, `seed`, `status`, `validate`, `resolve`, `introspect`, and
`reset`), whereas single-target Drizzle verbs (`plan`, `check`, `push`, `pull`, `dto-emit`,
`doctor`, `sync`, and `adopt`) run against one explicit `--db <target>` at a time:

1. Initialize and apply migrations for the second target only:

   ```bash
   netscript db init --db mysql --name init
   netscript db migrate --db mysql
   ```

2. Seed baseline rows and verify status and live schema drift:

   ```bash
   netscript db seed --db mysql
   netscript db status --db mysql
   netscript db check --db mysql --live
   ```

To fan out lifecycle commands across every registered target (`main` and all secondary targets),
then verify each target individually:

```bash
netscript db generate --db all
netscript db migrate --db all
netscript db check --db main --live
netscript db check --db mysql --live
```

Each engine keeps its own `database/<engine>/` directory and distributed lock. Running
`netscript db migrate --db mysql` never alters `main`, and migrating `main` never alters `mysql`.

> [!IMPORTANT]
> Omitting `--db` resolves to `PrimaryDatabase` (`main`). Pass `--db <target>` when targeting a
> secondary database, and reserve `--db all` for multi-target lifecycle commands (`generate`,
> `migrate`, `deploy`, `seed`, `status`).

## Step 4: Query both targets from application code

Connect the target definitions exported by `database/registry.ts` (or connect each target explicitly
with its dialect package). Because application workspaces use Drizzle directly with zero client
codegen, each target exposes typed query builders immediately:

{{ comp.tabbedCode({ tabs: [
  {
    label: "Use the second target",
    lang: "ts",
    code: "// services/reporting/src/db.ts\nimport { defineAppDatabase, defineDbSpace, fromAspire, mysql } from '@netscript/database-drizzle-mysql';\nimport { mysqlTable, serial, varchar } from 'drizzle-orm/mysql-core';\n\nexport const reports = mysqlTable('reports', {\n  id: serial('id').primaryKey(),\n  name: varchar('name', { length: 120 }).notNull(),\n});\n\nconst reportingDef = defineAppDatabase({\n  target: mysql({ connection: fromAspire('mysql') }),\n  space: defineDbSpace('reporting', { schema: { reports } }),\n});\n\nexport const reporting = await reportingDef.connect();\n\nexport const listReports = () =>\n  reporting.spaces.reporting.execute((db) => db.select().from(reports).limit(20));"
  },
  {
    label: "Read from both targets",
    lang: "ts",
    code: "// services/reporting/src/sync.ts\nimport { defineAppDatabase, defineDbSpace, fromAspire as pgFromAspire, postgres } from '@netscript/database-drizzle-postgres';\nimport { defineAppDatabase as defineMysqlApp, defineDbSpace as defineMysqlSpace, fromAspire as mysqlFromAspire, mysql } from '@netscript/database-drizzle-mysql';\nimport { pgTable, text, uuid } from 'drizzle-orm/pg-core';\nimport { mysqlTable, serial, varchar } from 'drizzle-orm/mysql-core';\n\nconst members = pgTable('members', {\n  id: uuid('id').primaryKey(),\n  name: text('name').notNull(),\n});\nconst memberSnapshots = mysqlTable('member_snapshots', {\n  id: serial('id').primaryKey(),\n  sourceId: varchar('source_id', { length: 64 }).notNull(),\n  name: varchar('name', { length: 120 }).notNull(),\n});\n\nawait using mainDb = await defineAppDatabase({\n  target: postgres({ connection: pgFromAspire('main') }),\n  space: defineDbSpace('app', { schema: { members } }),\n}).connect();\nawait using reportingDb = await defineMysqlApp({\n  target: mysql({ connection: mysqlFromAspire('mysql') }),\n  space: defineMysqlSpace('reporting', { schema: { memberSnapshots } }),\n}).connect();\n\nconst [first] = await mainDb.spaces.app.execute((db) => db.select().from(members).limit(1));\nif (first) {\n  await reportingDb.spaces.reporting.execute((db) =>\n    db.insert(memberSnapshots).values({ sourceId: first.id, name: first.name })\n  );\n}"
  }
] }) }}

## Connect an external database by hand

When another system owns the second database's schema and migrations (for example a managed MySQL
analytics warehouse or an existing SQL Server instance), skip `db add` and bind the matching
`@netscript/database-drizzle-*` dialect package directly in application code. Each dialect package
ships independently so a PostgreSQL-only service never loads other SQL drivers:

{{ comp.apiTable({
  caption: "Second-database dialect packages (each implements the narrow database ports)",
  rows: [
    { name: "defineAppDatabase + mysql({ connection })", type: "@netscript/database-drizzle-mysql", desc: "MySQL 8 via mysql2 with space prefixing, GET_LOCK migrations, and DbHealthPort." },
    { name: "defineAppDatabase + mssql({ connection })", type: "@netscript/database-drizzle-mssql", desc: "SQL Server via node-mssql with mssqlSchema isolation, sp_getapplock migrations, and DbHealthPort." },
    { name: "defineAppDatabase + turso({ mode, connection })", type: "@netscript/database-drizzle-turso", desc: "Turso Local, Sync, and zero-FFI External modes with space prefixing and DbHealthPort." },
    { name: "defineAppDatabase + sqlite({ connection })", type: "@netscript/database-drizzle-sqlite", desc: "Zero-FFI node:sqlite database with serialized async transactions and DbHealthPort." },
    { name: "defineAppDatabase + postgres({ connection })", type: "@netscript/database-drizzle-postgres", desc: "PostgreSQL 18 pure-TS adapter with three-principal RLS, schema isolation, and DbHealthPort." }
  ]
}) }}

Each dialect helper accepts a connection URI, an Aspire ADO.NET connection string, or
`fromAspire('<resourceName>')` directly on `connection` (or a lazy getter returning the string):

{{ comp.tabbedCode({ tabs: [
  {
    label: "MySQL defineAppDatabase",
    lang: "ts",
    code: "// services/reporting/src/external-db.ts\nimport { defineAppDatabase, defineDbSpace, fromAspire, mysql } from '@netscript/database-drizzle-mysql';\n\nconst reportingSpace = defineDbSpace('reporting', { schema: {} });\nconst reportingDef = defineAppDatabase({\n  target: mysql({ connection: fromAspire('reporting') }),\n  space: reportingSpace,\n});\n\nexport const reporting = await reportingDef.connect();\nconst health = await reporting.checkHealth({ timeoutMs: 2_000 });\nconsole.log('mysql healthy:', health.healthy);"
  },
  {
    label: "SQL Server defineAppDatabase",
    lang: "ts",
    code: "// services/reporting/src/external-db.ts\nimport { defineAppDatabase, defineDbSpace, fromAspire, mssql } from '@netscript/database-drizzle-mssql';\n\nconst reportingSpace = defineDbSpace('reporting', { schema: {} });\nconst reportingDef = defineAppDatabase({\n  target: mssql({ connection: fromAspire('reporting') }),\n  space: reportingSpace,\n});\n\nexport const reporting = await reportingDef.connect();\nconst health = await reporting.checkHealth({ timeoutMs: 2_000 });\nconsole.log('mssql healthy:', health.healthy);"
  }
] }) }}

### Unsupported by NetScript, supported by Drizzle (custom external driver example)

When you need a backing database that Drizzle supports (such as Cloudflare D1 or a custom HTTP SQL
proxy) that NetScript does not ship a dedicated `@netscript/database-drizzle-*` package for, wire
the upstream Drizzle driver directly in application code.

#### 1. Distinguishing an upstream Drizzle driver from NetScript's narrow database ports

Two integration levels exist:

- **Upstream Drizzle driver:** Low-level driver client and `drizzle(...)` wrapper provided by
  `drizzle-orm` or the database vendor. You instantiate and query it directly inside one service.
- **NetScript narrow database ports:** Framework contracts (`DbConnectionPort`, `TransactionPort`,
  `DbHealthPort`, `MigrationPort`, `SeedPort`, `DbTelemetryPort`, `DbCdcPort` from
  `@netscript/database/ports`) implemented by NetScript's dialect packages so services, plugins, and
  `netscript db` commands share uniform lifecycle, health checks, and migrations.

When using an unsupported external driver directly, your application owns the Drizzle client
without implementing a reusable framework dialect package.

#### 2. Code example (custom external HTTP driver)

Wire an external Drizzle client alongside a `DbHealthPort` wrapper:

```ts
// services/analytics/src/external-db.ts
import type { DbHealthPort } from '@netscript/database/ports';

export interface ExternalClient {
  execute(sql: string): Promise<unknown>;
  close(): Promise<void>;
}

export function createExternalHealthPort(client: ExternalClient, target = 'analytics'): DbHealthPort {
  return {
    async checkHealth() {
      const start = performance.now();
      try {
        await client.execute('SELECT 1');
        return {
          target,
          healthy: true,
          durationMs: Math.round(performance.now() - start),
        };
      } catch {
        return {
          target,
          healthy: false,
          durationMs: Math.round(performance.now() - start),
          code: 'db.connection.unavailable',
        };
      }
    },
  };
}
```

#### 3. Application-owned responsibilities

Because NetScript does not wrap the driver, the application owns:

- **Schema and migrations:** Maintain your Drizzle schema files and run upstream `drizzle-kit`
  migrations for that external datasource.
- **Environment and connection management:** Resolve URL and credentials via `Deno.env.get()`.
- **Lifecycle and health:** Close the client inside `.onShutdown()` (`await client.close()`) and
  supply a `DbHealthPort` wrapper to `healthChecks.database(...)` for readiness probes.
- **Tracing and telemetry:** Record spans or counters directly around external queries if desired.
- **Permissions (driver-dependent):** Grant the specific Deno runtime permissions required by your
  database driver (`--allow-net`, `--allow-env`, `--allow-read`), and declare required permissions
  on Aspire AppHost entries when launching under Aspire.

#### 4. Decision rule: Direct application ownership vs. reusable integration adapter

- **Use direct application ownership with an upstream driver app-locally when:**
  - You are adding a single service or datasource with an upstream driver.
  - Standard Drizzle queries satisfy all access needs.
  - You do not need centralized `netscript db` migration hooks or multi-plugin space composition.
- **Implement a reusable integration adapter behind NetScript's narrow ports when:**
  - The database driver will be shared across multiple plugins or workspace packages.
  - You need uniform `DbConnectionPort`, `TransactionPort`, `DbHealthPort`, and `MigrationPort`
    behavior across the workspace.
  - CLI tools or plugin doctor require standardized health and migration reporting.

## Production notes

- **Distinct engine directories:** Each distinct SQL engine keeps its own `database/<engine>/`
  directory, `drizzle.config.ts`, and per-space `migrations/` ledger. Run
  `netscript db migrate --db <target>` and `netscript db check --db <target> --live` per target.
- **Explicit handle scope:** Keep imports scoped to each target's composed handle (`database/registry.ts`
  or a dedicated service module) so queries never hit the wrong datasource.
- **Health checks:** Register each datasource's `DbHealthPort` separately with `healthChecks.database`
  so readiness reports pinpoint which target degraded.
