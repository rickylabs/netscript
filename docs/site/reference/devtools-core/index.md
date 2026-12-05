---
layout: layouts/base.vto
title: "@netscript/devtools-core"
---

# `@netscript/devtools-core`

The contribution spine for NetScript plugin UI, plus the DevTools payload family. A plugin's
frontend export yields one envelope per payload family. The host negotiates each envelope's
`(family, major)` with `negotiateEnvelope`, assigns every installation a `ContributionIdentity`,
matches each contribution's zone with `resolveZoneTarget`, and orders every zone with
`orderContributions`. Every outcome a host can report maps onto six diagnosis states.

The package holds types and pure functions only. It has no IO, no ports, and no renderer or
framework dependency. The application payload family builds on the same spine in
[`@netscript/plugin-frontend-core`](../plugin-frontend-core/), which re-exports the
family-neutral symbols unchanged.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/devtools-core` | `./mod.ts` | The spine and the DevTools family vocabulary. |
| `@netscript/devtools-core/contracts/v1` | `./src/contracts/v1/mod.ts` | The same surface, pinned to contract version 1. |

## Example

```ts
import {
  DEVTOOLS_FAILURE_POLICY,
  DEVTOOLS_ZONE_IDS,
  failsInstall,
  orderContributions,
  resolveZoneTarget,
} from '@netscript/devtools-core';

const ordered = orderContributions({ anchors: ['workers/queue-depth/v1'] }, [
  { identity: { mountId: 'sagas' }, id: 'timeline', apiMajor: 1, fullyQualifiedId: 'sagas/timeline/v1' },
  { identity: { mountId: 'workers' }, id: 'queue-depth', apiMajor: 1, fullyQualifiedId: 'workers/queue-depth/v1' },
]);
console.log(ordered.map((item) => item.fullyQualifiedId));
// ['workers/queue-depth/v1', 'sagas/timeline/v1']

const resolution = resolveZoneTarget('workers.consle/v1', {
  vocabulary: DEVTOOLS_ZONE_IDS,
  zones: DEVTOOLS_ZONE_IDS.map((id) => ({ id })),
});
if (resolution.outcome === 'diagnosed') {
  console.log(resolution.diagnosis.state, failsInstall(DEVTOOLS_FAILURE_POLICY, resolution.diagnosis.state));
  // 'unknown-zone' false
}
```

## Envelope and negotiation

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

## Identity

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

## Zones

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

## Ordering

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

## Diagnosis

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

## Errors

| Symbol | Kind | Description |
| --- | --- | --- |
| `ContributionContractError` | class | A contribution broke a spine invariant. |
| `CONTRIBUTION_CONTRACT_ERROR_CODES` | const | Machine-readable codes carried by `ContributionContractError`. |
| `ContributionContractErrorCode` | type | One of `CONTRIBUTION_CONTRACT_ERROR_CODES`. |

## DevTools family

The DevTools zone vocabulary is closed and host-owned: plugins target zones, they never create them.

| Symbol | Kind | Description |
| --- | --- | --- |
| `DEVTOOLS_FAMILY` | const | The DevTools family handshake, `{ family: 'devtools', major: 1 }`. |
| `DevToolsFamilyRef` | interface | Handshake of the DevTools family. |
| `DEVTOOLS_FAILURE_POLICY` | const | DevTools failure policy: a broken DevTools contribution never fails `plugin install` and never takes down a valid sibling envelope. |
| `DevToolsContributionBase` | interface | Fields every DevTools contribution kind extends. |
| `DEVTOOLS_ZONE_IDS` | const | The closed, host-owned DevTools zone vocabulary. |
| `DevToolsZoneId` | type | One version-suffixed DevTools zone id. |
| `DevToolsZone` | type | Alias of `DevToolsZoneId`: the closed DevTools zone vocabulary. |
| `DevToolsZoneContextMap` | interface | Binds each DevTools zone id to the typed data its panels receive. |
| `DevToolsZoneDescriptor` | interface | A zone mounted by the DevTools host. |
| `DevToolsHostDescriptor` | interface | What the DevTools host serves, as generate-time data. |
| `DEVTOOLS_KINDS` | const | The DevTools contribution kinds. |
| `DevToolsKind` | type | One DevTools contribution kind. |
| `DevToolsKindRegistry` | interface | Typed renderer registry the DevTools host populates at composition. |

## DevTools zone data

Each DevTools zone receives one typed, bounded data shape.

| Symbol | Kind | Description |
| --- | --- | --- |
| `WorkersConsoleData` | interface | Data for `'workers.console/v1'`: declared jobs and the execution feed. |
| `SagasConsoleData` | interface | Data for `'sagas.console/v1'`: saga instances, with `compensating` first-class. |
| `TriggersConsoleData` | interface | Data for `'triggers.console/v1'`: declared triggers and their firing history. |
| `StreamsConsoleData` | interface | Data for `'streams.console/v1'`: streams and per-subscriber deliveries. |
| `PluginDetailData` | interface | Data for `'plugin.detail/v1'`, scoped to the contributing plugin's `mountId`. |
| `RunDetailData` | interface | Data for `'run.detail/v1'`, scoped to one run record. |
| `DevToolsWindow` | interface | A bounded window of history rows. |
| `DevToolsProcedureId` | type | `<namespace>:<kebab-name>` procedure id from a closed, generated vocabulary. |
| `DevToolsProcedureResult` | type | Result of one host-invoked contributed read procedure. |

## DevTools UI nodes

Panels are server-rendered from a closed node tree. Links are typed targets, never raw URLs from a plugin.

| Symbol | Kind | Description |
| --- | --- | --- |
| `DEVTOOLS_UI_NODE_KINDS` | const | Every `DevToolsUiNode` discriminant. |
| `DevToolsUiNode` | type | One node of a server-rendered DevTools panel. |
| `DevToolsCell` | type | The narrow subset of nodes allowed inside a table cell. |
| `DEVTOOLS_LINK_TARGETS` | const | Every `DevToolsLink` target. |
| `DevToolsLink` | type | A typed deep-link target. |
