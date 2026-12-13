/**
 * The DevTools payload family: its handshake, contribution base, closed zone vocabulary, host
 * descriptor, and kind registry.
 *
 * @module
 */

import type {
  DevToolsProcedureReference,
  NotificationsConsoleData,
  PluginDetailData,
  RunDetailData,
  SagasConsoleData,
  StreamsConsoleData,
  TriggersConsoleData,
  WorkersConsoleData,
} from './data.ts';
import type { FamilyFailurePolicy } from './diagnosis.ts';
import type { ContributionEnvelope, ContributionRequires, FamilyRef } from './envelope.ts';
import type { ZoneDescriptor } from './zones.ts';

/**
 * Handshake of the DevTools family.
 *
 * @example The DevTools handshake type
 * ```ts
 * import { DEVTOOLS_FAMILY, type DevToolsFamilyRef } from '@netscript/devtools-core';
 *
 * const ref: DevToolsFamilyRef = DEVTOOLS_FAMILY;
 * console.log(ref.family, ref.major); // devtools 1
 * ```
 */
export interface DevToolsFamilyRef extends FamilyRef {
  /** Always `'devtools'`. */
  readonly family: 'devtools';
  /** Always `1` in this contract version. */
  readonly major: 1;
}

/**
 * The DevTools family handshake, `{ family: 'devtools', major: 1 }`.
 *
 * @example A DevTools host accepts its own family
 * ```ts
 * import { DEVTOOLS_FAMILY, negotiateEnvelope } from '@netscript/devtools-core';
 *
 * console.log(negotiateEnvelope([DEVTOOLS_FAMILY], DEVTOOLS_FAMILY).outcome); // accepted
 * ```
 */
export const DEVTOOLS_FAMILY: DevToolsFamilyRef = Object.freeze({ family: 'devtools', major: 1 });

/**
 * DevTools failure policy: a broken DevTools contribution never fails `plugin install` and never
 * takes down a valid sibling envelope. It is excluded and diagnosed.
 *
 * @example A broken DevTools contribution never fails the install
 * ```ts
 * import { DEVTOOLS_FAILURE_POLICY, failsInstall } from '@netscript/devtools-core';
 *
 * console.log(failsInstall(DEVTOOLS_FAILURE_POLICY, 'load-failure')); // false
 * ```
 */
export const DEVTOOLS_FAILURE_POLICY: FamilyFailurePolicy = 'exclude-and-diagnose';

/**
 * Fields every DevTools contribution kind extends. Kinds extend this type; they do not restate it.
 *
 * @example Fields a DevTools contribution carries
 * ```ts
 * import type { DevToolsContributionBase } from '@netscript/devtools-core';
 *
 * const panel: DevToolsContributionBase = {
 *   id: 'queue',
 *   apiMajor: 1,
 *   title: 'Queue',
 *   order: 10,
 * };
 * console.log(panel.title);
 * ```
 */
export interface DevToolsContributionBase {
  /** Unique within `(installation, family)`; matches `^[a-z][a-z0-9-]*$`. */
  readonly id: string;
  /** Major version of this contribution's payload contract; fully-qualified id `<mountId>/<id>/v<apiMajor>`. */
  readonly apiMajor: number;
  /** Plain English title. */
  readonly title: string;
  /** Optional description. */
  readonly description?: string;
  /** Optional icon name from the Fresh UI icon set. */
  readonly icon?: string;
  /** Order hint: an integer in `[-100, 100]`. Out-of-range values are generate-time errors. */
  readonly order?: number;
}

/**
 * Host capabilities DevTools contributions request. Each procedure is a static
 * {@linkcode DevToolsProcedureReference}; the host approves it at generation.
 *
 * @example Request one DevTools read procedure
 * ```ts
 * import type { DevToolsContributionRequires } from '@netscript/devtools-core';
 *
 * const requires: DevToolsContributionRequires = {
 *   procedures: [{
 *     protocol: { family: 'netscript.devtools-data', major: 1 },
 *     id: 'workers:queue-depth',
 *     module: '@netscript/plugin-workers/devtools/procedures',
 *     export: 'queueDepth',
 *     kind: 'read',
 *   }],
 * };
 * console.log(requires.procedures?.length); // 1
 * ```
 */
