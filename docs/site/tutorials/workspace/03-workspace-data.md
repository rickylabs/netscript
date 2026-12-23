---
layout: layouts/base.vto
title: Workspace data
templateEngine: [vento, md]
prev: { label: "2 · Auth", href: "/tutorials/workspace/02-auth/" }
next: { label: "4 · Provision job", href: "/tutorials/workspace/04-provision-job/" }
---

# Workspace data

In this chapter you give the workspace a **second, isolated database** with its own Drizzle spaces,
migration ledger, and composed handle, separate from the primary `main` Postgres target. One
`netscript db add` scaffolds the datasource and joins it to the Aspire graph; after one
generate-and-migrate pass you query the workspace tables directly through Drizzle with zero client
codegen.

{{ comp.learningPath({ steps: [
  { label: "1 · Scaffold", href: "/tutorials/workspace/01-scaffold/" },
  { label: "2 · Auth", href: "/tutorials/workspace/02-auth/" },
  { label: "3 · Workspace data", href: "/tutorials/workspace/03-workspace-data/" },
  { label: "4 · Provision job", href: "/tutorials/workspace/04-provision-job/" },
  { label: "5 · Route authz", href: "/tutorials/workspace/05-route-authz/" },
  { label: "6 · Deploy", href: "/tutorials/workspace/06-deploy/" }
] }) }}

## What you will build

A second Postgres datasource named `workspace`, scaffolded by `netscript db add`, with `workspaces`
and `members` Drizzle tables, its own migration ledger, and its own composed handle. At the end you
query workspace records through `@netscript/database-drizzle-postgres` independently of the primary
`main` target and the KV-backed auth sessions.

## Before you begin

You need the auth layer from [chapter 2](/tutorials/workspace/02-auth/) and **`aspire start`
running**. The second database runs as its own container in the Aspire graph, so Docker must be up
too:

```sh
# In my-workspace/, with `aspire start` up in another terminal
docker info                # Docker engine is running
```

{{ comp callout { type: "important", title: "A second database is a deliberate choice" } }}
Use a second datasource when you need an <strong>isolated</strong> data domain: its own migration
lifecycle, scaled and backed up independently, so a bad migration in one can't take the other down.
If you only need a new <em>table</em>, add a model to the primary schema instead. This track adds a
datasource on purpose, to keep workspace records separate from auth.
{{ /comp }}

## Step 1 — Scaffold the second database

From the workspace root, run `netscript db add <engine>`. The `--name` flag sets the **config key**
the datasource is registered under. Use `workspace` so it doesn't collide with the primary
`postgres`:

```sh
# Add a second Postgres for workspace records. Registered under
# NetScript.Databases.workspace, scaffolded into database/workspace/.
netscript db add postgres --name workspace
```

`db add` does four things in one pass:

- scaffolds a workspace at `database/workspace/` with its own `spaces/app/schema.ts`,
  `spaces/app/dto.ts`, `drizzle.config.ts`, `migrations/`, and `scripts/`;
- registers the datasource in `appsettings.json` under `NetScript.Databases.workspace`;
- adds it to `database/registry.ts` and the workspace;
- regenerates the Aspire config so the new container joins the resource graph.

It does **not** run a migration: `spaces/app/schema.ts` ships a starter space and you generate and
apply the migration yourself in Step 4.

{{ comp callout { type: "note", title: "The engine is swappable" } }}
<code>db add</code> also accepts <code>mysql</code>, <code>mssql</code>, <code>sqlite</code>, and
<code>turso</code>. Postgres, MySQL and SQL Server each provision an Aspire container; SQLite and
local Turso are file-backed and add no container resource. Keep <code>postgres</code> to follow
this tutorial as written.
{{ /comp }}

## Step 2 — Restart Aspire so the container joins the graph

`db add` regenerated the Aspire config, so restart the AppHost to provision the new container:

```sh
cd aspire
aspire start
```

Open the dashboard at the URL Aspire prints and confirm the new
`workspace` resource goes green next to `main` and `redis`.

{{ comp callout { type: "warning", title: "Don't skip the restart" } }}
Until you restart, the AppHost doesn't know about the datasource: the resource never appears and the
migration in Step 4 has nothing to reach.
{{ /comp }}

## Step 3 — Define the workspace Drizzle tables

Edit the second datasource's Drizzle space. A `workspaces` row is a team; a `members` row links a
signed-in user, by their auth `subject`, to a workspace:

```ts
// database/workspace/spaces/app/schema.ts
import { pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { defineDbSpace } from '@netscript/database-drizzle';

export const workspaces = pgTable('workspaces', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const members = pgTable(
  'members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // The auth Principal.subject from chapter 2 — the stable user identifier.
    subject: text('subject').notNull(),
    role: text('role').notNull().default('member'),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('members_workspace_subject_uidx').on(table.workspaceId, table.subject)],
);

export const workspaceSpace = defineDbSpace('app', {
  schema: { workspaces, members },
});
```

