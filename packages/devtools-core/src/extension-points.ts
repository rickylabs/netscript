/**
 * Extension-points manifest for `@netscript/devtools-core`.
 *
 * Open this file first when asked "where do I add a new variant?". It is a discoverability
 * document, not the public barrel (`mod.ts` is). The package owns two extension axes, both as
 * contracts only; hosts implement and populate them at their composition root.
 *
 * | Axis | Contract | Add a variant by |
 * | --- | --- | --- |
 * | Payload families | {@linkcode FamilySchemaRegistry} | registering a Standard Schema per `(family, major)` on the host |
 * | DevTools kinds | {@linkcode DevToolsKindRegistry} | adding the kind to `DEVTOOLS_KINDS` in a host release and registering its renderer |
 *
 * Zones are deliberately not an axis: the zone vocabulary is closed and host-owned
 * (`DEVTOOLS_ZONE_IDS`), so plugins petition for a zone and the host adds it.
 *
 * @module
 */

export type { FamilySchemaRegistry } from './contracts/v1/envelope.ts';
export type { DevToolsKindRegistry } from './contracts/v1/devtools-family.ts';
