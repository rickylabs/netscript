/**
 * `@netscript/sdk/in-process` server/host-runtime in-process service link.
 *
 * Dispatches typed `@netscript/sdk` oRPC calls directly to a mounted
 * `ServiceApp` via Web Platform `Request` / `Response` without opening a
 * network socket while preserving HTTP middleware, authn/authz, RFC 0001
 * contributions, cache partitioning, W3C tracing, abort lifecycle, and full
 * composition-root `AsyncLocalStorage.snapshot()` isolation.
 *
 * This subpath intentionally uses `node:async_hooks` and `node:crypto` and is
 * scoped to server and host runtimes. Universal browser-safe SDK entrypoints
 * (`.`, `./client`, `./presets`, `./ports`) never import this subpath.
 *
 * @example Bind a mounted service app directly
 * ```ts
 * import { createServiceClient } from '@netscript/sdk/client';
 * import { createInProcessTransport } from '@netscript/sdk/in-process';
 *
 * const transport = createInProcessTransport({ app: { fetch: () => new Response('ok') } });
 * void createServiceClient;
 * void transport;
 * ```
 *
 * @module
 */

export { captureInProcessRootSnapshot } from './root-snapshot.ts';
export {
  createInProcessServiceClient,
  type CreateInProcessServiceClientOptions,
  createInProcessTransport,
} from './create-client.ts';
export {
  clearInProcessServices,
  createInProcessServiceRegistry,
  type InProcessServiceApp,
  InProcessServiceError,
  type InProcessServiceErrorCode,
  type InProcessServiceRegistry,
  registerInProcessService,
  resolveInProcessService,
  unregisterInProcessService,
} from './registry.ts';
export type { ServiceClientTransport } from '../ports/service-client.ts';
