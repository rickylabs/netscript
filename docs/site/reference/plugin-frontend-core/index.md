---
layout: layouts/base.vto
title: '@netscript/plugin-frontend-core'
---

# `@netscript/plugin-frontend-core`

Frontend contracts for NetScript plugins: the `app` payload family on the shared contribution spine.
A plugin describes its application UI as data. `defineFrontend` compiles routes, typed zone views,
schema descriptors, islands, nav entries, and procedure requests into one validated `app` envelope;
`defineAppDescriptor` builds a descriptor whose schema carries canonical `x-ns-ui` field hints for
the host to render.

The package holds contracts and pure validation only: no renderer, no framework, and no IO. The
spine (envelope, identity, zone matching, ordering, diagnosis) is re-exported from
[`@netscript/devtools-core`](/reference/devtools-core/) unchanged, so the re-exported bindings are the same
objects.

## Sub-path exports

| Export                                         | Entrypoint                  | Purpose                                                                   |
| ---------------------------------------------- | --------------------------- | ------------------------------------------------------------------------- |
| `@netscript/plugin-frontend-core`              | `./mod.ts`                  | The `app` family contracts, authoring helpers, and the re-exported spine. |
| `@netscript/plugin-frontend-core/contracts/v1` | `./src/contracts/v1/mod.ts` | The same surface, pinned to contract version 1.                           |
| `@netscript/plugin-frontend-core/discovery`    | `./src/discovery.ts`        | Contribution-factory declarations for host discovery tooling.             |

## Example

```ts
import {
  createRedactedSecretHandle,
  defineAppDescriptor,
  defineFrontend,
  readNsUiFieldHints,
} from '@netscript/plugin-frontend-core';

const endpoint = defineAppDescriptor({
  id: 'webhook-endpoint',
  apiMajor: 1,
  title: 'Webhook Endpoint',
  zone: 'pipeline.inspector.sections/v1',
  schema: {
    type: 'object',
    properties: {
      apiToken: {
        type: 'string',
        'x-ns-ui': { title: 'Bearer Token', secret: true, widget: 'secret-field' },
      },
    },
  },
});
const frontend = defineFrontend({ pluginKind: 'webhooks', descriptors: [endpoint] });
console.log(frontend.contract); // { family: 'app', major: 1 }

const hints = readNsUiFieldHints({ 'x-ns-ui': { secret: true, widget: 'secret-field' } });
console.log(hints?.widget); // 'secret-field'
console.log(createRedactedSecretHandle(true).isSet); // true
```

## Authoring

| Symbol | Kind | Description |
| --- | --- | --- |
| `defineFrontend` | function | Compile a keyed definition into one frozen `app` envelope. |
| `FrontendDefinition` | interface | The keyed authoring form of one plugin's `app` contributions. |
| `defineAppDescriptor` | function | Build one frozen `descriptor` contribution from a plain input object. |
| `AppDescriptorInput` | type | Input to `defineAppDescriptor`: a descriptor without its `kind`. |

## The app family

| Symbol | Kind | Description |
| --- | --- | --- |
| `APP_FAMILY` | const | The `app` family handshake, `{ family: 'app', major: 1 }`. |
| `AppFamilyRef` | interface | Handshake of the `app` family. |
| `APP_FAILURE_POLICY` | const | `app` failure policy: a broken manifest pointer, schema error, bad zone, window mismatch, broken module, out-of-range order, or duplicate id fails `generate` / `plugin install`, and the staged replace-set rolls back. |
| `AppContributionBase` | interface | Fields every `app` contribution kind extends. |
| `AppContributionEnvelope` | interface | An envelope of the `app` family. |
| `AppHostDescriptor` | interface | What one `app` host serves, as generate-time data. |
| `FrontendRequires` | interface | Host capabilities `app` contributions request. |
| `FrontendBudgets` | interface | `app` budgets. |
| `ModuleRef` | type | A package-relative export of the contributing plugin: `'./frontend/loaders/jobs'`. |

## Zones

Each context-bearing zone id maps to the JSON-serializable context its views and loaders receive.

