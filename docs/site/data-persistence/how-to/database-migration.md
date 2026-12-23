---
layout: layouts/base.vto
title: Migrate the database
description: Plan, generate, apply, verify, seed, and inspect Drizzle ORM v1 migrations with the netscript db commands.
templateEngine: [vento, md]
order: 101
oldUrl: /how-to/database-migration/
---

# Migrate the database

This recipe takes a scaffolded workspace from initial schema to migrated, verified, seeded tables
using the public `netscript db` commands.

Examples use **PostgreSQL** (`--db postgres` at scaffold time, registered as the primary target
`main`), and the same CLI loop applies across all five supported engines (`postgres`, `mysql`,
`mssql`, `sqlite`, and `turso`). `postgres`, `mysql`, and `mssql` run as Aspire container resources;
`sqlite` and local `turso` targets are file-backed and need no container.

> [!IMPORTANT]
> Containerized engines reach the database through Aspire, so `cd aspire && aspire start` must be
> running before `netscript db migrate` or `netscript db seed`. Against a stopped AppHost, a
> containerized `db` command fails fast instead of starting a duplicate container or remounting
> `.data/main`. [Orchestration with Aspire](/explanation/aspire/) explains how the AppHost manages
> local database resources.

## Prerequisites

{{ comp.apiTable({
  caption: "Prerequisites",
  rows: [
    { name: "NetScript workspace", type: "netscript init …", desc: "A workspace scaffolded with --db postgres (or mysql, mssql, sqlite, turso). The scaffold registers PrimaryDatabase: \"main\" in appsettings.json and lays down database/<engine>/spaces/app/schema.ts." },
    { name: "netscript CLI", type: "on PATH", desc: "Install with deno install --global --allow-all --name netscript jsr:@netscript/cli" + releaseSpecifier + " and confirm netscript --help prints." },
    { name: "Aspire CLI", type: "aspire", desc: "Provisions Postgres, MySQL, SQL Server, and Garnet/Redis containers through Docker or Podman. Skip for sqlite, local turso, or --no-aspire workspaces." },
    { name: "Deno", type: "2.x", desc: "Runs Drizzle schema type-checking, migration execution, and seed scripts." }
  ]
}) }}

Run every command from the workspace root unless a step specifies `aspire/`. Pass `--db <target>`
to target a non-primary database (or `--db all`), and `--project-root <path>` in CI jobs.

> [!NOTE]
> In a `--no-aspire` workspace, skip Step 2 and point the workspace at your own database using
> `ConnectionStrings__main` (read by `fromAspire('main')` and `drizzle.config.ts`; `drizzle.config.ts`
> also accepts `MAIN_URI` and `DATABASE_URL` as fallbacks). `appsettings.json` registers the target
> with `Mode: "External"`, and `netscript db` runs the workspace migration scripts directly against
> that connection string.

## Step 1: Confirm the database layout

A scaffolded workspace already includes its Drizzle space, initial migration
(`database/postgres/spaces/app/migrations/0001_init/migration.sql`), DTO barrel, and seed script:

```tree
my-app/
├── appsettings.json              # NetScript.Databases.main (Engine, Mode, DataPath: ".data/main", AutoMigrate, AutoSeed)
├── netscript.config.ts           # databases.config stays empty for Aspire-managed targets
└── database/
    ├── registry.ts               # Composes application and plugin spaces into typed handles
    └── postgres/
        ├── drizzle.config.ts     # Drizzle Kit v1 migration config
        ├── scripts/              # migrate.ts, seed.ts
        └── spaces/
            ├── app/
            │   ├── schema.ts     # Application Drizzle tables
            │   ├── dto.ts        # Browser-safe Zod DTO barrel (@database/dto and @database/zod)
            │   └── migrations/   # Committed SQL migrations (0001_init/migration.sql, snapshot.json)
            └── plugins/          # Installed plugin Drizzle spaces (ns_workers, ns_sagas, ns_triggers, ns_auth)
```

`appsettings.json` controls two local automation settings under `NetScript.Databases.main`:

- **`AutoMigrate`**: `"on-start"` (default in dev: applies pending migrations on AppHost start),
  `"watch"` (re-applies on migration edits), `"explicit"` (requires manual `netscript db migrate`),
  or `"off"`. Production deployments should run explicit migrations (`netscript db deploy` or
  `netscript db migrate`) rather than migrating inside web replicas.
