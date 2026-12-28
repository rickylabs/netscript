---
layout: layouts/base.vto
title: CLI cheat sheet
description: The netscript commands you use most, grouped by task, with the files each one changes.
templateEngine: [vento, md]
---

# CLI cheat sheet

The `netscript` CLI scaffolds workspaces, configures services and plugins, generates registries, and deploys artifacts. This cheat sheet groups everyday commands by task; the [command reference](/reference/cli/commands/) covers every flag, subcommand, and extended verb. The [`@netscript/cli` package page]({{ "ref:cli" |> xref }}) documents the embeddable TypeScript API.

Run the `netscript <cmd>` form from the published JSR package. The vendored `packages/cli/...` path in a local-source checkout is for contributors only.

{{ comp callout { type: "important", title: "Database commands need Aspire running first" } }}
The <code>netscript db ...</code> commands provision and reach your database <strong>through Aspire</strong>.
Run <code>cd aspire &amp;&amp; aspire start</code> <strong>before</strong> any <code>db</code> command: it starts Postgres and Garnet in Docker
and opens the dashboard at the URL Aspire prints. <code>sqlite</code> is the exception, because it is file-backed and
has no container. With Aspire down, a <code>db</code> command can't find the database; the
“aspire start failed: project file does not exist” error almost always means this. See the
<a href="/data-persistence/how-to/database-migration/">database &amp; migration how-to</a>.
{{ /comp }}

## Install

The CLI is published to JSR as `@netscript/cli`. Install it globally to get a `netscript` command
on your `PATH`, or run it without installing.

{{ comp.tabbedCode({ tabs: [
  {
    label: "Global install",
    lang: "bash",
    code: "# Installs a `netscript` command on your PATH\ndeno install --global --allow-all --name netscript jsr:@netscript/cli" + releaseSpecifier + "\n\nnetscript --help"
  },
  {
    label: "Ad-hoc (no install)",
    lang: "bash",
    code: "# Run the same CLI without installing anything\ndeno x jsr:@netscript/cli" + releaseSpecifier + " --help"
  },
  {
    label: "Upgrade",
    lang: "bash",
    code: "# Re-run the install with --force to pull the latest published version\ndeno install --global --allow-all --force --name netscript jsr:@netscript/cli" + releaseSpecifier + ""
  }
] }) }}

`netscript --version` prints the installed CLI version. `netscript --help` and
`netscript <group> --help`, for example `netscript db --help`, show the exact flags your installed
version ships.

## The everyday flow

Most sessions follow the same order. Aspire (step 2) must be up before any `db` command (step 3).

1. **Scaffold.** `netscript init` lays down the whole workspace: contracts, an example service,
   plugins, and the Aspire layer.
2. **Orchestrate.** `cd aspire && aspire start` brings up your database and Garnet and opens the
   dashboard at the URL Aspire prints.
3. **Prepare the database.** Run `netscript db init`, `generate`, `migrate`, or `seed`.
4. **Extend.** Run `netscript plugin install`, then `netscript generate plugins` to wire the
   registry.

## Mutation and regeneration map

The map records the declaration each mutating command owns, the artifacts it regenerates, and the runtime consumers. Generated artifacts can be rebuilt from the source of truth unless the row identifies workspace-owned source. The Preview column identifies which mutating commands accept `--dry-run`.

