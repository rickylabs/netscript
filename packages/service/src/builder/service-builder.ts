/**
 * ServiceBuilder - Fluent API for building Deno services.
 *
 * This module is the public surface: the {@link ServiceConfig} and
 * {@link ServiceBuilder} contracts plus the {@link createService} factory. The
 * mutable implementation lives in `service-builder-impl.ts`, with oRPC wiring and
 * HTTP listener mechanics further split into `service-rpc.ts` and
 * `service-listener.ts`.
 *
 * @example
 * ```typescript
 * import { createService, type DbHealthPort, type ServiceRouter } from '@netscript/service';
 *
 * declare const router: ServiceRouter;
 * declare const db: DbHealthPort;
 *
 * const running = await createService(router, { name: 'users', version: '1.0.0' })
 *   .withCors()
 *   .withLogger()
 *   .withDatabase(db)
 *   .withOpenAPI({ title: 'Users API' })
 *   .withDocs()
 *   .withRPC()
 *   .withHealth()
 *   .serve({ port: 3000 });
 *
 * await running.stop();
 * ```
 *
 * @module
 */

import type { RPCHandlerConfig } from '../primitives/handlers.ts';
import type { LoggerMiddlewareOptions } from '@netscript/logger/middleware';
import type { AuthnOptions, AuthzOptions } from '../auth/options.ts';
import type {
  ServiceProcedureRateLimitOptions,
  ServiceRateLimitOptions,
  VariableOptions,
} from '../rate-limit/middleware/options.ts';
import type { ServiceBodyLimitOptions } from '../primitives/body-limit.ts';
import type { HealthCheck, HealthCheckAdapterOptions } from '../primitives/health.ts';
import type {
  ContextFactory,
  CorsOptions,
  DbContext,
  DbExecutionContextResolver,
  RunningService,
  ServeOptions,
  ServiceApp,
  ServiceHandler,
  ServiceHealthDatabase,
  ServiceMiddleware,
  ServiceRouteMethod,
  ServiceRouter,
  ShutdownHook,
  StartedService,
  StartOptions,
} from '../types.ts';
import { ServiceBuilderImpl } from './service-builder-impl.ts';
import type { StreamProxyMount } from './stream-proxy-mount.ts';

/**
 * Service configuration options.
 */
export interface ServiceConfig {
  /** Service name (used for logging, telemetry, health checks) */
  name: string;
  /** Service version (e.g., '1.0.0') */
  version?: string;
  /** Default port if not specified in serve() */
  port?: number;
}

/** Fluent builder for configuring and materializing a NetScript service. */
export interface ServiceBuilder<
  TRouter extends ServiceRouter,
  TCustom extends object = Record<never, never>,
