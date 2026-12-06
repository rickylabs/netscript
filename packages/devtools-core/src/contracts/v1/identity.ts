/**
 * Host-assigned contribution identity and the fully-qualified contribution id.
 *
 * @module
 */

import { ContributionContractError } from './errors.ts';
import { describeValue } from './untrusted-input.ts';

/**
 * Identity quartet for one plugin installation. One string cannot serve provenance, URLs, CSS
 * scoping, and authorization, so each job gets its own field. The host assigns `installationId`
 * and `mountId`; every generated key derives from `mountId`, never from `packageName`.
 *
 * @example Two installations of one package
 * ```ts
 * import type { ContributionIdentity } from '@netscript/devtools-core';
 *
 * const east: ContributionIdentity = {
 *   packageName: '@netscript/plugin-workers',
 *   pluginKind: 'workers',
 *   installationId: 'workers-east',
 *   mountId: 'workers-east',
 * };
 * console.log(east.mountId);
 * ```
 */
export interface ContributionIdentity {
  /** Immutable package identity, for provenance and version drift: `'@netscript/plugin-workers'`. */
  readonly packageName: string;
  /** Canonical plugin kind, the installer `canonicalName` idiom: `'workers'`. */
  readonly pluginKind: string;
  /** Host-assigned at install; unique per installation. Equals `pluginKind` unless multi-instance. */
  readonly installationId: string;
  /** Host-assigned mount key; derives registry keys, routes, gateway paths, and CSS scopes. */
  readonly mountId: string;
}

/** Pattern every contribution `id` matches: a lowercase letter, then lowercase letters, digits, or `-`. */
const CONTRIBUTION_ID_PATTERN = /^[a-z][a-z0-9-]*$/;

/**
 * Fully-qualified contribution id: `<mountId>/<id>/v<apiMajor>`.
 *
 * @example A fully-qualified id
 * ```ts
 * import { type FullyQualifiedContributionId, fullyQualifiedContributionId } from '@netscript/devtools-core';
 *
 * const id: FullyQualifiedContributionId = fullyQualifiedContributionId(
 *   { mountId: 'workers' },
 *   { id: 'queue', apiMajor: 2 },
 * );
 * console.log(id); // workers/queue/v2
 * ```
 */
export type FullyQualifiedContributionId = `${string}/${string}/v${number}`;

/**
 * The two fields of a contribution that, with a `mountId`, make its fully-qualified id.
 *
 * @example Derive a fully-qualified id from a key
 * ```ts
 * import { type ContributionKey, fullyQualifiedContributionId } from '@netscript/devtools-core';
 *
 * const key: ContributionKey = { id: 'jobs', apiMajor: 1 };
 * console.log(fullyQualifiedContributionId({ mountId: 'workers' }, key)); // workers/jobs/v1
 * ```
 */
export interface ContributionKey {
  /** Contribution slug, unique within `(installation, family)`. */
  readonly id: string;
  /** Major version of the contribution's payload contract. */
  readonly apiMajor: number;
}

/**
 * Report whether `id` is a valid contribution slug: a string that starts with a lowercase letter
 * and continues with lowercase letters, digits, or `-`. A non-string is never a slug.
 *
 * @param id Candidate contribution slug.
 * @returns `true` only for a well-formed slug.
 *
 * @example Check slugs before registering them
 * ```ts
 * import { isContributionId } from '@netscript/devtools-core';
 *
 * console.log(isContributionId('queue-depth')); // true
 * console.log(isContributionId('Queue Depth')); // false
 * ```
 */
export function isContributionId(id: unknown): id is string {
  return typeof id === 'string' && CONTRIBUTION_ID_PATTERN.test(id);
}

/**
 * Derive the fully-qualified id `<mountId>/<id>/v<apiMajor>` that ordering anchors, diagnoses,
 * and generated registries key on.
 *
 * @param identity The host-assigned identity; only `mountId` is read.
 * @param contribution The contribution's slug and payload major.
 * @returns The fully-qualified contribution id.
 * @throws {ContributionContractError} When `id` breaks the slug pattern or `apiMajor` is not a
 *   positive integer (see {@linkcode assertContributionKey}), or with code
 *   `invalid-contribution-id` when `mountId` is not a non-empty segment without `/`.
 *
 * @example Two installations of one package never collide
 * ```ts
 * import { fullyQualifiedContributionId } from '@netscript/devtools-core';
 *
 * const east = fullyQualifiedContributionId({ mountId: 'workers-east' }, { id: 'jobs', apiMajor: 1 });
 * const west = fullyQualifiedContributionId({ mountId: 'workers-west' }, { id: 'jobs', apiMajor: 1 });
 * console.log(east, west); // workers-east/jobs/v1 workers-west/jobs/v1
 * ```
 */
