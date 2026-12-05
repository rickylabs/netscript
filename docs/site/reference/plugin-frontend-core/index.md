---
layout: layouts/base.vto
title: "@netscript/plugin-frontend-core"
---

# `@netscript/plugin-frontend-core`

Frontend contracts for NetScript plugins: the `app` payload family on the shared contribution
spine. A plugin describes its application UI as data. `defineFrontend` compiles routes, typed zone
views, schema descriptors, islands, nav entries, and procedure grants into one validated `app`
envelope; `defineAppDescriptor` builds a descriptor whose schema carries canonical `x-ns-ui` field
hints for the host to render.

The package holds contracts and pure validation only: no renderer, no framework, and no IO. The
spine (envelope, identity, zone matching, ordering, diagnosis) is re-exported from
[`@netscript/devtools-core`](../devtools-core/) unchanged, so the re-exported bindings are the same
objects.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/plugin-frontend-core` | `./mod.ts` | The `app` family contracts, authoring helpers, and the re-exported spine. |
| `@netscript/plugin-frontend-core/contracts/v1` | `./src/contracts/v1/mod.ts` | The same surface, pinned to contract version 1. |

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
      apiToken: { type: 'string', 'x-ns-ui': { title: 'Bearer Token', secret: true, widget: 'secret-field' } },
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
| `defineAppDescriptor` | function | Build one frozen `descriptor` contribution. |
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
| `FrontendRequires` | type | Host capabilities `app` contributions need. |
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
| `ProcedureContribution` | interface | A `procedure` contribution: one procedure of the plugin's own contract that the host gateway may expose to the browser. |
| `FrontendKindRegistry` | interface | Typed renderer registry a host populates at composition. |

## Descriptors and field hints

Only the `x-ns-ui` key is read. Hints are rendering metadata; the server still enforces write policy and redacts secrets.

| Symbol | Kind | Description |
| --- | --- | --- |
| `AppDescriptorContribution` | interface | A `descriptor` contribution: a schema with `x-ns-ui` hints, rendered natively by the host. |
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
| `isRedactedSecretHandle` | function | Report whether `value` is exactly a presence-only handle: a plain object with exactly the three handle fields, correctly typed, and nothing else. |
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

## Spine: envelope and negotiation

A plugin yields one envelope per payload family. The envelope carries the `(family, major)` handshake and an opaque `contributions` list; it never validates payloads.

| Symbol | Kind | Description |
| --- | --- | --- |
| `FamilyRef` | interface | The handshake key: a payload family and its major version. |
| `ContributionEnvelope` | interface | One plugin's contributions to one payload family. |
| `ContributionRequires` | interface | Host capabilities a contribution needs before it can work. |
| `ContributionBudgets` | interface | Envelope-level budgets. |
| `negotiateEnvelope` | function | Negotiate an envelope's `(family, major)` against the windows a host declares. |
| `EnvelopeNegotiation` | type | Result of `negotiateEnvelope`. |
| `EnvelopeAccepted` | interface | The envelope's family and major are inside the host's window. |
| `EnvelopeForeignFamily` | interface | The envelope belongs to a family this host does not serve; another projection owns it. |
| `EnvelopeWindowMismatch` | interface | The host serves the family but not this major; the envelope is quarantined. |
| `assertHostFamilyWindows` | function | Assert that a host declares a servable window for every family: positive integer majors, at most two of them, and consecutive when there are two (a one-major deprecation window). |
| `FamilySchemaRegistry` | interface | Registry of the payload schemas a host supports, keyed by `(family, major)`. |

## Spine: identity

The host assigns every installation an identity quartet. A contribution is addressed by its fully-qualified id, `<mountId>/<id>/v<apiMajor>`.

| Symbol | Kind | Description |
| --- | --- | --- |
| `ContributionIdentity` | interface | Identity quartet for one plugin installation. |
| `ContributionKey` | interface | The two fields of a contribution that, with a `mountId`, make its fully-qualified id. |
| `CONTRIBUTION_ID_PATTERN` | const | Pattern every contribution `id` matches: a lowercase letter, then lowercase letters, digits, or `-`. |
| `isContributionId` | function | Report whether `id` is a valid contribution slug. |
| `assertContributionKey` | function | Assert that a contribution's slug and payload major are well formed. |
| `FullyQualifiedContributionId` | type | Fully-qualified contribution id: `<mountId>/<id>/v<apiMajor>`. |
| `fullyQualifiedContributionId` | function | Derive the fully-qualified id `<mountId>/<id>/v<apiMajor>` that ordering anchors, diagnoses, and generated registries key on. |
| `IdentityClaim` | interface | One contribution as seen by `findIdentityCollisions`. |
| `IdentityCollision` | type | A generate-time identity collision; every collision is an error. |
| `DuplicateMountIdCollision` | interface | Two installations were assigned the same `mountId`. |
| `DuplicateContributionIdCollision` | interface | One installation declares the same contribution `id` twice within one family. |
| `findIdentityCollisions` | function | Find identity collisions across every installation's contributions: a `mountId` shared by two installations, or a contribution `id` repeated within one `(installation, family)`. |

## Spine: zones

Zone ids are version-suffixed (`name/vN`) and matched by exact, case-sensitive equality. A miss is always one of three diagnoses.

| Symbol | Kind | Description |
| --- | --- | --- |
| `ZoneDescriptor` | interface | One zone a host mounts. |
| `ZONE_ID_PATTERN` | const | Pattern of a version-suffixed zone id: a name, then `/v` and a positive major. |
| `ParsedZoneId` | interface | A zone id split into its name and zone-contract version. |
| `parseZoneId` | function | Split a zone id into its name and version. |
| `ZoneTargetContext` | interface | The zone a contribution targets, and the vocabulary to diagnose it against. |
| `resolveZoneTarget` | function | Resolve a contribution's target zone by exact, case-sensitive equality on the full version-suffixed id. |
| `ZoneTargetResolution` | type | Result of `resolveZoneTarget`. |
| `ZoneTargetMatched` | interface | The target exactly matches a mounted zone. |
| `ZoneTargetDiagnosed` | interface | The target matches no mounted zone; the diagnosis says why. |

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
| `ZonePlanOptions` | interface | Options for `planZoneContributions`. |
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
