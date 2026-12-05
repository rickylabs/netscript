/**
 * The closed, host-owned `app` zone vocabulary, the typed context each zone passes, and the
 * `zone` contribution kind.
 *
 * @module
 */

import type { AppContributionBase, ModuleRef } from './app-family.ts';

/**
 * Context for `'app.dashboard.panels/v1'`: the app's dashboard.
 *
 * @example Dashboard context
 * ```ts
 * import type { DashboardZoneWireContext } from '@netscript/plugin-frontend-core';
 *
 * const context: DashboardZoneWireContext = { appName: 'web' };
 * console.log(context.appName);
 * ```
 */
export interface DashboardZoneWireContext {
  /** Name of the app rendering the dashboard. */
  readonly appName: string;
}

/**
 * Context for `'nav.spaces/v1'`: the workspace switcher.
 *
 * @example Spaces context
 * ```ts
 * import type { NavSpacesWireContext } from '@netscript/plugin-frontend-core';
 *
 * const context: NavSpacesWireContext = { activeSpaceId: 'ops' };
 * console.log(context.activeSpaceId);
 * ```
 */
export interface NavSpacesWireContext {
  /** The active space, when one is selected. */
  readonly activeSpaceId?: string;
}

/**
 * Context for `'pipeline.inspector.sections/v1'`: the inspector of one pipeline node.
 *
 * @example Inspector context for one pipeline node
 * ```ts
 * import type { PipelineInspectorWireContext } from '@netscript/plugin-frontend-core';
 *
 * const context: PipelineInspectorWireContext = {
 *   pipelineId: 'ingest',
 *   nodeId: 'webhook-1',
 *   activityType: 'webhook',
 * };
 * console.log(context.nodeId);
 * ```
 */
export interface PipelineInspectorWireContext {
  /** The pipeline being edited. */
  readonly pipelineId: string;
  /** The selected node. */
  readonly nodeId: string;
  /** The node's activity type, matched by a contribution's `match.entityType`. */
  readonly activityType?: string;
}

/**
 * Context for `'run.detail.panels/v1'`: the detail page of one run.
 *
 * @example Run detail context
 * ```ts
 * import type { RunDetailWireContext } from '@netscript/plugin-frontend-core';
 *
 * const context: RunDetailWireContext = { runId: 'run-1', pipelineId: 'ingest' };
 * console.log(context.runId);
 * ```
 */
export interface RunDetailWireContext {
  /** The run being shown. */
  readonly runId: string;
  /** The pipeline the run belongs to, when it has one. */
  readonly pipelineId?: string;
}

/**
 * Context for `'review.detail.body/v1'`: the body of one review.
 *
 * @example Review detail context
 * ```ts
 * import type { ReviewDetailWireContext } from '@netscript/plugin-frontend-core';
 *
 * const context: ReviewDetailWireContext = { reviewId: 'review-7' };
 * console.log(context.reviewId);
 * ```
 */
export interface ReviewDetailWireContext {
  /** The review being shown. */
  readonly reviewId: string;
}

/**
 * Context for `'dataset.detail.panels/v1'`: the detail page of one dataset.
 *
 * @example Dataset detail context
 * ```ts
 * import type { DatasetDetailWireContext } from '@netscript/plugin-frontend-core';
 *
 * const context: DatasetDetailWireContext = { datasetId: 'orders' };
 * console.log(context.datasetId);
 * ```
 */
export interface DatasetDetailWireContext {
  /** The dataset being shown. */
  readonly datasetId: string;
}

/**
 * Binds each `app` zone id to the JSON-serializable context its contributions receive. Contexts
 * never carry functions, ports, or secrets. Adding an optional field is a minor change; adding a
 * zone is a host release.
 *
 * @example The context one zone receives
 * ```ts
 * import type { AppZoneContextMap } from '@netscript/plugin-frontend-core';
 *
 * type InspectorContext = AppZoneContextMap['pipeline.inspector.sections/v1'];
 * const context: InspectorContext = { pipelineId: 'ingest', nodeId: 'webhook-1' };
 * console.log(context.pipelineId);
 * ```
 */
export interface AppZoneContextMap {
  /** App dashboard panels. */
  readonly 'app.dashboard.panels/v1': DashboardZoneWireContext;
  /** Workspace switcher entries. */
  readonly 'nav.spaces/v1': NavSpacesWireContext;
  /** Pipeline node inspector sections. */
  readonly 'pipeline.inspector.sections/v1': PipelineInspectorWireContext;
  /** Run detail panels. */
  readonly 'run.detail.panels/v1': RunDetailWireContext;
  /** Review detail body. */
  readonly 'review.detail.body/v1': ReviewDetailWireContext;
  /** Dataset detail panels. */
  readonly 'dataset.detail.panels/v1': DatasetDetailWireContext;
}

