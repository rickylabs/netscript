# @netscript/plugin-frontend-core

[![JSR](https://jsr.io/badges/@netscript/plugin-frontend-core)](https://jsr.io/@netscript/plugin-frontend-core)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**Frontend contracts for NetScript plugins: typed zones, schema descriptors with `x-ns-ui` hints,
presence-only secret handles, portable loaders, and the plugin catalog, on the shared contribution
spine.**

A plugin describes its application UI as data. `defineFrontend` compiles routes, typed zone views,
schema descriptors, islands, nav entries, and procedure requests into one validated `app` envelope.
The host reads that envelope, matches each contribution to a zone, and renders it with its own
components. This package holds the contracts and pure validation only: no renderer, no framework,
and no IO. Plugins depend on it; hosts implement it.

## Why teams use it

- **Typed zones**: `AppZoneContextMap` maps each zone id to the context its views and loaders
  receive, so `ZoneContribution<'run.detail.panels/v1'>` gets exactly the run-detail context.
- **Descriptors instead of view code**: a descriptor is a schema whose fields carry canonical
  `x-ns-ui` hints (title, widget, editable, secret). Only `x-ns-ui` is read; there is no vendor
  overlay key.
- **Secrets never reach the browser**: a secret field crosses to the client as a
  `RedactedSecretHandle`, which records presence (`isSet`) and nothing else. Edits come back as a
  `SecretFieldSubmission` (`keep`, `replace`, `clear`, `unset`, or `invalid`).
- **Framework-free loaders**: `PortableRouteLoader` takes a standard `URL`, route params, and host
  state, and returns data or a redirect.
- **One spine**: the envelope, identity, ordering, and diagnosis contracts are re-exported from
  [`@netscript/devtools-core`](https://jsr.io/@netscript/devtools-core) unchanged, so both payload
  families share one ordering and one taxonomy.

## Install

```bash
deno add jsr:@netscript/plugin-frontend-core@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

Declare a descriptor with a Zod schema, then compile the plugin's frontend into one envelope:

```ts
import { defineAppDescriptor, defineFrontend } from '@netscript/plugin-frontend-core';
import { z } from 'zod';

const endpoint = defineAppDescriptor({
  id: 'webhook-endpoint',
  apiMajor: 1,
  title: 'Webhook Endpoint',
  zone: 'pipeline.inspector.sections/v1',
  schema: z.object({
    endpointUrl: z.string().url().meta({ 'x-ns-ui': { title: 'Endpoint URL', editable: true } }),
    apiToken: z.string().optional().meta({
      'x-ns-ui': { title: 'Bearer Token', secret: true, widget: 'secret-field' },
    }),
  }),
});

export const frontend = defineFrontend({
  pluginKind: 'webhooks',
  base: '/webhooks',
  descriptors: [endpoint],
  nav: [{
    kind: 'nav',
    id: 'webhooks-link',
    apiMajor: 1,
    title: 'Webhooks',
    zone: 'app.nav.sidebar/v1',
    label: 'Webhooks',
    target: { kind: 'href', href: '/webhooks' },
  }],
});
console.log(frontend.contract); // { family: 'app', major: 1 }
```

Read the hints a host renders from, and redact a secret value to a presence-only handle:

```ts
import { createRedactedSecretHandle, readNsUiFieldHints } from '@netscript/plugin-frontend-core';

const hints = readNsUiFieldHints({
  type: 'string',
  'x-ns-ui': { title: 'Bearer Token', secret: true, widget: 'secret-field' },
});
console.log(hints?.widget); // 'secret-field'

const stored: string | undefined = 'value-held-by-the-server';
const handle = createRedactedSecretHandle(stored !== undefined);
console.log(JSON.stringify(handle));
// {"__nsSecretHandle":true,"sentinel":"__NS_REDACTED_SECRET__","isSet":true}
```

## Contribution kinds

| Kind               | Purpose                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `route`            | A page with a portable loader, an optional view, and optional size budgets                                          |
| `zone`             | A view rendered into one typed host zone                                                                            |
| `descriptor`       | A schema with `x-ns-ui` hints, rendered into an app zone or the inspector sections target                           |
| `island`           | A client island module, named by a relative `moduleSpec`, with an optional size budget                              |
| `nav`              | A navigation entry in a sidebar, top bar, or spaces zone                                                            |
| `procedure`        | A request for a gateway procedure the plugin's views call; the host decides whether to grant it                     |
| `a2ui-catalog`     | An A2UI v1.0 catalog URI (`https://` standard catalog URL or `a2ui://` custom plugin URI), framework-free catalog schema export, optional macro/renderer exports, and metadata |
| `mcp-app-resource` | A `ui://` MCP App HTML resource, JS/TS `htmlAssetExport` (`export default "<!doctype html>..."`), `_meta.ui` CSP/permissions, optional procedure binding, and metadata          |

### Agent UI (`a2ui-catalog` and `mcp-app-resource`) contracts

- **Global URI uniqueness (multi-install policy):** Every `catalogUri` (across `a2ui-catalog`) and
  every `resourceUri` (across `mcp-app-resource`) must be globally unique across all installed
  frontend mounts. Duplicate URI claims within one plugin, across two plugins, or across multiple
  mounts of the same plugin package fail closed in `defineFrontend` and the CLI emitter and
  quarantine all colliding mounts in `plugin doctor`. A multi-installable plugin must parameterize
  or assign distinct URIs per mount rather than re-claiming a static URI.
- **HTML asset module contract:** `htmlAssetExport` must resolve to a JS/TS module
  (`.ts`, `.mts`, `.tsx`, `.js`, `.mjs`, `.jsx`) whose `default` export is the HTML string
  (`export default "<!doctype html>..."`). Mapping `htmlAssetExport` to a raw `.html`/`.htm` file is
  rejected fail-closed at emit and doctor time, and generated `frontend.check.ts` statically checks
  that the module exports `default: string`.
- **Permissions normalization:** Author-facing boolean flags in `_meta.ui.permissions` are preserved
  as authored in the generated registry and normalized to ext-apps wire `{}` objects (omitting
  `false`) by the MCP Apps runtime sanitizer (`@netscript/ai/mcp-apps`).

Every contribution carries `apiMajor`; the versioning and deprecation rules are the spine's,
described in the
[`@netscript/devtools-core` README](https://jsr.io/@netscript/devtools-core#versioning-and-deprecation).

## Permissions

None. The package performs no IO and reads no environment, files, or network, so importing it
requires no Deno permission flags.

## Public surface

| Entry            | What it gives you                                                        |
| ---------------- | ------------------------------------------------------------------------ |
| `.`              | The `app` family contracts, authoring helpers, and the re-exported spine |
| `./contracts/v1` | The same surface, pinned to contract version 1                           |
| `./discovery`    | Contribution-factory declarations read by host discovery tooling         |

The always-current symbol list is
[`deno doc jsr:@netscript/plugin-frontend-core@<version>`](https://jsr.io/@netscript/plugin-frontend-core/doc).

## Docs

- **Plugin frontend core reference**:
  [rickylabs.github.io/netscript/reference/plugin-frontend-core/](https://rickylabs.github.io/netscript/reference/plugin-frontend-core/)
- **DevTools core reference (the shared spine)**:
  [rickylabs.github.io/netscript/reference/devtools-core/](https://rickylabs.github.io/netscript/reference/devtools-core/)
- **API docs on JSR**:
  [jsr.io/@netscript/plugin-frontend-core/doc](https://jsr.io/@netscript/plugin-frontend-core/doc)

## Compatibility

Deno only; Node.js and Bun are not tested or supported. Zod is used in examples and tests only and
is never re-exported; any Standard Schema library or a hand-written JSON Schema works as a
descriptor schema.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
