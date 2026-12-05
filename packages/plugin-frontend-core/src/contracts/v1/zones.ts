/**
 * The closed, host-owned `app` zone vocabulary, the typed context each zone passes, and the
 * `zone` contribution kind.
 *
 * @module
 */

import type { AppContributionBase, ModuleRef } from './app-family.ts';

/** Context for `'app.dashboard.panels/v1'`: the app's dashboard. */
export interface DashboardZoneWireContext {
  /** Name of the app rendering the dashboard. */
  readonly appName: string;
}

/** Context for `'nav.spaces/v1'`: the workspace switcher. */
export interface NavSpacesWireContext {
  /** The active space, when one is selected. */
  readonly activeSpaceId?: string;
}

/** Context for `'pipeline.inspector.sections/v1'`: the inspector of one pipeline node. */
export interface PipelineInspectorWireContext {
  /** The pipeline being edited. */
  readonly pipelineId: string;
  /** The selected node. */
  readonly nodeId: string;
  /** The node's activity type, matched by a contribution's `match.entityType`. */
  readonly activityType?: string;
}

/** Context for `'run.detail.panels/v1'`: the detail page of one run. */
export interface RunDetailWireContext {
  /** The run being shown. */
  readonly runId: string;
  /** The pipeline the run belongs to, when it has one. */
  readonly pipelineId?: string;
}

/** Context for `'review.detail.body/v1'`: the body of one review. */
export interface ReviewDetailWireContext {
  /** The review being shown. */
  readonly reviewId: string;
}

/** Context for `'dataset.detail.panels/v1'`: the detail page of one dataset. */
export interface DatasetDetailWireContext {
  /** The dataset being shown. */
  readonly datasetId: string;
}

/**
 * Binds each `app` zone id to the JSON-serializable context its contributions receive. Contexts
 * never carry functions, ports, or secrets. Adding an optional field is a minor change; adding a
 * zone is a host release.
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

/** Every context-bearing `app` zone id. */
export const APP_ZONE_IDS = [
  'app.dashboard.panels/v1',
  'nav.spaces/v1',
  'pipeline.inspector.sections/v1',
  'run.detail.panels/v1',
  'review.detail.body/v1',
  'dataset.detail.panels/v1',
] as const;

/** One context-bearing `app` zone id. */
export type AppZoneId = keyof AppZoneContextMap;

/** Every navigation zone a `nav` contribution may target. */
export const APP_NAV_ZONE_IDS = [
  'app.nav.sidebar/v1',
  'app.nav.topbar/v1',
  'app.nav.spaces/v1',
] as const;

/** One navigation zone id. */
export type AppNavZoneId = (typeof APP_NAV_ZONE_IDS)[number];

/**
 * A `zone` contribution: a view rendered into one typed host zone. Contributions are serializable
 * data, so code is referenced by package-relative export, never inlined.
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
