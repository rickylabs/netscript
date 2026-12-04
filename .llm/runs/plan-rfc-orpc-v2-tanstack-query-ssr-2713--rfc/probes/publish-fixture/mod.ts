/**
 * Per-request SSR query lifecycle for Fresh loaders (`@netscript/fresh/query/ssr`).
 *
 * Pure re-export manifest per `docs/architecture/doctrine/05-folder-structure.md:14`.
 *
 * @module
 */

export type {
  DehydratedStateCodec,
  HydrateFromDehydratedOptions,
} from './hydration-codec.ts';
export {
  createSsrQueryClient,
  type DehydrateQueryClientOptions,
  type SsrQueryClient,
  type SsrQueryClientOptions,
  type SsrQueryFnClient,
  withSsrQueryClient,
} from './ssr-query-client.ts';