| Symbol | Kind | Description |
| --- | --- | --- |
| `APP_ZONE_IDS` | const | Every context-bearing `app` zone id. |
| `AppZoneId` | type | One context-bearing `app` zone id. |
| `AppZoneContextMap` | interface | Binds each `app` zone id to the JSON-serializable context its contributions receive. |
| `DashboardZoneWireContext` | interface | Context for `'app.dashboard.panels/v1'`: the app's dashboard. |
| `NavSpacesWireContext` | interface | Context for `'nav.spaces/v1'`: the workspace switcher. |
| `PipelineInspectorWireContext` | interface | Context for `'pipeline.inspector.sections/v1'`: the inspector of one pipeline node. |
| `RunDetailWireContext` | interface | Context for `'run.detail.panels/v1'`: the detail page of one run. |
| `ReviewDetailWireContext` | interface | Context for `'review.detail.body/v1'`: the body of one review. |
| `DatasetDetailWireContext` | interface | Context for `'dataset.detail.panels/v1'`: the detail page of one dataset. |
| `APP_NAV_ZONE_IDS` | const | Every navigation zone a `nav` contribution may target. |
| `AppNavZoneId` | type | One navigation zone id. |
| `ZoneContribution` | interface | A `zone` contribution: a view rendered into one typed host zone. |
| `ZoneDataLoader` | type | Signature of the data loader a zone contribution's `loaderExport` module exports. |

## Contribution kinds

| Symbol | Kind | Description |
| --- | --- | --- |
| `APP_CONTRIBUTION_KINDS` | const | The closed list of `app` contribution kinds. |
| `AppContributionKind` | type | One `app` contribution kind. |
| `AppContributionKindMap` | interface | Maps each `app` kind to its contribution interface. |
| `RouteContribution` | interface | A `route` contribution: a page under the plugin's host-assigned mount. |
| `IslandContribution` | interface | An `island` contribution: a client component the host's build includes. |
| `NavContribution` | interface | A `nav` contribution: one navigation entry. |
| `NavTarget` | type | Where a `nav` entry points. |
| `ProcedureContribution` | interface | A `procedure` contribution: a request that the host gateway expose one procedure of the plugin's own contract to the browser. |
| `A2uiCatalogUri` | type | Globally unique A2UI v1.0 catalog URI supporting both standard A2UI 1.0 `https://` catalog URLs and custom NetScript plugin `a2ui://` URIs. |
| `A2uiCatalogContribution` | interface | An `a2ui-catalog` contribution: declares a plugin's globally unique A2UI v1.0 catalog URI, schema export, optional macro/renderer exports, and secret-checked metadata. |
| `McpAppResourceUri` | type | Globally unique `ui://` URI identifying an MCP App HTML resource. |
| `MCP_APP_CSP_KEYS` | const | Closed list of CSP directive keys accepted on an MCP App resource's `_meta.ui.csp`. |
| `MCP_APP_PERMISSION_KEYS` | const | Closed list of browser permission keys accepted on an MCP App resource's `_meta.ui.permissions`. |
| `McpAppResourceCsp` | interface | Content Security Policy origin allowlists declared on an MCP App resource's `_meta.ui.csp`. |
| `McpAppResourcePermissions` | interface | Sandbox browser permissions declared on an MCP App resource's `_meta.ui.permissions`; boolean flags are preserved in the generated registry and normalized to ext-apps wire `{}` objects by the MCP Apps runtime sanitizer. |
| `McpAppResourceUiMeta` | interface | Resource-level `_meta.ui` security and rendering metadata on an `McpAppResourceContribution`. |
| `McpAppResourceMeta` | interface | Author-facing `_meta` envelope carried by an `McpAppResourceContribution` (permission booleans are preserved as authored in the generated registry and normalized at runtime). |
| `McpAppResourceContribution` | interface | An `mcp-app-resource` contribution: declares a plugin's globally unique `ui://` MCP App HTML resource, JS/TS `htmlAssetExport` (`export default "<!doctype html>..."`), `_meta.ui` CSP/permissions, optional procedure binding, and metadata. |
| `isValidA2uiCatalogUri` | function | Report whether a value is a valid A2UI v1.0 catalog URI (`https://...` standard A2UI 1.0 catalog URL or `a2ui://...` custom plugin catalog URI). |
| `assertValidA2uiCatalogUri` | function | Assert that a value is a valid A2UI v1.0 catalog URI (`https://...` or `a2ui://...`). |
| `isValidMcpAppResourceUri` | function | Report whether a value is a valid `ui://` MCP App resource URI. |
| `assertValidMcpAppResourceUri` | function | Assert that a value is a valid `ui://` MCP App resource URI. |
| `assertValidMcpAppResourceMeta` | function | Validate an MCP App resource's optional `_meta` block (`_meta.ui.csp`, `_meta.ui.permissions`, `_meta.ui.prefersBorder`, `_meta.ui.domain`) fail-closed. |
| `FrontendKindRegistry` | interface | Typed renderer registry a host populates at composition. |

