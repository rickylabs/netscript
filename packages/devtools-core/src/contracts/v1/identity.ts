/**
 * Host-assigned contribution identity and the fully-qualified contribution id.
 *
 * @module
 */

import { ContributionContractError } from './errors.ts';

/**
 * Identity quartet for one plugin installation. One string cannot serve provenance, URLs, CSS
 * scoping, and authorization, so each job gets its own field. The host assigns `installationId`
 * and `mountId`; every generated key derives from `mountId`, never from `packageName`.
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
export const CONTRIBUTION_ID_PATTERN: RegExp = /^[a-z][a-z0-9-]*$/;

/** Fully-qualified contribution id: `<mountId>/<id>/v<apiMajor>`. */
export type FullyQualifiedContributionId = `${string}/${string}/v${number}`;

/** The two fields of a contribution that, with a `mountId`, make its fully-qualified id. */
export interface ContributionKey {
  /** Contribution slug, unique within `(installation, family)`. */
  readonly id: string;
  /** Major version of the contribution's payload contract. */
  readonly apiMajor: number;
}

/**
 * Report whether `id` is a valid contribution slug.
 *
 * @param id Candidate contribution slug.
 * @returns `true` when `id` matches {@linkcode CONTRIBUTION_ID_PATTERN}.
 */
export function isContributionId(id: string): boolean {
  return CONTRIBUTION_ID_PATTERN.test(id);
}

/**
 * Derive the fully-qualified id `<mountId>/<id>/v<apiMajor>` that ordering anchors, diagnoses,
 * and generated registries key on.
 *
 * @param identity The host-assigned identity; only `mountId` is read.
 * @param contribution The contribution's slug and payload major.
 * @returns The fully-qualified contribution id.
 * @throws {ContributionContractError} When `id` breaks the slug pattern or `apiMajor` is not a
 *   positive integer.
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
  return `${identity.mountId}/${contribution.id}/v${contribution.apiMajor}`;
}

/**
 * Assert that a contribution's slug and payload major are well formed.
 *
 * @param contribution The contribution's slug and payload major.
 * @throws {ContributionContractError} When `id` breaks the slug pattern or `apiMajor` is not a
 *   positive integer.
 */
export function assertContributionKey(contribution: ContributionKey): void {
  if (!isContributionId(contribution.id)) {
    throw new ContributionContractError(
      'invalid-contribution-id',
      `contribution id "${contribution.id}" must match ${CONTRIBUTION_ID_PATTERN}`,
      contribution.id,
    );
  }
  if (!Number.isInteger(contribution.apiMajor) || contribution.apiMajor < 1) {
    throw new ContributionContractError(
      'invalid-api-major',
      `contribution "${contribution.id}" declares apiMajor ${contribution.apiMajor}; apiMajor must be a positive integer`,
      contribution.id,
    );
  }
}

/** One contribution as seen by {@linkcode findIdentityCollisions}. */
export interface IdentityClaim {
  /** The host-assigned identity of the installation that contributes it. */
  readonly identity: ContributionIdentity;
  /** The payload family the contribution belongs to. */
  readonly family: string;
  /** The contribution slug. */
  readonly id: string;
}

/** Two installations were assigned the same `mountId`. */
export interface DuplicateMountIdCollision {
  /** Collision discriminator. */
  readonly kind: 'duplicate-mount-id';
  /** The shared mount id. */
  readonly mountId: string;
  /** Every installation that claims it, sorted. */
  readonly installationIds: readonly string[];
}

/** One installation declares the same contribution `id` twice within one family. */
export interface DuplicateContributionIdCollision {
  /** Collision discriminator. */
  readonly kind: 'duplicate-contribution-id';
  /** The installation that declares the duplicate. */
  readonly installationId: string;
  /** The family the duplicate lives in. */
  readonly family: string;
  /** The duplicated contribution slug. */
  readonly id: string;
}

/** A generate-time identity collision; every collision is an error. */
export type IdentityCollision = DuplicateMountIdCollision | DuplicateContributionIdCollision;

/**
 * Find identity collisions across every installation's contributions: a `mountId` shared by two
 * installations, or a contribution `id` repeated within one `(installation, family)`. The result
 * is sorted, so it is identical for any input order.
 *
 * @param claims Every contribution the host is about to register.
 * @returns The collisions, empty when identities are sound.
 */
export function findIdentityCollisions(
  claims: readonly IdentityClaim[],
): readonly IdentityCollision[] {
  const installationsByMount = new Map<string, Set<string>>();
  const seenIds = new Set<string>();
  const duplicateIds = new Map<string, DuplicateContributionIdCollision>();

  for (const claim of claims) {
    const { mountId, installationId } = claim.identity;
    const installations = installationsByMount.get(mountId) ?? new Set<string>();
    installations.add(installationId);
    installationsByMount.set(mountId, installations);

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

  const mountCollisions: DuplicateMountIdCollision[] = [...installationsByMount]
    .filter(([, installations]) => installations.size > 1)
    .map(([mountId, installations]) => ({
      kind: 'duplicate-mount-id' as const,
      mountId,
      installationIds: [...installations].sort(compareCodeUnits),
    }))
    .sort((a, b) => compareCodeUnits(a.mountId, b.mountId));
  const idCollisions = [...duplicateIds]
    .sort(([a], [b]) => compareCodeUnits(a, b))
    .map(([, collision]) => collision);

  return [...mountCollisions, ...idCollisions];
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
