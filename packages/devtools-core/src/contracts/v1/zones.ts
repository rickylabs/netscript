/**
 * Host zone descriptors and exact zone-target matching.
 *
 * @module
 */

import type {
  KnownButUnmountedDiagnosis,
  UnknownZoneDiagnosis,
  ZoneContractMismatchDiagnosis,
} from './diagnosis.ts';
import { assertConsecutiveWindow } from './envelope.ts';
import { ContributionContractError } from './errors.ts';
import { describeValue } from './untrusted-input.ts';

/**
 * One zone a host mounts. Zones are host data: adding a zone is a data change, not a contract
 * change.
 *
 * @example A capped zone with one host anchor
 * ```ts
 * import type { ZoneDescriptor } from '@netscript/devtools-core';
 *
 * const zone: ZoneDescriptor = {
 *   id: 'workers.console/v1',
 *   capacity: 4,
 *   anchors: ['workers/queue/v1'],
 * };
 * console.log(zone.anchors); // ['workers/queue/v1']
 * ```
 */
export interface ZoneDescriptor {
  /** Version-suffixed, host-owned id: `<zoneName>/v<major>`, for example `'workers.console/v1'`. */
  readonly id: string;
  /** Maximum contributions the zone renders; the deterministic overflow is `capacity-rejected`. */
  readonly capacity?: number;
  /**
   * Host-curated order pins as fully-qualified ids (`<mountId>/<id>/v<apiMajor>`). Anchored
   * contributions render first, in this sequence.
   */
  readonly anchors?: readonly string[];
}

/** Pattern of a version-suffixed zone id: a name, then `/v` and a positive major. */
const ZONE_ID_PATTERN = /^(.+)\/v([1-9][0-9]*)$/;

/**
 * Split a zone id into its name and version.
 *
 * @param id Candidate zone id.
 * @returns The parsed id, or `undefined` when `id` carries no `/v<major>` suffix or the major is
 *   not a safe integer (a major that would round or overflow is never a zone version).
 *
 * @example Split a zone id
 * ```ts
 * import { parseZoneId } from '@netscript/devtools-core';
 *
 * console.log(parseZoneId('workers.console/v1')); // { name: 'workers.console', version: 1 }
 * console.log(parseZoneId('workers.console')); // undefined
 * ```
 */
export function parseZoneId(
  id: string,
): { readonly name: string; readonly version: number } | undefined {
  if (typeof id !== 'string') return undefined;
  const match = ZONE_ID_PATTERN.exec(id);
  if (!match) return undefined;
  const version = Number(match[2]);
  if (!Number.isSafeInteger(version)) return undefined;
  return { name: match[1], version };
}

/**
 * Assert that a host's mounted zones are servable, at host composition: every id is a
 * version-suffixed zone id, no id is mounted twice, and each zone name serves at most two
 * consecutive versions (a one-version deprecation window).
 *
 * @param zones The zones a host mounts.
 * @throws {ContributionContractError} With code `invalid-zone-window`.
 *
 * @example A gap between zone versions is rejected
 * ```ts
 * import { assertHostZoneWindows, ContributionContractError } from '@netscript/devtools-core';
 *
 * assertHostZoneWindows([{ id: 'example/v1' }, { id: 'example/v2' }]);
 * try {
 *   assertHostZoneWindows([{ id: 'example/v1' }, { id: 'example/v3' }]);
 * } catch (error) {
 *   if (error instanceof ContributionContractError) console.log(error.code); // invalid-zone-window
 * }
 * ```
 */
export function assertHostZoneWindows(zones: readonly ZoneDescriptor[]): void {
  const seen = new Set<string>();
  const versionsByName = new Map<string, number[]>();
  for (const zone of zones) {
    const parsed = parseZoneId(zone.id);
    if (!parsed) {
      throw new ContributionContractError(
        'invalid-zone-window',
        `zone ${describeValue(zone.id)} must be "<zoneName>/v<major>" with a safe-integer major`,
        typeof zone.id === 'string' ? zone.id : undefined,
      );
    }
    if (seen.has(zone.id)) {
      throw new ContributionContractError(
        'invalid-zone-window',
        `zone "${zone.id}" is mounted more than once`,
        zone.id,
      );
    }
    seen.add(zone.id);
    versionsByName.set(parsed.name, [...(versionsByName.get(parsed.name) ?? []), parsed.version]);
  }
  for (const [name, versions] of versionsByName) {
    assertConsecutiveWindow(name, versions, 'invalid-zone-window');
  }
}

