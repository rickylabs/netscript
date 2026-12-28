# Command Reference

This page summarizes the public `netscript` commands. Run `netscript --help` or
`netscript <group> --help` for exact option spelling in your installed version.

When a scaffolded workspace contains copied packages from a local checkout, use
`deno run -A packages/cli/bin/netscript-dev.ts ...` for maintainer/local-source workflows only.
End users ultimately run public `netscript ...` commands backed by published JSR packages; release
CI must validate that public path once all packages are published.

## Project

### `netscript init`

Creates a NetScript workspace with contracts, optional example service, optional database support,
frontend app scaffolding, and orchestration files.

Common options:

- `[name]`
- `--path <path>`
- `--db <engine>` (`postgres`, `mysql`, `mssql`, `sqlite`, `turso`, or `none`)
- `--service [enabled]`
- `--service-name <name>`
- `--service-port <port>`
- `--editor <none|zed|vscode>`
- `--no-aspire`
- `--legacy-aspire`
- `--ci`
- `--yes`
- `--no-git`
- `--dry-run`
- `--force`

## Contracts

### `netscript contract add`

Adds a versioned service contract to the workspace.

### `netscript contract list`

Lists available contracts. Each contract is labelled `service directory present` or
`no service directory`. That label comes from a `services/<name>/` filesystem check only: it is not
evidence that a handler is registered or served. An unresolvable workspace, a missing contracts
workspace, or a missing `--version` fails with an error rather than an empty listing.

## Databases (Drizzle ORM v1)

Maintainer/local-source invocation:

```bash
deno run -A packages/cli/bin/netscript-dev.ts db <command> [options]
```

Primary targets register as `main` in `appsettings.json` (`PrimaryDatabase: "main"`,
`DataPath: ".data/main"`). Pass `--db <target>` (default `main`) or `--db all`.

### Target management

- `netscript db init` — initializes the Drizzle migration ledger for the target.
- `netscript db add <engine>` — adds a secondary target (`postgres`, `mysql`, `mssql`, `sqlite`, `turso`), updates `database/registry.ts`, and regenerates Aspire helpers.
- `netscript db list` — lists registered database targets.
- `netscript db remove <target>` — removes a registered database target.

### Schema, migrations, and verification

- `netscript db generate` — runs Drizzle Kit v1 to generate SQL migrations and snapshot metadata from TypeScript spaces (zero app client codegen).
- `netscript db plan` — previews pending migration SQL and distributed locks without mutating.
- `netscript db migrate` — applies pending migrations under the per-engine distributed lock.
- `netscript db deploy` — applies committed migrations in non-interactive production/CI mode.
- `netscript db push` — pushes Drizzle schema diffs directly without writing a migration file (dev only).
- `netscript db pull` — pulls live database schema into Drizzle TypeScript definitions.
- `netscript db check [--live]` — verifies space declarations, migration checksums, and optional live schema drift.
- `netscript db status` — reports applied and pending migrations.
- `netscript db validate` — validates Drizzle space config and migration history.
- `netscript db resolve` — reconciles migration ledger state explicitly.
- `netscript db introspect` — introspects the configured database schema.
- `netscript db doctor` — diagnoses target wiring, driver availability, single-writer SQLite/Turso hazards, and PostgreSQL principal separation.
- `netscript db studio` — opens PgWeb for Drizzle PostgreSQL targets (`--tool drizzle-studio` is refused fail-closed).

### Data, DTOs, Turso sync, adoption, and plugin emission

