/**
 * Per-request SSR query lifecycle for Fresh loaders (`@netscript/fresh/query/ssr`).
 *
 * @module
 */

export type { DehydratedStateCodec, HydrateFromDehydratedOptions } from './hydration-codec.ts';
export {
  createSsrQueryClient,
  type DehydrateQueryClientOptions,
  type SsrQueryClient,
  type SsrQueryClientOptions,
  type SsrQueryFnClient,
  withSsrQueryClient,
} from './ssr-query-client.ts';
