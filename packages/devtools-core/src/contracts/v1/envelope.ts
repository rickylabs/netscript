/**
 * The family-neutral contribution envelope and its `(family, major)` negotiation.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { DevToolsProcedureReference } from './data.ts';
import type { WindowMismatchDiagnosis } from './diagnosis.ts';
import { ContributionContractError } from './errors.ts';

/** The handshake key: a payload family and its major version. */
export interface FamilyRef {
  /** Payload family name: `'app'`, `'devtools'`, or a future sibling. */
  readonly family: string;
  /** Major version of that family's payload schema. */
  readonly major: number;
}

/**
 * One procedure a contribution requests. A string names a procedure of the plugin's own contract,
 * the `app` family's form. A {@linkcode DevToolsProcedureReference} references a DevTools read
 * procedure by module and export. Each family envelope narrows the list to its own form.
 */
export type ContributionProcedureRequest = string | DevToolsProcedureReference;

/** Host capabilities a contribution needs before it can work. */
export interface ContributionRequires {
  /** Ports the host must provide. */
  readonly ports?: readonly string[];
  /**
   * Procedures the contributions request. A request is not a grant: the host approves each one at
   * generation, and an unapproved request exposes nothing.
   */
  readonly procedures?: readonly ContributionProcedureRequest[];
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
  /** A fresh copy of the accepted handshake. */
  readonly contract: FamilyRef;
}

/** A sibling projection of this host serves the envelope; this projection skips it. */
export interface EnvelopeForeignFamily {
  /** Routing outcome. */
  readonly outcome: 'foreign-family';
  /** A fresh copy of the envelope's handshake. */
  readonly contract: FamilyRef;
}

/** No projection of this host serves the envelope's `(family, major)`; it is quarantined. */
export interface EnvelopeWindowMismatch {
  /** Negotiation outcome. */
  readonly outcome: 'window-mismatch';
  /** The quarantine diagnosis to record. */
  readonly diagnosis: WindowMismatchDiagnosis;
}

/** Result of {@linkcode negotiateEnvelope}: host-wide acceptance or quarantine. */
export type EnvelopeNegotiation = EnvelopeAccepted | EnvelopeWindowMismatch;

/** Result of {@linkcode routeEnvelope}: a host-wide negotiation, or a sibling projection's envelope. */
export type EnvelopeRoute = EnvelopeNegotiation | EnvelopeForeignFamily;

/** The windows one host projection renders, and the windows its sibling projections render. */
export interface EnvelopeProjection {
  /** The `(family, major)` windows this projection renders. */
  readonly served: readonly FamilyRef[];
  /** The `(family, major)` windows the host's other projections render. */
  readonly siblings: readonly FamilyRef[];
}

/**
 * Assert that `value` is a well-formed handshake: an object whose own data properties hold a
 * non-empty `family` string and a positive safe-integer `major`. Accessor properties are rejected
 * without being invoked.
 *
 * @param value A candidate handshake, typically an envelope's `contract`.
 * @throws {ContributionContractError} With code `invalid-family-ref`.
 *
 * @example Reject a handshake whose major would not survive JSON
 * ```ts
 * import { assertFamilyRef, ContributionContractError } from '@netscript/devtools-core';
 *
 * try {
 *   assertFamilyRef({ family: 'devtools', major: Number.NaN });
 * } catch (error) {
 *   if (error instanceof ContributionContractError) console.log(error.code); // invalid-family-ref
 * }
 * ```
 */
export function assertFamilyRef(value: unknown): asserts value is FamilyRef {
  readFamilyRef(value, 'invalid-family-ref');
}

/**
 * Negotiate an envelope's `(family, major)` against every window the host serves, across all of
 * its projections. The exact `(family, major)` is accepted. Any other handshake is a
 * `window-mismatch` quarantine, never a crash or a silent drop. That covers a served family with
 * an unserved major, and a family no projection serves (`hostMajors` is then empty).
 *
 * @param hostFamilies Every `(family, major)` window the host serves.
 * @param contract The envelope's handshake; validated before any comparison.
 * @returns The negotiation outcome.
 * @throws {ContributionContractError} With code `invalid-family-ref` for a malformed handshake,
 *   or `invalid-family-window` for a host window that {@linkcode assertHostFamilyWindows} rejects.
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
  contract: unknown,
): EnvelopeNegotiation {
  const ref = readFamilyRef(contract, 'invalid-family-ref');
  const windows = readHostWindows(hostFamilies);
  const hostMajors = windows
    .filter((entry) => entry.family === ref.family)
    .map((entry) => entry.major)
    .sort((a, b) => a - b);
  if (hostMajors.includes(ref.major)) return { outcome: 'accepted', contract: ref };
  return {
    outcome: 'window-mismatch',
    diagnosis: {
      state: 'window-mismatch',
      family: ref.family,
      declaredMajor: ref.major,
      hostMajors: [...new Set(hostMajors)],
    },
  };
}

/**
 * Route an envelope to one host projection. The envelope is first negotiated host-wide over the
 * served and sibling windows together, so a family no projection serves is quarantined. An
 * envelope the host accepts but this projection does not render is `foreign-family`: a sibling
 * projection owns it.
 *
 * @param projection The windows this projection renders and the windows its siblings render.
 * @param contract The envelope's handshake; validated before routing.
 * @returns `accepted`, `foreign-family`, or a `window-mismatch` quarantine.
 * @throws {ContributionContractError} With code `invalid-family-ref` for a malformed handshake,
 *   or `invalid-family-window` when the combined windows are not servable or a window is claimed
 *   by both this projection and a sibling.
 *
 * @example The DevTools projection skips an `app` envelope
 * ```ts
 * import { DEVTOOLS_FAMILY, routeEnvelope } from '@netscript/devtools-core';
 *
 * const projection = { served: [DEVTOOLS_FAMILY], siblings: [{ family: 'app', major: 1 }] };
 * console.log(routeEnvelope(projection, { family: 'app', major: 1 }).outcome); // foreign-family
 * ```
 */