| Command | Source of truth mutated | Generated artifacts | Runtime consumers | Preview |
| --- | --- | --- | --- | --- |
| `netscript init` | New workspace choices and root configuration | Entire workspace, app/service/plugin/database skeletons, Aspire graph | Deno tasks, Fresh app, services, plugin runtimes, Aspire | `--dry-run` |
| `netscript tokens init` | App-owned DTCG sources, semantic override and `tokens.config.json` | None until build | Token builder | No; existing files require `--force` |
| `netscript tokens build` | None | Five core web assets plus `guest-tokens.css` and 76-key `mcp-ui-styles.json` under `assets/`, and 24 optional stylesheets under `static/presets/` (omitted under `--api-only` / `--headless`) | Fresh root, CSS, A2UI/MCP Apps hosts, and design routes | No; validates before writes |
| `netscript tokens clean` | None | Removes the generated token assets and preview stylesheets, keeping `theme-preset.json` | Rebuild before running the app | No |
| `netscript config set` | Generated `aspire/appsettings.json` value | None beyond the configuration write | AppHost generator and resources reading the setting | No |
| `netscript contract add` / `netscript contract add-route` | Workspace-owned versioned contract source | Version aggregate exports | Service handlers, SDK clients, OpenAPI/RPC routers | No |
| `netscript contract version add` / `netscript contract remove` | Versioned contract source | Version and root aggregate exports | Service and SDK imports | No |
| `netscript service add` / `netscript service set` / `netscript service remove` | Service workspace plus `aspire/appsettings.json` | Contract aggregates, optional `apps/<app>/lib/<service>.ts` via `--with-client`, and Aspire helper files | AppHost resource graph, typed callers | No |
| `netscript service ref add` / `netscript service ref remove` | Caller `ServiceReferences` in `aspire/appsettings.json` | Aspire helper files | AppHost environment/reference injection | No |
| `netscript db add` / `netscript db remove` | Database target configuration and workspace membership | `database/registry.ts`, Aspire configuration, and AppHost helpers | Drizzle spaces, services, Aspire resources | No |
| `netscript db init` / `netscript db migrate` / `netscript db deploy` | Drizzle spaces and migration history | Applied migration ledger under per-engine lock | Drizzle dialect adapters and application services | `db plan` previews without mutating |
| `netscript db generate` / `netscript db dto-emit` | Drizzle spaces (`spaces/app/schema.ts`) and plugin space contributions | SQL migration files, Drizzle Kit snapshots, and `@database/dto` files | Services, plugins, contracts | No |
| `netscript plugin install` / `netscript plugin update` / `netscript plugin remove` | Plugin dependency and host registration | Workspace glue, plugin registries, Aspire helpers | AppHost and plugin service/runtime discovery | `install --dry-run`; others no |
| `netscript generate plugins` | Installed plugin manifests and project source | `.netscript/generated` plugin registries | Plugin host and generated imports | `--dry-run` |
| `netscript generate runtime-schemas` | Runtime topic declarations | Runtime-config JSON Schema files | Editors, validators, runtime override tooling | `--dry-run` |
| `netscript generate aspire` | None; reads authored root `appsettings.json` and project config | AppHost helper files and `.netscript/aspire-cli.ts` | Aspire AppHost and telemetry tasks | `--check --format json` (read-only parity) |
| `netscript ui:init` / `netscript ui:add` | Registry selection | Workspace-owned components, pages, islands, styles, tokens, and optional A2UI / MCP Apps routes (`--routes`) | Fresh app and its Vite build | `--dry-run` on pages/islands/`--routes` |
| `netscript ui:catalog` | None; reads `@netscript/fresh-ui/contracts`, `fresh-ui.lock.json`, and optional `--app-contracts` | Deterministic A2UI v1.0 `catalog.json` and typed TypeScript macro builder stubs | AI agents, macros, and Fresh A2UI surfaces | `--check` |
| `netscript ui:remove page <path>` | Unchanged ui:add page (formatting accepted) and its generated router registration | Removed page/loader/island; refreshed route manifest and routes | Fresh app and route consumers | `--dry-run` |
| `netscript ui:migrate charts` | Copied charts | Imports from `@netscript/charts`, JSX and a list of data choices | Fresh app and workspace manifest | `--dry-run` |
| `netscript ui:migrate variants` | App-owned 0.0.8 UI component and style copies | Formatted component and CSS edits using data attributes | Fresh app | `--dry-run` | <!-- copy-ok: version historical migration release scope per R-COPY-VERSION -->
| `netscript ui:migrate preact11` | App-owned Preact 10 components, islands, routes, and pins | Preact 11 type imports, explicit `useRef` initializers, listitem link wrappers, and updated pins | Fresh app and workspace manifest | `--dry-run` |
| `netscript ui:migrate fresh3` | Fresh 2 app config, Vite config, routes, and islands | Fresh 3 / Nitro `.output/` config, `createNetScriptVitePlugin`, runtime imports, and `handlers` exports | Fresh app and workspace manifest | `--dry-run` |
| `netscript ui:theme` | Settings of colors, grays, fonts, start mode, corners, density, shadows, lines, icons, charts and [component forms](/web-layer/how-to/theme-your-app/#choose-component-forms) (`--primary`, `--primary-dark`, `--gray`, `--tint`, `--ground`, `--sidebar`, `--topbar`, `--scheme`, `--errors`, `--body`, `--heading`, `--label-font`, `--number-font`, `--corners`, `--card-corners`, `--button-corners`, `--field-corners`, `--density`, `--shadows`, `--borders`, `--lines`, `--icons`, `--chart`, `--buttons`, `--fields`, `--checks`, `--switches`, `--choices`, `--tabs`, `--badges`, `--menus`, `--dialogs`, `--messages`, `--paging`, `--meters`, `--steps`, `--dates`, `--avatars`, `--empty`, `--focus`, `--radius`, `--font`) | Color, shape and font rules in `assets/tokens.css`, selected forms in `assets/styles.css`, catalog stylesheet URLs, forms, density and the start mode in `assets/theme-preset.json`, icons and charts in `lib/theme/settings.ts`, and settings in `components.json` | Fresh app and its CSS cascade | `--dry-run` |
| `netscript ui:update` / `netscript ui:remove` | Installed registry inventory and unmodified copied files (or only the managed token block under `--tokens-only`) | Updated or removed copy-source UI files | Fresh app and its Vite build | `--tokens-only --dry-run`; others no |
| `netscript deploy build` / target `plan` | Deployment manifest plus project entrypoints | Target deployment artifacts or an emitted plan | Target runtime or service manager | `plan` is non-deploying |
| `netscript deploy up` / `deploy install` / lifecycle verbs | Deployment target or service-manager state | Provider/service-manager state; target-dependent local artifacts | Deployed services | Target-dependent; check `--help` |

Read commands (`list`, `get`, `inspect`, `status`, `logs`, `doctor`) are omitted because they don't
change project or provider state. Commands that call an external database or cloud provider say so
in the last column, because a filesystem-only `--dry-run` can't model those effects safely.

## Scaffold a workspace

{{ comp.apiTable({
  caption: "netscript init",
  rows: [
    { name: "Create a workspace", type: "netscript init my-app", desc: "Scaffold everything: contracts, plugin registry, Fresh app, a Garnet cache, and the Aspire layer. On a terminal it prompts for whatever you omit (name, database, service, cache)." },
    { name: "Preview first", type: "netscript init my-app --dry-run", desc: "Print every file and directory the scaffold would create, and write nothing." },
    { name: "Fully specified, no prompts", type: "netscript init my-app --db postgres --service --service-name users --yes", desc: "Postgres database support, an example oRPC <code>users</code> service on its assigned port, defaults for the rest. <code>--yes</code> accepts defaults, <code>--ci</code> is non-interactive; both engage automatically when stdin is not a terminal." },
    { name: "Pick a database engine", type: "netscript init my-app --db postgres", desc: "<code>postgres</code> (recommended), <code>mysql</code>, <code>mssql</code>, <code>sqlite</code>, <code>turso</code>, or <code>none</code>: the default is no database unless you pass <code>--db</code>." },
    { name: "Skip Aspire", type: "netscript init my-app --no-aspire", desc: "Scaffold without Aspire. From the new workspace, start the Fresh app with <code>deno task --cwd apps/my-app-web dev</code>." },
    { name: "Tune the rest", type: "netscript init my-app --cache-backend redis --model-name Product --path ./apps --editor zed", desc: "Cache backend (<code>garnet</code> by default, <code>redis</code>, or app-level <code>deno-kv</code>; <code>--cache=false</code> for none), the Drizzle model name for the scaffolded CRUD surface, the target directory, and editor settings." }
  ]
}) }}

The [command reference](/reference/cli/commands/) spells out every `init` flag, including `--app-name`, `--no-git`, `--force`, `--json`, `--from <starter>`, and `--preset <code-or-url>`.

## Aspire orchestration CLI

Run these Aspire CLI (17.0.2) commands from inside the `aspire/` folder:

{{ comp.apiTable({
  caption: "Aspire orchestration commands",
  rows: [
    { name: "Restore SDK", type: "aspire restore", desc: "Download and restore the AppHost SDK modules (run once per workspace and after SDK bumps)." },
    { name: "Start resource graph", type: "aspire start", desc: "Boot the database, cache, services, and dashboard. Flags: <code>--isolated</code> (random ports/secrets), <code>--format Json</code> (structured output)." },
    { name: "List running AppHosts", type: "aspire ps --format Json", desc: "List running AppHost instances, their dashboard URLs (which may carry an auth token), and their log paths as machine-readable JSON." },
    { name: "Describe resources", type: "aspire describe", desc: "Show detailed status, health, and endpoints for all registered AppHost resources. The alias is <code>aspire resources</code>." },
    { name: "Stop AppHost", type: "aspire stop [--force]", desc: "Gracefully shut down the AppHost; pass <code>--force</code> to stop the AppHost and clean up persistent resources." },
    { name: "Search Aspire docs", type: "aspire docs api search <query> --language typescript", desc: "Query the Aspire documentation CLI for TypeScript and AppHost API references." }
  ]
}) }}

### Select a pinned Aspire executable

Set `NETSCRIPT_ASPIRE_CLI` to the executable name or path of your pinned Aspire toolchain. When it
is unset or empty, NetScript uses `aspire`. The generated `aspire:otel` and `aspire:export` tasks use
it for the primary command and for the `aspire ps` dashboard fallback. NetScript's database
operation executor and `netscript agent init` use the same variable.

The value is one executable, not a shell command with arguments. To go through a version manager,
create an executable wrapper:

{{ comp.codeBlock({ lang: "sh", filename: "tools/aspire-pinned", code: "#!/bin/sh\nexec mise exec -- aspire \"$@\"" }) }}

Make it executable with `chmod +x tools/aspire-pinned`, then run from the workspace root:

```sh
export NETSCRIPT_ASPIRE_CLI="$PWD/tools/aspire-pinned"
deno task aspire:otel -- traces users
```

An absolute path also works in non-interactive shells that don't activate the version manager.
Direct `aspire` commands and the `aspire:start` tasks still use your shell's `PATH`.

`netscript generate aspire` refreshes the generated helper; don't hand-edit
`.netscript/aspire-cli.ts`. The command also regenerates the AppHost helpers from the root
`appsettings.json`. It doesn't rewrite the root `deno.json`, and it refuses a workspace scaffolded
with `--no-aspire`. Plugin install, update, and remove, and service add and remove, regenerate this
helper too.

Existing workspace tasks with `--allow-run=aspire --allow-read` keep using `aspire` after
regeneration, even in non-interactive runs: the helper reads the override only when env permission
is already granted, and otherwise defaults to `aspire` without prompting. Update an existing
workspace's two telemetry task grants only when you adopt the override:

```json
{
  "aspire:otel": "deno run --allow-run --allow-env=NETSCRIPT_ASPIRE_CLI --allow-read .netscript/aspire-cli.ts otel",
  "aspire:export": "deno run --allow-run --allow-env=NETSCRIPT_ASPIRE_CLI --allow-read .netscript/aspire-cli.ts export"
}
```

These two tasks may run any executable, so that they can run the override. Their environment
access is limited to `NETSCRIPT_ASPIRE_CLI`.

## Run & iterate

These are workspace `deno task` commands, not `netscript` subcommands. They make up the daily loop
once the scaffold exists.

{{ comp.apiTable({
  caption: "Run and gate the workspace",
  rows: [
    { name: "Orchestrate everything", type: "cd aspire && aspire start", desc: "Bring up the database, Garnet, services, and plugin processors, with the dashboard at the URL Aspire prints." },
    { name: "Run the Fresh app", type: "deno task --cwd apps/my-app-web dev", desc: "Start the Fresh frontend directly (or let <code>aspire start</code> orchestrate it)." },
    { name: "Run a service alone", type: "deno task --cwd services/users dev", desc: "Start the example <code>users</code> oRPC service on its assigned port." },
    { name: "Check workspace", type: "deno task check", desc: "Type-check the whole workspace." },
    { name: "Lint workspace", type: "deno task lint", desc: "Lint the whole workspace." },
    { name: "Format workspace", type: "deno task fmt", desc: "Format the whole workspace." },
    { name: "Test workspace", type: "deno task test", desc: "Run the whole-workspace test suite." }
  ]
}) }}

## Services & contracts

A NetScript workspace is contract-first: you define an oRPC contract, then a service
implements it.

{{ comp.apiTable({
  caption: "Services and contracts",
  rows: [
    { name: "Add a service", type: "netscript service add --name orders --port 3002 --with-client", desc: "Add a service workspace member, its v1 contract, the Aspire registration, and apps/<app>/lib/orders.ts with a typed client and query factories." },
    { name: "Add a contract", type: "netscript contract add catalog-items", desc: "Create <code>contracts/versions/v1/catalog-items.contract.ts</code> from the oRPC contract template and regenerate the v1 aggregate exports." },
    { name: "Add a route", type: "netscript contract add-route <contract> <procedure> --method <method> --path <route>", desc: "Append a typed procedure to a contract." },
    { name: "Add a handler", type: "netscript service add-handler <service> <procedure>", desc: "Bind the procedure with a compiling service handler stub." },
    { name: "List services", type: "netscript service list", desc: "List services." },
    { name: "List contracts", type: "netscript contract list", desc: "List contract modules per version and whether each has a <code>services/&lt;name&gt;/</code> directory. This filesystem check does not prove a handler is registered." },
    { name: "Inspect a contract", type: "netscript contract inspect <name>", desc: "Inspect a contract's procedures and schemas." },
    { name: "Regenerate Aspire helpers", type: "netscript service generate", desc: "Regenerate the Aspire helper files from your service configuration." }
  ]
}) }}

The [command reference](/reference/cli/commands/) covers the full `service` and `contract` groups, including `service set`, `remove`, `ref add`, `contract remove`, `version add`, and every flag.

## Plugins

Plugins add capabilities such as background workers, durable sagas, webhook triggers, durable
streams, and authentication. A public install adds the plugin package as a dependency, emits
workspace-owned glue that imports it, and registers its contributions. The plugin's internals stay
in the installed dependency.

{{ comp.apiTable({
  caption: "Plugin lifecycle",
  rows: [
    { name: "Install an official plugin", type: "netscript plugin install workers", desc: "Install streams first with <code>netscript plugin install streams</code>. Bare aliases (<code>workers</code>, <code>auth</code>, …), scoped specs (<code>@netscript/plugin-workers</code>), and <code>jsr:</code> specs all work. After auth, pick the runtime backend with <code>NETSCRIPT_AUTH_BACKEND</code>: see <a href=\"/identity-access/how-to/add-authentication/\">add authentication</a>." },
    { name: "Wire the registry", type: "netscript generate plugins", desc: "Regenerate the plugin registries from project source. Run this after every <code>plugin install</code>." },
    { name: "List plugins", type: "netscript plugin list", desc: "List registered plugins." },
    { name: "Check plugin wiring", type: "netscript plugin doctor", desc: "Run the wiring sanity check." },
    { name: "Inspect a plugin", type: "netscript plugin info workers", desc: "Show a single plugin's details." },
    { name: "Author your own", type: "netscript plugin new billing", desc: "Scaffold a new two-tier plugin: a JSR-publishable core package plus a thin connector. See <a href=\"/orchestration-runtime/how-to/author-a-plugin/\">author a plugin</a>." },
    { name: "Search the marketplace", type: "netscript marketplace search <query>", desc: "Search the plugin marketplace." },
    { name: "Update a plugin", type: "netscript plugin update <name>", desc: "Re-pin and regenerate an installed plugin." },
    { name: "Remove a plugin", type: "netscript plugin remove <name>", desc: "Remove a plugin and update workspace registration." },
    { name: "Add an app-owned starter", type: "netscript plugin resource add <plugin> <resource> --app <target>", desc: "Copy a plugin-declared frontend starter into a chosen Fresh app with a provenance header. Re-runs and <code>plugin update</code> report local edits as drift without overwriting." },
    { name: "Configure the AI plugin", type: "netscript plugin ai <verb> [...args]", desc: "Configure AI tools, agents, models, providers, and MCP servers. A pass-through: every argument after the verb is forwarded verbatim to the installed <code>@netscript/plugin-ai</code> CLI, so its verbs are documented by that plugin, not here. Only <code>--project-root</code> is consumed by NetScript." }
  ]
}) }}

The [command reference](/reference/cli/commands/) covers the extended `plugin sync`, `plugin resource add`, `enable` / `disable` / `setup`, `item-add`, and `plugin auth` backend/provider/session verbs.

### App-owned browser authentication

Auth installation defaults to the generated BFF topology. If an app already owns its backend,
session routes, and authentication bridge, set this in `appsettings.json` before you install auth or
regenerate helpers:

```json
{
  "NetScript": {
    "Apps": {
      "web": { "Auth": { "BrowserTopology": "authored" } }
    }
  }
}
```

`BrowserTopology` accepts `scaffold`, the default when omitted, or `authored`. With `authored`,
plugin installation and lifecycle reconciliation skip that app's `/auth` action route and
service-session example routes, and neither create nor replace its browser helpers. A plain
`netscript generate aspire` run also preserves the authored files, including when they are absent.
`netscript plugin doctor` reports the app as using an authored browser topology. That report states
ownership; it doesn't verify your authentication implementation.

Only browser apps (`Type: "app"`, including an omitted `Type`) select browser topology. Task, Tauri,
and desktop entries do not cause shared helpers to be created alongside an authored browser app.
Workspaces with no browser apps retain the legacy helper generation behavior.

In a multi-app workspace, browser apps using `scaffold` still receive the shared `auth/bff.ts` and
`auth/service.ts` helpers. A scaffold-owned service policy still receives its bearer verifier and
`auth/service.ts`; an authored service policy remains authoritative independently of the app
setting. Switching to `authored` preserves existing generated files; remove unwanted files only
after your own topology replaces their callers. See the
[0.0.8 cookie migration](/identity-access/how-to/add-authentication/#008-cookie-migration). <!-- copy-ok: version historical migration release scope per R-COPY-VERSION -->

### Frontend and DevTools contribution diagnostics

`netscript plugin doctor` inspects installed app frontend and DevTools plugin contributions in
read-only mode. Each diagnostic row is keyed by installation `mountId` and covers handshake window
compatibility, host zone declarations, package export maps, path containment, and orphan or stale
files under `.netscript/generated/`.

When a contribution cannot mount normally, doctor prints its state from the contribution taxonomy:

- `unknown zone`: target zone is not declared by the host descriptor.
- `known-but-unmounted`: zone id belongs to the family's canonical zone vocabulary but is not mounted in this host's `zones` list (informational; not quarantined).
- `capacity-rejected`: zone capacity or per-plugin limit was exceeded after deterministic ordering.
- `window-mismatch quarantine`: contribution contract major is outside the host's supported window; quarantined rather than silently dropped.
- `load-failure quarantine`: plugin contribution failed handshake probing, module load, or type validation.
- `zone-contract-mismatch quarantine`: contribution targets a known zone at an unsupported zone contract version.

Doctor never repairs or rewrites `.netscript/generated/` outputs. Run `netscript generate plugins`
to regenerate stale or orphaned artifacts, or update the plugin package for compatibility errors.

## Database

The database workflow uses Drizzle ORM v1 and Drizzle Kit v1 across five engines (`postgres`,
`mysql`, `mssql`, `sqlite`, `turso`) with zero application client codegen. Containerized targets
(`postgres`, `mysql`, `mssql`) reach the `main` database through Aspire; file-backed `sqlite` and
local `turso` targets need no container. Migrations include compiled plugin spaces (`ns_workers`,
`ns_sagas`, `ns_triggers`, and `ns_auth` when the auth backend is `better-auth`). The
[database & migration how-to]({{ "howto:database-migration" |> xref }}) walks through the workflow.

{{ comp.apiTable({
  caption: "Database workflow (Aspire must be running for containerized engines)",
  rows: [
    { name: "Initialize the ledger", type: "netscript db init --name init", desc: "Initialize the Drizzle migration ledger for <code>main</code>." },
    { name: "Plan migrations", type: "netscript db plan", desc: "Preview pending migration SQL and locks without mutating. <code>withoutTransaction</code> lists the PostgreSQL migrations that <a href=\"/data-persistence/how-to/database-migration/#build-an-index-concurrently-on-postgresql\">build an index concurrently</a>." },
    { name: "Generate migrations", type: "netscript db generate", desc: "Run Drizzle Kit v1 to generate versioned SQL migrations from TypeScript spaces, including plugin spaces such as <code>ns_auth</code>. Records every <code>migrations/&lt;YYYYMMDDHHMMSS_name&gt;/migration.sql</code> that <code>migrations.generated.ts</code> does not match, and warns when the text of a recorded migration changed." },
    { name: "Emit DTOs", type: "netscript db dto-emit", desc: "Regenerate browser-safe <code>@database/dto</code> files." },
    { name: "Migrate", type: "netscript db migrate", desc: "Apply pending migrations under a per-engine distributed lock (PostgreSQL advisory lock, MySQL <code>GET_LOCK</code>, SQL Server <code>sp_getapplock</code>)." },
    { name: "Deploy migrations", type: "netscript db deploy", desc: "Apply pending migrations without creating one." },
    { name: "Seed", type: "netscript db seed", desc: "Run idempotent workspace seeds." },
    { name: "Check migrations", type: "netscript db check [--live]", desc: "Check space/migration checksums and live schema drift. Without <code>--live</code>, the command also reports <code>CONCURRENTLY</code> statements that cannot run and every <code>migration.sql</code> that <code>migrations.generated.ts</code> does not match." },
    { name: "Diagnose database wiring", type: "netscript db doctor", desc: "Diagnose target wiring and driver rules." },
    { name: "Inspect migration status", type: "netscript db status", desc: "Inspect applied migrations." },
    { name: "Open database studio", type: "netscript db studio", desc: "Open PgWeb for PostgreSQL targets (<code>drizzle-studio</code> is refused fail-closed)." },
    { name: "Sync a replica", type: "netscript db sync", desc: "Manage Turso embedded replica sync." },
    { name: "Push schema changes", type: "netscript db push", desc: "Push local development diffs." },
    { name: "Pull schemas", type: "netscript db pull", desc: "Pull schemas from the target." },
    { name: "Introspect a schema", type: "netscript db introspect", desc: "Introspect the target schema." },
    { name: "Validate schemas", type: "netscript db validate", desc: "Validate database schemas." },
    { name: "Resolve migration history", type: "netscript db resolve", desc: "Resolve migration history state." },
    { name: "Reset local state", type: "netscript db reset", desc: "Reset local development state." },
    { name: "Add a database target", type: "netscript db add <engine>", desc: "Add a database workspace to an existing project." },
    { name: "List database targets", type: "netscript db list", desc: "List registered database targets." },
    { name: "Remove a database target", type: "netscript db remove <target>", desc: "Remove a database target." },
    { name: "Adopt a legacy workspace", type: "netscript db adopt", desc: "Temporary, only in the beta versions. Convert a Prisma PostgreSQL workspace and its database into Drizzle spaces." },
    { name: "Emit plugin database spaces", type: "netscript plugin db emit", desc: "Emit compiled plugin dialect spaces." }
  ]
}) }}

The scaffolded workspace also defines `deno task db:*` tasks (`db:generate` for Drizzle Kit v1 SQL
migrations, `db:migrate`, `db:seed`, `db:studio`, …) inside `database/<engine>/`. They run Drizzle
directly without Aspire for Deno-only or CI jobs. Every flag and subcommand is documented in the
[command reference](/reference/cli/commands/).

## Generate

After you add or change plugins or configuration, regenerate the artifacts the project consumes.

{{ comp.apiTable({
  caption: "Code generation",
  rows: [
    { name: "Fresh routes", type: "netscript generate routes", desc: "Rebuild .generated/manifest.ts and .generated/routes.ts from route files without a Vite build. Select with --app or an explicit app --project-root." },
    { name: "Plugin registries", type: "netscript generate plugins", desc: "Regenerate the plugin registries from project source: the post-install step." },
    { name: "Runtime config schemas", type: "netscript generate runtime-schemas", desc: "Generate JSON Schema files for runtime configuration topics." },
    { name: "Aspire helpers", type: "netscript generate aspire", desc: "Regenerate the Aspire AppHost helpers from <code>appsettings.json</code> without re-scaffolding." }
  ]
}) }}

`netscript config inspect`, `get`, and `set` read and write the resolved project configuration,
and `netscript config override` manages versioned runtime overrides. The
[command reference](/reference/cli/commands/) has the full subcommand table.

## Fresh UI

The frontend is copy-source: the CLI copies components into your repository under
`apps/my-app-web`, and you own and edit that code. See
[customize Fresh UI]({{ "howto:customize-fresh-ui" |> xref }}).

{{ comp.apiTable({
  caption: "UI registry commands",
  rows: [
    { name: "Initialize the design system", type: "netscript ui:init --project-root apps/my-app-web", desc: "Copy the fresh-ui components and tokens into the Fresh app." },
    { name: "Add a component", type: "netscript ui:add <item> --project-root apps/my-app-web", desc: "Copy an additional registry item: you own the copied source from that point." },
    { name: "Add A2UI", type: "netscript ui:add a2ui --routes", desc: "Copy the A2UI surface island, ToolApprovalCard and FlowDiagram, and optionally scaffold /api/a2ui/action." },
    { name: "Add MCP Apps", type: "netscript ui:add mcp-apps --routes", desc: "Copy the two-origin McpAppFrameIsland and optionally scaffold /api/mcp-apps/call and the separate-origin development sandbox proxy configuration." },
    { name: "Generate A2UI catalog", type: "netscript ui:catalog --out ai/catalogs/app.a2ui-catalog.json --builders ai/catalogs/builders.generated.ts", desc: "Compile installed Fresh UI contracts (specId, tokenRoles) and optional --app-contracts into deterministic A2UI v1.0 catalog JSON and typed macro builder stubs. Use --check in CI." },
    { name: "Remove page", type: "netscript ui:remove page <path>", desc: "Validate unchanged page/loader/island output (formatting accepted), remove its router entry and rebuild derived routes. Preview with --dry-run; select --app or --project-root and --client when needed. Authored files are preserved; customized scaffolds are refused." },
    { name: "Migrate older UI copies", type: "netscript ui:migrate variants --project-root apps/my-app-web --dry-run", desc: "Preview the migration of older component modifiers to data attributes. Omit --dry-run to apply it, then run the app check. Run netscript ui:migrate to see available migrations." },
    { name: "Migrate to Fresh 3", type: "netscript ui:migrate fresh3 --project-root apps/my-app-web --dry-run", desc: "Preview Fresh 2 to Fresh 3 / Nitro .output/ config, vite.config.ts, runtime import, and route handlers rewrites." },
    { name: "Migrate to Preact 11", type: "netscript ui:migrate preact11 --project-root apps/my-app-web --dry-run", desc: "Preview Preact 11 JSX type, useRef, sidebar-shell listitem, and dependency-pin rewrites across app components, islands, and routes." },
    { name: "Migrate charts", type: "netscript ui:migrate charts --project-root apps/my-app-web --dry-run", desc: "Preview chart imports and JSX changes. Review the file and line for each chart that needs a choice of columns." },
    { name: "Brand theme", type: "netscript ui:theme [--primary <color>] [--primary-dark <color>] [--gray <family|hue-N>] [--tint low|medium|high] [--ground white|soft|tinted|paper|deep] [--sidebar page|light|dark|brand] [--topbar page|light|dark|brand] [--scheme device|light|dark] [--errors orange|crimson|magenta] [--body <font>] [--heading <font>] [--label-font <font>] [--number-font <font>] [--corners sharp|small|medium|large|round] [--card-corners <scale>] [--button-corners <scale>] [--field-corners <scale>] [--density dense|compact|comfortable|chunky|airy] [--shadows none|menus|soft|float|deep|offset|block] [--borders thin|medium|thick] [--lines quiet|clear|ink] [--buttons <form>] [--fields <form>] [--checks <form>] [--switches <form>] [--choices <form>] [--tabs <form>] [--badges <form>] [--menus <form>] [--dialogs <form>] [--messages <form>] [--paging <form>] [--meters <form>] [--steps <form>] [--dates <form>] [--avatars <form>] [--empty <form>] [--focus <form>] [--icons <set>] [--chart <name=value>] [--radius sharp|default|soft] [--font <family>] [--reset]", desc: "Write color, shape, and font rules to assets/tokens.css and selected component forms to assets/styles.css. The behavior table below records persistence, color, font, geometry, and contrast rules. Preview with --dry-run." },
    { name: "Check token contrast", type: "netscript tokens check [--file <path>] [--json]", desc: "Advisory best-effort static check for WCAG AA contrast (>= 4.5:1 foregrounds, >= 3:1 focus ring) on the NetScript-generated theme blocks in assets/tokens.css across scheme, OS preference, and @supports combinations; app CSS in that file that redeclares a checked token is reported as cannot verify. Other stylesheets and inline styles are not checked, and a pass does not guarantee rendered contrast." },
    { name: "List registry items", type: "netscript ui:list", desc: "List registry items." },
    { name: "Update registry items", type: "netscript ui:update [name] [--tokens-only]", desc: "Update unmodified files, or only the managed token block with --tokens-only." },
    { name: "Remove a registry item", type: "netscript ui:remove <name>", desc: "Remove a copied item." }
  ]
}) }}

| `ui:theme` area | Behavior |
| --- | --- |
| Output and persistence | Choose a form for each component group, such as `--buttons lip` or `--meters ruler`; the app receives only the chosen forms in `assets/styles.css`. The CLI stores catalog stylesheet URLs, forms, density, and start mode in `assets/theme-preset.json`, settings in `components.json`, and icons and charts in `lib/theme/settings.ts`. Repeat `--chart` for several choices. `--reset` clears earlier settings. |
| Color | The color is an opaque hex code, color name, `rgb()`, `hsl()`, or `oklch()` value. Buttons keep the color, and tints, borders, hovers, accent, and ring follow from it. A color that is hard to see on the dark page is lightened there unless `--primary-dark` sets a separate one. `--gray` sets the hue of the grays, `--tint` how strong that hue is, and `--ground` how light the page and cards are. |
| Navigation and errors | `--sidebar` and `--topbar` set the colors of SidebarShell navigation and its top bar. `--scheme` sets the start mode; with JavaScript, saved preferences override it. `--errors` changes error messages, invalid fields, and delete buttons. The CLI warns when the brand and error colors look alike. |
| Fonts | `--body`, `--heading`, `--label-font`, and `--number-font` choose a catalog font by its ID. `--font` takes any other font family and cannot be combined with `--body`. |
| Geometry and density | `--corners` rounds all corners; `--card-corners`, `--button-corners`, and `--field-corners` override individual groups. `--density` controls height and spacing. `--shadows`, `--borders`, and `--lines` set shadows, border width, and line contrast. |
| Contrast | Where a role has too little contrast, the command uses and lists the closest shade that passes. The static WCAG AA contrast check reads the generated theme blocks; a pass does not guarantee rendered contrast. |

## Deploy

`netscript deploy list` prints every registered target and its advertised operations. The command tables below cover Deno Deploy, OS services through Servy, Aspire-backed container and cloud targets, and desktop or CLI packaging. [Deploy]({{ "howto:deploy" |> xref }}) explains portability.

{{ comp.apiTable({
  caption: "Deploy commands",
  rows: [
    { name: "Discover targets", type: "netscript deploy list [--json]", desc: "List every registered deploy target with its label and advertised operations. <code>--json</code> emits machine-readable descriptors." },
    { name: "Deno Deploy: preflight", type: "netscript deploy deno-deploy plan", desc: "Run the unstable-API guard (scans for <code>Deno.openKv</code>, <code>Deno.cron</code>, <code>BroadcastChannel</code>, <code>Temporal</code>) without pushing. The same guard <strong>blocks</strong> <code>up --prod</code> on a violation; a preview push warns but proceeds." },
    { name: "Deno Deploy: push, status, logs", type: "netscript deploy deno-deploy <up|status|logs>", desc: "Push a preview or production deployment (<code>up [--prod]</code>), show application status (<code>status</code> → <code>deno deploy apps get</code>), or stream live logs (<code>logs</code>, or <code>logs --once</code> to capture and exit). A thin router over the native <code>deno deploy</code> CLI: it must be on your PATH and handles authentication." },
    { name: "OS service: build", type: "netscript deploy build", desc: "Compile services and generate the deployment artifacts from a deployment manifest via Servy." },
    { name: "Install OS services", type: "netscript deploy install", desc: "Register OS services from the manifest." },
    { name: "Start OS services", type: "netscript deploy start [service]", desc: "Start all registered Windows services or one named service." },
    { name: "Stop OS services", type: "netscript deploy stop [service]", desc: "Stop all registered Windows services or one named service." },
    { name: "Inspect OS service status", type: "netscript deploy status [service]", desc: "Show Servy status for all registered Windows services or one named service." },
    { name: "Read OS service logs", type: "netscript deploy logs <service>", desc: "Show recent logs for a service." },
    { name: "Upgrade OS services", type: "netscript deploy upgrade", desc: "Build, sync, reinstall, and restart services in one step." },
    { name: "Uninstall OS services", type: "netscript deploy uninstall [service]", desc: "Stop and remove all registered Windows services or one named service." },
    { name: "Containers: Docker", type: "netscript deploy docker <plan|up|down|status|logs>", desc: "Run the Aspire-backed Docker target. The bare group prints help, but the verbs run against a real adapter." },
    { name: "Containers: Compose", type: "netscript deploy compose <plan|up|down|status|logs>", desc: "Run the Aspire-backed Compose target. The bare group prints help, but the verbs run against a real adapter." },
    { name: "Cloud targets", type: "netscript deploy <kubernetes|azure-aca|azure-app-service|azure-aks|cloud-run>", desc: "Aspire-backed cloud targets, each exposing <code>plan|up|down</code>. See the <a href=\"/reference/cli/commands/\">command reference</a> for why their verb list is shorter." },
    { name: "Package a desktop app", type: "netscript deploy desktop package", desc: "Package an enabled desktop app into native Deno Desktop formats for the host OS/arch by default or an explicit target." },
    { name: "Release a desktop app", type: "netscript deploy desktop release <prepare|serve>", desc: "Prepare, sign, and serve a native release." },
    { name: "Package the CLI", type: "netscript deploy package-cli", desc: "Compile the NetScript CLI into a self-shippable Windows <code>.exe</code>. Flags: <code>-o, --output-dir &lt;dir&gt;</code> (default <code>./.deploy/windows</code>), <code>--target &lt;triple&gt;</code> (default <code>x86_64-pc-windows-msvc</code>), <code>--no-bundle</code>, <code>-v, --verbose</code>." }
  ]
}) }}

The shared flags (`--org`, `--app`, `--entrypoint`, `--env-file`, `--project-root`), the
per-target verb flags, and the artifact-copy verbs are in the
[command reference](/reference/cli/commands/).

## Agent tooling

These commands install and run the NetScript tooling for coding agents.

{{ comp.apiTable({
  caption: "AI agent commands",
  rows: [
    { name: "Install agent tooling", type: "netscript agent init", desc: "Install NetScript MCP, consumer tools, and skills. Use <code>--editor none|zed|vscode</code> to apply editor-native setup to a new or existing project; one existing editor directory is detected by default. Use <code>--host claude|vscode|opencode|all</code> for agent hosts (detected from project markers, then the invoking environment, when omitted) and <code>--with-docs</code> for the exact-version offline corpus." },
    { name: "Run the MCP server", type: "netscript agent mcp", desc: "Start the NetScript MCP server over standard input/output." },
    { name: "Record drift", type: "netscript agent drift record --resource <name> --summary <text>", desc: "Record an evidence-gated drift note after a fresh successful diagnostic pass. The record is rejected unless the evidence for <code>--resource</code> is present on disk, so it cannot be written from memory. <code>--details &lt;text&gt;</code> is optional." }
  ]
}) }}

See [Agent tooling](/ai/agent-tooling/) for the mental model.

## Install a Figma theme

Use a downloaded Figma theme item hosted as JSON to configure an existing app with
`netscript ui:apply --preset https://raw.githubusercontent.com/owner/themes/main/themes/studio-utility.json`,
or scaffold and apply it with
`netscript init my-app --preset https://raw.githubusercontent.com/owner/themes/main/themes/studio-utility.json --yes`.
The source files and `fresh-ui.lock.json` stay in the app; later token builds keep the imported
values. The [complete command reference](/reference/cli/commands/) defines URL validation, preset
JSON, source ownership and local-edit refusal.