export function fullyQualifiedContributionId(
  identity: Pick<ContributionIdentity, 'mountId'>,
  contribution: ContributionKey,
): FullyQualifiedContributionId {
  assertContributionKey(contribution);
  const { mountId } = identity;
  if (typeof mountId !== 'string' || mountId.length === 0 || mountId.includes('/')) {
    throw new ContributionContractError(
      'invalid-contribution-id',
      `mount id ${describeValue(mountId)} must be a non-empty segment without "/"`,
      contribution.id,
    );
  }
  return `${mountId}/${contribution.id}/v${contribution.apiMajor}`;
}

/**
 * Assert that a contribution's slug and payload major are well formed.
 *
 * @param contribution The contribution's slug and payload major.
 * @throws {ContributionContractError} With code `invalid-contribution-id` when `id` is missing,
 *   not a string, or breaks the slug pattern, or `invalid-api-major` when `apiMajor` is not a
 *   positive safe integer.
 *
 * @example Reject a contribution without an id
 * ```ts
 * import { assertContributionKey, ContributionContractError } from '@netscript/devtools-core';
 *
 * assertContributionKey({ id: 'jobs', apiMajor: 1 });
 * try {
 *   assertContributionKey({ id: 'Jobs', apiMajor: 1 });
 * } catch (error) {
 *   if (error instanceof ContributionContractError) console.log(error.code); // invalid-contribution-id
 * }
 * ```
 */
export function assertContributionKey(contribution: ContributionKey): void {
  if (!isContributionId(contribution.id)) {
    throw new ContributionContractError(
      'invalid-contribution-id',
      typeof contribution.id === 'string'
        ? `contribution id "${contribution.id}" must match ${CONTRIBUTION_ID_PATTERN}`
        : 'contribution id must be a string',
      typeof contribution.id === 'string' ? contribution.id : undefined,
    );
  }
  if (!Number.isSafeInteger(contribution.apiMajor) || contribution.apiMajor < 1) {
    throw new ContributionContractError(
      'invalid-api-major',
      `contribution "${contribution.id}" declares apiMajor ${
        describeValue(contribution.apiMajor)
      }; apiMajor must be a positive safe integer`,
      contribution.id,
    );
  }
}

/**
 * One contribution as seen by {@linkcode findIdentityCollisions}.
 *
 * @example Claims about to be registered
 * ```ts
 * import { findIdentityCollisions, type IdentityClaim } from '@netscript/devtools-core';
 *
 * const identity = {
 *   packageName: '@netscript/plugin-workers',
 *   pluginKind: 'workers',
 *   installationId: 'workers',
 *   mountId: 'workers',
 * };
 * const claims: readonly IdentityClaim[] = [
 *   { identity, family: 'app', id: 'jobs' },
 *   { identity, family: 'app', id: 'jobs' },
 * ];
 * console.log(findIdentityCollisions(claims)[0]?.kind); // duplicate-contribution-id
 * ```
 */
export interface IdentityClaim {
  /** The host-assigned identity of the installation that contributes it. */
  readonly identity: ContributionIdentity;
  /** The payload family the contribution belongs to. */
  readonly family: string;
  /** The contribution slug. */
  readonly id: string;
}

/**
 * A generate-time identity collision; every collision is an error.
 *
 * @example Report collisions by kind
 * ```ts
 * import { findIdentityCollisions, type IdentityCollision } from '@netscript/devtools-core';
 *
 * const collisions: readonly IdentityCollision[] = findIdentityCollisions([]);
 * for (const collision of collisions) console.log(collision.kind);
 * ```
 */
export type IdentityCollision =
  | {
    /**
     * One `installationId` was claimed with different identities: another package, plugin kind,
     * or mount. Its contribution ids are not comparable until this is resolved.
     */
    readonly kind: 'conflicting-installation';
    /** The reused installation id. */
    readonly installationId: string;
    /** Every distinct identity claimed for it, sorted by package, kind, then mount. */
    readonly identities: readonly ContributionIdentity[];
  }
  | {
    /** Two installations were assigned the same `mountId`. */
    readonly kind: 'duplicate-mount-id';
    /** The shared mount id. */
    readonly mountId: string;
    /** Every installation that claims it, sorted. */
    readonly installationIds: readonly string[];
  }
  | {
    /** One installation declares the same contribution `id` twice within one family. */
    readonly kind: 'duplicate-contribution-id';
    /** The installation that declares the duplicate. */
    readonly installationId: string;
    /** The family the duplicate lives in. */
    readonly family: string;
    /** The duplicated contribution slug. */
    readonly id: string;
  };

type CollisionOf<K extends IdentityCollision['kind']> = Extract<IdentityCollision, { kind: K }>;

