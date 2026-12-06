/**
 * The `route`, `island`, `nav`, and `procedure` contribution kinds, the closed kind list, and the
 * typed renderer registry. Each kind is its own interface; there is no catch-all contribution type.
 *
 * @module
 */

import type { AppContributionBase, FrontendBudgets, ModuleRef } from './app-family.ts';
import type { AppDescriptorContribution } from './descriptor.ts';
import type { AppNavZoneId, ZoneContribution } from './zones.ts';

/**
 * A `route` contribution: a page under the plugin's host-assigned mount.
 *
 * @example A route with its own budget
 * ```ts
 * import type { RouteContribution } from '@netscript/plugin-frontend-core';
 *
 * const route: RouteContribution = {
 *   kind: 'route',
 *   id: 'jobs',
 *   apiMajor: 1,
 *   title: 'Background Jobs',
 *   routePattern: '/jobs',
 *   loaderExport: './frontend/loaders/jobs',
 *   viewExport: './frontend/routes/jobs',
 *   budgets: { initialJsKb: 12 },
 * };
 * console.log(route.routePattern); // /jobs
 * ```
 */
export interface RouteContribution extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'route';
  /** Route pattern relative to the plugin mount: `'/jobs'`, `'/jobs/:id'`. */
  readonly routePattern: string;
  /** Framework-free data loader module exporting a `PortableRouteLoader`. */
  readonly loaderExport: ModuleRef;
  /** View module the host's renderer adapter loads. */
  readonly viewExport?: ModuleRef;
  /** Package-owned stylesheets for the route. */
  readonly cssExports?: readonly ModuleRef[];
  /** Budgets for this route alone; the family test kit asserts them. */
  readonly budgets?: FrontendBudgets;
}

/**
 * An `island` contribution: a client component the host's build includes.
 *
 * @example An island named by its package subpath
 * ```ts
 * import type { IslandContribution } from '@netscript/plugin-frontend-core';
 *
 * const island: IslandContribution = {
 *   kind: 'island',
 *   id: 'job-table',
 *   apiMajor: 1,
 *   title: 'Job table',
 *   moduleSpec: './frontend/islands/job-table',
 *   maxJsKb: 8,
 * };
 * console.log(island.moduleSpec); // ./frontend/islands/job-table
 * ```
 */
export interface IslandContribution extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'island';
  /** Package subpath of the island module: `'./frontend/islands/job-table'`. */
  readonly moduleSpec: ModuleRef;
  /** Package-owned stylesheets for the island. */
  readonly cssExports?: readonly ModuleRef[];
  /** JavaScript ceiling for the island, in KiB. */
  readonly maxJsKb?: number;
}

/**
 * Where a `nav` entry points. Each target kind is explicit; there are no ambiguous strings.
 *
 * @example Each target kind
 * ```ts
 * import type { NavTarget } from '@netscript/plugin-frontend-core';
 *
 * const targets: readonly NavTarget[] = [
 *   { kind: 'route', routeId: 'jobs' },
 *   { kind: 'href', href: '/settings' },
 *   { kind: 'external', href: 'https://example.com/docs' },
 * ];
 * console.log(targets.map((target) => target.kind)); // ['route', 'href', 'external']
 * ```
 */
export type NavTarget =
  | {
    /** A route of the same plugin; the host composes the mount base. */
    readonly kind: 'route';
    /** The `id` of the plugin's route contribution. */
    readonly routeId: string;
  }
  | {
    /** A host-internal absolute path. */
    readonly kind: 'href';
    /** Absolute path starting with `/`. */
    readonly href: string;
  }
  | {
    /** An external URL; the host enforces `rel="noopener"`. */
    readonly kind: 'external';
    /** Absolute URL. */
    readonly href: string;
  };

/**
 * A `nav` contribution: one navigation entry.
 *
 * @example A sidebar entry with a count badge
 * ```ts
 * import type { NavContribution } from '@netscript/plugin-frontend-core';
 *
 * const nav: NavContribution = {
 *   kind: 'nav',
 *   id: 'jobs-link',
 *   apiMajor: 1,
 *   title: 'Jobs',
 *   zone: 'app.nav.sidebar/v1',
 *   label: 'Jobs',
 *   target: { kind: 'route', routeId: 'jobs' },
 *   countQuery: 'countFailedJobs',
 * };
 * console.log(nav.label); // Jobs
 * ```
 */
