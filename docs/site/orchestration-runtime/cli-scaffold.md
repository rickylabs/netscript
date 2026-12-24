---
layout: layouts/base.vto
title: CLI & scaffold
templateEngine: [vento, md]
order: 1
---

# CLI & scaffold

`netscript init` creates a running backend workspace with shared oRPC contracts, an example service, a Fresh frontend, the plugin registry, a default cache, and the Aspire orchestration layer. `netscript plugin install` adds capabilities, `netscript generate plugins` rewires the registry, and `netscript db` runs the database workflow.

## Workspace conventions

| Convention | Workspace behavior |
| --- | --- |
| Contracts | Versioned contracts live in `contracts/versions/v1/`. |
| Services | Each service uses one declaration pattern. |
| Plugin discovery | One generated registry discovers plugins from the workspace rather than hand-written imports; regeneration enforces the convention. |
| Local topology | `netscript service generate` re-derives Aspire helpers for services, health checks, ports, and cross-service discovery when configuration changes. |

## The everyday flow

The flow has four steps in a fixed order. The {{ comp.xref({ key: "concept:quickstart" }) }} walks
the same path end to end.

1. **Scaffold.** `netscript init my-app --db postgres --service` creates the contracts, an example
   service, the Fresh app, the plugin registry and the Aspire layer. With a database and a service,
   it generates a Drizzle-backed CRUD contract and an oRPC playground at `GET /`. Add `--dry-run`
   to print every file the scaffold would create without writing anything.
2. **Orchestrate.** `cd aspire && aspire start` brings up the database and cache and opens the
   dashboard at the URL Aspire prints.
3. **Database.** `netscript db init`, `generate`, `migrate` and `seed` run the Drizzle ORM v1
   workflow, including every plugin's contributed Drizzle space. Run them only after Aspire is up.
4. **Extend.** Install streams before workers, then run `netscript generate plugins` to update the registry.

```bash
# Preview the whole scaffold plan without writing a file
netscript init my-app --dry-run

# The fully specified, non-interactive form
netscript init my-app --db postgres --service --service-name users --yes

# Extend the workspace, then regenerate the registry
netscript plugin install streams
netscript plugin install workers
netscript generate plugins
```

{{ comp callout { type: "note", title: "New releases and Deno's 24-hour window" } }}
The pinned Deno toolchain applies a 24-hour minimum dependency age to newly published registry versions. A generated JSR-mode workspace keeps that policy for third-party dependencies and exempts only exact <code>jsr:@netscript/*</code> versions from its matching NetScript release train. First-party plugin commands load the workspace policy explicitly, so scaffolding and plugin verbs work immediately after a NetScript release. Third-party plugins and other NetScript versions keep the normal age check; local-source workspaces add no registry policy.
{{ /comp }}

## Plugin installation {#the-problem-the-scaffold-solves}

`netscript plugin install <kind-or-package>` adds background workers, durable sagas, webhook triggers, durable streams, or authentication. It adds the package dependency, emits workspace-owned glue that imports it (such as `workers/mod.ts`), and registers its contributions without changing the host application. The plugin's service, runtime, contract, and schema internals stay in the installed dependency; the emitted glue is the typed, workspace-owned seam. Run `netscript generate plugins` afterward so the host discovers the new contribution statically.

A plugin that exposes an API declares its exact resource key and named service and app consumers in
`scaffold.plugin.json` under `linking`. Install reconciles those references into `appsettings.json`
for first- and third-party packages alike. Installing a consumer later converges the same graph, and
removing the producer prunes its references. Consumer code receives Aspire service-discovery
environment variables without hand-edited configuration.

For example, `netscript plugin install workers` adds a jobs API and its background processors as
separate Aspire resources. The typed glue and generated registry it emits are also the conventions a
coding agent reads to use that capability correctly.

`netscript plugin list`, `doctor`, `info`, and `remove` inspect and unregister installed plugins; see [Manage plugins later](/orchestration-runtime/how-to/add-a-plugin/#manage-plugins-later). `netscript plugin new billing` scaffolds a JSR-publishable core engine package and a thin connector that re-exports its contract.

{{ comp.xref({ key: "howto:add-a-plugin" }) }} covers the install flow, {{ comp.xref({ key: "howto:author-a-plugin" }) }} covers the two-tier core and connector pattern, and {{ comp.xref({ key: "explain:plugin-system", text: "the plugin system" }) }} explains the manifest, contributions, generated registries, and why one plugin runs as several processes.

## Generated, then owned

A scaffolded workspace has two kinds of generated code. Knowing which is which tells you what is
safe to edit:

| Kind | Examples | How to treat it |
| --- | --- | --- |
| Regenerated artifacts | Plugin registries (`netscript generate plugins`), runtime configuration schemas (`netscript generate runtime-schemas`), Aspire helper files (`netscript service generate`) | As outputs. They are derived from your configuration and re-derived when it changes. |
| Emitted, then owned | The glue `plugin install` writes, and the Fresh UI components `netscript ui:add` copies into your repository | As your code from the moment they land. Edit them freely; they are never overwritten behind your back. |

{{ comp.xref({ key: "cap:runtime-config", text: "Runtime configuration" }) }} explains how generated runtime schemas feed the operator-facing override layer.

## Next steps

Run the flow end to end in the [Quickstart](/quickstart/). For every command group, see the
{{ comp.xref({ key: "cli:reference" }) }}.