### Agent UI URI uniqueness and HTML asset contract

- **Global URI uniqueness:** `catalogUri` (across `a2ui-catalog`) and `resourceUri` (across `mcp-app-resource`) must be globally unique across all installed frontend mounts. Duplicate claims within one plugin, across plugins, or across multiple mounts of the same package fail closed in `defineFrontend` and the CLI emitter and quarantine in `plugin doctor`. Multi-installable plugins must parameterize or assign distinct URIs per mount rather than re-claiming a static URI.
- **HTML asset module contract:** `htmlAssetExport` must resolve to a JS/TS module (`.ts`, `.mts`, `.tsx`, `.js`, `.mjs`, `.jsx`) whose `default` export is the HTML string (`export default "<!doctype html>..."`). Raw `.html`/`.htm` export targets are rejected fail-closed at emit and doctor time, and generated `frontend.check.ts` statically verifies `default: string`.

## Descriptors and field hints

Only the `x-ns-ui` key is read. Hints are rendering metadata; the server still enforces write policy and redacts secrets.

| Symbol | Kind | Description |
| --- | --- | --- |
| `AppDescriptorContribution` | interface | A `descriptor` contribution: a schema with `x-ns-ui` hints, rendered natively by the host. |
| `DescriptorTarget` | type | Where a descriptor renders: a typed `app` zone, or the inspector sections anchor. |
| `INSPECTOR_SECTIONS_TARGET` | const | The inspector sections anchor. |
| `DescriptorSchema` | type | The schema a descriptor carries: a Standard Schema or a JSON Schema document. |
| `DescriptorJsonSchema` | type | A JSON Schema document, as produced by `z.toJSONSchema()` or authored by hand. |
| `DescriptorTabSpec` | interface | A typed dock tab a descriptor adds to the inspector. |
| `NS_UI_KEY` | const | The only schema key NetScript reads field hints from. |
| `NS_UI_WIDGET_HINTS` | const | Every widget a field hint may request. |
| `NsUiWidgetHint` | type | One widget hint. |
| `NsUiFieldHints` | interface | Field hints read from `x-ns-ui`. |
| `readNsUiFieldHints` | function | Read the canonical field hints from one JSON Schema node. |

## Secrets

A secret crosses to the browser only as a presence-only handle. Edits come back as a write-only submission.

| Symbol | Kind | Description |
| --- | --- | --- |
| `REDACTED_SECRET_SENTINEL` | const | The sentinel every redacted secret handle carries. |
| `RedactedSecretHandle` | interface | The browser-visible stand-in for a secret: exactly three fields, none derived from the secret's value. |
| `createRedactedSecretHandle` | function | Create a frozen presence-only handle. |
| `isRedactedSecretHandle` | function | Report whether `value` is exactly a presence-only handle: a plain object whose own properties are exactly the three handle fields, each an enumerable data property with the right value. |
| `snapshotRedactedSecretHandle` | function | Re-create a received handle as a fresh, frozen, canonical handle before serializing it. |
| `assertNoUnredactedMetadataSecrets` | function | Assert fail-closed that contribution metadata contains no unredacted secret values, secret-shaped property keys, sensitive credential fields, unredacted wrappers, or malformed secret handles (without echoing secret material or secret-shaped keys). |
| `SECRET_FIELD_SUBMISSION_MODES` | const | Every `SecretFieldSubmission` mode. |
| `SecretFieldSubmission` | type | Server-side interpretation of a write-only secret field, the union `resolveSecretFieldSubmission` from `@netscript/fresh-ui/interactive` returns. |

