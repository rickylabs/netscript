---
layout: layouts/base.vto
title: Use a second database
description: Add a second Postgres, or a MySQL or SQL Server instance, alongside the default database.
templateEngine: [vento, md]
order: 102
oldUrl: /how-to/use-a-second-database/
---

# Use a second database

This recipe adds a *second* database, a second Postgres or a MySQL or SQL Server instance, to a
workspace that already has its primary datasource. Each datasource gets its own Prisma schema,
migrations and generated client.

The examples show the common Postgres-primary case, but the steps apply to whichever engine you
chose with `netscript init --db`. The default scaffold aggregates every plugin's `.prisma` models
into **one primary datasource** (see
[Migrate the database](/data-persistence/how-to/database-migration/)). A second database is a
**separate** Prisma schema workspace with its own `generate` output and migration history, and it
never merges into the primary aggregation.

`netscript db add <engine>` accepts the same four engines as `netscript init`: `postgres`, `mysql`,
`mssql` and `sqlite`. The container engines (`postgres` / `mysql` / `mssql`) run as Aspire container
resources (`addPostgres` / `addMySql` / `addSqlServer`). `sqlite` is **file-backed and has no Aspire
container resource**, so the Aspire and Docker prerequisites apply only to the container engines.

There are two ways to add one, and they answer different needs:

- **Scaffold it (`netscript db add`)** — when you want NetScript to own the second datasource:
  its own schema dir, migrations, seed scripts, and an Aspire-provisioned container. This is
  the recommended path and the bulk of this recipe.