The `subject` column links back to auth: it stores the `Principal.subject` the auth backend resolves
for a signed-in user. A member is "this auth identity, in this workspace".

## Step 4 — Generate and apply migrations for the second datasource

Every `netscript db` operation takes a `--db <target>` flag, where the target is a config key, a
database name or `all`. Point each command at the `workspace` datasource, from the workspace root,
with `aspire start` up:

{{ comp.tabbedCode({ tabs: [
  {
    label: "1 · generate",
    lang: "sh",
    code: "# Generate the Drizzle Kit v1 SQL migration for the SECOND datasource only.\nnetscript db generate --db workspace"
  },
  {
    label: "2 · migrate",
    lang: "sh",
    code: "# Apply pending migrations under PostgreSQL's advisory lock.\nnetscript db migrate --db workspace"
  },
  {
    label: "3 · status",
    lang: "sh",
    code: "# Confirm the workspace datasource is migrated and in sync.\nnetscript db status --db workspace\nnetscript db check --db workspace --live"
  }
] }) }}

Each datasource keeps its **own** Drizzle spaces and migration ledger. Migrating `--db workspace`
never touches the primary `main` Postgres or the KV-backed auth sessions. Each database migration
targets its selected datasource.

{{ comp callout { type: "note", title: "Omitting --db targets the primary" } }}
A <code>db</code> command without <code>--db</code> runs against the <strong>primary</strong>
target (<code>main</code>). Pass <code>--db workspace</code> for the second one, or
<code>--db all</code> to run against every registered datasource.
{{ /comp }}

## Step 5 — Query the workspace handle

Drizzle spaces require zero client codegen: connect the `workspace` target directly using
`defineAppDatabase` and `fromAspire('workspace')` (or import the composed handle from
`database/registry.ts`):

```ts
// services/workspace/src/db.ts
import {
  defineAppDatabase,
  fromAspire,
  postgres,
} from '@netscript/database-drizzle-postgres';
import {
  workspaceSpace,
  workspaces,
} from '../../database/workspace/spaces/app/schema.ts';

const workspaceDef = defineAppDatabase({
  target: postgres({ connection: fromAspire('workspace') }),
  space: workspaceSpace,
});

export const workspaceDb = await workspaceDef.connect();

// Fully typed off the workspace Drizzle space — separate from the primary `main` target.
const teams = await workspaceDb.spaces.app.execute((db) =>
  db.select().from(workspaces).limit(20)
);
console.log(teams.length);
```

{{ comp callout { type: "warning", title: "Bind the right target" } }}
The primary target resolves via <code>fromAspire('main')</code> and the workspace target via
<code>fromAspire('workspace')</code>. Crossing the targets queries the wrong database. After
editing <code>database/workspace/spaces/app/schema.ts</code>, run
<code>netscript db generate --db workspace</code> and
<code>netscript db migrate --db workspace</code> to keep SQL tables in step with your TypeScript
types.
{{ /comp }}

## Extend — app-level org scoping

The model above is **single-tenant**: every `Member` belongs to a `Workspace`, but nothing models an
organization that owns many workspaces. NetScript doesn't ship orgs, tenants or RBAC roles. For
multi-tenant scoping, you add it in your own schema and your own queries.

{{ comp callout { type: "note", title: "Multi-Tenancy and Org Scoping Design Boundary" } }}
NetScript's identity system resolves a <code>Principal</code> with a <code>subject</code> and claims, but the core runtime does not enforce organization boundaries or multi-tenant database scoping. This keeps authentication decoupled from application-level data isolation. Implement multi-tenant scoping, such as filtering by <code>orgId</code> or managing role hierarchies, in your application logic. First-class, typed organization and multi-tenancy primitives are planned under roadmap item R3.
<!-- caveat: arch-debt:seamless-auth-roadmap -->
{{ /comp }}

## Verify your progress

Confirm the second datasource is migrated and verified:

```sh
netscript db status --db workspace
netscript db check --db workspace --live
```

`db status --db workspace` reports the datasource migrated and in sync, and `db check --live`
confirms the live schema matches `spaces/app/schema.ts`.

- [ ] `netscript db add postgres --name workspace` scaffolded `database/workspace/`.
- [ ] The `workspace` resource is green in the Aspire dashboard.
- [ ] `database/workspace/spaces/app/schema.ts` defines `workspaces` and `members`.
- [ ] `netscript db status --db workspace` reports migrated and in sync.
- [ ] `netscript db check --db workspace --live` passes with zero drift.

## What you built

A second, isolated Postgres datasource with `workspaces` and `members` Drizzle tables, its own
migration ledger, and its own composed handle, separate from auth and the primary `main` database.
Org scoping stays app-level. Next, you add members to a team with a background job that runs off
the request path.