/**
 * Every context-bearing `app` zone id.
 *
 * @example Check a zone id
 * ```ts
 * import { APP_ZONE_IDS } from '@netscript/plugin-frontend-core';
 *
 * const candidate: string = 'run.detail.panels/v1';
 * console.log((APP_ZONE_IDS as readonly string[]).includes(candidate)); // true
 * ```
 */
export const APP_ZONE_IDS = [
  'app.dashboard.panels/v1',
  'nav.spaces/v1',
  'pipeline.inspector.sections/v1',
  'run.detail.panels/v1',
  'review.detail.body/v1',
  'dataset.detail.panels/v1',
] as const;

/**
 * One context-bearing `app` zone id.
 *
 * @example One typed zone id
 * ```ts
 * import type { AppZoneId } from '@netscript/plugin-frontend-core';
 *
 * const zone: AppZoneId = 'review.detail.body/v1';
 * console.log(zone);
 * ```
 */
export type AppZoneId = keyof AppZoneContextMap;

/**
 * Every navigation zone a `nav` contribution may target.
 *
 * @example The navigation zones
 * ```ts
 * import { APP_NAV_ZONE_IDS } from '@netscript/plugin-frontend-core';
 *
 * console.log(APP_NAV_ZONE_IDS.length); // 3
 * ```
 */
export const APP_NAV_ZONE_IDS = [
  'app.nav.sidebar/v1',
  'app.nav.topbar/v1',
  'app.nav.spaces/v1',
] as const;

/**
 * One navigation zone id.
 *
 * @example One navigation zone
 * ```ts
 * import type { AppNavZoneId } from '@netscript/plugin-frontend-core';
 *
 * const zone: AppNavZoneId = 'app.nav.topbar/v1';
 * console.log(zone);
 * ```
 */
export type AppNavZoneId = (typeof APP_NAV_ZONE_IDS)[number];

/**
 * A `zone` contribution: a view rendered into one typed host zone. Contributions are serializable
 * data, so code is referenced by package-relative export, never inlined.
 *
 * @example A view in the run detail zone
 * ```ts
 * import type { ZoneContribution } from '@netscript/plugin-frontend-core';
 *
 * const panel: ZoneContribution<'run.detail.panels/v1'> = {
 *   kind: 'zone',
 *   id: 'run-jobs',
 *   apiMajor: 1,
 *   title: 'Jobs for this run',
 *   zone: 'run.detail.panels/v1',
 *   loaderExport: './frontend/zones/run-jobs.loader',
 *   viewExport: './frontend/zones/run-jobs',
 *   match: { capability: 'jobs' },
 * };
 * console.log(panel.zone); // run.detail.panels/v1
 * ```
 */
export interface ZoneContribution<Z extends AppZoneId = AppZoneId> extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'zone';
  /** The target zone. */
  readonly zone: Z;
  /** Declarative routing hint. Rendering metadata only, never authorization. */
  readonly match?: {
    /** Entity type the contribution applies to. */
    readonly entityType?: string;
    /** Capability the host must grant for the contribution to render. */
    readonly capability?: string;
  };
  /** Framework-free data loader module; it exports a {@linkcode ZoneDataLoader} for `Z`. */
  readonly loaderExport?: ModuleRef;
  /** View module the host's renderer adapter loads. */
  readonly viewExport: ModuleRef;
  /** Package-owned stylesheets for the view. */
  readonly cssExports?: readonly ModuleRef[];
}

/**
 * Signature of the data loader a zone contribution's `loaderExport` module exports. It runs on the
 * host before render, bounded by `signal`, and returns serializable data.
 *
 * @example A pipeline-inspector loader
 * ```ts
 * import type { ZoneDataLoader } from '@netscript/plugin-frontend-core';
 *
 * export const loadWebhookSection: ZoneDataLoader<'pipeline.inspector.sections/v1'> = (
 *   context,
 *   signal,
 * ) => {
 *   signal.throwIfAborted();
 *   return Promise.resolve({ nodeId: context.nodeId });
 * };
 * ```
 */
export type ZoneDataLoader<Z extends AppZoneId> = (
  context: AppZoneContextMap[Z],
  signal: AbortSignal,
) => Promise<Readonly<Record<string, unknown>>>;