- **Wire an adapter by hand** — when the second database is *external* (a managed MySQL, a
  reporting warehouse) that you only read/write from application code, with no NetScript-managed
  migrations. Covered in [Connect an external database by hand](#connect-an-external-database-by-hand).

## Prerequisites

{{ comp.apiTable({ caption: "Prerequisites", rows: [
  { name: "A scaffolded workspace", type: "with a primary db", desc: "An existing NetScript project whose primary datasource is already wired (Postgres, the recommended engine, or whichever engine you passed to netscript init via --db) — ideally migrated once via the Database & migration recipe so you know the single-datasource loop." },
  { name: "netscript CLI", type: "on PATH", desc: "deno install --global --allow-all --name netscript jsr:@netscript/cli" + releaseSpecifier + ". netscript db add --help should print." },
  { name: "Aspire CLI + Docker", type: "for container mode", desc: "The scaffolded second database is provisioned as a container by Aspire (addMySql / addPostgres / addSqlServer). Docker or Podman must be running. Skip only for an external/hand-wired database." },
  { name: "Deno", type: "2.x", desc: "Prisma client generation runs under the Deno runtime (the generated schema sets runtime=\"deno\")." }
] }) }}

> [!IMPORTANT]
> **Add a datasource only for an isolated data domain:** a different engine (MySQL or SQL Server
> beside Postgres), a separate migration lifecycle, or a datasource you scale and back up
> independently. For a new *table*, add a model to the primary schema instead; every extra
> datasource brings its own migration history, generated client and connection to manage.
> {{ comp.xref({ key: "cap:database", text: "Database & Prisma" }) }} explains why the default is a
> single aggregated datasource.

## Step 1 — Scaffold the second database

From the workspace root, run `netscript db add <engine>` with `postgres`, `mysql`, `mssql` or
`sqlite`. The `--name` flag sets the **config key** the datasource is registered under; it defaults
to the engine name.

{{ comp.tabbedCode({ tabs: [
  {
    label: "MySQL beside Postgres",
    lang: "bash",
    code: "# Add a MySQL datasource. Registered under NetScript.Databases.mysql,\n# scaffolded into database/mysql/, provisioned by Aspire's addMySql (image 8.4).\nnetscript db add mysql"
  },
  {
    label: "A second Postgres",
    lang: "bash",
    code: "# A second Postgres for an isolated domain. --name gives it a distinct config\n# key (and workspace), so it does not collide with the primary 'postgres'.\nnetscript db add postgres --name analytics"
  },
  {
    label: "SQL Server",
    lang: "bash",
    code: "# SQL Server via Aspire's addSqlServer. Same shape — its own schema + migrations.\nnetscript db add mssql --name reporting"
  }
] }) }}

In one pass, `netscript db add`:

- **scaffolds a workspace** at `database/<engine>/` (for `mysql`, `database/mysql/`) with its own
  `schema/schema.prisma`, `prisma.config.ts`, `scripts/` and, after generate, `schema/.generated/`;
- **registers the datasource** in `appsettings.json` under `NetScript.Databases.<configKey>` with the
  engine, mode and a generated `DatabaseName`, the same appsettings-driven model the primary uses;
- **adds the workspace** as a project member so tooling discovers it;
- **regenerates the Aspire config and AppHost helper files**, so the new container (for example the
  MySQL resource via `addMySql`) joins the resource graph the next time you run `aspire start`.

> [!NOTE]
> `db add` does **not** run a migration or generate a client. The new
> `database/mysql/schema/schema.prisma` ships a starter schema and no `.generated/` directory yet; you
> run the migration loop yourself in Step 3.

## Step 2 — Bring the new container up with Aspire

Because `db add` regenerated the Aspire config, the new database becomes a container in the resource
graph. Start or restart the AppHost so it provisions the container:

```bash
# database/migration recipe covers this in full — restart so Aspire picks up
# the regenerated config and provisions the new container (e.g. the mysql resource).
cd aspire
aspire start
```

Open the Aspire dashboard at the URL Aspire prints (`aspire start`
prints the allocated URL) and confirm that the new resource, `mysql`, `analytics` or whatever your
config key is, turns green beside `postgres` and `redis`.

> [!WARNING]
> The container appears only because `db add` regenerated the Aspire helpers. If you register a
> datasource by editing `appsettings.json` by hand, the AppHost doesn't know about it and the resource
> never shows up. Let the CLI own the appsettings and Aspire wiring.

## Step 3 — Migrate and generate the second datasource

Every `netscript db` operation is **multi-database aware**: it takes `--db <target>`, where the
target is a **config key**, a database name or `all`. With the second database registered under
`NetScript.Databases.mysql`, pass `--db mysql`. Run these from the workspace root while `aspire start`
runs in another terminal:

1. Create and apply the first migration for the second datasource only.

   ```bash
   # Create + apply the first migration for the SECOND datasource only.
   # --db selects the config key; --name labels the migration directory.
   netscript db init --db mysql --name init
   ```

2. Generate its Deno-runtime Prisma client and zod schemas.

   ```bash
   # Generate the Deno-runtime Prisma client + zod schemas into
   # database/mysql/schema/.generated for the mysql datasource.
   netscript db generate --db mysql
   ```

3. Run its seed scripts.

   ```bash
   # Run that datasource's seed scripts (database/mysql/scripts/seed.ts).
   netscript db seed --db mysql
   ```

4. Confirm it is migrated and in sync.

   ```bash
   # Confirm the mysql datasource is migrated and in sync — the authoritative check.
   netscript db status --db mysql
   ```

To operate on every registered datasource at once, primary and second, use `--db all`:

```bash
# Operate on EVERY registered datasource at once (primary + second).
netscript db migrate --db all --name add_reports
netscript db generate --db all
```

Each datasource keeps its **own** migration history under `database/<engine>/migrations/` and its
**own** generated client. Running `netscript db migrate --db mysql` after editing the second schema
never touches the primary Postgres, and the reverse holds too.

> [!IMPORTANT]
> A `db` command without `--db` resolves to the **primary** datasource. Pass `--db <configKey>` when
> you mean the second one, or `--db all` to fan out across every registered datasource. The resolver
> matches on config key first, then database name.

## Step 4 — Query the second client from application code

After `db generate --db mysql`, the second datasource has its own typed client at
`database/mysql/schema/.generated/client.server.ts`. Import it like the primary, from the new path.
The two clients are independent `PrismaClient` instances, so a service can read from both:

{{ comp.tabbedCode({ tabs: [
  {
    label: "Use the second client",
    lang: "ts",
    code: "// services/reporting/src/db.ts\n// Each datasource generates its OWN client. Import the second one from its path.\nimport { PrismaClient as ReportingPrisma } from '../database/mysql/schema/.generated/client.server.ts';\n\nexport const reporting = new ReportingPrisma();\n\n// Fully typed off the SECOND schema's models — separate from the primary client.\nconst rows = await reporting.report.findMany({ take: 20 });\nconsole.log(rows.length);"
  },
  {
    label: "Read from both",
    lang: "ts",
    code: "// services/reporting/src/sync.ts\n// A service can hold both clients side by side — one per datasource.\nimport { PrismaClient as AppPrisma } from '../database/postgres/schema/.generated/client.server.ts';\nimport { PrismaClient as ReportingPrisma } from '../database/mysql/schema/.generated/client.server.ts';\n\nconst app = new AppPrisma();\nconst reporting = new ReportingPrisma();\n\n// Copy a record from the primary Postgres into the MySQL reporting datasource.\nconst order = await app.exampleRecord.findFirstOrThrow();\nawait reporting.report.create({ data: { sourceId: order.id, name: order.name } });"
  }
] }) }}

## Connect an external database by hand

If the second database is **external** (for example a managed MySQL or SQL Server you do not want
NetScript to provision), skip `db add` and wire the matching `@netscript/database-drizzle-*` dialect
package directly in application code. Each dialect package ships independently so a Postgres-only
service never loads MySQL, SQL Server, SQLite, or Turso drivers:

{{ comp.apiTable({
  caption: "Second-database dialect packages (each implements the narrow database ports)",
  rows: [
    { name: "createMysqlDatabase(opts)", type: "@netscript/database-drizzle-mysql", desc: "MySQL 8.0 / 8.4 via mysql2 with space prefixing, GET_LOCK migrations, and DbHealthPort." },
    { name: "createMssqlDatabase(opts)", type: "@netscript/database-drizzle-mssql", desc: "SQL Server 2022+ via node-mssql with mssqlSchema isolation, sp_getapplock migrations, and DbHealthPort." },
    { name: "createTursoDatabase(opts)", type: "@netscript/database-drizzle-turso", desc: "Turso Local, Sync, and zero-FFI External modes with space prefixing and DbHealthPort." },
    { name: "createSqliteDatabase(opts)", type: "@netscript/database-drizzle-sqlite", desc: "Zero-FFI node:sqlite database with serialized async transactions and DbHealthPort." },
    { name: "createPostgresDatabase(opts)", type: "@netscript/database-drizzle-postgres", desc: "PostgreSQL 18 pure-TS adapter with three-principal RLS, schema isolation, and DbHealthPort." }
  ]
}) }}

Use the dependency-free connection-string parsers in `@netscript/database/connection-strings/*`
when converting Aspire ADO.NET settings into structured host/port/TLS options:

{{ comp.tabbedCode({ tabs: [
  {
    label: "MySQL — createMysqlDatabase",
    lang: "ts",
    code: "// services/reporting/src/external-db.ts\nimport { createMysqlDatabase } from '@netscript/database-drizzle-mysql';\nimport { normalizeMysqlConnectionString } from '@netscript/database/connection-strings/mysql';\nimport { reportingSpace } from './reporting-space.ts';\n\nconst settings = normalizeMysqlConnectionString(Deno.env.get('ConnectionStrings__reporting') ?? '');\nexport const reporting = createMysqlDatabase({\n  target: 'reporting',\n  connection: settings,\n  spaces: [reportingSpace],\n});\n\nconst health = await reporting.checkHealth({ timeoutMs: 2_000 });\nconsole.log('mysql healthy:', health.healthy);"
  },
  {
    label: "SQL Server — createMssqlDatabase",
    lang: "ts",
    code: "// services/reporting/src/external-db.ts — SQL Server (same narrow ports)\nimport { createMssqlDatabase } from '@netscript/database-drizzle-mssql';\nimport { normalizeMssqlConnectionString } from '@netscript/database/connection-strings/mssql';\nimport { reportingSpace } from './reporting-space.ts';\n\nconst settings = normalizeMssqlConnectionString(Deno.env.get('ConnectionStrings__reporting') ?? '');\nexport const reporting = createMssqlDatabase({\n  target: 'reporting',\n  connection: settings,\n  spaces: [reportingSpace],\n});\n\nconst health = await reporting.checkHealth({ timeoutMs: 2_000 });\nconsole.log('mssql healthy:', health.healthy);"
  }
] }) }}

### Unsupported by NetScript, supported by Drizzle (custom external driver example)

When you need a backing database that Drizzle supports (such as Cloudflare D1 or a custom HTTP SQL
proxy) that NetScript does not ship a dedicated `@netscript/database-drizzle-*` package for, wire
the upstream Drizzle driver directly in application code.

#### 1. Distinguishing an upstream Drizzle driver from NetScript's narrow database ports

It is important to distinguish the two levels of integration:

- **Upstream Drizzle driver**: Low-level driver client and `drizzle(...)` wrapper provided by
  `drizzle-orm` or the database vendor. You instantiate and query it directly in one service.
- **NetScript narrow database ports**: Framework contracts (`DbConnectionPort`, `TransactionPort`,
  `DbHealthPort`, `MigrationPort`, `SeedPort`, `DbTelemetryPort` from `@netscript/database/ports`)
  implemented by NetScript's dialect packages so services, plugins, and `netscript db` commands
  share uniform lifecycle, health checks, and migrations.

When using an unsupported external driver directly, your application owns the Drizzle client
without implementing a reusable framework dialect package.

#### 2. Code example (custom external HTTP driver)

Below is a complete pattern wiring an external Drizzle client alongside a `DbHealthPort` wrapper:

```ts
// services/analytics/src/external-db.ts
import type { DbHealthPort } from '@netscript/database/ports';

export interface ExternalClient {
  execute(sql: string): Promise<unknown>;
  close(): Promise<void>;
}

export function createExternalHealthPort(client: ExternalClient): DbHealthPort {
  return {
    async checkHealth() {
      const start = performance.now();
      try {
        await client.execute('SELECT 1');
        return { healthy: true, latencyMs: Math.round(performance.now() - start) };
      } catch (error) {
        return {
          healthy: false,
          latencyMs: Math.round(performance.now() - start),
          message: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}
```

#### 3. Application-owned responsibilities

Because NetScript does not wrap the driver, the application owns the following responsibilities:

- **Schema and migrations**: Maintain your Drizzle schema files and run upstream `drizzle-kit`
  migrations for that external datasource.
- **Environment and connection management**: Resolve URL and credentials via `Deno.env.get()`.
- **Lifecycle and health**: Close the client inside `.onShutdown()` (`await client.close()`) and
  supply a `DbHealthPort` wrapper to `healthChecks.database(...)` for readiness probes.
- **Tracing and telemetry**: Record spans or counters directly around external queries if desired.
- **Permissions (driver-dependent)**: Grant the specific Deno runtime permissions required by your
  database driver (`--allow-net`, `--allow-env`, `--allow-read`), and declare required permissions
  on Aspire apphost entries when launching under Aspire.

#### 4. Decision rule: Direct application ownership vs. reusable integration adapter

- **Use direct application ownership with an upstream driver app-locally when**:
  - You are adding a single service or datasource with an upstream driver.
  - Standard Drizzle queries satisfy all access needs.
  - You do not need centralized `netscript db` migration hooks or multi-plugin space composition.
- **Implement a reusable integration adapter behind NetScript's narrow ports when**:
  - The database driver will be shared across multiple plugins or workspace packages.
  - You need uniform `DbConnectionPort`, `TransactionPort`, `DbHealthPort`, and `MigrationPort`
    behavior across the workspace.
  - CLI tools or plugin doctor require standardized health and migration reporting.

## Production notes

- **Distinct target workspaces.** Each datasource has its *own* `database/<name>/` directory,
  `drizzle.config.ts`, and migration ledger. Run `netscript db migrate --db <name>` and
  `netscript db check --db <name>` per target.
- **Importing the right space.** Keep imports scoped to each target's composed handle (`@database`
  for the primary target, or a dedicated import alias for the second target) so queries never hit
  the wrong engine.
- **Docker down.** Aspire provisions a scaffolded (container-mode) second database; if Docker or
  Podman is not running, its resource never turns green. A hand-wired external database doesn't need
  it.
- **Alpha surface.** NetScript packages share the aligned `{{ releaseVersion }}` version, and public
  subpaths can still be renamed. Pin versions and re-check the import paths after upgrades.

## Next steps

Pick a backend for your queues in
[Choose a queue provider](/data-persistence/how-to/choose-a-queue-provider/); its PostgreSQL backend
can share one of these datasources.

- {{ comp.xref({ key: "cap:database", text: "Database & Drizzle" }) }}: dialect adapters and the
  composed primary datasource.
- {{ comp.xref({ key: "ref:database", text: "@netscript/database reference" }) }} and
  {{ comp.xref({ key: "ref:database-drizzle-mysql", text: "@netscript/database-drizzle-mysql reference" }) }}.
- {{ comp.xref({ key: "explain:aspire", text: "Orchestration with Aspire" }) }}: how the AppHost
  provisions each database container.