> {
  /**
   * Enables CORS with explicit origins or `NETSCRIPT_CORS_ORIGINS` when omitted.
   * Unset origins deny cross-origin access. `build()` rejects wildcard origins
   * combined with credentials before a listener starts.
   */
  withCors(options?: CorsOptions): ServiceBuilder<TRouter, TCustom>;

  /** Enables structured request logging middleware. */
  withLogger(options?: LoggerMiddlewareOptions): ServiceBuilder<TRouter, TCustom>;

  /** Adds database context, health, and readiness wiring. */
  withDatabase(
    db: DbContext,
    healthCheckDb?: ServiceHealthDatabase,
    healthCheckOptions?: HealthCheckAdapterOptions,
  ): ServiceBuilder<TRouter, TCustom>;

  /** Binds trusted per-request `DbExecutionContext` from the verified oRPC principal. */
  withDbExecutionContext(
    resolver: DbExecutionContextResolver,
  ): ServiceBuilder<TRouter, TCustom>;

  /** Adds a custom health check. */
  withHealthCheck(check: HealthCheck): ServiceBuilder<TRouter, TCustom>;

  /** Adds a custom readiness check. */
  withReadinessCheck(check: () => Promise<boolean>): ServiceBuilder<TRouter, TCustom>;

  /** Configures the OpenAPI JSON endpoint. */
  withOpenAPI(
    options?: { title?: string; description?: string },
  ): ServiceBuilder<TRouter, TCustom>;

  /** Configures the Scalar API documentation UI. */
  withDocs(options?: { specUrl?: string }): ServiceBuilder<TRouter, TCustom>;

  /** Configures oRPC RPC and OpenAPI request handlers. */
  withRPC(
    options?: {
      rpcPath?: string;
      apiPath?: string;
      debug?: boolean;
      redactFields?: readonly string[];
      traceContext?: boolean;
      /** Keep the HTTP and procedure spans only, or preserve verbose oRPC steps (default). */
      traceDetail?: 'compact' | 'verbose';
      rpcAliases?: readonly string[];
      deprecatedRpcRoutes?: readonly {
        readonly pathPrefix: string;
        readonly replacementPrefix: string;
      }[];
      rpcRouter?: ServiceRouter;
      cors?: RPCHandlerConfig['cors'];
      requestCompression?: RPCHandlerConfig['requestCompression'];
      responseCompression?: RPCHandlerConfig['responseCompression'];
      propagation?: RPCHandlerConfig['propagation'];
      /** Set false when callers must send queries by POST. */
      allowGetRpc?: boolean;
      /** Abort a streaming procedure when the consumer disconnects. Defaults to true. */
      signalSync?: boolean;
      /** Milliseconds until the call returns a result or a stream. Disabled by default. */
      timeout?: number;
      /** Maximum lifetime in milliseconds once a stream opens. Disabled by default. */
      streamingTimeout?: number;
      /** HTTP statuses for custom errors. Include custom statuses from lazy routers. */
      errorStatusMap?: Readonly<Record<string, number>>;
      smartCoercion?: boolean;
      /** Opt into a minimal error body and status for invalid OpenAPI inputs only. */
      validationStatus?: 400 | 422;
      /** Emit response headers set by procedures even without a quota stage. */
      responseHeaders?: boolean;
    },
  ): ServiceBuilder<TRouter, TCustom>;

  /**
   * Enables authentication for guarded service paths.
   *
   * @example
   * ```typescript
   * createService(router, { name: 'users' })
   *   .withAuthn({ authenticator })
   *   .withRPC();
   * ```
   */
  withAuthn(options: AuthnOptions): ServiceBuilder<TRouter, TCustom>;

  /**
   * Enables authorization for authenticated requests.
   *
   * @example
   * ```typescript
   * createService(router, { name: 'users' })
   *   .withAuthn({ authenticator })
   *   .withAuthz({ authorizer })
   *   .withRPC();
   * ```
   */
  withAuthz(options: AuthzOptions): ServiceBuilder<TRouter, TCustom>;

  /**
   * Rejects request bodies larger than `maxBytes` with a typed JSON `413`
   * before any handler parses them. Installed by `build()` after
   * authentication and authorization; applies to the RPC and OpenAPI
   * projections and to custom routes.
   *
   * @example
   * ```typescript
   * import { createService, type ServiceRouter } from '@netscript/service';
   *
   * declare const router: ServiceRouter;
   *
   * createService(router, { name: 'uploads' })
   *   .withBodyLimit({ maxBytes: 8 * 1024 * 1024 })
   *   .withRPC();
   * ```
   */
  withBodyLimit(options: ServiceBodyLimitOptions): ServiceBuilder<TRouter, TCustom>;

  /**
   * Limits selected routes before routing, using the existing `use()` seam.
   * Middleware runs in call order; install before any immediate health/info routes.
   * All selected routes share a quota per key. Repeated calls add independent stages.
   *
   * @param options - Route selection, quota, client-key policy, and atomic store.
   * @returns This configured builder.
   * @example
   * ```ts
   * import { createService } from '@netscript/service';
   * import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';
   * const app = createService({}, { name: 'device' })
   *   .withRateLimit({ routes: ['/device/start'], limit: 5, windowMs: 60_000,
   *     store: createMemoryRateLimitStore() })
   *   .route('post', '/device/start', (c) => c.json({ started: true }))
   *   .build();
   * ```
   */
  withRateLimit(options: ServiceRateLimitOptions): ServiceBuilder<TRouter, TCustom>;

  /**
   * Adds a procedure-level rate-limit stage over an RFC 0008 {@link RateLimitStore}.
   *
   * Runs inside the oRPC procedure pipeline after authentication and authorization
   * (and before Zod input validation), deriving `Retry-After` from
   * `decision.retryAt ?? decision.resetAt` and emitting HTTP `Retry-After` via
   * oRPC's `ResponseHeadersPlugin`. Must use a disjoint `RateLimitStore` instance /
   * serialized key prefix from any HTTP-edge `withRateLimit()` stage.
   *
   * @param options - Quota bounds, disjoint store, optional key resolver, and IPv6 prefix.
   * @returns This configured builder.
   * @example
   * ```ts
   * import { createService } from '@netscript/service';
   * import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';
   * const app = createService({}, { name: 'orders' })
   *   .withProcedureRateLimit({
   *     limit: 120,
   *     windowMs: 60_000,
   *     store: createMemoryRateLimitStore(),
   *   })
   *   .withRPC()
   *   .build();
   * void app;
   * ```
   */
  withProcedureRateLimit(
    options: ServiceProcedureRateLimitOptions | VariableOptions,
  ): ServiceBuilder<TRouter, TCustom>;

  /** Sets the per-request oRPC context factory. */
  withContext<TNext extends object>(
    factory: ContextFactory<TNext>,
  ): ServiceBuilder<TRouter, TNext>;

  /** Registers an async startup hook. */
  onStartup(hook: () => Promise<void>): ServiceBuilder<TRouter, TCustom>;

  /**
   * Registers an async teardown hook run during graceful shutdown.
   *
   * @example
   * ```typescript
   * const running = await createService(router, { name: 'users' })
   *   .onShutdown(async () => {
   *     await db.close();
   *   })
   *   .serve({ port: 3000 });
   *
   * await running.stop();
   * ```
   */
  onShutdown(hook: ShutdownHook): ServiceBuilder<TRouter, TCustom>;

  /** Configures health check endpoints. */
  withHealth(
    options?: { checks?: HealthCheck[]; includeDetails?: boolean },
  ): ServiceBuilder<TRouter, TCustom>;

  /**
   * Adds custom middleware to the service. Middleware runs in call order,
   * after earlier `withCors()` / `withLogger()` calls and before the
   * authentication, authorization, and body-limit stages installed by
   * `build()`.
   */
  use(middleware: ServiceMiddleware): ServiceBuilder<TRouter, TCustom>;

  /** Adds a custom (raw, non-oRPC) route to the service. `'all'` matches every method. */
  route(
    method: ServiceRouteMethod,
    path: string,
    handler: ServiceHandler,
  ): ServiceBuilder<TRouter, TCustom>;

  /**
   * Registers an authorizing SSE stream proxy mount governed by service authentication,
   * authoritative contract/overlay policy binding, pre-authn canonicalization/credential guards,
   * and pre-drain `shutdownSignal`.
   */
  withStreamProxy(mount: StreamProxyMount): ServiceBuilder<TRouter, TCustom>;

  /** Configures the root service information endpoint. */
  withServiceInfo(): ServiceBuilder<TRouter, TCustom>;

  /** Builds a mountable service app without starting a listener. */
  build(): ServiceApp;

  /**
   * Captures a clean composition-root async snapshot, runs `onStartup` hooks,
   * and returns a non-listening {@link StartedService} handle with in-flight
   * draining and graceful `stop()`.
   *
   * Must be called at the process composition root outside any active request
   * `AsyncLocalStorage` or non-root OpenTelemetry context.
   *
   * @example
   * ```typescript
   * import { createService, type ServiceRouter } from '@netscript/service';
   *
   * declare const router: ServiceRouter;
   *
   * const started = await createService(router, { name: 'orders' })
   *   .withRPC()
   *   .start();
   * await started.stop();
   * ```
   */
  start(options?: StartOptions): Promise<StartedService>;

  /** Starts the service listener. */
  serve(options?: ServeOptions): Promise<RunningService>;
}

/**
 * Factory function to create a new service builder.
 *
 * @example
 * ```typescript
 * import type { ServiceRouter } from '@netscript/service';
 *
 * declare const router: ServiceRouter;
 *
 * const running = await createService(router, { name: 'users', version: '1.0.0' })
 *   .withCors()
 *   .withLogger()
 *   .withOpenAPI()
 *   .withDocs()
 *   .withRPC()
 *   .withHealth()
 *   .serve({ port: 3000 });
 *
 * await running.stop();
 * ```
 */
export function createService<T extends ServiceRouter>(
  router: T,
  config: ServiceConfig,
): ServiceBuilder<T> {
  return new ServiceBuilderImpl(router, config);
}