export interface DevToolsContributionRequires extends ContributionRequires {
  /** DevTools read procedures the contributions request. */
  readonly procedures?: readonly DevToolsProcedureReference[];
}

/**
 * An envelope of the DevTools family. Assignable to the spine's `ContributionEnvelope`.
 *
 * @example The crons plugin's DevTools envelope
 * ```ts
 * import { DEVTOOLS_FAMILY, type DevToolsContributionEnvelope } from '@netscript/devtools-core';
 *
 * const envelope: DevToolsContributionEnvelope = {
 *   contract: DEVTOOLS_FAMILY,
 *   pluginKind: 'crons',
 *   contributions: [{ id: 'queue', apiMajor: 1, title: 'Cron queue', zone: 'plugin.detail/v1' }],
 *   requires: {
 *     procedures: [{
 *       protocol: { family: 'netscript.devtools-data', major: 1 },
 *       id: 'crons:queue-snapshot',
 *       module: '@acme/plugin-crons/devtools/procedures',
 *       export: 'queueSnapshotProcedure',
 *       kind: 'read',
 *     }],
 *   },
 * };
 * console.log(envelope.requires?.procedures?.[0].id); // crons:queue-snapshot
 * ```
 */
export interface DevToolsContributionEnvelope extends ContributionEnvelope {
  /** Always the DevTools handshake. */
  readonly contract: DevToolsFamilyRef;
  /** Host capabilities the contributions request. */
  readonly requires?: DevToolsContributionRequires;
}

/**
 * The closed, host-owned DevTools zone vocabulary. Plugins cannot mint zones; a new zone is a host
 * release that adds an id here and in {@linkcode DevToolsZoneContextMap}.
 *
 * @example Check a zone against the closed vocabulary
 * ```ts
 * import { DEVTOOLS_ZONE_IDS } from '@netscript/devtools-core';
 *
 * const candidate: string = 'run.detail/v1';
 * console.log((DEVTOOLS_ZONE_IDS as readonly string[]).includes(candidate)); // true
 * ```
 */
export const DEVTOOLS_ZONE_IDS = [
  'workers.console/v1',
  'sagas.console/v1',
  'triggers.console/v1',
  'streams.console/v1',
  'notifications.console/v1',
  'plugin.detail/v1',
  'run.detail/v1',
] as const;

/**
 * Binds each DevTools zone id to the typed data its panels receive. `plugin.detail/v1` is the
 * universal mount: every installed plugin may contribute there.
 *
 * @example The data a zone receives
 * ```ts
 * import type { DevToolsZoneContextMap } from '@netscript/devtools-core';
 *
 * type RunData = DevToolsZoneContextMap['run.detail/v1'];
 * const status: RunData['status'] = 'running';
 * console.log(status);
 * ```
 */
export interface DevToolsZoneContextMap {
  /** Workers job and execution console. */
  readonly 'workers.console/v1': WorkersConsoleData;
  /** Saga instance console. */
  readonly 'sagas.console/v1': SagasConsoleData;
  /** Trigger and firing console. */
  readonly 'triggers.console/v1': TriggersConsoleData;
  /** Stream delivery console. */
  readonly 'streams.console/v1': StreamsConsoleData;
  /** Notifications and push delivery console. */
  readonly 'notifications.console/v1': NotificationsConsoleData;
  /** Entity zone scoped to the contributing plugin. */
  readonly 'plugin.detail/v1': PluginDetailData;
  /** Entity zone scoped to one run. */
  readonly 'run.detail/v1': RunDetailData;
}

/**
 * One version-suffixed DevTools zone id.
 *
 * @example A zone id from the closed vocabulary
 * ```ts
 * import type { DevToolsZoneId } from '@netscript/devtools-core';
 *
 * const zone: DevToolsZoneId = 'workers.console/v1';
 * console.log(zone);
 * ```
 */
export type DevToolsZoneId = keyof DevToolsZoneContextMap;

/**
 * Alias of {@linkcode DevToolsZoneId}: the closed DevTools zone vocabulary. New code names
 * `DevToolsZoneId`.
 *
 * @example Target a DevTools zone by its alias
 * ```ts
 * import type { DevToolsZone } from '@netscript/devtools-core';
 *
 * const zone: DevToolsZone = 'plugin.detail/v1';
 * console.log(zone);
 * ```
 */
