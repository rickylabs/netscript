/** Shared compatibility types for page builders.
 *
 * @module
 */

import type { RouteConfig } from '../../../../runtime/server/fresh-compat.ts';

export type { EmptyRecord, UnknownRecord } from '../types.ts';

/**
 * Layer props keyed by layer id.
 *
 * @deprecated{removal: 0.2} Use `DefinePageLayerMap` from `'@netscript/fresh/builders'`.
 */
export type PageLayerMap = Record<string, object>;

/**
 * Renderable content accepted by builder-owned components, layouts, and slots.
 *
 * @deprecated{removal: 0.2} Use `ComponentChildren` from `'preact'`.
 */
export type PageRenderable =
  | null
  | undefined
  | boolean
  | number
  | bigint
  | string
  | {
    readonly type?: unknown;
    readonly props?: unknown;
    readonly key?: unknown;
  }
  | readonly PageRenderable[];

/**
 * Legacy component contract accepted by page and partial builders.
 *
 * @deprecated{removal: 0.2} Use `ComponentLike` from `'@netscript/fresh/builders'`.
 */
export interface ComponentLike<TProps extends object> {
  /** Render the component with the provided props. */
  (props: TProps): PageRenderable;
}

/**
 * Fresh route config emitted by framework partial routes.
 *
 * @deprecated{removal: 0.2} Use `RouteConfig` from `'@netscript/fresh/server'` or `'@netscript/fresh-runtime/types'`.
 */
export type PartialRouteConfig = RouteConfig;

/**
 * Minimal cache-entry shape accepted by page layer loaders.
 *
 * @deprecated{removal: 0.2} Use `DefinePageCacheEntry` from `'@netscript/fresh/builders'`.
 */
export interface PageCacheEntry<T> {
  /** Cached payload. */
  readonly data: T;
  /** Unix epoch timestamp in milliseconds. */
  readonly cachedAt: number;
}