## Plugin catalog

| Symbol | Kind | Description |
| --- | --- | --- |
| `FrontendPluginCatalog` | interface | Read access to the catalog. |
| `FrontendPluginCatalogEntry` | interface | One installation in the catalog. |
| `PLUGIN_HEALTH_STATUSES` | const | Every `PluginHealthStatus`. |
| `PluginHealthStatus` | type | A plugin's observed health. |

## Portable loaders

| Symbol | Kind | Description |
| --- | --- | --- |
| `PortableRouteDataContext` | interface | What a portable route loader receives. |
| `PortableHandlerResult` | type | What a portable route loader returns: data to render, or a redirect. |
| `PortableRouteLoader` | type | Signature of the loader a `route` contribution's `loaderExport` module exports. |

## Discovery

Host tooling reads these declarations from `@netscript/plugin-frontend-core/discovery`. Frontend contributions are found through the manifest frontend pointer, so the frontend factories declare no registry axis.

| Symbol | Kind | Description |
| --- | --- | --- |
| `NETSCRIPT_CONTRIBUTION_BUILDERS` | const | Registry axes for exported factories; null excludes values without a contribution id. |

## Spine: envelope and negotiation

A plugin yields one envelope per payload family. The envelope carries the `(family, major)` handshake and an opaque `contributions` list; it never validates payloads. Negotiation is host-wide: a family no projection serves is quarantined. Routing then sends an accepted envelope to the projection that renders it.

| Symbol | Kind | Description |
| --- | --- | --- |
| `FamilyRef` | interface | The handshake key: a payload family and its major version. |
| `assertFamilyRef` | function | Assert that `value` is a well-formed handshake: an object whose own data properties hold a non-empty `family` string and a positive safe-integer `major`. |
| `ContributionEnvelope` | interface | One plugin's contributions to one payload family. |
| `ContributionRequires` | interface | Host capabilities a contribution needs before it can work. |
| `ContributionProcedureReference` | interface | A static reference to one procedure a contribution requests: a module and a named export, never a serialized function. |
| `ContributionBudgets` | interface | Envelope-level budgets. |
| `negotiateEnvelope` | function | Negotiate an envelope's `(family, major)` against every window the host serves, across all of its projections. |
| `EnvelopeNegotiation` | type | Result of `negotiateEnvelope`: host-wide acceptance, or a quarantine. |
| `routeEnvelope` | function | Route an envelope to one host projection. |
| `EnvelopeProjection` | interface | The windows one host projection renders, and the windows its sibling projections render. |
| `EnvelopeRoute` | type | Result of `routeEnvelope`: a host-wide negotiation, or `foreign-family` when a sibling projection of the host serves the envelope. |
| `assertHostFamilyWindows` | function | Assert that a host declares a servable window for every family: well-formed handshakes (plain records) with positive safe-integer majors, no window declared twice, at most two majors per family, and consecutive when there are two (a one-major deprecation window). |
| `FamilySchemaRegistry` | interface | Registry of the payload schemas a host supports, keyed by `(family, major)`. |

## Spine: identity

The host assigns every installation an identity quartet. A contribution is addressed by its fully-qualified id, `<mountId>/<id>/v<apiMajor>`.

| Symbol | Kind | Description |
| --- | --- | --- |
| `ContributionIdentity` | interface | Identity quartet for one plugin installation. |
| `ContributionKey` | interface | The two fields of a contribution that, with a `mountId`, make its fully-qualified id. |
| `isContributionId` | function | Report whether `id` is a valid contribution slug: a string that starts with a lowercase letter and continues with lowercase letters, digits, or `-`. |
| `assertContributionKey` | function | Assert that a contribution's slug and payload major are well formed. |
| `FullyQualifiedContributionId` | type | Fully-qualified contribution id: `<mountId>/<id>/v<apiMajor>`. |
| `fullyQualifiedContributionId` | function | Derive the fully-qualified id `<mountId>/<id>/v<apiMajor>` that ordering anchors, diagnoses, and generated registries key on. |
| `IdentityClaim` | interface | One contribution as seen by `findIdentityCollisions`. |
| `IdentityCollision` | type | A generate-time identity collision; every collision is an error. |
| `findIdentityCollisions` | function | Find identity collisions across every installation's contributions, in this order: |