export type DevToolsZone = DevToolsZoneId;

/**
 * A zone mounted by the DevTools host.
 *
 * @example A capped DevTools zone
 * ```ts
 * import type { DevToolsZoneDescriptor } from '@netscript/devtools-core';
 *
 * const zone: DevToolsZoneDescriptor = { id: 'plugin.detail/v1', capacity: 8 };
 * console.log(zone.capacity); // 8
 * ```
 */
export interface DevToolsZoneDescriptor extends ZoneDescriptor {
  /** A DevTools zone id from the closed vocabulary. */
  readonly id: DevToolsZoneId;
}

/**
 * What the DevTools host serves, as generate-time data.
 *
 * @example A DevTools host as generate-time data
 * ```ts
 * import { DEVTOOLS_FAMILY, DEVTOOLS_ZONE_IDS, type DevToolsHostDescriptor } from '@netscript/devtools-core';
 *
 * const host: DevToolsHostDescriptor = {
 *   host: 'devtools',
 *   families: [DEVTOOLS_FAMILY],
 *   zones: DEVTOOLS_ZONE_IDS.map((id) => ({ id })),
 *   navGroups: ['primitives', 'plugins'],
 *   reservedPaths: ['/_devtools/api'],
 * };
 * console.log(host.zones.length); // 6
 * ```
 */
export interface DevToolsHostDescriptor {
  /** Host discriminator. */
  readonly host: 'devtools';
  /** Supported `(family, major)` windows; v1 serves `[DEVTOOLS_FAMILY]`. */
  readonly families: readonly FamilyRef[];
  /** The zones the host mounts. */
  readonly zones: readonly DevToolsZoneDescriptor[];
  /** Navigation groups contributions may target. */
  readonly navGroups: readonly string[];
  /** Paths no contribution may occupy. */
  readonly reservedPaths: readonly string[];
  /** Per-zone, per-plugin volume cap; defaults to `16`. */
  readonly limitPerPlugin?: number;
}

/**
 * The DevTools contribution kinds. `diagnostic` reuses `plugin doctor` checks and mints no kind.
 *
 * @example Register a renderer for every kind
 * ```ts
 * import { DEVTOOLS_KINDS } from '@netscript/devtools-core';
 *
 * for (const kind of DEVTOOLS_KINDS) console.log(kind); // panel, link
 * ```
 */
export const DEVTOOLS_KINDS = ['panel', 'link'] as const;

/**
 * One DevTools contribution kind.
 *
 * @example One DevTools kind
 * ```ts
 * import type { DevToolsKind } from '@netscript/devtools-core';
 *
 * const kind: DevToolsKind = 'panel';
 * console.log(kind);
 * ```
 */
export type DevToolsKind = (typeof DEVTOOLS_KINDS)[number];

/**
 * Typed renderer registry the DevTools host populates at composition. Hosts resolve a renderer per
 * kind instead of switching over the kind union.
 *
 * @example A map-backed renderer registry
 * ```ts
 * import { DEVTOOLS_KINDS, type DevToolsKind, type DevToolsKindRegistry } from '@netscript/devtools-core';
 *
 * const renderers = new Map<string, string>();
 * const registry: DevToolsKindRegistry<string> = {
 *   register: (kind: DevToolsKind, renderer: string) => void renderers.set(kind, renderer),
 *   resolve: (kind: string) => renderers.get(kind),
 * };
 * for (const kind of DEVTOOLS_KINDS) registry.register(kind, `${kind}-renderer`);
 * console.log(registry.resolve('panel')); // panel-renderer
 * ```
 */
export interface DevToolsKindRegistry<TRenderer> {
  /**
   * Register the renderer for one kind.
   *
   * @param kind The DevTools kind.
   * @param renderer The host's renderer for that kind.
   */
  register(kind: DevToolsKind, renderer: TRenderer): void;
  /**
   * Resolve the renderer for a kind.
   *
   * @param kind The kind read from a contribution.
   * @returns The registered renderer, or `undefined` for an unknown kind.
   */
  resolve(kind: string): TRenderer | undefined;
}
