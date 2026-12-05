/**
 * The family-neutral contribution envelope and its `(family, major)` negotiation.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { WindowMismatchDiagnosis } from './diagnosis.ts';
import { ContributionContractError } from './errors.ts';

/** The handshake key: a payload family and its major version. */
export interface FamilyRef {
  /** Payload family name: `'app'`, `'devtools'`, or a future sibling. */
  readonly family: string;
  /** Major version of that family's payload schema. */
  readonly major: number;
}

/** Host capabilities a contribution needs before it can work. */
export interface ContributionRequires {
  /** Ports the host must provide. */
  readonly ports?: readonly string[];
  /**
   * Procedures of the plugin's own contract the host gateway must grant. This list is the
   * gateway's allowlist, not documentation.
   */
  readonly procedures?: readonly string[];
}

/** Envelope-level budgets. Each family interprets them; the family test kit asserts them. */
export interface ContributionBudgets {
  /** Initial JavaScript the contributions add, in KiB. */
  readonly initialJsKb?: number;
  /** Islands the contributions hydrate. */
  readonly islands?: number;
  /** Ceiling for one panel render, in milliseconds. */
  readonly panelRenderMs?: number;
}

/**
 * One plugin's contributions to one payload family. The envelope validates nothing about the
 * payload: `contributions` stays `readonly unknown[]` and only the family's registered schema
 * validates it.
 *
 * @example A DevTools envelope
 * ```ts
 * import { type ContributionEnvelope, DEVTOOLS_FAMILY } from '@netscript/devtools-core';
 *
 * const envelope: ContributionEnvelope = {
 *   contract: DEVTOOLS_FAMILY,
 *   pluginKind: 'workers',
 *   contributions: [{ id: 'queue', apiMajor: 1, title: 'Queue', zone: 'workers.console/v1' }],
 *   budgets: { panelRenderMs: 50 },
 * };
 * console.log(envelope.contract.family);
 * ```
 */
export interface ContributionEnvelope {
  /** Family and major: the handshake. Hosts accept only the windows they declare. */
  readonly contract: FamilyRef;
  /** Canonical plugin kind of the contributing plugin. */
  readonly pluginKind: string;
  /** Preferred mount base. The `app` family honors it through the host-validated `mountId`; DevTools ignores it. */
  readonly base?: string;
  /** Family payload, validated only by the family's registered schema. */
  readonly contributions: readonly unknown[];
  /** Host capabilities the contributions need. */
  readonly requires?: ContributionRequires;
  /** Envelope-level budgets. */
  readonly budgets?: ContributionBudgets;
}

/** The envelope's family and major are inside the host's window. */
export interface EnvelopeAccepted {
  /** Negotiation outcome. */
  readonly outcome: 'accepted';
  /** The accepted handshake. */
  readonly contract: FamilyRef;
}

/** The envelope belongs to a family this host does not serve; another projection owns it. */
export interface EnvelopeForeignFamily {
  /** Negotiation outcome. */
  readonly outcome: 'foreign-family';
  /** The envelope's handshake. */
  readonly contract: FamilyRef;
}

/** The host serves the family but not this major; the envelope is quarantined. */
export interface EnvelopeWindowMismatch {
  /** Negotiation outcome. */
  readonly outcome: 'window-mismatch';
  /** The quarantine diagnosis to record. */
  readonly diagnosis: WindowMismatchDiagnosis;
}

/** Result of {@linkcode negotiateEnvelope}. */
export type EnvelopeNegotiation = EnvelopeAccepted | EnvelopeForeignFamily | EnvelopeWindowMismatch;

/**
 * Negotiate an envelope's `(family, major)` against the windows a host declares. A host accepts an
 * envelope only when its exact `(family, major)` is declared. A served family with an undeclared
 * major is a `window-mismatch` quarantine, never a crash or a silent drop. A family the host does
 * not serve at all belongs to another projection, so it is reported as `foreign-family`.
 *
 * @param hostFamilies The `(family, major)` windows the host declares.
 * @param contract The envelope's handshake.
 * @returns The negotiation outcome.
 *
 * @example An old host meets a newer plugin
 * ```ts
 * import { negotiateEnvelope } from '@netscript/devtools-core';
 *
 * const outcome = negotiateEnvelope([{ family: 'devtools', major: 1 }], {
 *   family: 'devtools',
 *   major: 2,
 * });
 * console.log(outcome.outcome); // window-mismatch
 * ```
 */
export function negotiateEnvelope(
  hostFamilies: readonly FamilyRef[],
  contract: FamilyRef,
): EnvelopeNegotiation {
  const hostMajors = hostFamilies
    .filter((entry) => entry.family === contract.family)
    .map((entry) => entry.major)
    .sort((a, b) => a - b);
  if (hostMajors.length === 0) return { outcome: 'foreign-family', contract };
  if (hostMajors.includes(contract.major)) return { outcome: 'accepted', contract };
  return {
    outcome: 'window-mismatch',
    diagnosis: {
      state: 'window-mismatch',
      family: contract.family,
      declaredMajor: contract.major,
      hostMajors: [...new Set(hostMajors)],
    },
  };
}

/**
 * Assert that a host declares a servable window for every family: positive integer majors, at
 * most two of them, and consecutive when there are two (a one-major deprecation window).
 *
 * @param hostFamilies The `(family, major)` windows the host declares.
 * @throws {ContributionContractError} With code `invalid-family-window` when a window is not
 *   servable.
 */
export function assertHostFamilyWindows(hostFamilies: readonly FamilyRef[]): void {
  const majorsByFamily = new Map<string, Set<number>>();
  for (const entry of hostFamilies) {
    if (!Number.isInteger(entry.major) || entry.major < 1) {
      throw new ContributionContractError(
        'invalid-family-window',
        `family "${entry.family}" declares major ${entry.major}; majors must be positive integers`,
        entry.family,
      );
    }
    const majors = majorsByFamily.get(entry.family) ?? new Set<number>();
    majors.add(entry.major);
    majorsByFamily.set(entry.family, majors);
  }
  for (const [family, majorSet] of majorsByFamily) {
    const majors = [...majorSet].sort((a, b) => a - b);
    if (majors.length > 2 || (majors.length === 2 && majors[1] - majors[0] !== 1)) {
      throw new ContributionContractError(
        'invalid-family-window',
        `family "${family}" declares majors [${
          majors.join(', ')
        }]; a host serves at most two consecutive majors`,
        family,
      );
    }
  }
}

/**
 * Registry of the payload schemas a host supports, keyed by `(family, major)`. Hosts populate it
 * at composition; the generator validates each accepted envelope's `contributions` with the
 * resolved schema. Implementations live with the host, not in this package.
 */
export interface FamilySchemaRegistry {
  /**
   * Register the payload schema for one `(family, major)`.
   *
   * @param family The handshake the schema validates.
   * @param schema A Standard Schema validating one contribution of that family.
   */
  register(family: FamilyRef, schema: StandardSchemaV1<unknown, unknown>): void;
  /**
   * Resolve the payload schema for one `(family, major)`.
   *
   * @param family The handshake to resolve.
   * @returns The registered schema, or `undefined` when the host does not serve it.
   */
  resolve(family: FamilyRef): StandardSchemaV1<unknown, unknown> | undefined;
}