## Spine: zones

Zone ids are version-suffixed (`name/vN`) and matched by exact, case-sensitive equality. A miss is always one of three diagnoses. A host mounts at most two consecutive versions of one zone.

| Symbol | Kind | Description |
| --- | --- | --- |
| `ZoneDescriptor` | interface | One zone a host mounts. |
| `parseZoneId` | function | Split a zone id into its name and version. |
| `assertHostZoneWindows` | function | Assert that a host's mounted zones are servable, at host composition: every id is a version-suffixed zone id, no id is mounted twice, and each zone name serves at most two consecutive versions (a one-version deprecation window). |
| `ZoneTargetContext` | interface | The zone a contribution targets, and the vocabulary to diagnose it against. |
| `resolveZoneTarget` | function | Resolve a contribution's target zone by exact, case-sensitive equality on the full version-suffixed id. |
| `ZoneTargetResolution` | type | Result of `resolveZoneTarget`: the matched zone, or the diagnosis to record. |

## Spine: ordering

Anchored contributions come first, in anchor order. The rest sort by `order`, then mount id, contribution id, and payload major, comparing strings by UTF-16 code unit.

| Symbol | Kind | Description |
| --- | --- | --- |
| `CONTRIBUTION_ORDER_MIN` | const | Lowest allowed `order` hint. |
| `CONTRIBUTION_ORDER_MAX` | const | Highest allowed `order` hint. |
| `DEFAULT_LIMIT_PER_PLUGIN` | const | Default per-zone, per-plugin volume cap when the host sets no `limitPerPlugin`. |
| `ResolvedContribution` | interface | A contribution after the host has assigned its identity, as ordering consumes it. |
| `assertContributionOrder` | function | Assert that an order hint is an integer in `[-100, 100]`. |
| `orderContributions` | function | Order the contributions of one zone. |
| `planZoneContributions` | function | Order one zone, then apply the per-plugin limit and the zone capacity. |
| `ZonePlan` | interface | The deterministic outcome of ordering and capping one zone. |

## Spine: diagnosis

Every outcome a host reports is one of six states. Each family declares a failure policy that decides whether a diagnosis fails the install.

| Symbol | Kind | Description |
| --- | --- | --- |
| `CONTRIBUTION_DIAGNOSIS_STATES` | const | The six diagnosis states, in precedence order. |
| `ContributionDiagnosisState` | type | One of the six `CONTRIBUTION_DIAGNOSIS_STATES`. |
| `CONTRIBUTION_DIAGNOSIS_CLASS` | const | The class of every diagnosis state. |
| `ContributionDiagnosisClass` | type | How a host treats a diagnosed contribution. |
| `ContributionDiagnosis` | type | One diagnosis record; exactly one arm per `ContributionDiagnosisState`. |
| `UnknownZoneDiagnosis` | interface | The target zone's name matches neither the family vocabulary nor any host zone (a typo). |
| `KnownButUnmountedDiagnosis` | interface | The zone is valid for the family but this host does not mount it; the contribution is skipped. |
| `CapacityRejectedDiagnosis` | interface | The contribution lost a deterministic capacity cut; the winners are named. |
| `WindowMismatchDiagnosis` | interface | The envelope's `(family, major)` lies outside the host's supported window. |
| `LoadFailureDiagnosis` | interface | A staged check or import failed for the contribution's modules. |
| `ZoneContractMismatchDiagnosis` | interface | The zone name is known, but the contribution targets a zone-contract version the host does not serve. |
| `FamilyFailurePolicy` | type | Host-owned failure policy for one payload family. |
| `failsInstall` | function | Decide whether a diagnosis fails the install under a family's policy. |

## Spine: errors

| Symbol | Kind | Description |
| --- | --- | --- |
| `ContributionContractError` | class | A contribution broke a spine invariant. |
| `CONTRIBUTION_CONTRACT_ERROR_CODES` | const | Machine-readable codes carried by `ContributionContractError`. |
| `ContributionContractErrorCode` | type | One of `CONTRIBUTION_CONTRACT_ERROR_CODES`. |
