/**
 * Server-only utilities for Fresh
 *
 * This module exports utilities that depend on server-side packages like @netscript/kv.
 * Import from '@netscript/fresh/server' instead of '@netscript/fresh' for these utilities.
 *
 * @module
 */

export {
  createNitroServiceHandler,
  type NitroServiceEvent,
  type NitroServiceHandle,
  type NitroServiceOptions,
  type UnifiedService,
} from './nitro-service-handler.ts';
export type { InProcessServiceApp } from '@netscript/sdk/in-process';
export { createDefine } from '@netscript/fresh-runtime';
export type { App, FreshConfig, Middleware, RouteConfig } from './fresh-compat.ts';
export {
  defineFreshApp,
  type DefineFreshAppOptions,
  type FreshAppFactory,
  type FreshAppFsRoutes,
  type FreshAppTelemetryAttribute,
  type FreshAppTelemetryOptions,
} from './define-fresh-app.ts';
export { type FreshQueryCacheInvalidationOptions } from './query-cache-invalidation.ts';

// Streaming SSR
export {
  createStreamingResponse,
  renderToStream,
  type StreamingRenderable,
  type StreamingRenderer,
  type StreamingRenderStream,
  type StreamRenderOptions,
  type StreamRenderResult,
} from './stream.ts';

// Streaming error boundary
export {
  type StreamBoundaryRenderable,
  StreamErrorBoundary,
  type StreamErrorBoundaryProps,
} from './stream-error-boundary.tsx';