export interface NavContribution extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'nav';
  /** The navigation zone. */
  readonly zone: AppNavZoneId;
  /** Entry label. */
  readonly label: string;
  /** Where the entry points. */
  readonly target: NavTarget;
  /** Active-state matching; defaults to `'prefix'`. */
  readonly match?: 'exact' | 'prefix';
  /** Procedure id of a non-blocking count badge query. */
  readonly countQuery?: string;
}

/**
 * A `procedure` contribution: a request that the host gateway expose one procedure of the plugin's
 * own contract to the browser. It is not a grant. The host decides whether to approve it, and the
 * approved grant (its authorization policy and parameter binding) is host data, not part of this
 * contribution.
 *
 * @example Request one procedure
 * ```ts
 * import type { ProcedureContribution } from '@netscript/plugin-frontend-core';
 *
 * const procedure: ProcedureContribution = {
 *   kind: 'procedure',
 *   id: 'get-job',
 *   apiMajor: 1,
 *   title: 'Get job',
 *   procedureId: 'getJob',
 *   owningService: 'workers',
 * };
 * console.log(procedure.procedureId); // getJob
 * ```
 */
export interface ProcedureContribution extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'procedure';
  /** Procedure name in the plugin's contract: `'getJob'`. */
  readonly procedureId: string;
  /** Service that owns the procedure: `'workers'`. */
  readonly owningService: string;
}

/**
 * Maps each `app` kind to its contribution interface.
 *
 * @example Look up a kind's interface
 * ```ts
 * import type { AppContributionKindMap } from '@netscript/plugin-frontend-core';
 *
 * type Island = AppContributionKindMap['island'];
 * const spec: Island['moduleSpec'] = './frontend/islands/job-table';
 * console.log(spec);
 * ```
 */
export interface AppContributionKindMap {
  /** Pages. */
  readonly route: RouteContribution;
  /** Typed zone views. */
  readonly zone: ZoneContribution;
  /** Schema-driven descriptors. */
  readonly descriptor: AppDescriptorContribution;
  /** Client islands. */
  readonly island: IslandContribution;
  /** Navigation entries. */
  readonly nav: NavContribution;
  /** Gateway procedure requests. */
  readonly procedure: ProcedureContribution;
}

/**
 * The closed list of `app` contribution kinds. A new kind is a new family major.
 *
 * @example Register a renderer for every kind
 * ```ts
 * import { APP_CONTRIBUTION_KINDS } from '@netscript/plugin-frontend-core';
 *
 * console.log(APP_CONTRIBUTION_KINDS.length); // 6
 * ```
 */
export const APP_CONTRIBUTION_KINDS = [
  'route',
  'zone',
  'descriptor',
  'island',
  'nav',
  'procedure',
] as const;

/**
 * One `app` contribution kind.
 *
 * @example One `app` kind
 * ```ts
 * import type { AppContributionKind } from '@netscript/plugin-frontend-core';
 *
 * const kind: AppContributionKind = 'descriptor';
 * console.log(kind);
 * ```
 */
export type AppContributionKind = keyof AppContributionKindMap;

/**
 * Typed renderer registry a host populates at composition. Hosts resolve a renderer per kind
 * instead of switching over kinds. This package holds no renderers.
 *
 * @example A map-backed renderer registry
 * ```ts
 * import { APP_CONTRIBUTION_KINDS, type FrontendKindRegistry } from '@netscript/plugin-frontend-core';
 *
 * const renderers = new Map<string, string>();
 * const registry: FrontendKindRegistry<string> = {
 *   register: (kind, renderer) => void renderers.set(kind, renderer),
 *   resolve: (kind) => renderers.get(kind),
 * };
 * for (const kind of APP_CONTRIBUTION_KINDS) registry.register(kind, `${kind}-renderer`);
 * console.log(registry.resolve('nav')); // nav-renderer
 * ```
 */
export interface FrontendKindRegistry<TRenderer> {
  /**
   * Register the renderer for one kind.
   *
   * @param kind The `app` kind.
   * @param renderer The host's renderer for that kind.
   */
  register<K extends AppContributionKind>(kind: K, renderer: TRenderer): void;
  /**
   * Resolve the renderer for a kind.
   *
   * @param kind The kind read from a contribution.
   * @returns The registered renderer, or `undefined` for an unknown kind.
   */
  resolve(kind: string): TRenderer | undefined;
}
