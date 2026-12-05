# @netscript/devtools-core

[![JSR](https://jsr.io/badges/@netscript/devtools-core)](https://jsr.io/@netscript/devtools-core)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**The contribution spine for NetScript plugin UI: family envelopes, host-assigned identity,
deterministic zone ordering, a six-state diagnosis taxonomy, and the DevTools family vocabulary.**

Every NetScript surface that renders plugin UI (the DevTools console, the application frontend)
shares one mechanism. A plugin's frontend export yields one envelope per payload family; the host
negotiates each envelope's `(family, major)`, assigns every installation an identity, matches each
contribution to a zone, and orders every zone the same way on every machine. This package is that
mechanism, as types and pure functions. It has no IO, no ports, and no renderer or framework
dependency: registry emission belongs to the CLI, and rendering belongs to the host.

## Why teams use it

- **One envelope, many families**: `ContributionEnvelope` carries a `(family, major)` contract and
  an opaque `contributions` list. The envelope never validates payloads; each family's schema does.
- **Identity that survives multiple installs**: `ContributionIdentity` separates the package, the
  plugin kind, the installation, and the mount, so two installs of one plugin never collide. A
  contribution's fully-qualified id is `<mountId>/<id>/v<apiMajor>`.
- **Ordering that never depends on the machine**: `orderContributions` places host anchors first,
  then sorts by `order` (an integer in `[-100, 100]`), mount id, contribution id, and payload major,
  comparing strings by UTF-16 code unit rather than locale. Duplicate ids and out-of-range orders
  are rejected, so the order is total.
- **Every failure has a name**: zone matching and negotiation report one of six diagnosis states,
  and each family declares whether a diagnosis fails the install or excludes one contribution.
- **A closed DevTools vocabulary**: the six DevTools zones, their data shapes, the panel and link
  kinds, and the declarative UI node tree are closed unions; a typo is a diagnosis, never a new
  zone.

## Install

```bash
deno add jsr:@netscript/devtools-core@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

Negotiate an envelope, then order one zone. The host's anchors come first; the rest sort by `order`,
then by identity:

```ts
import { DEVTOOLS_FAMILY, negotiateEnvelope, orderContributions } from '@netscript/devtools-core';

const negotiation = negotiateEnvelope([DEVTOOLS_FAMILY], { family: 'devtools', major: 1 });
console.log(negotiation.outcome); // 'accepted'

const ordered = orderContributions({ anchors: ['workers/queue-depth/v1'] }, [
  {
    identity: { mountId: 'workers' },
    id: 'jobs',
    apiMajor: 1,
    fullyQualifiedId: 'workers/jobs/v1',
    order: 10,
  },
  {
    identity: { mountId: 'workers' },
    id: 'queue-depth',
    apiMajor: 1,
    fullyQualifiedId: 'workers/queue-depth/v1',
  },
  {
    identity: { mountId: 'sagas' },
    id: 'timeline',
    apiMajor: 1,
    fullyQualifiedId: 'sagas/timeline/v1',
    order: -5,
  },
]);
console.log(ordered.map((item) => item.fullyQualifiedId));
// ['workers/queue-depth/v1', 'sagas/timeline/v1', 'workers/jobs/v1']
```

Match a contribution's zone and apply the family's failure policy. A misspelled DevTools zone
excludes that one contribution and keeps the install:

```ts
import {
  DEVTOOLS_FAILURE_POLICY,
  DEVTOOLS_ZONE_IDS,
  failsInstall,
  resolveZoneTarget,
} from '@netscript/devtools-core';

const resolution = resolveZoneTarget('workers.consle/v1', {
  vocabulary: DEVTOOLS_ZONE_IDS,
  zones: DEVTOOLS_ZONE_IDS.map((id) => ({ id })),
});
if (resolution.outcome === 'diagnosed') {
  console.log(resolution.diagnosis.state); // 'unknown-zone'
  console.log(failsInstall(DEVTOOLS_FAILURE_POLICY, resolution.diagnosis.state)); // false
}
```

## The six diagnosis states

| State                    | Meaning                                                            | Class               |
| ------------------------ | ------------------------------------------------------------------ | ------------------- |
| `unknown-zone`           | The target zone is not in the family vocabulary                    | `excluded-error`    |
| `known-but-unmounted`    | The zone exists in the vocabulary, but this host does not mount it | `info`              |
| `capacity-rejected`      | The zone or per-plugin limit was full                              | `excluded-overflow` |
| `window-mismatch`        | The envelope major is outside the host's supported window          | `quarantine`        |
| `load-failure`           | A referenced module failed to load                                 | `quarantine`        |
| `zone-contract-mismatch` | The zone name exists, but at a different version                   | `quarantine`        |

Under the `fail-install` policy, `excluded-error` and `quarantine` diagnoses fail the install. Under
`exclude-and-diagnose`, which the DevTools family uses, no diagnosis does.

## Public surface

| Entry            | What it gives you                              |
| ---------------- | ---------------------------------------------- |
| `.`              | The spine and the DevTools family vocabulary   |
| `./contracts/v1` | The same surface, pinned to contract version 1 |

| Area      | Symbols                                                                             |
| --------- | ----------------------------------------------------------------------------------- |
| Envelope  | `FamilyRef`, `ContributionEnvelope`, `negotiateEnvelope`, `assertHostFamilyWindows` |
| Identity  | `ContributionIdentity`, `fullyQualifiedContributionId`, `findIdentityCollisions`    |
| Zones     | `ZoneDescriptor`, `parseZoneId`, `resolveZoneTarget`                                |
| Ordering  | `orderContributions`, `planZoneContributions`, `CONTRIBUTION_ORDER_MIN`, `..._MAX`  |
| Diagnosis | `ContributionDiagnosis`, `CONTRIBUTION_DIAGNOSIS_STATES`, `failsInstall`            |
| DevTools  | `DEVTOOLS_FAMILY`, `DEVTOOLS_ZONE_IDS`, `DevToolsZoneContextMap`, `DevToolsUiNode`  |

The application payload family builds on this spine in
[`@netscript/plugin-frontend-core`](https://jsr.io/@netscript/plugin-frontend-core), which
re-exports the family-neutral symbols unchanged. The always-current symbol list is
[`deno doc jsr:@netscript/devtools-core@<version>`](https://jsr.io/@netscript/devtools-core/doc).

## Docs

- **DevTools core reference**:
  [rickylabs.github.io/netscript/reference/devtools-core/](https://rickylabs.github.io/netscript/reference/devtools-core/)
- **Plugin frontend core reference**:
  [rickylabs.github.io/netscript/reference/plugin-frontend-core/](https://rickylabs.github.io/netscript/reference/plugin-frontend-core/)
- **API docs on JSR**:
  [jsr.io/@netscript/devtools-core/doc](https://jsr.io/@netscript/devtools-core/doc)

## Compatibility

Plain TypeScript with one type-only dependency on the Standard Schema specification. Importable in
any TypeScript environment, including Node.js and Bun via JSR's npm compatibility.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