export function routeEnvelope(projection: EnvelopeProjection, contract: unknown): EnvelopeRoute {
  const ref = readFamilyRef(contract, 'invalid-family-ref');
  const served = readHostWindows(projection.served);
  const siblings = readHostWindows(projection.siblings);
  const servedKeys = new Set(served.map(windowKey));
  for (const sibling of siblings) {
    if (servedKeys.has(windowKey(sibling))) {
      throw new ContributionContractError(
        'invalid-family-window',
        `window ${sibling.family}/v${sibling.major} is claimed by this projection and a sibling`,
        sibling.family,
      );
    }
  }
  const negotiation = negotiateEnvelope([...served, ...siblings], ref);
  if (negotiation.outcome === 'window-mismatch') return negotiation;
  if (servedKeys.has(windowKey(ref))) return negotiation;
  return { outcome: 'foreign-family', contract: ref };
}

/**
 * Assert that a host declares a servable window for every family: well-formed handshakes with
 * positive safe-integer majors, at most two majors per family, and consecutive when there are two
 * (a one-major deprecation window).
 *
 * @param hostFamilies The `(family, major)` windows the host declares.
 * @throws {ContributionContractError} With code `invalid-family-window` when a window is not
 *   servable.
 *
 * @example A gap between majors is not a deprecation window
 * ```ts
 * import { assertHostFamilyWindows, ContributionContractError } from '@netscript/devtools-core';
 *
 * try {
 *   assertHostFamilyWindows([{ family: 'devtools', major: 1 }, { family: 'devtools', major: 3 }]);
 * } catch (error) {
 *   if (error instanceof ContributionContractError) console.log(error.code); // invalid-family-window
 * }
 * ```
 */
export function assertHostFamilyWindows(hostFamilies: readonly FamilyRef[]): void {
  readHostWindows(hostFamilies);
}

function readHostWindows(hostFamilies: readonly FamilyRef[]): readonly FamilyRef[] {
  const windows = hostFamilies.map((entry) => readFamilyRef(entry, 'invalid-family-window'));
  const majorsByFamily = new Map<string, Set<number>>();
  for (const entry of windows) {
    const majors = majorsByFamily.get(entry.family) ?? new Set<number>();
    majors.add(entry.major);
    majorsByFamily.set(entry.family, majors);
  }
  for (const [family, majorSet] of majorsByFamily) {
    assertConsecutiveWindow(family, [...majorSet], 'invalid-family-window');
  }
  return windows;
}

/**
 * Assert at most two majors, consecutive when there are two. Shared by family and zone windows.
 *
 * @param subject The family or zone name the window belongs to.
 * @param majors The distinct majors served for it.
 * @param code The error code to raise.
 */
export function assertConsecutiveWindow(
  subject: string,
  majors: readonly number[],
  code: 'invalid-family-window' | 'invalid-zone-window',
): void {
  const sorted = [...majors].sort((a, b) => a - b);
  if (sorted.length > 2 || (sorted.length === 2 && sorted[1] - sorted[0] !== 1)) {
    throw new ContributionContractError(
      code,
      `"${subject}" serves majors [${
        sorted.join(', ')
      }]; a host serves at most two consecutive majors`,
      subject,
    );
  }
}

function readFamilyRef(
  value: unknown,
  code: 'invalid-family-ref' | 'invalid-family-window',
): FamilyRef {
  const family = readOwnData(value, 'family');
  const major = readOwnData(value, 'major');
  if (typeof family !== 'string' || family.length === 0) {
    throw new ContributionContractError(code, 'a family handshake needs a non-empty family name');
  }
  if (typeof major !== 'number' || !Number.isSafeInteger(major) || major < 1) {
    throw new ContributionContractError(
      code,
      `family "${family}" needs a positive safe-integer major`,
      family,
    );
  }
  return Object.freeze({ family, major });
}

/** Read an own data property without invoking accessors; `undefined` for anything else. */
function readOwnData(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
}

function windowKey(ref: FamilyRef): string {
  return JSON.stringify([ref.family, ref.major]);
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
