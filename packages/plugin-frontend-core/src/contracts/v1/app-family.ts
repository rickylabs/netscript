/**
 * The `app` payload family: handshake, failure policy, contribution base, budgets, requirements,
 * envelope, and host descriptor.
 *
 * @module
 */

import type {
  ContributionBudgets,
  ContributionEnvelope,
  ContributionRequires,
  FamilyFailurePolicy,
  FamilyRef,
  ZoneDescriptor,
} from '@netscript/devtools-core';

/** Handshake of the `app` family. */
export interface AppFamilyRef extends FamilyRef {
  /** Always `'app'`. */
  readonly family: 'app';
  /** Always `1` in this contract version. */
  readonly major: 1;
}

/** The `app` family handshake, `{ family: 'app', major: 1 }`. */
export const APP_FAMILY: AppFamilyRef = Object.freeze({ family: 'app', major: 1 });

/**
 * `app` failure policy: a broken manifest pointer, schema error, bad zone, window mismatch, broken
 * module, out-of-range order, or duplicate id fails `generate` / `plugin install`, and the staged
 * replace-set rolls back. A broken user-facing page is real breakage.
 */
export const APP_FAILURE_POLICY: FamilyFailurePolicy = 'fail-install';

/** A package-relative export of the contributing plugin: `'./frontend/loaders/jobs'`. */
export type ModuleRef = `./${string}`;

/** Fields every `app` contribution kind extends. */
export interface AppContributionBase {
  /** Unique within `(installation, family)`; matches `^[a-z][a-z0-9-]*$`. */
  readonly id: string;
  /** Major version of this contribution's payload contract; fully-qualified id `<mountId>/<id>/v<apiMajor>`. */
  readonly apiMajor: number;
  /** Title shown by the host. */
  readonly title: string;
  /** Optional description. */
  readonly description?: string;
  /** Optional icon name from the Fresh UI icon set. */
  readonly icon?: string;
  /** Order hint: an integer in `[-100, 100]`. Out-of-range values are generate-time errors. */
  readonly order?: number;
}

/** `app` budgets. The family test kit asserts them and `plugin doctor` surfaces them. */
export interface FrontendBudgets extends ContributionBudgets {
  /** Async chunks the contributions add. */
  readonly asyncChunks?: number;
  /** CSS the contributions add, in KiB. */
  readonly cssKb?: number;
  /** Ceiling for one zone render, in milliseconds. */
  readonly zoneRenderMs?: number;
  /** Ceiling for one pre-render data resolver, in milliseconds. */
  readonly resolverMs?: number;
}

/**
 * Host capabilities `app` contributions request. Each procedure is requested by its name in the
 * plugin's own contract. A request is not a grant: the deny-by-default gateway exposes only the
 * requests the host approves.
 *
 * @example Request two procedures of the plugin's contract
 * ```ts
 * import type { FrontendRequires } from '@netscript/plugin-frontend-core';
 *
 * const requires: FrontendRequires = { procedures: ['getJob', 'triggerJob'] };
 * console.log(requires.procedures?.length); // 2
 * ```
 */
export interface FrontendRequires extends ContributionRequires {
  /** Procedure names of the plugin's own contract the contributions request. */
  readonly procedures?: readonly string[];
}

/** An envelope of the `app` family. Assignable to the spine's `ContributionEnvelope`. */
export interface AppContributionEnvelope extends ContributionEnvelope {
  /** Always the `app` handshake. */
  readonly contract: AppFamilyRef;
  /** Host capabilities the contributions need. */
  readonly requires?: FrontendRequires;
  /** `app` budgets. */
  readonly budgets?: FrontendBudgets;
}

/** What one `app` host serves, as generate-time data. */
export interface AppHostDescriptor {
  /** Host discriminator. */
  readonly host: 'app';
  /** Supported `(family, major)` windows; v1 serves `[APP_FAMILY]`. */
  readonly families: readonly FamilyRef[];
  /** The zones the host mounts. */
  readonly zones: readonly ZoneDescriptor[];
  /** Paths no contribution may occupy, such as `'/_fresh'` and `'/api/plugins'`. */
  readonly reservedPaths: readonly string[];
  /** Per-zone, per-plugin volume cap; defaults to `16`. */
  readonly limitPerPlugin?: number;
}