/**
 * The zone a contribution targets, and the vocabulary to diagnose it against.
 *
 * @example Resolve a target against one host
 * ```ts
 * import { resolveZoneTarget, type ZoneTargetContext } from '@netscript/devtools-core';
 *
 * const context: ZoneTargetContext = {
 *   vocabulary: ['workers.console/v1', 'sagas.console/v1'],
 *   zones: [{ id: 'workers.console/v1' }],
 * };
 * console.log(resolveZoneTarget('workers.console/v1', context).outcome); // matched
 * ```
 */
export interface ZoneTargetContext {
  /** The family's full closed zone vocabulary (every version-suffixed id the family defines). */
  readonly vocabulary: readonly string[];
  /** The zones this host mounts. */
  readonly zones: readonly ZoneDescriptor[];
}

/**
 * Result of {@linkcode resolveZoneTarget}: the matched zone, or the diagnosis to record.
 *
 * @example Record a diagnosis for an unmatched target
 * ```ts
 * import { resolveZoneTarget, type ZoneTargetResolution } from '@netscript/devtools-core';
 *
 * const resolution: ZoneTargetResolution = resolveZoneTarget('workers.console/v2', {
 *   vocabulary: ['workers.console/v1'],
 *   zones: [{ id: 'workers.console/v1' }],
 * });
 * if (resolution.outcome === 'diagnosed') console.log(resolution.diagnosis.state);
 * // zone-contract-mismatch
 * ```
 */
export type ZoneTargetResolution =
  | {
    /** The target exactly matches a mounted zone. */
    readonly outcome: 'matched';
    /** The matched zone. */
    readonly zone: ZoneDescriptor;
  }
  | {
    /** The target matches no mounted zone. */
    readonly outcome: 'diagnosed';
    /** The diagnosis to record. */
    readonly diagnosis:
      | UnknownZoneDiagnosis
      | KnownButUnmountedDiagnosis
      | ZoneContractMismatchDiagnosis;
  };

/**
 * Resolve a contribution's target zone by exact, case-sensitive equality on the full
 * version-suffixed id. There is no prefix match and no highest-version fallback. Without an exact
 * match, the diagnosis is chosen in order:
 *
 * 1. the full id is in the family vocabulary but not mounted: `known-but-unmounted`;
 * 2. the name matches neither the vocabulary nor a mounted zone: `unknown-zone`;
 * 3. the name is known but the version is not served: `zone-contract-mismatch`.
 *
 * @param target The zone id the contribution targets.
 * @param context The family vocabulary and the host's mounted zones.
 * @returns The match, or the diagnosis to record.
 * @throws {ContributionContractError} With code `invalid-zone-window` when the mounted zones fail
 *   {@linkcode assertHostZoneWindows}.
 *
 * @example Four distinct outcomes
 * ```ts
 * import { resolveZoneTarget } from '@netscript/devtools-core';
 *
 * const context = {
 *   vocabulary: ['workers.console/v1', 'sagas.console/v1'],
 *   zones: [{ id: 'workers.console/v1' }],
 * };
 * console.log(resolveZoneTarget('workers.console/v1', context).outcome); // matched
 * for (const target of ['sagas.console/v1', 'workers.consle/v1', 'workers.console/v2']) {
 *   const resolution = resolveZoneTarget(target, context);
 *   if (resolution.outcome === 'diagnosed') console.log(resolution.diagnosis.state);
 * }
 * // known-but-unmounted, unknown-zone, zone-contract-mismatch
 * ```
 */
export function resolveZoneTarget(
  target: string,
  context: ZoneTargetContext,
): ZoneTargetResolution {
  assertHostZoneWindows(context.zones);
  const zone = context.zones.find((candidate) => candidate.id === target);
  if (zone) return { outcome: 'matched', zone };
  if (context.vocabulary.includes(target)) {
    return { outcome: 'diagnosed', diagnosis: { state: 'known-but-unmounted', zone: target } };
  }

  const parsed = parseZoneId(target);
  const knownNames = new Set(
    [...context.vocabulary, ...context.zones.map((candidate) => candidate.id)]
      .map((id) => parseZoneId(id)?.name)
      .filter((name): name is string => name !== undefined),
  );
  if (!parsed || !knownNames.has(parsed.name)) {
    return { outcome: 'diagnosed', diagnosis: { state: 'unknown-zone', zone: target } };
  }

  const servedVersions = [
    ...new Set(
      context.zones
        .map((candidate) => parseZoneId(candidate.id))
        .filter((candidate): candidate is { readonly name: string; readonly version: number } =>
          candidate?.name === parsed.name
        )
        .map((candidate) => candidate.version),
    ),
  ].sort((a, b) => a - b);
  return {
    outcome: 'diagnosed',
    diagnosis: {
      state: 'zone-contract-mismatch',
      zone: target,
      zoneName: parsed.name,
      declaredVersion: parsed.version,
      servedVersions,
    },
  };
}
