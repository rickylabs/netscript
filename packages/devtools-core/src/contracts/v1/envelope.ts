/**
 * The family-neutral contribution envelope and its `(family, major)` negotiation.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { WindowMismatchDiagnosis } from './diagnosis.ts';
import { ContributionContractError } from './errors.ts';
import { isPlainRecord } from './untrusted-input.ts';

/**
 * The handshake key: a payload family and its major version.
 *
 * @example The `app` handshake
 * ```ts
 * import type { FamilyRef } from '@netscript/devtools-core';
 *
 * const ref: FamilyRef = { family: 'app', major: 1 };
 * console.log(`${ref.family}/v${ref.major}`); // app/v1
 * ```
 */
export interface FamilyRef {
  /** Payload family name: `'app'`, `'devtools'`, or a future sibling. */
  readonly family: string;
  /** Major version of that family's payload schema. */
  readonly major: number;
}

/**
 * A static reference to one procedure a contribution requests: a module and a named export, never
 * a serialized function. Each family narrows the protocol, id, and kind it accepts.
 *
 * @example Reference a read procedure
 * ```ts
 * import type { ContributionProcedureReference } from '@netscript/devtools-core';
 *
 * const reference: ContributionProcedureReference = {
 *   protocol: { family: 'netscript.devtools-data', major: 1 },
 *   id: 'crons:queue-snapshot',
 *   module: '@acme/plugin-crons/devtools/procedures',
 *   export: 'queueSnapshotProcedure',
 *   kind: 'read',
 * };
 * console.log(reference.export); // queueSnapshotProcedure
 * ```
 */
export interface ContributionProcedureReference {
  /** The data protocol the procedure speaks. */
  readonly protocol: FamilyRef;
  /** Procedure id. */
  readonly id: string;
  /** Plugin-package module specifier that exports the procedure. */
  readonly module: string;
  /** Named export of the procedure binding in `module`. */
  readonly export: string;
  /** Procedure kind. */
  readonly kind: string;
}

/**
 * Host capabilities a contribution needs before it can work.
 *
 * @example Request a port and a procedure
 * ```ts
 * import type { ContributionRequires } from '@netscript/devtools-core';
 *
 * const requires: ContributionRequires = { ports: ['principal'], procedures: ['getJob'] };
 * console.log(requires.procedures); // ['getJob']
 * ```
 */
export interface ContributionRequires {
  /** Ports the host must provide. */
  readonly ports?: readonly string[];
  /**
   * Procedures the contributions request. A string names a procedure of the plugin's own
   * contract, the `app` family's form; a {@linkcode ContributionProcedureReference} names a
   * procedure by module and export, the DevTools family's form. Each family envelope narrows the
   * list to its own form. A request is not a grant: the host approves each one at generation, and
   * an unapproved request exposes nothing.
   */
  readonly procedures?: readonly (string | ContributionProcedureReference)[];
}

/**
 * Envelope-level budgets. Each family interprets them; the family test kit asserts them.
 *
 * @example Envelope budgets
 * ```ts
 * import type { ContributionBudgets } from '@netscript/devtools-core';
 *
 * const budgets: ContributionBudgets = { initialJsKb: 12, islands: 1, panelRenderMs: 50 };
 * console.log(budgets.initialJsKb); // 12
 * ```
 */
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

/**
 * Result of {@linkcode negotiateEnvelope}: host-wide acceptance, or a quarantine.
 *
 * @example Narrow on the outcome
 * ```ts
 * import { type EnvelopeNegotiation, negotiateEnvelope } from '@netscript/devtools-core';
 *
 * const result: EnvelopeNegotiation = negotiateEnvelope([{ family: 'app', major: 1 }], {
 *   family: 'app',
 *   major: 2,
 * });
 * if (result.outcome === 'window-mismatch') console.log(result.diagnosis.hostMajors); // [1]
 * ```
 */
export type EnvelopeNegotiation =
  | {
    /** The envelope's `(family, major)` is served by the host. */
    readonly outcome: 'accepted';
    /** A fresh copy of the accepted handshake. */
    readonly contract: FamilyRef;
  }
  | {
    /** No projection of the host serves the envelope's `(family, major)`. */
    readonly outcome: 'window-mismatch';
    /** The quarantine diagnosis to record. */
    readonly diagnosis: WindowMismatchDiagnosis;
  };

/**
 * Result of {@linkcode routeEnvelope}: a host-wide negotiation, or `foreign-family` when a sibling
 * projection of the host serves the envelope.
 *
 * @example Skip an envelope a sibling projection owns
 * ```ts
 * import { DEVTOOLS_FAMILY, type EnvelopeRoute, routeEnvelope } from '@netscript/devtools-core';
 *
 * const route: EnvelopeRoute = routeEnvelope(
 *   { served: [DEVTOOLS_FAMILY], siblings: [{ family: 'app', major: 1 }] },
 *   { family: 'app', major: 1 },
 * );
 * console.log(route.outcome); // foreign-family
 * ```
 */
export type EnvelopeRoute =
  | EnvelopeNegotiation
  | {
    /** A sibling projection of this host serves the envelope; this projection skips it. */
    readonly outcome: 'foreign-family';
    /** A fresh copy of the envelope's handshake. */
    readonly contract: FamilyRef;
  };

/**
 * The windows one host projection renders, and the windows its sibling projections render.
 *
 * @example The DevTools projection beside an `app` projection
 * ```ts
 * import { DEVTOOLS_FAMILY, type EnvelopeProjection, routeEnvelope } from '@netscript/devtools-core';
 *
 * const projection: EnvelopeProjection = {
 *   served: [DEVTOOLS_FAMILY],
 *   siblings: [{ family: 'app', major: 1 }],
 * };
 * console.log(routeEnvelope(projection, DEVTOOLS_FAMILY).outcome); // accepted
 * ```
 */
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
 * Assert that a host declares a servable window for every family: well-formed handshakes (plain
 * records) with positive safe-integer majors, no window declared twice, at most two majors per
 * family, and consecutive when there are two (a one-major deprecation window).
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
  const declared = new Set<string>();
  for (const entry of windows) {
    const key = windowKey(entry);
    if (declared.has(key)) {
      throw new ContributionContractError(
        'invalid-family-window',
        `window ${entry.family}/v${entry.major} is declared more than once`,
        entry.family,
      );
    }
    declared.add(key);
  }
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

/** Read an own data property of a plain record without invoking accessors; else `undefined`. */
function readOwnData(value: unknown, key: string): unknown {
  if (!isPlainRecord(value)) return undefined;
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
 *
 * @example A map-backed schema registry
 * ```ts
 * import type { FamilyRef, FamilySchemaRegistry } from '@netscript/devtools-core';
 *
 * type Schema = Parameters<FamilySchemaRegistry['register']>[1];
 * const schemas = new Map<string, Schema>();
 * const key = (family: FamilyRef): string => `${family.family}@${family.major}`;
 * const registry: FamilySchemaRegistry = {
 *   register: (family, schema) => void schemas.set(key(family), schema),
 *   resolve: (family) => schemas.get(key(family)),
 * };
 * console.log(registry.resolve({ family: 'devtools', major: 1 })); // undefined
 * ```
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
