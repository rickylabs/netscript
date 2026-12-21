---
type: concept
title: Plugins and generated code
status: shipped
task: Trace a plugin contribution from its manifest to the host
when: A plugin needs to expose a service or a generated registration conflicts
symbols:
  - '@netscript/plugin#definePlugin'
  - '@netscript/plugin/config#validatePluginComposition'
---

<!-- role: title -->

# Plugins and generated code

<!-- role: lede -->

A plugin declares what the host can load. The generator checks those declarations before a process
starts.

<!-- role: meta -->

[Plugin contributions](/explore/?view=system&scenario=plugin-contributions&scale=path&path=plugin-contributions)

<!-- role: section -->

## Core and connector

<!-- role: body -->

Keep domain code and ports in `packages/plugin-<name>-core`. The thin connector in `plugins/<name>`
supplies the manifest and deployment entry points. For example, `@netscript/plugin-frontend-core`
defines the frontend contracts that a host can consume.

<!-- role: figure -->
<!-- drawing: plugin-install -->

The host loads the registry after the validator checks contribution names.

<!-- role: section -->

## Contribution axes

<!-- role: body -->

The composition validator groups contributions by the 14 keys of `PluginContributions`.
`CONTRIBUTION_IDENTITY_RULES` defines how to identify conflicts for each key. For example, two
services conflict when they share a name. The separate `isContributionAxis` check accepts the 12
names in `CONTRIBUTION_AXES`.

<!-- role: body -->

`definePlugin()` returns a `PluginBuilder` with 13 contribution methods. Its `withDoctor` method
sets `contributions.doctor` to a module path. To declare CLI checks, set
`contributions.cli.doctorChecks` directly in the manifest.

<!-- role: code -->
<!-- file: plugins/billing/mod.ts -->

```ts
import { definePlugin } from '@netscript/plugin';
export function billingPlugin(version: string) {
  return definePlugin('@example/billing', version)
    .withDisplayName('Billing')
    .withType('background-processor')
    .build();
}
```

<!-- role: body -->

The workers connector exports its completed manifest as `workersPlugin`.

<!-- role: section -->

## Composition errors

<!-- role: body -->

The CLI and runtime bootstrap both call `validatePluginComposition`. If two plugins register the
same service name, the result has `ok: false`. Its `diagnostics` array identifies the second plugin
and the first owner. Rename one service before generating the registry again.

<!-- role: code -->
<!-- file: Composition diagnostic -->

```json
{
  "code": "duplicate-contribution",
  "plugin": "@example/b",
  "axis": "services",
  "identity": "api",
  "conflictsWith": "@example/a",
  "message": "Plugin \"@example/b\" declares \"services\" identity \"api\" but plugin \"@example/a\" already owns it on the root-owned axis."
}
```

<!-- role: section -->

## Host registry

<!-- role: body -->

The CLI reads JSON manifests, uses regular expressions to extract declarations and runs
child-process probes for plugin metadata. The generator writes static imports in deterministic
order. Add a declaration to the connector and regenerate. Edits to the generated registry disappear
on the next run.

<!-- role: code -->
<!-- file: Terminal -->

```bash
netscript plugin new billing
netscript plugin doctor
```

<!-- role: next -->

- [Jobs, workflows and streams](/architecture/jobs-workflows-and-streams/)