- **`AutoSeed`**: `"on-empty"` (seeds once when the idempotent seed ledger is empty) or `"manual"`
  (requires explicit `netscript db seed`).

[How persistence is wired](/data-persistence/database/#how-persistence-is-wired) details space
isolation and target configuration.

## Step 2: Start PostgreSQL with Aspire

From the workspace root, start the AppHost under `aspire/`:

```bash
cd aspire
aspire restore
aspire start
aspire wait main --status healthy --timeout 60
```

Leave `aspire start` running in this terminal. Aspire provisions the `main` database container,
Garnet/Redis cache, PgWeb (for PostgreSQL inspection), and configured services or plugins. Confirm
the `main` resource reports healthy in the dashboard or via `aspire describe --format Json`.

## Step 3: Run the Drizzle migration loop

Open a second terminal at the workspace root while Aspire stays running.

1. Initialize or verify the initial migration ledger on `main`:

   ```bash
   netscript db init --db main --name init
   ```

2. After editing `database/postgres/spaces/app/schema.ts` or installing a plugin, generate a new SQL
   migration with Drizzle Kit v1 and preview the plan before applying it:

   ```bash
   netscript db generate --db main
   netscript db plan --db main
   ```

3. Apply pending migrations under the engine's distributed migration lock and seed baseline rows:

   ```bash
   netscript db migrate --db main
   netscript db seed --db main
   ```

4. Confirm schema checksums, live drift, and wiring health:

   ```bash
   netscript db status --db main
   netscript db check --db main --live
   netscript db doctor --db main
   ```

### Full database CLI verb catalog

All 22 `netscript db` verbs plus plugin emission operate across registered targets:

| Verb group | Commands |
| --- | --- |
| Target lifecycle | `db init`, `db add`, `db list`, `db remove` |
| Schema and migrations | `db generate`, `db plan`, `db migrate`, `db deploy`, `db push`, `db pull`, `db status`, `db validate`, `db resolve` |
| Verification and inspection | `db check [--live]`, `db doctor`, `db introspect`, `db studio` |
| Data, DTOs, sync, adoption | `db seed`, `db dto-emit`, `db sync`, `db adopt`, `db reset` |
| Plugin author emission | `netscript plugin db emit [--verify]` |

> [!CAUTION]
> `netscript db reset` drops and recreates database state, and `netscript db push` applies schema
> diffs directly without writing a migration file. Use both only in local development.

## Step 4: Verify

Confirm the database is migrated and seeded in order of authority:

1. **Drift check:** `netscript db check --db main --live` reports zero pending migrations and zero
   live schema drift.
2. **Status and doctor:** `netscript db status --db main` lists every migration as applied, and
   `netscript db doctor --db main` passes with zero errors.
3. **Aspire dashboard:** The `main` resource is healthy and PgWeb (on PostgreSQL) shows your app and
   plugin schemas (`app`, `ns_workers`, `ns_sagas`, `ns_triggers`, `ns_auth`).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| A `db` command reports that the resident AppHost is stopped. | Start `aspire start` from `aspire/`, wait for `aspire wait main --status healthy --timeout 60`, and re-run from the workspace root. |
| The `main` resource never turns healthy. | Confirm Docker or Podman is running and check `aspire logs main --tail 50`. |
| `db check --live` reports schema drift after a TypeScript edit. | Run `netscript db generate --db main`, review the generated SQL file under `database/postgres/spaces/app/migrations/`, then run `netscript db migrate --db main`. |
| Contracts miss a new column added to a table. | Update `database/postgres/spaces/app/dto.ts` or run `netscript db dto-emit --db main`, then run `deno task check`. |

## Next steps

- [Database & Drizzle](/data-persistence/database/): space composition, seven narrow ports, and
  three-principal PostgreSQL RLS.
- [MSSQL and database engines](/data-persistence/mssql-and-engines/): MySQL 8, SQL Server, SQLite,
  and Turso target specifics.
- [Use a second database](/data-persistence/how-to/use-a-second-database/): add an isolated second
  target or wire an external database by hand.
- [Use KV, queues, and cron](/data-persistence/how-to/queue-kv-cron/): configure execution state and
  queues alongside SQL storage.
- [Deploy](/orchestration-runtime/how-to/deploy/): run explicit migrations against managed databases
  in production.
