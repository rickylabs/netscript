---
layout: layouts/base.vto
title: CLI command reference
description: Every command, subcommand and flag of the netscript binary.
---

# CLI command reference

The public `netscript` binary, published as `@netscript/cli`, exposes the command groups and direct subcommands documented here, with their flags. The [CLI cheat sheet](/cli-reference/) covers everyday flows, and the [`@netscript/cli` package page](/reference/cli/) covers embeddable helpers.

The top-level groups are `agent`, `config`, `deploy`, `init`, `contract`, `db`, `generate`, `marketplace`, `plugin`, `service`, `tokens`, and `ui:*`. Run `netscript --help` or `netscript <group> --help` for the exact spelling and flags in the installed version.

## `init`: scaffold a workspace

`netscript init [name]` scaffolds a new NetScript workspace. The everyday walk-through is in the
[quickstart](/quickstart/); every flag is:

| Flag                        | Description                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------------- |
| `--app-name <name>`         | Frontend application name (kebab-case).                                                        |
| `--db <engine>`             | Database engine: `postgres`, `mysql`, `mssql`, `sqlite`, `turso`, or `none`.                   |
| `--service [enabled]`       | Scaffold an example oRPC service.                                                              |
| `--service-name <name>`     | Example service name.                                                                          |
| `--model-name <name>`       | Entity model name for the scaffolded CRUD surface.                                             |
| `--service-port <port>`     | Example service port.                                                                          |
| `--cache [enabled]`         | Scaffold a shared cache resource.                                                              |
| `--cache-backend <backend>` | Shared cache backend. Defaults to `garnet`. Also accepts `redis` or `deno-kv`.                                         |
| `--editor <editor>`         | Editor config: `none`, `zed`, or `vscode`.                                                     |
| `--no-aspire`               | Skip the Aspire orchestration layer.                                                           |
| `--no-agent`                | Skip agent MCP configuration, skills, and guidance (including offline docs).                   |
| `--host <host>`             | Select `claude`, `vscode`, `opencode`, or `all` for agent installation; inferred when omitted. |
| `--with-docs`               | Opt in to the offline agent documentation corpus; ignored with `--no-agent`.                   |
| `--no-git`                  | Skip `git init` after scaffolding.                                                             |
| `--force`                   | Overwrite an existing target directory (default `false`).                                      |
| `--ci`                      | Non-interactive mode (default `false`).                                                        |
| `-y, --yes`                 | Accept defaults without prompting (default `false`).                                           |
| `--path <path>`             | Target directory for scaffold output.                                                          |
| `--dry-run`                 | Preview the scaffold plan without writing files (default `false`).                             |
| `--json`                    | Emit a single machine-readable JSON result (default `false`).                                  |
| `--from <starter>`          | Create the app from a starter, such as `shop`.                                                 |
| `--list-starters`           | Print the available starters and exit; add `--json` for JSON.                                  |
| `--preset <code-or-url>` | Resolve and validate a UI token preset, encoded/share preset, URL preset JSON, or URL registry theme before scaffolding, then apply it to the generated Fresh app. Dry runs do not fetch or apply it. |

Project init runs the agent installer after scaffolding by default, using the generated project
root. Host detection honors project markers before the invoking environment and defaults to Claude
Code; `--host` overrides detection. The deciding source is printed in text mode. Dry runs
write no agent files, and `--json` retains its single scaffold result. Offline docs remain opt-in.
The optional Aspire agent setup keeps its bounded timeout and reports a skip if unavailable. For an
existing project, use `netscript agent init` to refresh integration idempotently.

## `agent`: install and run agent tooling

`netscript agent` installs and runs the shared CLI × skills × MCP tooling. See
[Agent tooling](/ai/agent-tooling/) for the mental model and the
[`@netscript/mcp` reference](/reference/mcp/) for the server's tool surface.

| Command                       | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `netscript agent init`        | Install NetScript MCP, consumer diagnostic tools, and the canonical skill bundle, add integrations for detected agent hosts, and apply editor setup to a new or existing project. Every host receives the canonical skill bundle under `.agents/skills/` and a marked NetScript section in `AGENTS.md`; Claude Code additionally writes `.mcp.json`, the single `.claude/skills/repo-skills/SKILL.md` discovery bridge, and a `CLAUDE.md` import of `@AGENTS.md` while preserving existing instructions; the VS Code editor writes `.vscode/mcp.json`; the Zed editor writes `.zed/settings.json` `context_servers`; the OpenCode host edits `opencode.json`, or an existing `opencode.jsonc`, in place as JSONC (`netscript` and `aspire` MCP servers with explicit timeouts, `lsp.deno`, `formatter.deno`). Flags: `--host <host>` (`claude`, `vscode`, `opencode`, or `all`; when omitted, resolved from project markers, then the invoking environment, then the `claude` default, and the deciding source is printed); `--editor <editor>` (`none`, `zed`, or `vscode`, inferred from one existing editor directory when omitted); `--with-docs` installs the expanded exact-version corpus. Unsupported editors fail with manual-configuration guidance. |
| `netscript agent mcp`         | Start the stdio MCP server for an MCP client. Interactive use prints Zed/VS Code setup guidance; see [Agent tooling](/ai/agent-tooling/). Flags: `--endpoint <url>` (telemetry endpoint), `--project-root <path>`, `--docs-root <path>` (public documentation root).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `netscript agent drift <sub>` | Manage evidence-gated agent drift records. The group itself prints help; `record` is its only subcommand.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### `agent drift` subcommands

| Command                        | Description                                                                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `netscript agent drift record` | Record drift after a fresh successful diagnostic pass. Flags: `--resource <name>` (**required**), `--summary <text>` (**required**), `--details <text>`. |

`record` appends an entry only when a diagnostic **receipt** for `--resource` exists, exited `0`, and
is **less than 15 minutes old**; the receipt is embedded in the entry. No receipt, a failed one, a
future timestamp or a stale one is refused with a non-zero exit and a message naming how to produce
a fresh receipt (`netscript plugin doctor --resource <name>`, or the MCP `doctor`, telemetry, API
introspection, or `execute_command` tools). A drift note cannot be written from an agent's
recollection of a run it did not just perform. The MCP `record_drift` tool uses the same gate.

## `config`: inspect and mutate configuration

`netscript config` reads and writes the resolved project configuration and manages runtime
overrides.

| Command                               | Description                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `netscript config inspect`            | Inspect the resolved project configuration. Flags: `--project-root <path>`, `--json` (emit the JSON-stable inspection report).                                                                                                                                                                                                                                                                   |
| `netscript config list [filter]`      | List the canonical `appsettings` paths the generator reads, with each path's current value. The optional positional `[filter]` narrows the listing. Paths present in `appsettings.json` but **not** read by the generator are marked `(not read by the generator)`, which identifies settings the generator ignores. Flags: `--project-root <path>`, `--json`. |
| `netscript config get <path>`         | Read a resolved configuration value. Flags: `--project-root <path>`, `--json`.                                                                                                                                                                                                                                                                                                                   |
| `netscript config set <path> <value>` | Set a generated `appsettings` configuration value. Flag: `--project-root <path>`.                                                                                                                                                                                                                                                                                                                |
| `netscript config override <sub>`     | Manage runtime overrides (see below).                                                                                                                                                                                                                                                                                                                                                            |
| `netscript config runtime <sub>`      | Compatibility lifecycle aliases for runtime override snapshots, carrying only the `publish` and `rollback` subcommands.                                                                                                                                                                                                                                                                          |

### `config override` subcommands

