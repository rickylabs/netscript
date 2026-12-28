---
layout: layouts/base.vto
title: Add a plugin
description: Install an official plugin, register it, and confirm it is healthy.
templateEngine: [vento, md]
order: 101
oldUrl: /how-to/add-a-plugin/
---

# Add a plugin

`netscript plugin install <kind-or-package>` adds workers, sagas, triggers, streams, or auth to an existing workspace, emits workspace-owned glue, and registers the plugin with the runtime. Service-bearing plugins run as separate Aspire resources. Use [Step 4](#step-4-verify-the-plugin-is-registered) to verify registration and health before writing application code.

[Plugin architecture](/explanation/plugin-system/) explains the model.

## Prerequisites

You need:

- **A NetScript workspace** created with `netscript init`. If you don't have one, follow the
  [Quickstart](/quickstart/).
- **The `netscript` command on your path.** Install it if `netscript --help` doesn't resolve:

{{ comp.tabbedCode({ tabs: [
  { label: "Install the CLI", lang: "bash", code: "deno install --global --allow-all --name netscript jsr:@netscript/cli" + releaseSpecifier + "" },
  { label: "Confirm it resolves", lang: "bash", code: "netscript --help\nnetscript plugin --help" }
] }) }}

- **Aspire running, if you plan to run the plugin.** Installing and registering a plugin works
  offline. Start the local stack with `cd aspire && aspire start` to provision Postgres and the
  default Garnet cache. To use Redis, scaffold with `--cache-backend redis`. The auth plugin
  needs a database when using the `better-auth` backend. See [Run the stack with Aspire](/explanation/aspire/).

Commands target the current directory. Pass `--project-root <path>` to target another workspace,
and run `netscript plugin install --help` for the option list of your installed version.

## Step 1: Choose the plugin kind

Each official plugin has a kind and a conventional installed name. Keep the conventional name:
generated registries, ports and docs assume it. Every plugin service gets a
randomized port (>= 49152).

{{ comp apiTable {
  caption: "Official plugins",
  columns: ["Kind", "Conventional name", "JSR package", "Use it for", "Reference"],
  rows: [
    ["<code>worker</code>", "<code>workers</code>", "<code>@netscript/plugin-workers</code>", "Background job scheduling, task execution and the worker API, traced through Aspire from scheduler to subprocess.", "<a href=\"/reference/workers/\">workers</a>"],
    ["<code>saga</code>", "<code>sagas</code>", "<code>@netscript/plugin-sagas</code>", "Durable saga orchestration with a <code>kv</code> or <code>database</code> store.", "<a href=\"/reference/sagas/\">sagas</a>"],
    ["<code>trigger</code>", "<code>triggers</code>", "<code>@netscript/plugin-triggers</code>", "Raw webhook ingress, typed oRPC management, scheduling and file watching.", "<a href=\"/reference/triggers/\">triggers</a>"],
    ["<code>auth</code>", "<code>auth</code>", "<code>@netscript/plugin-auth</code>", "An oRPC auth service (sign-in, callback, sign-out, session, me) with one backend: kv-oauth, WorkOS or better-auth.", "<a href=\"/identity-access/auth/\">auth</a>"],
    ["<code>stream</code>", "<code>streams</code>", "<code>@netscript/plugin-streams</code>", "Durable change-data stream producers, served as their own Aspire service.", "<a href=\"/reference/streams/\">streams</a>"]
  ]
} /}}

## Step 2: Add the plugin

`netscript plugin install` takes an official alias (`workers`, `sagas`, `triggers`, `auth`,
`streams`) or a published package specifier. Add an official plugin by alias:

```bash
netscript plugin install streams
netscript plugin install workers
```

Repeat with the alias of each plugin you need. The package forms also work, for example
`netscript plugin install @netscript/plugin-workers --name workers` or an explicit `jsr:`
specifier.

### Seeded workers and stream-backed Activity

This complete walkthrough installs both samples before starting Aspire. `--service users`
persists the users service as a consumer of streams; the web app is linked by default.
Run these commands in order from an empty parent directory. This uses Aspire's non-interactive
start command, which detaches so the database commands run in the same terminal:

<!-- documented-scaffold:start -->
```sh
netscript init activity-demo --db postgres --service --service-name users --app-name dashboard --ci --yes --no-git
cd activity-demo
netscript plugin install streams --name streams --samples --service users
netscript plugin install workers --name workers --samples
aspire restore --apphost aspire/apphost.mts --non-interactive --nologo
aspire start --apphost aspire/apphost.mts --isolated --non-interactive --nologo
netscript db init --name init
netscript db generate
netscript db seed
netscript plugin doctor
```
<!-- documented-scaffold:end -->

Open the dashboard app at the URL Aspire reports.

- **Seeding.** Seeding publishes a durable handoff, and the already-running worker executes the sample health-check once. Background work shows its completion, progress, and last run without a manual worker restart or job trigger. Reseeding preserves the same request identity.
- **Activity.** Edit and save a seeded record to publish Activity. The feed uses the linked stream and shows the actor, change, record, and time. An empty feed before the first record mutation is expected.
- **Service links.** `--service` selects a plugin consumer; `--service-refs` selects services the plugin itself depends on. Reinstalling with a different `--service` moves the previously managed service link. Omitting the flag preserves it; links added directly to `appsettings.json` remain under your control.

{{ comp apiTable {
  caption: "netscript plugin install: options",
  columns: ["Option", "What it does"],
  rows: [
    ["<code>--name &lt;name&gt;</code>", "Optional workspace and config key. The default is the official plugin name, for example <code>workers</code> for <code>worker</code>."],
    ["<code>--service &lt;name&gt;</code>", "Link an enabled application service to this plugin's API; for Activity, select the record service when installing streams."],
    ["<code>--project-root &lt;path&gt;</code>", "Target a workspace other than the current directory."],
    ["<code>--port &lt;port&gt;</code>", "Override the plugin service port."],
    ["<code>--db &lt;engine&gt;</code> / <code>--no-db</code>", "Provision or target a database engine, or skip database wiring."],
    ["<code>--samples</code> / <code>--no-samples</code>", "Include or skip user-owned sample stubs."],
    ["<code>--jsr-url &lt;specifier&gt;</code> / <code>--local-path &lt;path&gt;</code>", "Use an explicit JSR package or local plugin package directory."],
    ["<code>--force</code>", "Overwrite generated files if they already exist."]
  ]
} /}}

{{ comp callout { type: "important", title: "Auth database requirements follow the backend" } }}
<code>netscript plugin install auth --name auth</code> installs <code>@netscript/plugin-auth</code>, emits a user-owned <code>auth/mod.ts</code> glue barrel and registers the auth service. The selected backend controls database contributions: <code>kv-oauth</code> (the default) stores its data in KV, contributes no Drizzle space and works in a database-free project, including with <code>--no-db</code>. <code>workos</code> also contributes no SQL tables. Only <code>better-auth</code> contributes the <code>ns_auth</code> space (<code>auth_users</code>, <code>auth_sessions</code>, <code>auth_accounts</code> and <code>auth_verifications</code>); keep database wiring enabled and run the database commands in <a href="#step-3-generate-registries-and-wire-the-database">Step 3</a> for that backend. Set <code>NETSCRIPT_AUTH_BACKEND</code> before installation so scaffolding and runtime use the same backend; <a href="/identity-access/how-to/add-authentication/">Configure authentication</a> covers provider setup.
{{ /comp }}

### KV-only installs and projection migration

Install workers, sagas or triggers with `--no-db --no-samples` to skip Drizzle space and migration
contributions. The install emits `RequiresDb: false` for both the API and the background
processor. Both processes still require KV, and their background work runs independently of the
web app.

For a new project with no SQL database, use `--db none` when scaffolding and `--no-db` when
installing each plugin. Workers, sagas and triggers require streams, so install
it first. This example also installs auth with its KV backend.

```sh
netscript init kv-only --db none --cache false --ci --yes
cd kv-only
netscript plugin install streams --no-db --no-samples
netscript plugin install workers --no-db --no-samples
netscript plugin install sagas --no-db --no-samples
netscript plugin install triggers --no-db --no-samples
netscript plugin auth backend set kv-oauth
netscript plugin install auth --no-db --no-samples
netscript generate plugins
netscript generate runtime-schemas
netscript plugin doctor
```

`--cache false` omits the scaffold's optional Garnet cache. The installed plugins provision their
declared shared KV dependency. No database initialization or SQL migration is needed for this
composition. Empty registries are valid: doctor warns that there are no
definitions and succeeds. Add your own jobs, sagas and triggers, then regenerate the registries.
The `--no-samples` flag avoids example workflows with application-specific dependencies.

Before starting Aspire, configure and export auth's provider settings and KV encryption key using
[Configure authentication](/identity-access/how-to/add-authentication/). Credentials belong in the
process environment; generated helpers refuse credential literals in appsettings. Start the stack
with `cd aspire && aspire start --isolated`, then check both the API resources and the separate
workers, sagas and triggers children. Each child's `/health` response must report `state: ready`,
`registryReady: true` and `dependencyReady: true`. A healthy API alone does not prove that its
background processor can execute work.

Canonical saga state and its query projection are separate choices. The API and the runner use
the same store resolver for `NETSCRIPT_SAGA_STORE` and `Sagas.Store.Backend`; select `kv` for both
entries in this composition. A runner started directly outside Aspire must receive the same KV
connection and registry configuration. It does not need a database client or a web session.

Saga query storage is a separate choice, set with `sagas.projection.backend`:

| Value | Query model | Notes |
| --- | --- | --- |
| `kv` | KV | `retention.archiveToDb: true` adds an explicit database archive for the configured saga group using `createPostgresSagaCommandRetention`. The default `archiveToDb: false` keeps KV-only installs free of a database. |
| `database` | Drizzle `ns_sagas` | Requires the host's composed `ns_sagas` Drizzle space. Without it the API fails before listening and the runner fails before starting delivery. |
| `none` | None | Disables the instance query projection, durable saga-stream hydration and database archival. Canonical saga state stays durable. |

In `appsettings.json`, set `Sagas.Projection.Backend` on both the saga API entry in
`NetScript.Plugins` and the saga runner entry in `NetScript.BackgroundProcessors`. Generated
helpers forward it as `NETSCRIPT_SAGA_PROJECTION`, and that environment value takes precedence
over settings.

> [!IMPORTANT]
> **Changed in 0.0.8** <!-- copy-ok: version historical breaking-change release scope per R-COPY-VERSION -->
>
> Re-run each plugin install with `--no-db --no-samples --force` and regenerate helpers to
> correct existing DB-dependent metadata. Preserve your user-owned configuration and samples
> when you apply the generated changes.

- Existing saga entries without a projection selector follow `Sagas.Store.Backend` (or
  `NETSCRIPT_SAGA_STORE`), and default to KV when neither is set.
- New saga installs default the projection to the selected store backend, which defaults to KV.
- With `--no-db`, select `kv` on both entries.
- Select `database` only when you need relational query storage. Migrate the `ns_sagas` Drizzle
  space first, then select `database` on both entries.

## Step 3: Generate registries and wire the database

1. Regenerate the plugin registries so the runtime can discover the new plugin:

   ```bash
   netscript generate plugins
   ```

2. If the plugin contributes runtime configuration schemas, generate them too:

   ```bash
   netscript generate runtime-schemas
   ```

3. For plugins that contribute Drizzle spaces (workers, sagas, triggers, and auth with the
   `better-auth` backend), apply the migrations with Aspire running. Auth's default `kv-oauth`
   backend uses KV; it contributes no Drizzle space and does not require a database. The hosted
   `workos` backend also contributes no SQL tables. Select the auth backend before installing the
   plugin:

   ```bash
   netscript plugin auth backend set kv-oauth
   netscript plugin install auth --name auth --force
   ```

   Use `better-auth` instead of `kv-oauth` when you want the auth SQL tables. Installation reads
   `NETSCRIPT_AUTH_BACKEND` from the process environment, then the project's `.env`, then
   appsettings, and defaults to `kv-oauth`. To change an installed backend's database wiring,
   select the backend and reinstall with `--force`. Reinstallation preserves existing tables;
   migrate or remove unused tables explicitly when your application no longer needs them.

   For the plugins that need SQL, initialize and generate migrations:

   ```bash
   netscript db init --name add-plugin
   ```

4. Generate and apply SQL migrations for the added plugin spaces:

   ```bash
   netscript db generate
   netscript db migrate
   ```

5. Optionally, seed the database:

   ```bash
   netscript db seed
   ```

{{ comp callout { type: "important", title: "Start Aspire before any db command" } }}
<code>netscript db</code> talks to the database that Aspire provisions: Postgres by default, or the <code>mysql</code>, <code>mssql</code>, <code>sqlite</code>, or <code>turso</code> engine you chose with <code>--db</code> at scaffold time (<code>sqlite</code> and local <code>turso</code> are file-backed and have no Aspire container resource). Run <code>cd aspire &amp;&amp; aspire start</code> first. Skip the database commands when none of your installed plugins requires SQL, including auth with <code>kv-oauth</code> or <code>workos</code>. KV-backed state does not require SQL tables.
{{ /comp }}

## Step 4: Verify the plugin is registered

1. List the registered plugins. Each plugin you added appears in the inventory:

   ```bash
   netscript plugin list
   ```

2. Run the health check. It reports wiring problems such as a missing registration, a port
   collision or absent database tables; a clean run means the plugin is registered and wired:

   ```bash
   netscript plugin doctor
   ```

3. Optionally, inspect one plugin in detail:

   ```bash
   # Detailed info for a single installed plugin
   netscript plugin info @netscript/plugin-auth
   ```

4. Start the stack and exercise the plugin's service:

   ```bash
   # Bring the whole stack up and exercise the plugin's service
   cd aspire && aspire start
   # Aspire dashboard: the URL Aspire prints
   # auth-api:         http://localhost:<auth-port> (replace with your assigned auth port)
   ```

Service-bearing plugins appear as resources in the dashboard at the URL Aspire prints. A green resource on the plugin's assigned port confirms the plugin is live end to end; the dashboard and scaffold logs show the port.

## Manage plugins later

Inspect, update and remove an installed plugin without scaffolding again:

{{ comp apiTable {
  caption: "Plugin lifecycle commands",
  columns: ["Command", "Purpose"],
  rows: [
    ["<code>netscript plugin list</code>", "List installed plugins in the current workspace."],
    ["<code>netscript plugin info &lt;name&gt;</code>", "Show detailed metadata for one installed plugin."],
    ["<code>netscript plugin doctor</code>", "Health-check installed plugins and report wiring problems."],
    ["<code>netscript plugin update &lt;name&gt;</code>", "Re-pin and regenerate an installed plugin, for example <code>netscript plugin update workers</code>. Use the installed plugin name shown by <code>netscript plugin list</code>."],
    ["<code>netscript plugin remove &lt;name&gt;</code>", "Remove an installed plugin from the workspace."]
  ]
} /}}

Run `netscript plugin --help` for the complete command set of your installed version.

## Next steps

Continue with [Add a service](/services-sdk/how-to/add-a-service/) to call the plugin. Browse the [package reference](/reference/) for each plugin's exported API.
