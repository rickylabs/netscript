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

## Build an index concurrently on PostgreSQL

`CREATE INDEX` blocks writes to its table until the build ends. `CREATE INDEX CONCURRENTLY` lets
writes continue, and PostgreSQL refuses it inside a transaction. A migration whose first line is
`-- @netscript-no-transaction` runs its statement outside a transaction.

1. Declare the index in `schema.ts` and generate a migration that holds nothing else:

   ```bash
   netscript db generate --db main --name orders_status
   ```

2. Edit the new `migration.sql` before you apply it to a database. Add the first line,
   `CONCURRENTLY` and `IF NOT EXISTS`:

   ```sql
   -- @netscript-no-transaction
   CREATE INDEX CONCURRENTLY IF NOT EXISTS "orders_status" ON "app"."orders" ("status");
   ```

3. Generate again. The command records the edited text and its digest in `migrations.generated.ts`.
   It warns that the text of a recorded migration changed, because a database that applied the old
   text would refuse the new one. `db plan` lists the migration under `withoutTransaction`:

   ```bash
   netscript db generate --db main
   netscript db plan --db main
   netscript db migrate --db main
   ```

To drop or rebuild an index, write a file such as
`migrations/20260301090000_drop_orders_status/migration.sql` by hand and run
`netscript db generate`. A new folder needs the form of name that Drizzle Kit uses: the time in UTC
as `YYYYMMDDHHMMSS`, an underscore and a name. The command stops at a new folder with another name.
It records every `migration.sql` below `migrations`, in the order of the folder names, after the
migrations that `migrations.generated.ts` already lists. When an index needs a new column, generate
the migration of the column first.

A migration with this first line holds exactly one of these statements:

| Statement | Before the statement runs | Before the migration is recorded |
| --- | --- | --- |
| `CREATE [UNIQUE] INDEX CONCURRENTLY [IF NOT EXISTS] <name> ON …` | An index that already has this name is [compared with the statement](#an-index-that-already-exists). | The index is valid, ready, on the named table, and unique if the statement says so. |
| `DROP INDEX CONCURRENTLY IF EXISTS <name>` | Nothing. A second run finds no index and goes on. | The index is gone. |
| `REINDEX INDEX CONCURRENTLY <name>` | An invalid index from an earlier rebuild on the same table stops the run. | The index is valid, and no index of the rebuild is left. |
| `REINDEX TABLE CONCURRENTLY <name>` | An invalid index on the table, its TOAST table or one of its partitions stops the run. | None of these indexes is invalid. |

`db generate` and `db plan` refuse any other statement with this first line, a second statement in
the file, and the first line on MySQL, SQL Server, SQLite or Turso. They also refuse one of these
statements without the first line. `db check` reports the same without a database connection, and
reports each `migration.sql` that `migrations.generated.ts` does not match.

On a partitioned table, PostgreSQL supports `REINDEX … CONCURRENTLY`, but neither
`CREATE INDEX CONCURRENTLY` nor `DROP INDEX CONCURRENTLY`. Run these two on each partition. An index
that you create with `ON ONLY` on the partitioned table stays invalid until every partition has an
index attached to it, and a rebuild does not change that.

### An index that already exists

A runner can stop after PostgreSQL has built the index and before the migration is recorded. The
next run finds an index with the name from the migration and compares the two. PostgreSQL builds the
index of the migration on an empty copy of the table, in a transaction that is rolled back, and the
run compares the definitions. The table itself gets the lock of a `SELECT`, so writes continue.

| The index that is there | What the run does |
| --- | --- |
| Valid, with the same definition | Records the migration without another build. The output lists it under `alreadyBuilt`. |
| Invalid, on the same table | Stops and prints the `DROP INDEX CONCURRENTLY` command. See [Repair an interrupted build](#repair-an-interrupted-build). |
| With another definition, or on another table | Stops and prints both definitions. Rename the existing index with `ALTER INDEX … RENAME TO …`, then apply again. |

### Lock and timeouts

Connect migrations directly to PostgreSQL or through a pooler in session mode. A pooler in
transaction mode can give each statement another session, and the migration lock and the search path
belong to one session.

The statement runs on the connection that holds the migration lock, with the session options of
that connection. A build waits for open transactions that wrote to the table or hold an older
snapshot. `lock_timeout` limits each of these waits, and `statement_timeout` limits the whole build.
Set both in the connection string:

```text
postgres://owner@db.example:5432/app?options=-c%20lock_timeout%3D30s
```

A second runner asks for the migration lock at random intervals between 50 and 500 ms and holds no
snapshot in between, so the build does not wait for it. The same limits apply to this wait: the
second runner stops with `db.connection.timeout` when its own `lock_timeout` or `statement_timeout`
ends, even if the first one still builds. When `db migrate` runs through Aspire,
`ASPIRE_CLI_START_TIMEOUT` limits the whole command. The default is 300 seconds.

### Repair an interrupted build

A build that stops halfway leaves an invalid index behind: queries ignore it, and writes still
maintain it. The migration is not recorded, and the next run stops before the statement:

```text
Migration app.20260301090000_orders_status: The index app.orders_status is invalid. A build did not finish. Run `DROP INDEX CONCURRENTLY app.orders_status;`, then apply again.
```

Run the command from the message, then `netscript db migrate`. A unique index over duplicate values
fails the same way. Correct the duplicates first, then drop the invalid index.

A stopped `REINDEX TABLE CONCURRENTLY` can also leave an invalid index in `pg_toast`, the schema for
the large values of a table. Only a superuser can drop it. Without one, the owner of the table can
rewrite the table, which creates its TOAST table again. The rewrite blocks reads and writes until it
ends, so run it in a maintenance window. Any `text` column will do:

```sql
ALTER TABLE app.orders ALTER COLUMN notes TYPE text USING notes || '';
```

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| A `db` command reports that the resident AppHost is stopped. | Start `aspire start` from `aspire/`, wait for `aspire wait main --status healthy --timeout 60`, and re-run from the workspace root. |
| The `main` resource never turns healthy. | Confirm Docker or Podman is running and check `aspire logs main --tail 50`. |
| `db check --live` reports schema drift after a TypeScript edit. | Run `netscript db generate --db main`, review the generated SQL file under `database/postgres/spaces/app/migrations/`, then run `netscript db migrate --db main`. |
| `db migrate` stops with `The index … is invalid. A build did not finish.` | [Repair the interrupted build](#repair-an-interrupted-build). |
| `db migrate` stops with `The index … already exists with another definition`. | [Give the existing index another name](#an-index-that-already-exists). |
| `db generate` stops at a `migration.sql` whose folder does not have the form `YYYYMMDDHHMMSS_name`. | Move the file to the folder from the message, or out of `migrations`. |
| `db generate` stops with `The script behind this command does not record a migration`. | [Update `scripts/migrate.ts`](/upgrade/#database-migrations). |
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