| Command                                                | Description                                                                                                                    |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `netscript config override publish <topic> <file>`     | Publish and atomically activate a versioned runtime topic file. Flag: `--version <version>` (defaults to the source filename). |
| `netscript config override rollback <topic> <version>` | Atomically point a runtime topic at an existing version.                                                                       |
| `netscript config override list`                       | List active versions and payloads.                                                                                             |
| `netscript config override get <path>`                 | Read an override value at `<path>`.                                                                                            |
| `netscript config override set <path> [value]`         | Set an override value. Flag: `--rollout <percent>`.                                                                            |
| `netscript config override clear <path> [value]`       | Clear an override value. Flag: `--rollout <percent>`.                                                                          |
| `netscript config override enable <path> [value]`      | Enable an override. Flag: `--rollout <percent>`.                                                                               |
| `netscript config override disable <path> [value]`     | Disable an override. Flag: `--rollout <percent>`.                                                                              |

`netscript config runtime publish <topic> <file>` and
`netscript config runtime rollback <topic> <version>` are lifecycle aliases for the matching
`config override` verbs.

## `marketplace`: discover and publish plugins

`netscript marketplace` searches and publishes plugins.

| Command                                | Description                                    |
| -------------------------------------- | ---------------------------------------------- |
| `netscript marketplace search <query>` | Search the NetScript plugin marketplace.       |
| `netscript marketplace publish`        | Publish a NetScript plugin to the marketplace. |

## `generate`: code generation

