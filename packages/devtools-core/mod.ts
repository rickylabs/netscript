/**
 * `@netscript/devtools-core`: the contribution spine for NetScript plugin UI and the DevTools
 * payload family.
 *
 * A plugin's frontend export yields one {@linkcode ContributionEnvelope} per payload family. The
 * host negotiates each envelope's `(family, major)` with {@linkcode negotiateEnvelope}, assigns
 * every installation a {@linkcode ContributionIdentity}, resolves each contribution's zone with
 * {@linkcode resolveZoneTarget}, and orders each zone with {@linkcode orderContributions} or
 * {@linkcode planZoneContributions}. Every outcome a host can report maps onto the six
 * {@linkcode CONTRIBUTION_DIAGNOSIS_STATES}.
 *
 * The package holds types and pure functions only: no IO, no ports, no framework dependency.
 * Registry emission belongs to the CLI and rendering belongs to the host.
 *
 * @example Order a DevTools zone
 * ```ts
 * import { DEVTOOLS_FAMILY, negotiateEnvelope, orderContributions } from '@netscript/devtools-core';
 *
 * const negotiation = negotiateEnvelope([DEVTOOLS_FAMILY], { family: 'devtools', major: 1 });
 * const ordered = orderContributions({ anchors: [] }, [
 *   { identity: { mountId: 'workers' }, id: 'queue', apiMajor: 1, fullyQualifiedId: 'workers/queue/v1' },
 *   { identity: { mountId: 'sagas' }, id: 'queue', apiMajor: 1, fullyQualifiedId: 'sagas/queue/v1' },
 * ]);
 * console.log(negotiation.outcome, ordered.map((item) => item.fullyQualifiedId));
 * ```
 *
 * @module
 */

export * from './src/contracts/v1/mod.ts';
