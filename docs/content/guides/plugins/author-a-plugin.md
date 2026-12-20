---
type: guide
title: Author and validate a plugin
status: shipped
task: Register a service and detect duplicate contributions
when: A capability needs its own package and workspace integration
touches:
  - { path: plugins/billing/mod.ts, ownership: yours }
  - { path: netscript.config.ts, ownership: yours }
commands:
  - netscript plugin new
  - netscript generate plugins
  - netscript plugin doctor
symbols:
  - '@netscript/plugin#definePlugin'
  - '@netscript/plugin/config#validatePluginComposition'
  - '@netscript/plugin/config#PluginContributions'
---

<!-- role: title -->

# Author and validate a plugin

<!-- role: lede -->

Add billing to a workspace, check that its service name is unique and verify the generated registry
before starting the host.

<!-- role: meta -->

<!-- system-path: Plugin contributions -->

[Open path in Explorer](/explore/?view=system&scenario=plugin-contributions&scale=path&path=plugin-contributions&node=plugin)

<!-- role: step -->

## Scaffold the connector and core

<!-- role: body -->

Run `netscript plugin new <name>` from the workspace root. Use a short name for the folder.

<!-- role: code -->

```bash
netscript plugin new billing
```

<!-- role: body -->

Put billing rules, ports and tests in `packages/plugin-billing-core/`. This `plugin-<name>-core`
package owns the behavior. Keep the connector in `plugins/billing/` thin. It supplies the manifest
and connects the core to host resources.

Check that `netscript.config.ts` lists `./plugins/billing/mod.ts` once. The generator registers it
by default.

<!-- role: step -->

## Declare the service

<!-- role: body -->

Create the service entrypoint under the connector. Keep the package name and version from the
scaffold. This factory shows the service contribution to add to the generated `definePlugin()`
chain.

<!-- role: code -->

<!-- file: plugins/billing/mod.ts -->

```ts
import { definePlugin } from '@netscript/plugin';

export function billingManifest(version: string) {
  return definePlugin('@acme/plugin-billing', version)
    .withService({
      name: 'billing-api',
      entrypoint: './services/billing.ts',
    })
    .build();
}
```

<!-- role: body -->

Export the built manifest from `mod.ts`. The 12 entries in `CONTRIBUTION_AXES` cover services, SDK
clients, background processors, stream topics, database schemas, runtime configuration topics,
contract versions, end-to-end checks, telemetry, migrations, Aspire and frontend code.

The `PluginBuilder` has 13 contribution methods named `with*`, including `withDoctor` for
diagnostics. The 14 fields on `PluginContributions` also include `cli` for host checks. Metadata
methods such as `withDescription` are separate.

<!-- role: step -->

## Reject duplicate service names

<!-- role: body -->

Run `validatePluginComposition` over all manifests the host loads. This check deliberately gives two
plugins the same service name.

<!-- role: code -->

<!-- file: check-billing.ts -->

```ts
import { definePlugin, validatePluginComposition } from '@netscript/plugin/config';

export function checkCollision(version: string) {
  const plugins = ['@acme/plugin-billing', '@acme/plugin-invoices'].map((name) =>
    definePlugin(name, version)
      .withService({ name: 'billing-api', entrypoint: './api.ts' })
      .build()
  );
  const result = validatePluginComposition(plugins);
  if (!result.ok) return result.diagnostics;
  return [];
}
```

<!-- role: body -->

Pass the connector version to `checkCollision`. Inspect the diagnostic object
`{ code, plugin, axis, identity, conflictsWith, message }`. Expect `duplicate-contribution` in
`code` and the first owner in `conflictsWith`. Rename the invoices service and repeat the check. The
list should be empty.

<!-- role: step -->

## Regenerate and inspect the registry

<!-- role: code -->

```bash
netscript generate plugins
netscript plugin list
netscript plugin doctor
```

<!-- role: body -->

The generator reads JSON manifests, uses regular expressions to extract identifiers and probes
modules in child processes. It sorts the inputs for deterministic output. Keep identifiers static.
For a worker plugin, compare handler IDs in `jobs/` with the generated job registry under
`.netscript/generated/`. Edit the source and regenerate to correct missing entries.

Generate twice with unchanged sources and compare the registries. They should be identical. Restart
the host and confirm that `billing-api` appears once. If the plugin is missing, check its path in
the workspace configuration before inspecting service health.

<!-- role: next -->

- [Operate, compile and deploy](/guides/operations/deploy-and-operate/)