Beyond `generate plugins` and `generate runtime-schemas` (covered in the
[CLI cheat sheet](/cli-reference/#generate)), the group also regenerates the Aspire helper layer.

| Command                                  | Description                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `netscript generate aspire`              | Regenerate the Aspire AppHost and helpers from authored root `appsettings.json`. Flags: `--project-root <path>`, `--check`, `--format <text\|json>` (check only).                                                                                                                                                                                                                                                    |
| `netscript generate runtime-schemas`     | Generate JSON Schema files for runtime config topics. Flags: `--project-root <path>`, `--dry-run`, `--force`, `--verbose`.                                                                                                                                                                                                                                                                                           |
| `netscript generate plugins`             | Authoritative command: run each installed plugin's declared runtime registry generator under the project configuration. The workers generator discovers project-authored top-level `workers/jobs/*.ts` modules independently of official samples, excluding declared helper files such as `job-tools.ts`. Flags: `--project-root <path>`, `--dry-run`, `--verbose`, `--check`, `--format <text\|json>` (check only). |
| `netscript generate routes`              | Reconstruct `.generated/manifest.ts` and `.generated/routes.ts` from the Fresh application route tree without a Vite build. Flags: `--app <name>`, `--project-root <path>` (explicit Fresh application root).                                                                                                                                                                                                        |
| `netscript generate resource <resource>` | Generate a typed Fresh resource slice from a named query procedure. Required flag: `--procedure <path>`. Selection flags: `--client <service>`, `--app <name>`, `--project-root <path>`, `--route <path>`. Optional layers: `--form`, `--partial`, `--stream`. Application flags: `--dry-run`, `--force`, `--json`.                                                                                                  |

For route generation, `--project-root` selects an explicit Fresh application directory and takes
precedence over `--app`. Otherwise, `--app` selects a workspace member under `apps/`; from inside an
app, that app is inferred, and a workspace with one app selects it automatically. Multiple apps
require a selector. Missing or unknown targets fail before generation. Run
`netscript generate
routes --app my-app-web` after adding, moving, or removing route files. Repeated
runs leave unchanged outputs untouched. The command regenerates only the two derived modules; it
does not reconcile authored `router.ts` entries or page bindings. See
[route lifecycle](/web-layer/route/).

### Plugin generated-surface check

Run `netscript generate plugins --check --project-root . --format json` to check every selected
installed-plugin registry against the canonical bytes normal generation would write. The version-1
report contains producer, normalized project-relative path, ownership and SHA-256 digest for each
output. `producers` includes every installed package and immutable version, including producers with
zero outputs. `inputs` lists authored root authorities (including `appsettings.json`) and selected
project source files with their digests. Authored inputs never appear as outputs.

Generation and check share installed-plugin manifest resolution, each plugin's selector and
renderer, and the generated-source formatter. Output modules carry a producer marker. Missing
output, extra files under the reserved `.netscript/generated/plugin-*/` producer directories,
changed producer or bytes return exit 1. SDK axis registries such as
`.netscript/generated/jobs.registry.ts` are outside this check's scope. A removed producer's
remaining files are extra outputs. Symlinks, invalid paths, producer overlaps, missing local
manifests, unsupported inspection or failed rendering return a typed `inspection-failure`, also
exit 1. `current` returns exit 0. No inspection failure falls back to normal generation. Check
denies writes to the consumer project; canonical formatting stages only in the system temporary
directory. `--dry-run` and `--check` are mutually exclusive.

Plugin manifests advertise byte inspection with `runtimeRegistryGenerator.inspectionProtocol: 2`.
The CLI invokes the declared command with `--inspect --inspection-protocol 2 --manifest-json <json>`
and the same generation arguments. The command emits one JSON document to stdout:

```json
{
  "inspectionProtocol": 2,
  "registries": [
    {
      "registryPath": ".netscript/generated/plugin-example/items.registry.ts",
      "sourceFiles": ["items/example.ts"],
      "content": "export const registry = new Map();\n"
    }
  ]
}
```

Every declared target must appear exactly once; `content: null` means the shared selector would skip
that target in normal generation. Regeneration removes an existing inactive target only when its
bytes begin with that producer's exact marker; foreign or unmarked files are preserved and continue
to report drift. Registry paths stay within the reserved producer directories and cannot claim
authored configuration. The host validates and formats the returned module bytes before any project
writes.

Workers, triggers, sagas and AI implement protocol 2. Auth and streams declare an empty
registry surface in their runtime manifests. An immutable published version returning HTTP 404 for
its runtime manifest also declares zero outputs, including auth and streams 0.0.7. <!-- copy-ok: version historical manifest compatibility release scope per R-COPY-VERSION -->
Missing local or source-member manifests and other HTTP failures fail closed. Protocol-1 source-only and legacy
generators keep normal generation support; `--check` refuses them because source paths alone
cannot certify output bytes.

The inspection child runs with read permission and denies write,
subprocess, network, environment, FFI and system permissions. Imports may resolve through Deno's
module loader. Normal generation uses the consumer's configured lock semantics and may extend its
module graph, just as other generator invocations do. Check and protocol-2 dry-run copy the
configured consumer lock into the system temporary directory and use `--frozen` with
`--node-modules-dir=none`. They retain locked dependency versions without modifying the lock or
installing packages into the consumer project. A missing lock or generator graph returns an
inspection failure with instructions to run `netscript generate plugins` first. Consumers must
enable a project lock to certify registry bytes; inspection never resolves a fresh graph. Limits
bound UTF-8 rendered bytes, source/output counts and child runtime. This check certifies generated
bytes, not installed runtime health or every transitive import.

> [!WARNING]
> Generated registries are derived artifacts. Add or replace job modules in `workers/jobs/`, then run
> `netscript generate plugins`; don't hand-edit `.netscript/generated/**`. Removing the official
> workers samples does not disable custom-job discovery.

## `plugin`: extended verbs

The common `plugin` verbs (`install`, `new`, `list`, `doctor`, `info`, `remove`) are in the
[CLI cheat sheet](/cli-reference/#plugins). The full group also carries:

| Command                                             | Description                                                                                                                       |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `netscript plugin scaffold <name>`                  | Scaffold a NetScript plugin package. Flags: `--target <path>`, `--project-root <path>`, `--force`.                                |
| `netscript plugin sync`                             | Compatibility alias that delegates registry synchronization to `netscript generate plugins`. Flag: `--project-root <path>`.       |
| `netscript plugin update <name>`                    | Re-pin and regenerate an installed plugin, reporting drift on app-owned starters without overwriting them. Flag: `--project-root <path>`. |
| `netscript plugin resource add <plugin> <resource>` | Copy an app-owned frontend starter resource into a chosen app with a provenance header. Flags: `--app <target>`, `--dry-run`, `--project-root <path>`. |
| `netscript plugin item-add <name> <item> [args...]` | Scaffold an item with a custom plugin. Flag: `--project-root <path>`.                                                             |
| `netscript plugin enable <pkg> [args...]`           | Run a plugin's published `enable` command. Flag: `--project-root <path>`.                                                         |
| `netscript plugin disable <pkg> [args...]`          | Run a plugin's published `disable` command. Flag: `--project-root <path>`.                                                        |
| `netscript plugin setup <pkg> [args...]`            | Run a plugin's published `setup` command. Flag: `--project-root <path>`.                                                          |
| `netscript plugin auth <sub>`                       | Configure auth and manage sessions (see below).                                                                                   |
| `netscript plugin ai <verb> [...args]`              | Configure AI tools, agents, models, providers, and MCP servers. Flag: `--project-root <path>` (the only flag NetScript consumes). |
| `netscript plugin db emit`                          | Emit or verify static Drizzle space SQL and migrations from a plugin's `SpaceEmission`. Flags: `--plugin <path>`, `--out <dir>`, `--verify`, `--project-root <path>`, `--json`. |

For `plugin update`, pass the installed name shown by `netscript plugin list`:

```sh
netscript plugin update workers
```

The host re-pins the plugin and regenerates its registries. Package specifiers belong to the
package-dispatch verbs (`enable`, `disable`, `setup`); `update` uses the installed name.

For `plugin resource add`, pass the installed plugin name, a frontend starter resource name, and
`--app <target>` (an enabled app name in `NetScript.Apps`, a workspace member path such as
`apps/my-app-web`, or `.` for a single-app workspace root):

```sh
netscript plugin resource add ai chat-route --app my-app-web
```

Each landed starter carries a `@netscript-starter` provenance header identifying the plugin,
resource, version, and LF-normalized body SHA-256 digest (UTF-8 BOM and CRLF differences stay
clean; reformatting under a custom project formatter configuration can report `local-edit` drift
as a safe false positive and never overwrites the file). Starter files are app-owned from the
moment they are copied: re-running `plugin resource add` or `plugin update` recognises unedited
starters as clean through their provenance header and reports local edits, missing headers, or
upstream starter changes as drift without overwriting them. Declared `requiredProcedures` are
validated authoritatively against the plugin's exposed procedures (with body scanning as a
heuristic guard), and every target path passes containment checks before any file is written.

`plugin ai` forwards commands to the installed `@netscript/plugin-ai` CLI. NetScript strips `--project-root`, runs the package CLI in a child `deno run` process, forwards every remaining argument verbatim, prints its output, and propagates its exit code. The verbs belong to that plugin's release; see the [`@netscript/plugin-ai` reference](/reference/plugin-ai/). Invoking it with no verb is an error.

### `plugin auth` subcommands

| Command                                        | Description                                                                                                                                                                                                                                                                   |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `netscript plugin auth backend set <backend>`  | Select the active auth backend. Flag: `--project-root <path>`.                                                                                                                                                                                                                |
| `netscript plugin auth backend show`           | Show the currently selected auth backend. Flag: `--project-root <path>`.                                                                                                                                                                                                      |
| `netscript plugin auth provider set`           | Configure an auth provider. Flags: `--preset <preset>`, `--client-id <id>`, `--client-secret <secret>`, `--redirect-uri <uri>`, `--issuer <issuer>`, `--api-key <key>`, `--cookie-password <password>`, `--secret <secret>`, `--kv-oauth-key <key>`, `--project-root <path>`. |
| `netscript plugin auth secret generate [kind]` | Generate auth secret material.                                                                                                                                                                                                                                                |
| `netscript plugin auth session list`           | List auth sessions. Flag: `--stream-url <url>`. Needs a credential in `NETSCRIPT_AUTH_TOKEN`.                                                                                                                                                                                 |
| `netscript plugin auth session revoke <id>`    | Revoke any auth session by id through the operator `revokeSession` route. Flag: `--auth-url <url>`. Needs `NETSCRIPT_AUTH_TOKEN` holding the `auth:sessions:revoke` scope.                                                                                                    |

The selectable backends are the same ones read at runtime by `NETSCRIPT_AUTH_BACKEND`. See [add authentication](/identity-access/how-to/add-authentication/).

## `service`: extended verbs

`netscript service` manages service workspaces and Aspire registration. The common `service add`, `service list`, and `service generate` verbs are in the [CLI cheat sheet](/cli-reference/#services-contracts). The full group also carries:

| Command                                               | Description                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `netscript service add`                               | Add a service workspace, v1 contract, and Aspire registration. Flags: `--name <name>` (kebab-case), `--port <port>`, `--refs <refs>` (comma-separated service references), `--project-root <path>`, `--force`, `--with-client` (scaffold app-workspace client and query helpers). |
| `netscript service set <name>`                        | Update an existing service and regenerate Aspire helpers. Flags: `--port <port>`, `--enabled <enabled>`, `--project-root <path>`.                                                                                                                                                 |
| `netscript service remove <name>`                     | Remove a service workspace and reverse its registrations. Flags: `--keep-contract` (retain paired contract files), `--project-root <path>`.                                                                                                                                       |
| `netscript service add-handler <service> <procedure>` | Bind a flat or dot-qualified nested contract procedure (for example `customers.setDefaultBillingContact`) with a compiling service handler stub. Flags: `--version <version>` (default `v1`), `--project-root <path>`. |
| `netscript service ref add <caller> <callee>`         | Add a service reference from `<caller>` to `<callee>`. Flag: `--project-root <path>`.                                                                                                                                                                                             |
| `netscript service ref remove <caller> <callee>`      | Remove a service reference. Flag: `--project-root <path>`.                                                                                                                                                                                                                        |

## `contract`: extended verbs

`netscript contract` manages versioned oRPC contracts. The common `contract add` and `contract list` verbs are in the [CLI cheat sheet](/cli-reference/#services-contracts). The full group also carries:

| Command                                                                                | Description                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `netscript contract add-route <contract> <procedure> --method <method> --path <route>` | Append a typed oRPC procedure to a contract, including dot-qualified nested groups (for example `customers.setDefaultBillingContact`). Required flags: `--method <method>`, `--path <route>`. Optional: `--builder <name>`, `--input <schema>`, `--output <schema>`, `--version <version>` (default `v1`), `--project-root <path>`. |
| `netscript contract inspect <name>`                                                    | Inspect contract procedures and schema expressions. Flags: `--version <version>` (default `v1`), `--json`, `--path <path>`.                                                                                           |
| `netscript contract remove <name>`                                                     | Remove a contract and regenerate version aggregates. Flags: `--version <version>` (remove only the named version), `--path <path>`.                                                                                   |
| `netscript contract version add <name> --from <version> --to <version>`                | Promote a contract into a new version directory. Required flags: `--from <version>`, `--to <version>`. Optional: `--path <path>`, `--force`.                                                                          |

## `db`: extended verbs

The everyday database workflow (`init`, `generate`, `migrate`, `seed`, `status`, `studio`,
`introspect`, `reset`) is in the [CLI cheat sheet](/cli-reference/#database). The full group also
carries the target-management and migration-history verbs:

| Command                           | Description                                                                                                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `netscript db add <engine>`       | Add a database workspace to an existing project. `<engine>` is `postgres`, `mysql`, `mssql`, `sqlite`, or `turso`. Flags: `--name <key>` (config key), `--project-root <path>`, `--force`. |
| `netscript db list`               | List registered database targets. Flags: `--project-root <path>`, `--json`.                                                                                                       |
| `netscript db remove <configKey>` | Deregister a database target. Flags: `--project-root <path>`, `--purge` (delete the workspace when no target still uses it).                                                      |
| `netscript db deploy`             | Apply pending migrations without creating one. Flags: `--db <target>` (config key, database name, or `all`), `--project-root <path>`.                                             |
| `netscript db validate`           | Validate database schemas. Flags: `--db <target>`, `--project-root <path>`, `--offline` (run schema validation directly in the database workspace without starting or contacting Aspire).                                                                                         |
| `netscript db resolve`            | Resolve migration history state. Flags: `--db <target>`, `--project-root <path>`, `--applied <migration>` (mark as applied), `--rolled-back <migration>` (mark as rolled back).   |
| `netscript db plan`               | Compute the ordered pending migration plan for Drizzle targets (`postgres`, `mysql`, `mssql`, `sqlite`, `turso`) without applying changes. Flags: `--db <target>`, `--mode <auto\|aspire\|direct>`, `--url <url>`, `--project-root <path>`, `--json`. |
| `netscript db check`              | Verify offline Drizzle schema, migration digests, dependency DAG, and snapshots, or verify live catalog parity with `--live`. Flags: `--db <target>`, `--live`, `--mode <auto\|aspire\|direct>`, `--url <url>`, `--project-root <path>`, `--json`. |
| `netscript db push`               | Push schema changes directly to a local development database without writing migration files; refused in `CI=true` and `NETSCRIPT_ENV=production`. Flags: `--db <target>`, `--url <url>`, `--project-root <path>`, `--json`. |
| `netscript db pull`               | Introspect a live database into normalized Drizzle schema files under the target workspace. Flags: `--db <target>`, `--mode <auto\|aspire\|direct>`, `--url <url>`, `--project-root <path>`, `--json`. |
| `netscript db dto-emit`           | Verify or emit standalone browser-safe Zod DTO modules without `drizzle-orm` imports. Flags: `--db <target>`, `--project-root <path>`, `--json`. |
| `netscript db doctor`             | Inspect server compatibility, scoped runtime and replication roles, pending migrations, catalog drift, and multi-writer local SQLite or Turso advisories. Flags: `--db <target>`, `--mode <auto\|aspire\|direct>`, `--url <url>`, `--project-root <path>`, `--json`. |
| `netscript db sync [pull\|push\|status]` | Synchronize a Turso `Mode: 'Sync'` embedded replica with its remote primary (`pull`, `push`, or `status`). Flags: `--db <target>`, `--mode <auto\|aspire\|direct>`, `--url <url>`, `--sync-url <url>`, `--auth-token <token>`, `--project-root <path>`, `--json`. |
| `netscript db adopt`              | Temporary. Convert a Prisma PostgreSQL workspace and its database into the Drizzle space `public` and the plugin spaces `ns_auth`, `ns_sagas`, `ns_workers` and `ns_triggers`. Flags: `--db <target>`, `--url <url>`, `--yes`, `--dry-run`, `--skip-workspace-cutover`, `--project-root <path>`, `--json`. See [Adopt a Prisma database](#adopt-a-prisma-database). |

> [!IMPORTANT]
> Database commands that connect to a live database require Aspire to be running
> (`cd aspire && aspire start`) unless you pass `--mode direct` / `--url` or scaffolded a
> file-backed `sqlite` engine. Schema-only `netscript db check`, `netscript db validate --offline`,
> and `netscript db dto-emit` bypass Aspire and run directly inside each database workspace.

### Differences that `db check --live` reports

`netscript db check --live` compares the tables and columns of each space with the database and exits
with code `4` when they differ. `differences` in the JSON output, and the text output, name the
space, the table, the column and both definitions. In a space with `adoptPublic: true`, the check
ignores `_prisma_migrations` and the tables in `unmanagedTables`. Every other table that the space
does not declare is a difference.

The database commands read `space.ts` and do not run it. Write the ID, `dependsOn` and
`unmanagedTables` as strings in the call of `defineDbSpace`. With another expression, `db check`
exits with code `4`, and the commands that change the database exit with code `2`. The message names
the file and the option.

### Adopt a Prisma database

`netscript db adopt` is a temporary command for one move, from a NetScript project with Prisma to
Drizzle. The beta versions of the CLI have it, the stable release does not.
[Run it from a published beta](/upgrade/#migration-commands) when your CLI is newer.

The command plans the whole change first. `--dry-run` prints the plan. Without `--yes` the
command asks before it starts.

| Part | What the command does |
| --- | --- |
| Schema files | Reads the path in `prisma.config.*`, `.config/prisma.*` or `prisma.schema` of `package.json`. Without one, it reads `schema/`, `schema.prisma` or `prisma/` in `database/postgres/`, then in the project root. Nested `.prisma` files are included. |
| Application models | Writes `schema.ts`, `dto.ts`, `space.ts`, `snapshot.json` and the migration `0001_init` in `database/postgres/spaces/public/`. |
| Types and defaults | Keeps the type of the column, such as `@db.Uuid`, `@db.Char(2)` and `Unsupported("tsvector")`. `BigInt @default(0)` becomes `.default(0n)`. `uuid()`, `cuid()`, `nanoid()`, `ulid()` and `@updatedAt` run in the application, as in Prisma. |
| Keys and indexes | Keeps names, sort orders, operator classes, index types and the `where` of partial indexes. |
| Relations | Writes each foreign key with its name, `onDelete` and `onUpdate`, also for compound keys, self relations and the table of a many-to-many relation. Exports `relations` with the relation fields. |
| Definitions in the database | Takes indexes, constraints and defaults that only the database has into `0001_init`. Lists tables, columns, views, functions and triggers that only the database has. |
| Plugin tables | Moves them into the schema of the plugin and gives them the definitions of a new installation. In a schema that was adopted before, it lists the definitions that differ and replaces them. An index that you added stays, unless it uses a column that the plugin no longer has. The plan names both. |
| Event triggers | Names each DDL event trigger of the database with its function. They run for the statements of the command, also with `--dry-run`. |
| Extensions | Lists the extensions of the datasource. An administrator installs them in a new database before `db migrate`. |

The command exits with code `2`, before it changes the database or a file, when:

- a `.prisma` file is outside the schema folder or is a link, or the config computes the schema path;
- `prisma-cleanup.json` lists a file that is a link now or is in a folder outside the project;
- a model, view, type, default or attribute has no conversion, or a model has an `@@schema` other
  than `public`;
- the database lacks a table, column, index or constraint of a model, or a column has another type;
- a default or a check needs a sequence, a function or a type that the Prisma schema does not have;
- a column of a plugin table is generated, is an identity column or has another type, so that its
  values would get lost;
- a row of a plugin table does not fit a check, a key or a `NOT NULL` of the plugin space;
- a view, a policy, a trigger or a foreign key of your own uses a column of a plugin table that gets
  another type;
- a plugin table is in `public` and also in the schema of the plugin;
- `__ns_migrations` has another digest for a migration, or a migration that the CLI does not know;
- a migration of a plugin has the line `-- @netscript-no-transaction`;
- the database URL has `?schema=` with a schema other than `public`;
- a file cannot be written or removed.

| Code | Meaning |
| --- | --- |
| `0` | The database and the workspace are adopted, or the plan of `--dry-run` has no findings. |
| `2` | The command stopped before its first change, or the database or a file changed after the plan was made. |
| `3` | The prompt was declined, or there is no terminal for it and no `--yes`. |
| `4` | A `.prisma` file changed after its conversion and is still there. [Continue after an interruption](/upgrade/#1-adopt-an-existing-00x-postgresql-prisma-workspace) describes what to do. |

With `--json`, `preflight.spaces`, `preflight.blockers`, `preflight.checkViolations`,
`preflight.eventTriggers`, `schema.models`, `schema.problems`, `schema.conflicts`,
`schema.fromDatabase`, `schema.onlyInDatabase` and `schema.changes` hold the plan.

`--skip-workspace-cutover` moves the plugin tables and leaves the workspace alone. In a converted
workspace, `db adopt --url <url>` adopts one more database: it compares the tables with `0001_init`
and records that migration as applied after your confirmation.

## `tokens`: Fresh application design tokens

`netscript tokens` manages Fresh application design tokens. All four commands select a Fresh app with `--app <name>` from a workspace, or an explicit `--project-root <path>` pointing to the app. Multiple apps require an explicit selection.

| Command | Description |
| --- | --- |
| `netscript tokens init` | Copy the editable DTCG sources, `tokens.config.json`, and an empty semantic override. Flags: `--preset <id>` (NS One by default), `--force` (replace existing token sources and settings). |
| `netscript tokens build` | Validate and compile five core web assets plus `guest-tokens.css` and 76-key `mcp-ui-styles.json` into app `assets/`, plus 24 opt-in preset stylesheets into `static/presets/`. Flags: `--preset <id>` (override app settings), `--override <path>` (app-relative semantic alias layer applied last), `--previews` (explicitly write the 24 development preview stylesheets), `--no-guest-tokens` (omit standalone guest token outputs), `--api-only` / `--headless` (skip UI token files in API-only/headless projects). |
| `netscript tokens clean` | Remove generated token files from `assets/` and the 24 known generated CSS files from `static/presets/`, preserving `theme-preset.json` so a non-default preset survives rebuild. Keep app CSS, settings, source documents and unrelated static files. |
| `netscript tokens check` | Advisory best-effort static check for WCAG AA contrast across every `*-fg` foreground pairing (>= 4.5:1) and focus ring against Light and Dark backgrounds (>= 3:1) on the NetScript-generated theme blocks in `assets/tokens.css` across scheme, OS preference, and `@supports` combinations. App CSS in `assets/tokens.css` that redeclares a checked token is reported as `cannot verify`; other stylesheets and inline styles are not checked, and a pass does not guarantee rendered contrast. Flags: `--file <path>` (app-relative token stylesheet), `--json`. |

Build works with bundled sources before initialization and retains the app's installed registry
preset. Initialization creates a version 1 `tokens.config.json` with `preset`, `sourceRoot`, and
`override`. Configured source and override paths must exist and stay inside the selected app.
The `sourceRoot` contains the single `tokens.resolver.json` and its referenced DTCG documents.
Omitting it uses bundled sources. A configured override is mandatory; before initialization, build
also detects the conventional `tokens/semantic.tokens.json` when present.

An override may only reassign existing semantic roles to aliases of the same type. Raw values,
primitive/component edits, unknown roles, metadata edits and reference cycles fail before any
generated asset is replaced. For example, `tokens/semantic.tokens.json` can contain:

```json
{
  "semantic": {
    "radius-md": { "$type": "dimension", "$value": "{semantic.radius-lg}" }
  }
}
```

Run `netscript tokens build --app my-app-web` after editing it. The component aliases and all
serialized outputs inherit the final semantic choice. See the package's `tokens/README.md` for
the source and output extension contract.

## `ui:*`: Fresh UI registry

Fresh UI copies registry source into the selected application. Use `--app <name>` for a
workspace app or `--project-root <path>` for an explicit application directory. App settings
live in `components.json`; `fresh-ui.lock.json` records source identity and installed content hashes.
`netscript init` writes both files for the app that it creates, so commit them with the app.
The page/island scaffold forms of `ui:add` remain available in the
[CLI reference](/cli-reference/#fresh-ui).

| Command                      | Description                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `netscript ui:list`          | List Fresh UI registry items. Flags: `--project-root <path>`, `--json`, `--collections` (include collections). |
| `netscript ui:update [name]` | Update unmodified Fresh UI registry files. Flags: `--project-root <path>`, `--app <name>`, `--tokens-only` (replace only the managed token block in `assets/tokens.css` while keeping local edits outside it), `--dry-run`, `--json`. |
| `netscript ui:remove <name>` | Remove a copied Fresh UI registry item. Flag: `--project-root <path>`.                                         |

`ui:update` compares installed copies with their lock baselines and reports local edits. `deno fmt`
does not count as an edit, because the registry sources are already formatted. An app has one theme:
selecting another one takes the earlier theme out of the lock and removes its unedited documents. The
following registry and preset commands complete the setup and discovery workflow:

| Command | Behavior |
| --- | --- |
| `netscript ui:build --registry registry.json --source-root . --output public/r` | Validate local authoring and publish a static catalog plus one JSON file per item. Resolve source paths inside the declared source root. |
| `netscript ui:catalog [--out <path>] [--builders <path>] [--app-contracts <path>] [--all] [--check] [--json]` | Compile `@netscript/fresh-ui/contracts` (`specId` / `tokenRoles`), `fresh-ui.lock.json`, and optional app contracts into deterministic A2UI v1.0 `catalog.json` and typed TypeScript macro builder stubs. |
| `netscript ui:init --preset <code>` | Initialize the foundation using a token preset id, theme code, share link, or URL theme/preset JSON. |
| `netscript ui:add <name\|@namespace/name\|url> --diff` | Show installed/local/registry differences without writing application files. Omit `--diff` to install. Install a `registry:style` item or apply a preset with a `style` field to select component sources. Pass `a2ui` or `mcp-apps` with `--routes` (plus `--sandbox-origin` / `--host-origin`) to scaffold `/api/a2ui/action`, `/api/mcp-apps/call`, and two-origin sandbox proxy files alongside the copy-owned islands. |
| `netscript ui:view <reference>` | Print portable metadata and exact source files without installing. |
| `netscript ui:search [query] --registry @acme` | Search item metadata in the built-in catalog or a configured namespace. |
| `netscript ui:docs <reference>` | Show publisher documentation and Markdown file locations. |
| `netscript ui:info` | Describe app UI settings, install provenance and edited copies without revealing registry header values. |
| `netscript ui:registry` | Group for source registration and JSON schema validation. |
| `netscript ui:registry add @acme <url>` | Register a catalog or `{name}` item URL template. Repeat `--header Name=template`; `--index <url>` sets an explicit catalog URL. |
| `netscript ui:registry validate [reference]` | Validate local JSON, a static URL, a configured namespace, or a namespaced item against the published registry schemas. Defaults to local `registry.json`. |
| `netscript ui:preset` | Group that reads, decodes and shares theme codes without a network request. A theme code such as `ns2_studio-utility.primary-c2500a.gray-sand.tint-high.ground-tinted.body-figtree.heading-newsreader.corners-sharp.density-dense.shadows-block.lines-ink` holds a token preset id and the settings that differ from it: `primary`, `primary-dark`, `gray`, `tint`, `ground`, `sidebar`, `topbar`, `scheme`, `errors`, `body`, `heading`, `label-font`, `number-font`, `corners`, `card-corners`, `button-corners`, `field-corners`, `density`, `shadows`, `borders`, `lines`, `icons` and [component forms](/web-layer/how-to/theme-your-app/#choose-component-forms). |
| `netscript ui:preset list [--schema]` | Print every built-in theme as a JSON document in an array. Use `--schema` for the document schema. |
| `netscript ui:preset build <source>` | Print a version 2 theme document from an ID, `ns2_` code, JSON file, inline document or preview link. Use `--settings <json>` to override settings. Use `--preview` for a local preview link or `--code` for a preset code. |
| `netscript ui:preset read [--json]` | Print the theme code of an app. Maps an older `radius` entry in `components.json` to `corners`, and names settings that a code cannot hold, such as a custom `--font` stack. Flags: `--json`, `--app <name>`, `--project-root <path>`. |
| `netscript ui:preset decode <code>` | Print the choices of a theme code, a share link, an earlier `ns1_` code or a token preset id as JSON. |
| `netscript ui:preset url [code] --theme studio-utility` | Print a link that opens the choices in the theme builder. `--icon-library` sets the icon set. With `--style` or `--font`, the link holds an `ns1_` code. |
| `netscript ui:apply --preset <code> --only theme,font` | A local theme JSON file or preview link also works as the preset. Apply selected theme/font settings through the existing token builder; preset-JSON URLs also work with `--only`; registry theme URLs apply as a whole without `--only`. Omitting `--only` applies the preset's setup choices, and the component style that the theme names when the preset names none; font-only application preserves the selected token preset. A theme code replaces the brand settings of the app. A token preset id keeps them and calculates their shades again for the new preset. The command names each setting that it keeps, each one that goes back to the value of the theme and, with `--only`, each one that it leaves out. |
| `netscript ui:theme [--primary <color>] [--primary-dark <color>] [--gray <family\|hue-N>] [--tint low\|medium\|high] [--ground white\|soft\|tinted\|paper\|deep] [--sidebar page\|light\|dark\|brand] [--topbar page\|light\|dark\|brand] [--scheme device\|light\|dark] [--errors orange\|crimson\|magenta] [--body <font>] [--heading <font>] [--label-font <font>] [--number-font <font>] [--corners sharp\|small\|medium\|large\|round] [--card-corners <scale>] [--button-corners <scale>] [--field-corners <scale>] [--density dense\|compact\|comfortable\|chunky\|airy] [--shadows none\|menus\|soft\|float\|deep\|offset\|block] [--borders thin\|medium\|thick] [--lines quiet\|clear\|ink] [--buttons <form>] [--fields <form>] [--checks <form>] [--switches <form>] [--choices <form>] [--tabs <form>] [--badges <form>] [--menus <form>] [--dialogs <form>] [--messages <form>] [--paging <form>] [--meters <form>] [--steps <form>] [--dates <form>] [--avatars <form>] [--empty <form>] [--focus <form>] [--icons <set>] [--chart <name=value>] [--radius sharp\|default\|soft] [--font <family>]` | Write color, shape and font settings to the app's `assets/tokens.css`. The CLI writes [component forms](/web-layer/how-to/theme-your-app/#choose-component-forms), such as `--buttons lip`, to `assets/styles.css` and records them in `assets/theme-preset.json`. Choose an icon set with `--icons`. Repeat `--chart` to set several options, for example `--chart time=bars --chart grid=dots`. The app reads `icons` and `charts` from `lib/theme/settings.ts`. `<color>` is an opaque hex code, color name, `rgb()`, `hsl()` or `oklch()` value. Buttons keep it in light mode, and tints, borders, hovers, accent and ring follow from it. Dark mode uses the same color and lightens it only when it would be hard to see on the dark page; `--primary-dark` sets a separate color, which stays as it is. `--gray` sets the neutral hue (`neutral`, `slate`, `zinc`, `stone`, `sand`, `mauve`, `olive`, `mist`, `rose`, or `hue-0` to `hue-359`) across neutral surfaces, borders and quiet text. `--tint` (`low`, `medium`, or `high`) scales that chroma or, without `--gray`, the theme's own gray chroma. `--ground` (`white`, `soft`, `tinted`, `paper`, or `deep`) sets how light the page and the cards are; other surfaces, borders and the top bar move with them. Use `--sidebar` and `--topbar` (`page`, `light`, `dark`, or `brand`) to set the colors of `SidebarShell` navigation and its top bar. `--scheme` (`device`, `light`, or `dark`) sets the start mode in `assets/theme-preset.json`. With JavaScript, saved preferences override the start mode. `--errors` (`orange`, `crimson`, or `magenta`) changes the color of error messages, invalid fields and delete buttons. The CLI warns when a custom brand color resembles the error color. `--body`, `--heading`, `--label-font` and `--number-font` choose a font of the catalog by its id, for example `newsreader`; `--body` takes only fonts with a bold weight, and headings, labels and numbers follow it where the theme has one font for them. Where that font does not have a weight of the theme, the command writes the closest weight it has. It also writes the addresses of the font stylesheets into `assets/theme-preset.json`. `--font` takes any other font family and cannot be combined with `--body`. `--corners` (`sharp`, `small`, `medium`, `large`, or `round`) sets how round all parts are. `--card-corners`, `--button-corners` and `--field-corners` change one part and take the same values. Checkboxes get at most `6px`, so that they do not look like radio buttons. `--radius` is the earlier name of `--corners`: `sharp`, `default` and `soft` stand for `sharp`, `medium` and `large`. `--density` (`dense`, `compact`, `comfortable`, `chunky`, or `airy`) sets the height of controls and the space in and between parts, and the command writes it into `assets/theme-preset.json`. `--shadows` (`none`, `menus`, `soft`, `float`, `deep`, `offset`, or `block`) sets the shadows of cards, controls and menus. `--borders` (`thin`, `medium`, or `thick`) sets a border width of `1px`, `1.5px` or `2px`. `--lines` (`quiet`, `clear`, or `ink`) sets how strong the borders of cards and the lines in tables are; the borders of fields keep a contrast of 3:1 or more. Surfaces are derived first, then brand roles are checked against them. Where a role misses its contrast minimum, the command uses the closest shade that passes the static WCAG AA check and lists it. It writes nothing when no shade passes. The command keeps the settings of earlier runs, lists them, and records all of them in `components.json`. Changes to the start mode, component forms, icons and charts preserve older, unrecorded CSS. `--reset` clears earlier choices. It restores the theme fonts, component forms, density and start mode in `assets/theme-preset.json` and the default icons and charts in `lib/theme/settings.ts`. The check reads the generated theme blocks, so a pass does not guarantee rendered contrast. Flags: `--reset`, `--dry-run`, `--json`, `--app <name>`, `--project-root <path>`. |

A component style changes the copied component files. Before it writes, `ui:apply` compares every
copy with its lock baseline. An edited file that the style does not change stays as it is. If the
style changes an edited file, the command writes nothing and lists the files with your edits: take
the change over by hand, or use `--only theme,font` to keep the components as they are. Components
that the lock does not list are compared with the files of the installed CLI version. If one of the
files of such a component is missing, the command leaves the component as it is.

A portable Figma theme installs in one command:

```sh
netscript ui:apply --preset https://raw.githubusercontent.com/owner/themes/main/themes/studio-utility.json
netscript init my-app --preset https://raw.githubusercontent.com/owner/themes/main/themes/studio-utility.json --yes
```

A URL with a nonempty `?preset=` parameter remains a shared preset link and is decoded locally.
Preset and registry URLs, including registry dependencies and `ui:add` sources, require HTTPS.
For local development, HTTP is allowed only on loopback hosts
`localhost`, `127.0.0.1`, and `[::1]` (with optional ports); this also applies to `init --preset`
and `ui:apply --preset`. Other URLs fetch either strict version-1 preset JSON (its `theme` is a registered built-in
preset ID) or a published-schema `registry:theme`/`registry:base` item. Preset ids, theme codes and
`ns1_` codes, including shared links, also require a registered built-in theme. Malformed URLs, failed HTTP
requests, invalid JSON/schema, unknown names and unsafe file targets produce an error. Registry
theme items apply as a whole; `--only` remains available for preset codes and preset JSON.

Figma exports retain their DTCG source under `tokens/source` and select it with
`tokens.config.json` `sourceRoot`, so later `netscript tokens build` preserves imported values.
The S2 `fresh-ui.lock.json` records source files, generated assets and theme docs. Existing semantic
overrides are retained and compiled; a custom source root or edited installed sources block a
replacement before writes. A second URL theme can replace sources owned by the previous theme.

After installing a URL theme, selecting a built-in preset code changes the context within the
app's installed sources. It retains `sourceRoot` and the Figma-owned values; it does not reset
those sources to the bundled catalog. `init --dry-run --preset` previews the scaffold and skips
remote fetch/application. With a real init, the preset is resolved, fetched, and schema-validated
before any scaffold files are written. Invalid URLs or schemas leave the target directory untouched.
The validated preset is applied after scaffold creation, before agent setup. If that later application
fails (for example on a dependency fetch or file conflict), repair it with `ui:apply --preset` in the
generated app, then run `netscript agent init --project-root .` from the generated workspace.

The [plugin contributor guide](https://github.com/rickylabs/netscript/blob/main/tools/figma-plugin/README.md)
explains Figma import/export, token scopes, the values-only PR contract and the shared CI name check.


An app configuration can declare a registry source and unresolved header templates:


```json
{
  "version": 1,
  "style": "style-utility",
  "iconLibrary": "lucide",
  "aliases": { "ui": "components/ui", "lib": "lib" },
  "registries": {
    "@acme": {
      "url": "https://example.com/r/{name}.json",
      "headers": { "Authorization": "Bearer ${ACME_REGISTRY_TOKEN}" }
    }
  }
}
```

For example, register an authenticated namespace with an environment template, then inspect and
install one item:

```bash
netscript ui:registry add @acme 'https://registry.example/r/{name}.json' \
  --header 'Authorization=Bearer ${ACME_REGISTRY_TOKEN}' --project-root apps/my-app-web
netscript ui:view @acme/x --project-root apps/my-app-web
netscript ui:add @acme/x --diff --project-root apps/my-app-web
netscript ui:add @acme/x --project-root apps/my-app-web
```

The transport resolves header templates from the environment when issuing a request. Resolved
credentials are not written to app config or the install lock and are not included in diagnostic
output. Registry source modules are never executed.

A token-only preset application leaves component source unchanged and persists the selected token
preset for later `netscript tokens build`. An explicitly changed style regenerates installed
component copies from that style's registry source map. If a copied file differs from its recorded
hash, regeneration stops and lists edited paths, including with `--force`. Utility is the built-in
component style; additional source maps use the same shared contract. Theme items also install their `DESIGN.md` and
`SKILL.md` under `.agents/skills/fresh-ui-theme-<preset-id>/`.

See [customize Fresh UI](/web-layer/how-to/customize-fresh-ui/) and the
[Fresh UI reference](/reference/fresh-ui/).

## `ui:migrate`: migrate app-owned Fresh UI copies and Fresh runtime code

These commands are temporary, for the upgrade of an app that already exists. The beta versions of the
CLI have them, the stable release does not. [Run them from a published
beta](/upgrade/#migration-commands) when your CLI is newer.

`netscript ui:migrate` shows the available migrations:

- `netscript ui:migrate variants` converts 0.0.8 Utility component modifiers and anatomy to the shared data-attribute contract. <!-- copy-ok: version historical breaking-change release scope per R-COPY-VERSION -->
- `netscript ui:migrate fresh3` migrates Fresh 2 apps (`deno.json`, `vite.config.ts`, `createDefine`, `Partial`, `Head`, `IS_BROWSER`, `HttpError`, and route `handler` → `handlers` while preserving `_middleware.ts`) to `@netscript/fresh` Fresh 3 and standalone Nitro `.output/`.
- `netscript ui:migrate preact11` rewrites `JSX.<DomAttributes>` references to `'preact'` type imports, supplies explicit `useRef` initializers, wraps `<a role='listitem'>` in `<div role='listitem'>`, and raises `preact` / `@preact/signals` / `preact-render-to-string` pins.
- `netscript ui:migrate charts` adds `@netscript/charts` to the Deno import map. It moves horizontal bars to `Ranking`, columns and single series to `OverTime`, and rings to `Share`. For multiple series, computed variants or custom props, it lists the file and line and keeps the old call. The copied files and their stylesheets remain in place.

Preview the migrations in the order shown in the [Upgrade guide](/upgrade/#fresh-3-web-runtime).

```sh
netscript ui:migrate variants --project-root apps/my-app-web --dry-run
netscript ui:migrate fresh3 --project-root apps/my-app-web --dry-run
netscript ui:migrate preact11 --project-root apps/my-app-web --dry-run
netscript ui:migrate charts --project-root apps/my-app-web --dry-run
```

Run the same command without `--dry-run` to apply, then run the app's `deno task check`.
`--project-root <path>` accepts a workspace or Fresh app; `--app <name>` selects an app in a workspace.
The migration preserves custom classes, base/element hooks, strings and comments. Customized
structural edits or detected unsupported dynamic classes stop preflight before any writes and need a
manual merge. This includes JSX spreads without a later explicit class when the file still contains
legacy component modifiers or state classes: convert the spread's class producer to data attributes first. Indirect
class producers imported from other files require manual review; the migration does not evaluate
JavaScript. CSS state selectors match component classes in either order, including
`.is-active.ns-citation`. Controlled component overrides require conversion to their public props;
layout utility aliases remain supported. Use the matching CLI and Fresh UI release together. Dependency copies
and registry ownership hashes remain untouched.

## `deploy`: cloud and container targets

The [CLI cheat sheet](/cli-reference/#deploy) covers the Deno Deploy and OS service (Servy) paths. The
`deploy` group also exposes a family of routed cloud and container targets, the packaging verbs, and
artifact-copy and log verbs.

### Discovering targets

| Command                 | Description                                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `netscript deploy list` | List registered deploy targets and operations. Prints `key`, advertised operations, and label per line. Flag: `--json` (emit machine-readable target descriptors). |

`deploy list` reads the live registry, so it is the authoritative answer to which targets are
registered and which operations their adapters advertise. The advertised set can be wider than the
router's callable command set; use each target's help output or the routed-verb table below to see
which verbs the CLI exposes. Ten targets are registered by default: `azure-aca`, `azure-aks`,
`azure-app-service`, `cloud-run`, `compose`, `deno-deploy`, `docker`, `kubernetes`, `linux-service`,
`windows-service`.

### Routed cloud and container targets

These seven groups are generated by one router. Each is a thin command that parses flags and
dispatches to a registry-resolved adapter; the adapter holds all target-specific logic.

| Command group                               | Verbs                              | Description                                            |
| ------------------------------------------- | ---------------------------------- | ------------------------------------------------------ |
| `netscript deploy docker <verb>`            | `plan` `up` `down` `status` `logs` | Manage the Docker image deployment target.             |
| `netscript deploy compose <verb>`           | `plan` `up` `down` `status` `logs` | Manage the Docker Compose deployment target.           |
| `netscript deploy kubernetes <verb>`        | `plan` `up` `down`                 | Manage the Kubernetes deployment target.               |
| `netscript deploy azure-aca <verb>`         | `plan` `up` `down`                 | Manage the Azure Container Apps deployment target.     |
| `netscript deploy azure-app-service <verb>` | `plan` `up` `down`                 | Manage the Azure App Service deployment target.        |
| `netscript deploy azure-aks <verb>`         | `plan` `up` `down`                 | Manage the Azure Kubernetes Service deployment target. |
| `netscript deploy cloud-run <verb>`         | `plan` `up` `down`                 | Manage the Google Cloud Run deployment target.         |

The router exposes only operations each target advertises. It walks the fixed candidate list `plan`, `up`, `down`, `status`, `logs`, `rollback`, `secrets` and skips any operation missing from the adapter's `operations`. The two container targets advertise `status` and `logs`; the five cloud targets do not. Running a target group with no verb prints help, as every command group does.

| Verb     | Description                             |
| -------- | --------------------------------------- |
| `plan`   | Emit or preflight deployment artifacts. |
| `up`     | Bring the deployment up.                |
| `down`   | Bring the deployment down.              |
| `status` | Show deployment status.                 |
| `logs`   | Show deployment logs.                   |

Every routed verb on every target shares the same flags: `--project-root <dir>`,
`--output-dir <dir>` (directory for emitted deployment artifacts), `--environment <name>`
(deployment environment passed to the target), `--clear-cache` (clear target deployment state and do
not persist new values), and `--non-interactive`.

### Compile a single service

`netscript compile <entry> --out <path>` creates a standalone executable from the project's
frozen dependency graph. Run it from the root with a committed lockfile. This command works
without a deployment configuration.

```sh
netscript compile src/main.ts --out dist/app --allow-net --allow-env
```

The host target is the default. Use `--target` for a different triple, `--otel` for native
tracing and `--unstable-net` for shared listeners. Grant permissions explicitly. Pass
`--worker <path>` for a dynamic worker and `--include <path>` for an asset. Bundling failures
stop the build unless you explicitly request direct compilation with `--no-bundle`.

### Packaging

| Command                                    | Description                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `netscript deploy desktop <sub>`           | Package and publish native Deno Desktop applications. The group prints help; `package` and `release` do the work.                                                                                                                                                                                                                                                                                                               |
| `netscript deploy desktop package`         | Package an enabled desktop app into Deno Desktop native formats. Flags: `--project-root <path>`, `--app <id>`, `--target <triple>`, `--all-targets`, repeatable `--format <format>`, `--compression <algorithm>` (default `xz`), `-o, --output-dir <dir>` (default `.deploy/desktop/packages`). Without a target flag it uses the host OS and architecture; an unsupported target fails rather than producing a wrong artifact. |
| `netscript deploy desktop release <sub>`   | Prepare or serve a native release. The group prints help for its two subcommands.                                                                                                                                                                                                                                                                                                                                               |
| `netscript deploy desktop release prepare` | Prepare and sign release metadata. Required flags: `--target <target>`, `--version <version>`, `--sequence <n>`, `--current-runtime <path>`, repeatable `--from <version>=<runtime-path>`, `--private-key-file <path>`. Optional: `--project-root <path>`, `--channel <name>` (default `stable`), `--release-dir <dir>` (default `.deploy/desktop/releases`).                                                                   |
| `netscript deploy desktop release serve`   | Serve a prepared release directory. Flags: `--project-root <path>`, `--release-dir <dir>` (default `.deploy/desktop/releases`), `--hostname <host>` (default `127.0.0.1`), `--port <port>` (default `8787`), `--base-path <path>` (default `/`).                                                                                                                                                                                |
| `netscript deploy package-cli`             | Compile the NetScript CLI itself into a self-shippable Windows `.exe`. Flags: `-o, --output-dir <dir>` (default `./.deploy/windows`; a `scripts/` subdirectory is used), `--target <triple>` (default `x86_64-pc-windows-msvc`), `--no-bundle` (compile directly from source: larger output), `-v, --verbose`.                                                                                                                 |

`package-cli` bundles before compiling by default and falls back to source compilation if bundling fails. `--no-bundle` selects source compilation directly and produces larger output.

### Artifact copy, logs, and upgrade

| Command                                | Description                                                                                                                                                                                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `netscript deploy copy`                | Copy build artifacts to the install directory (no Servy registration). Flags: `--deploy-dir <path>` (default `./.deploy/windows`), `--install-dir <path>` (default auto-resolved from the manifest), `--verbose`, `--dry-run`.                                           |
| `netscript deploy start [service]`     | Start all registered Windows services, or one named service, via Servy. Flags: `--install-dir <dir>`, `--deploy-dir <dir>`, `--servy-cli <path>`, `--no-health-check`, `--verbose`.                                                                                      |
| `netscript deploy stop [service]`      | Stop all registered Windows services in reverse manifest order, or stop one named service. Flags: `--install-dir <dir>`, `--deploy-dir <dir>`, `--servy-cli <path>`, `--verbose`.                                                                                        |
| `netscript deploy status [service]`    | Show Servy status for all registered Windows services, or one named service. Flags: `--install-dir <dir>`, `--deploy-dir <dir>`, `--servy-cli <path>`, `--verbose`.                                                                                                      |
| `netscript deploy logs <service>`      | Show recent logs for a service. Flags: `--install-dir <dir>`, `--deploy-dir <dir>` (default `./.deploy/windows`), `-n, --lines <n>` (default 50), `--errors` (show the error log instead of stdout), `--list` (list available log files), `-f, --follow` (tail the log). |
| `netscript deploy uninstall [service]` | Stop and remove all registered Windows services, or one named service, from the service manager. Flags: `--install-dir <dir>`, `--deploy-dir <dir>`, `--no-stop`.                                                                                                        |
| `netscript deploy upgrade`             | Build, sync, reinstall, and restart services in one step. Flags: `--deploy-dir <path>` (default `./.deploy/windows`), `--install-dir <path>`, `--servy-cli <path>`, `--skip-compile`, `--skip-install`, `--skip-start`, `--verbose`, `--dry-run`.                        |

## Aspire generated-surface check

Run `netscript generate aspire --check --project-root . --format json` to compare the selected
AppHost, helpers and `.netscript/aspire-cli.ts` against their canonical generated bytes. The checker
uses the same configuration selectors, template pipeline and formatter as
`netscript generate aspire`. It does not invoke a project writer or format consumer files on disk.
Root `appsettings.json` remains an authored authority; plugin install/remove owns plugin-reference
reconciliation. Plugin install/remove and service add/remove own browser-auth wiring; generation
reads the authored configuration and service sources without reconciling them. The AppHost's
`aspire/deno.json` is also project-owned: plugin, service and database mutation flows maintain
its runtime dependencies, and `netscript service generate` repairs missing dependencies. Plain
Aspire generation and inspection leave it unchanged, and unmigrated Node `aspire/package.json`
workspaces fail closed with upgrade instructions (see
[Upgrade to Aspire 17](/orchestration-runtime/how-to/upgrade-aspire-17/)). A current source
inventory certifies generated bytes, not installed runtime dependencies or health.

The JSON Schema ships as `@netscript/cli` asset `assets/schema/aspire-generated-surface.v1.json`.
Aspire and plugin checks share the versioned inventory entry contract, bounded reader, path
validation, SHA-256 hashing and producer/byte comparison. The Aspire version 1 report contains
`version`, `generator`, `outputs`, `inputs`, `status`, `exitCode` and `drift`. Each inventory entry
contains `generator`, a normalized project-relative `path`, `ownership` (`generated` for outputs,
`authored` for inputs), and `digest` (`sha256:<hex>`). Output digests include the producer
declaration and exact UTF-8 bytes. Input authorities include root `appsettings.json`, existing
`netscript.config.ts`/`.js`/`.mjs`, and `deno.json`. Plugin metadata and transitive configuration
imports are also used by the shared selector; the input list names its root authorities rather than
promising a transitive dependency inventory.

The generator owns `aspire/apphost.mts`, every leaf under `aspire/.helpers/`, and
`.netscript/aspire-cli.ts`. SDK modules and Aspire settings are outside this command's output scope.
Every selected output carries `// @netscript-generated public.generate.aspire`. The inventory
rejects duplicate paths (including case overlaps), traversal and Windows path aliases, authored
appsettings paths, missing AppHost or CLI runner producers, and declarations lost during formatting
before any output can be certified or written. Init and database, service and plugin mutations use
the same producer declaration and canonical formatting. Regenerate once if existing outputs lack
that declaration or canonical formatting.

`status: current` exits 0. Missing outputs, extra helper leaves, a missing or foreign producer
declaration, and byte drift produce `status: drift`, exit 1, with `missing`, `extra`, `ownership`
and/or `bytes` findings. Linked files/directories, failed selection/rendering/formatting, permission
failures and exceeded inspection limits produce `status: inspection-failure`, exit 1; this report
certifies no outputs. Inspection findings include an optional `message` carrying the failure cause.
Inspection configuration and metadata probes deny writes and subprocess launches. Normal generation
retains recoverable degradation when a plugin metadata probe fails or times out. An inspection
failure never retries through generation. The reader bounds each file to 16 MiB and the helper tree
to 1,024 entries; rendering permits at most 256 outputs. Canonical formatting bounds the whole batch
to 64 MiB of source characters, using one staging child and one Deno formatter. Staging stays
outside the consumer project, including when inspection denies all writes.

This command covers Aspire generation; `generate plugins --check` covers installed-plugin
registries.
