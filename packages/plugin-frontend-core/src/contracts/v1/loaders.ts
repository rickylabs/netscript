/**
 * Portable route data loaders. A loader module imports only these types, never a renderer, so
 * the same loader runs under any host adapter.
 *
 * @module
 */

/** What a portable route loader receives. Framework-free and serializable apart from `url`. */
export interface PortableRouteDataContext {
  /** The request URL. */
  readonly url: URL;
  /** Route parameters. */
  readonly params: Readonly<Record<string, string>>;
  /** Request state the host chose to expose, such as a correlation id. */
  readonly state: Readonly<Record<string, unknown>>;
}

/** What a portable route loader returns: data to render, or a redirect. */
export type PortableHandlerResult<TData> =
  | {
    /** Data passed to the view. */
    readonly data: TData;
  }
  | {
    /** Path or URL to redirect to. */
    readonly redirect: string;
  };

/**
 * Signature of the loader a `route` contribution's `loaderExport` module exports.
 *
 * @example A framework-free loader
 * ```ts
 * import type { PortableRouteLoader } from '@netscript/plugin-frontend-core';
 *
 * export const loadJobs: PortableRouteLoader<{ readonly filter: string }> = (context) => {
 *   const filter = context.url.searchParams.get('status') ?? 'all';
 *   return Promise.resolve(filter === 'legacy' ? { redirect: '/jobs' } : { data: { filter } });
 * };
 * ```
 */
export type PortableRouteLoader<TData> = (
  context: PortableRouteDataContext,
) => Promise<PortableHandlerResult<TData>>;