/**
 * Find identity collisions across every installation's contributions, in this order:
 *
 * 1. an `installationId` claimed with conflicting provenance or mount assignments;
 * 2. a `mountId` shared by two installations;
 * 3. a contribution `id` repeated within one `(installation, family)`, compared only for
 *    installations whose identity is consistent.
 *
 * Each group is sorted, so the result is identical for any input order.
 *
 * @param claims Every contribution the host is about to register.
 * @returns The collisions, empty when identities are sound.
 *
 * @example Two installations share one mount
 * ```ts
 * import { type ContributionIdentity, findIdentityCollisions } from '@netscript/devtools-core';
 *
 * const install = (installationId: string): ContributionIdentity => ({
 *   packageName: '@netscript/plugin-workers',
 *   pluginKind: 'workers',
 *   installationId,
 *   mountId: 'workers',
 * });
 * const collisions = findIdentityCollisions([
 *   { identity: install('workers-a'), family: 'app', id: 'jobs' },
 *   { identity: install('workers-b'), family: 'app', id: 'jobs' },
 * ]);
 * console.log(collisions.map((collision) => collision.kind)); // ['duplicate-mount-id']
 * ```
 */
export function findIdentityCollisions(
  claims: readonly IdentityClaim[],
): readonly IdentityCollision[] {
  const identitiesByInstallation = new Map<string, Map<string, ContributionIdentity>>();
  for (const { identity } of claims) {
    const identities = identitiesByInstallation.get(identity.installationId) ?? new Map();
    const snapshot: ContributionIdentity = {
      packageName: identity.packageName,
      pluginKind: identity.pluginKind,
      installationId: identity.installationId,
      mountId: identity.mountId,
    };
    identities.set(identityKey(snapshot), snapshot);
    identitiesByInstallation.set(identity.installationId, identities);
  }
  const conflicting = new Set<string>();
  const installationCollisions: CollisionOf<'conflicting-installation'>[] = [];
  for (const [installationId, identities] of identitiesByInstallation) {
    if (identities.size < 2) continue;
    conflicting.add(installationId);
    installationCollisions.push({
      kind: 'conflicting-installation',
      installationId,
      identities: [...identities.values()].sort(compareIdentities),
    });
  }
  installationCollisions.sort((a, b) => compareCodeUnits(a.installationId, b.installationId));

  const installationsByMount = new Map<string, Set<string>>();
  const seenIds = new Set<string>();
  const duplicateIds = new Map<string, CollisionOf<'duplicate-contribution-id'>>();

  for (const claim of claims) {
    const { mountId, installationId } = claim.identity;
    const installations = installationsByMount.get(mountId) ?? new Set<string>();
    installations.add(installationId);
    installationsByMount.set(mountId, installations);

    if (conflicting.has(installationId)) continue;
    const key = JSON.stringify([installationId, claim.family, claim.id]);
    if (seenIds.has(key)) {
      duplicateIds.set(key, {
        kind: 'duplicate-contribution-id',
        installationId,
        family: claim.family,
        id: claim.id,
      });
    }
    seenIds.add(key);
  }

  const mountCollisions: CollisionOf<'duplicate-mount-id'>[] = [...installationsByMount]
    .filter(([, installations]) => installations.size > 1)
    .map(([mountId, installations]) => ({
      kind: 'duplicate-mount-id' as const,
      mountId,
      installationIds: [...installations].sort(compareCodeUnits),
    }))
    .sort((a, b) => compareCodeUnits(a.mountId, b.mountId));
  const idCollisions = [...duplicateIds.values()].sort((a, b) =>
    compareFields(a, b, ['installationId', 'family', 'id'])
  );

  return [...installationCollisions, ...mountCollisions, ...idCollisions];
}

/** Order identities by package, then plugin kind, then mount, each by code unit. */
function compareIdentities(a: ContributionIdentity, b: ContributionIdentity): number {
  return compareFields(a, b, ['packageName', 'pluginKind', 'mountId']);
}

/** Compare string fields in sequence by code unit; the first difference decides. */
function compareFields<K extends string>(
  a: Readonly<Record<K, string>>,
  b: Readonly<Record<K, string>>,
  keys: readonly K[],
): number {
  for (const key of keys) {
    const order = compareCodeUnits(a[key], b[key]);
    if (order !== 0) return order;
  }
  return 0;
}

function identityKey(identity: ContributionIdentity): string {
  return JSON.stringify([identity.packageName, identity.pluginKind, identity.mountId]);
}

/**
 * Compare two strings by UTF-16 code unit, never by locale collation.
 *
 * @param a Left operand.
 * @param b Right operand.
 * @returns A negative number, zero, or a positive number.
 */
export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