- `netscript db seed` — runs idempotent workspace seed scripts.
- `netscript db dto-emit` — regenerates browser-safe `@database/dto` files from Drizzle spaces.
- `netscript db sync` — runs Turso embedded replica sync (`pull`, `push`, `status`).
- `netscript db adopt` — one-shot adoption migrating a legacy Prisma workspace to Drizzle spaces. Temporary: only in the 0.1.0 betas, removed before `0.1.0-rc.1` (#3394). Do not extend it.
- `netscript db reset` — drops and recreates local dev database state.
- `netscript plugin db emit [--verify]` — emits and verifies compiled per-dialect Drizzle plugin spaces.

## Services

### `netscript service add`

Adds a service workspace member and its contract wiring.

### `netscript service list`

Lists configured services.

### `netscript service generate`

Regenerates Aspire helper files from service configuration.

## Plugins

### `netscript plugin install`

Adds a plugin package and updates workspace plugin registration.

Supported local contributor kinds are:

- `worker` -> conventional installed name `workers`
- `saga` -> conventional installed name `sagas`
- `trigger` -> conventional installed name `triggers`
- `stream` -> conventional installed name `streams`

Common options:

- `--name <name>`
- `--port <port>`
- `--service-refs <refs>`
- `--plugin-refs <refs>`
- `--db <engine-or-key>`
- `--no-db`
- `--samples` / `--no-samples`
- `--project-root <path>`
- `--force`

### `netscript plugin list`

Lists registered plugins.

### `netscript plugin info`

Runs a plugin info command through the plugin's published CLI.

### `netscript plugin update`

Runs a plugin update command through the plugin's published CLI.

### `netscript plugin remove`

Removes a configured plugin.

### `netscript plugin doctor`

Checks installed NetScript plugin health.

## Code Generation

### `netscript generate runtime-schemas`

Generates runtime configuration schemas from registered plugin metadata.

### `netscript generate plugins`

Generates plugin registries from project source.

## Local Maintainer Scaffolding

When testing scaffold output from this monorepo, use the maintainer binary rather than the public
JSR-backed binary shape:

```bash
deno run -A packages/cli/bin/netscript-dev.ts init full-test \
  --path scaffold \
  --db postgres \
  --service --service-name users --service-port 3001 \
  --editor zed \
  --ci --yes --no-git --force
```

Then add the first-party plugins with the same cwd-sensitive shape as the E2E runtime suite:

```powershell
deno run -A packages/cli/bin/netscript-dev.ts plugin install worker --name workers --project-root scaffold/full-test --samples --force

Push-Location scaffold/full-test
deno run -A packages/cli/bin/netscript-dev.ts plugin install saga --name sagas --project-root . --samples --force
deno run -A ..\..\packages\cli\bin\netscript-dev.ts plugin install trigger --name triggers --project-root . --samples --force
Pop-Location

deno run -A packages/cli/bin/netscript-dev.ts plugin install stream --name streams --project-root scaffold/full-test --samples --force

deno run -A packages/cli/bin/netscript-dev.ts plugin list --project-root scaffold/full-test
```

Run the DB, generated registry, generated check, plugin doctor, and Aspire restore steps:

```powershell
deno run -A packages/cli/bin/netscript-dev.ts db init --project-root scaffold/full-test --db main --name init
deno run -A packages/cli/bin/netscript-dev.ts db generate --project-root scaffold/full-test --db main
deno run -A packages/cli/bin/netscript-dev.ts db migrate --project-root scaffold/full-test --db main
deno run -A packages/cli/bin/netscript-dev.ts db seed --project-root scaffold/full-test --db main

deno run -A packages/cli/bin/netscript-dev.ts generate plugins --project-root scaffold/full-test

Push-Location scaffold/full-test
deno check --unstable-kv ./packages ./plugins ./workers ./sagas ./triggers ./services ./database
Pop-Location

deno run -A packages/cli/bin/netscript-dev.ts plugin doctor --project-root scaffold/full-test

Push-Location scaffold/full-test/aspire
aspire restore
Pop-Location
```

The full one-pass scaffold runtime E2E smoke from the repository root is:

```bash
deno task e2e:cli run scaffold.runtime --cleanup --format pretty
```

`scaffold.plugins` is a narrower suite for plugin scaffold and host diagnostics only.

## Deployment

### `netscript deploy build`

Builds Windows Service deployment artifacts.

### `netscript deploy package-cli`

Compiles a deployment CLI artifact.

### `netscript deploy copy`

Copies prepared deployment output to the configured target location.

### `netscript deploy install`

Installs Windows Services from a deployment manifest.

### `netscript deploy start`

Starts installed Windows Services.

### `netscript deploy stop`

Stops installed Windows Services.

### `netscript deploy status`

Shows Windows Service status.

### `netscript deploy logs`

Prints deployment logs.

### `netscript deploy uninstall`

Uninstalls Windows Services from a deployment manifest.

### `netscript deploy upgrade`

Upgrades an installed deployment.
