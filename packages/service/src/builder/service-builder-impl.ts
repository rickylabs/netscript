/**
 * Internal implementation of the {@link ServiceBuilder} fluent API.
 *
 * The public surface (interface + factory) lives in `service-builder.ts`; this
 * file holds the mutable builder class. Heavy concerns are delegated:
 * - oRPC endpoint wiring → `service-rpc.ts` ({@link wireRpc})
 * - HTTP listener lifecycle → `service-listener.ts` ({@link startServiceListener})
 *
 * @module
 */

import { type Context, Hono } from 'hono';
import { ensureLogging } from '@netscript/logger';
import { loggerMiddleware, type LoggerMiddlewareOptions } from '@netscript/logger/middleware';
import { captureDenoServerSpan, createHonoTracingMiddleware } from '@netscript/telemetry/hono';
import { createAuthnMiddleware, createAuthzMiddleware } from '../auth/auth-middleware.ts';
import {
  createProcedurePipelineCache,
  wrapRouterWithProcedurePipeline,
} from '../middleware/procedure-pipeline.ts';
import {
  assertServiceCorsOptions,
  createServiceCorsMiddleware,
  resolveServiceCorsOptions,
} from '../middleware/service-cors.ts';
import type {
  ContractPolicyAuthorizerPort,
  InternalCallerPredicate,
  ProcedurePolicyResolver,
} from '../auth/contract/contract-policy.ts';
import {
  type BoundContractAuthorizerEntry,
  getBoundContractAuthorizer,
} from '../auth/contract/procedure-policy-decision.ts';
import type { AuthnOptions, AuthzOptions } from '../auth/options.ts';
import type { AuthorizerPort } from '../auth/types.ts';
import { type ServiceLifecycleTracker, startServiceLifecycle } from '../runtime/started-service.ts';
import {
  createBodyLimitMiddleware,
  type ServiceBodyLimitOptions,
} from '../primitives/body-limit.ts';
import {
  createHealthHandler,
  createLivenessHandler,
  createReadinessHandler,
  type HealthCheck,
  type HealthCheckAdapterOptions,
  healthChecks,
  isDbHealthPort,
  probeServiceDatabase,
} from '../primitives/health.ts';
import { createOpenAPISpec, createScalarDocs, createScalarJs } from '../primitives/openapi.ts';
import { createErrorHandler, createNotFoundHandler } from '../primitives/handlers.ts';
import { createRpcPathMatcher } from '../primitives/rpc-protocol-guard.ts';
import type {
  ContextFactory,
  CorsOptions,
  DbContext,
  DbExecutionContextResolver,
  RunningService,
  ServeOptions,
  ServiceApp,
  ServiceHandler,
  ServiceHandlerContext,
  ServiceHealthDatabase,
  ServiceMiddleware,
  ServiceRouteMethod,
  ServiceRouter,
  ShutdownHook,
  StartedService,
  StartOptions,
} from '../types.ts';
import { createRateLimitMiddleware } from '../rate-limit/middleware/rate-limit-middleware.ts';
import {
  type PreparedProcedureRateLimitStage,
  prepareProcedureRateLimitStage,
} from '../rate-limit/middleware/procedure-rate-limit.ts';
import type {
  ServiceProcedureRateLimitOptions,
  ServiceRateLimitOptions,
  VariableOptions,
} from '../rate-limit/middleware/options.ts';
import type { ServiceBuilder, ServiceConfig } from './service-builder.ts';
import {
  buildServicePipelineConfig,
  buildServiceRpcContext,
  wrapAndWireServiceRpc,
} from './service-pipeline-wiring.ts';
import { resolveRpcWiringPaths, type RpcWiringOptions } from './service-rpc.ts';
import { startServiceListener } from './service-listener.ts';
import {
  disconnectServiceDatabases,
  registerServiceDatabases,
  type ServiceDatabaseResource,
} from './service-resources.ts';
import type { StreamProxyMount } from './stream-proxy-mount.ts';
import {
  createPreAuthnStreamGuardMiddleware,
  installStreamProxyRoutes,
  type PreparedStreamProxyMount,
  prepareStreamProxyMounts,
} from './service-stream-proxy.ts';

interface DeferredRoute {
  readonly method: ServiceRouteMethod;
  readonly path: string;
  readonly handler: ServiceHandler;
}

/**
 * Internal builder implementation for creating Deno services with consistent patterns.
 *
 * Provides a Layer 2 API that allows customization while maintaining sensible
 * defaults. For a Layer 3 one-liner, use `defineService()`. Construct via the
 * `createService()` factory rather than directly.
 */
export class ServiceBuilderImpl<
  TRouter extends ServiceRouter,
  TCustom extends object = Record<never, never>,
> implements ServiceBuilder<TRouter, TCustom> {
  private app: Hono;
  private router: TRouter;
  private config: ServiceConfig;
  private healthChecks: HealthCheck[] = [];
  private readinessChecks: Array<() => Promise<boolean>> = [];
  private rpcConfigured = false;
  private openApiConfigured = false;
  private docsConfigured = false;
  private healthConfigured = false;
  private healthInstalled = false;
  private healthIncludeDetails = true;
  private startupHooks: Array<() => Promise<void>> = [];
  private shutdownHooks: ShutdownHook[] = [];
  private contextFactory: ContextFactory<TCustom> = () => ({}) as TCustom;
  private database: DbContext | null = null;
  private readonly databaseResources = new Set<ServiceDatabaseResource>();
  private dbExecutionContextResolver: DbExecutionContextResolver | undefined;
  private authnOptions: AuthnOptions | null = null;
  private authzOptions: AuthzOptions | null = null;
  private authInstalled = false;
  private bodyLimitMiddleware: ServiceMiddleware | null = null;
  private bodyLimitInstalled = false;
  private corsOptions: NonNullable<CorsOptions>[] = [];
  private rpcOptions: (RpcWiringOptions & { traceContext?: boolean }) | null = null;
  private rpcPreflightMatcher: ((requestPath: string) => Promise<boolean>) | null = null;
  private openApiOptions: { title?: string; description?: string } | null = null;
  private docsOptions: { specUrl?: string } | null = null;
  private deferredRoutes: DeferredRoute[] = [];
  private installedRoutes: readonly DeferredRoute[] = [];
  private deferredRoutesInstalled = false;
  private serviceInfoConfigured = false;
  private streamProxies: StreamProxyMount[] = [];
  private boundInternalCaller: InternalCallerPredicate | undefined;
  private boundContractAuth: BoundContractAuthorizerEntry | undefined;
  private lifecycleTracker: ServiceLifecycleTracker | undefined;
  private wrappedCanonicalRouter: TRouter | undefined;
  private started = false;
  private readonly serviceId: symbol;
  private readonly httpRateLimitStores = new Set<PreparedProcedureRateLimitStage['store']>();
  private readonly procedureRateLimitStages: PreparedProcedureRateLimitStage[] = [];
  private readonly pipelineCache = createProcedurePipelineCache();

  private httpTracing: ReturnType<typeof createHonoTracingMiddleware>;

  constructor(router: TRouter, config: ServiceConfig) {
    this.app = new Hono();
    this.router = router;
    this.config = config;
    this.serviceId = Symbol(`netscript:service:${config.name}`);
    this.httpTracing = createHonoTracingMiddleware({ serviceName: this.config.name });
    this.app.use('*', (c, next) => this.httpTracing(c, next));
  }

  /**
   * Enables CORS middleware.
   *
   * @param options - CORS configuration options
   */
  withCors(options?: CorsOptions): ServiceBuilder<TRouter, TCustom> {
    const resolved = resolveServiceCorsOptions(options);
    this.corsOptions.push(resolved);
    this.use(
      createServiceCorsMiddleware(
        resolved,
        (path) => this.rpcPreflightMatcher?.(path) ?? false,
      ),
    );
    return this;
  }

  /**
   * Enables request logging middleware using @netscript/logger.
   *
   * Provides structured logging with:
   * - Automatic request ID generation/propagation
   * - Request start/completion timing
   * - Configurable skip paths (health checks skipped by default)
   * - Logger injection into context (access via `ctx.get('logger')`)
   *
   * @param options - Logger middleware configuration
   */
  withLogger(options?: LoggerMiddlewareOptions): ServiceBuilder<TRouter, TCustom> {
    this.app.use('*', loggerMiddleware(this.config.name, options));
    return this;
  }

  /**
   * Adds a database health check, readiness check, and injects db into oRPC context.
   *
   * The database will be available in your router handlers via `context.db`.
   *
   * @param db - Drizzle database handle or multi-database context object
   *
   * @example
   * ```typescript
   * // In your service setup:
   * createService(router, { name: 'users' })
   *   .withDatabase(db.postgres)
   *   .withRPC()
   *   .serve();
   *
   * // In your router handlers, access via context:
   * const handler = base.handler(async ({ context }) => {
   *   const users = await context.db.user.findMany();
   *   return users;
   * });
   * ```
   */
  withDatabase(
    db: DbContext,
    healthCheckDb?: ServiceHealthDatabase,
    healthCheckOptions?: HealthCheckAdapterOptions,
  ): ServiceBuilder<TRouter, TCustom> {
    // Store database reference for context injection
    this.database = db;
    registerServiceDatabases(this.databaseResources, db);

    // Wire up health + readiness checks when a probeable handle is supplied or when `db` itself is a `DbHealthPort`.
    const resolvedHealthDb = healthCheckDb ?? (isDbHealthPort(db) ? db : undefined);
    if (resolvedHealthDb) {
      this.healthChecks.push(healthChecks.database(resolvedHealthDb, healthCheckOptions));

      this.readinessChecks.push(async () => {
        try {
          return (await probeServiceDatabase(resolvedHealthDb, healthCheckOptions)).healthy;
        } catch {
          return false;
        }
      });
    }

    return this;
  }

  /** Binds trusted per-request `DbExecutionContext` inside the oRPC procedure pipeline. */
  withDbExecutionContext(
    resolver: DbExecutionContextResolver,
  ): ServiceBuilder<TRouter, TCustom> {
    this.dbExecutionContextResolver = resolver;
    return this;
  }

  /**
   * Adds a custom health check.
   *
   * @param check - Health check definition
   */
  withHealthCheck(check: HealthCheck): ServiceBuilder<TRouter, TCustom> {
    this.healthChecks.push(check);
    return this;
  }

  /**
   * Adds a custom readiness check.
   *
   * @param check - Async function returning true if ready
   */
  withReadinessCheck(check: () => Promise<boolean>): ServiceBuilder<TRouter, TCustom> {
    this.readinessChecks.push(check);
    return this;
  }

  /**
   * Configures OpenAPI spec generation endpoint at /api/openapi.json.
   *
   * @param options - OpenAPI configuration
   */
  withOpenAPI(
    options?: { title?: string; description?: string },
  ): ServiceBuilder<TRouter, TCustom> {
    if (this.openApiConfigured) return this;
    this.openApiConfigured = true;
    this.openApiOptions = options ?? {};
    return this;
  }

  /**
   * Configures Scalar documentation UI at /api/docs.
   *
   * @param options - Scalar docs configuration
   */
  withDocs(options?: { specUrl?: string }): ServiceBuilder<TRouter, TCustom> {
    if (this.docsConfigured) return this;
    this.docsConfigured = true;

    this.docsOptions = options ?? {};
    return this;
  }

  /**
   * Configures oRPC handlers for both RPC and OpenAPI endpoints.
   *
   * - /api/rpc/* - Type-safe RPC endpoint
   * - /api/* - REST-style OpenAPI endpoint
   *
   * @param options - RPC configuration
   * @param options.rpcPath - Path for RPC endpoint (default: '/api/rpc')
   * @param options.apiPath - Path for OpenAPI endpoint (default: '/api')
   * @param options.debug - Enable debug mode for verbose oRPC logging (default: NETSCRIPT_DEBUG env var)
   * @param options.redactFields - Extra field-name fragments redacted from debug-mode RPC input logs
   * @param options.traceContext - Enable trace context propagation (default: true)
   * @param options.rpcAliases - Deprecated RPC prefixes serving the same router
   */
  withRPC(
    options?: RpcWiringOptions & { traceContext?: boolean },
  ): ServiceBuilder<TRouter, TCustom> {
    if (this.rpcConfigured) return this;
    if (options?.traceDetail === 'compact') {
      this.httpTracing = createHonoTracingMiddleware({
        serviceName: this.config.name,
        traceDetail: 'compact',
      });
    } else if (options?.traceDetail !== undefined && options.traceDetail !== 'verbose') {
      throw new TypeError('traceDetail must be compact or verbose');
    }
    this.rpcConfigured = true;
    this.rpcOptions = options
      ? {
        ...options,
        ...(options.rpcAliases ? { rpcAliases: [...options.rpcAliases] } : {}),
        ...(options.deprecatedRpcRoutes
          ? { deprecatedRpcRoutes: options.deprecatedRpcRoutes.map((route) => ({ ...route })) }
          : {}),
      }
      : {};

    return this;
  }

  /** Enables authentication middleware for guarded paths. */
  withAuthn(options: AuthnOptions): ServiceBuilder<TRouter, TCustom> {
    this.authnOptions = options;
    return this;
  }

  /** Enables authorization middleware for guarded paths. */
  withAuthz(options: AuthzOptions): ServiceBuilder<TRouter, TCustom> {
    this.authzOptions = options;
    return this;
  }

  /**
   * Limits request bodies to `options.maxBytes`, answering larger ones with a
   * typed JSON `413` before any route or oRPC handler parses them.
   *
   * The limit is installed by `build()` after authentication and authorization,
   * so unauthenticated callers are rejected before their body is read, and it
   * covers the RPC projection, the OpenAPI projection, and custom `route()`s.
   * Calling it again replaces the previous limit.
   *
   * @param options - Body limit configuration
   * @throws {RangeError} When `maxBytes` is not a positive safe integer.
   */
  withBodyLimit(options: ServiceBodyLimitOptions): ServiceBuilder<TRouter, TCustom> {
    this.bodyLimitMiddleware = createBodyLimitMiddleware(options);
    return this;
  }

  /** Adds a route-scoped quota stage through the existing middleware seam. */
  withRateLimit(options: ServiceRateLimitOptions): ServiceBuilder<TRouter, TCustom> {
    if (this.procedureRateLimitStages.some((stage) => stage.store === options.store)) {
      throw new Error(
        '[netscript.service.rate-limit] HTTP edge withRateLimit() and withProcedureRateLimit() must use disjoint RateLimitStore instances to avoid double-counting HTTP requests.',
      );
    }
    const middleware = createRateLimitMiddleware(options);
    this.httpRateLimitStores.add(options.store);
    return this.use(middleware);
  }

  /** Adds a procedure-level quota stage executed inside the oRPC procedure pipeline. */
  withProcedureRateLimit(
    options: ServiceProcedureRateLimitOptions | VariableOptions,
  ): ServiceBuilder<TRouter, TCustom> {
    if (this.httpRateLimitStores.has(options.store)) {
      throw new Error(
        '[netscript.service.rate-limit] withProcedureRateLimit() and HTTP edge withRateLimit() must use disjoint RateLimitStore instances to avoid double-counting HTTP requests.',
      );
    }
    const stage = prepareProcedureRateLimitStage(options);
    this.procedureRateLimitStages.push(stage);
    return this;
  }

  /**
   * Builds the per-request oRPC context: custom factory output plus the optional
   * database handle, distributed-trace headers, unified request ID, and authenticated principal.
   */
  private buildRpcContext(
    c: Context,
    traceContext: boolean,
  ): ServiceHandlerContext<TCustom> {
    return buildServiceRpcContext(c, traceContext, {
      serviceId: this.serviceId,
      serviceName: this.config.name,
      contextFactory: this.contextFactory,
      database: this.database,
      needsHttpMeta: this.procedureRateLimitStages.length > 0 ||
        this.authnOptions !== null ||
        this.authzOptions !== null ||
        this.lifecycleTracker !== undefined,
    });
  }

  /**
   * Sets a custom context factory for oRPC handlers.
   *
   * Use this to inject custom context into all oRPC handlers.
   *
   * @param factory - Function that receives service context and returns oRPC context
   *
   * @example
   * ```typescript
   * createService(router, { name: 'users' })
   *   .withContext((c) => ({
   *     userId: c.req.header('X-User-ID'),
   *     tenant: c.req.header('X-Tenant-ID'),
   *   }))
   *   .withRPC()
   * ```
   */
  withContext<TNext extends object>(
    factory: ContextFactory<TNext>,
  ): ServiceBuilder<TRouter, TNext> {
    this.contextFactory = factory as ContextFactory<TCustom & TNext>;
    return this;
  }

  /**
   * Registers an async startup hook to run before the server starts.
   *
   * Use this for initialization tasks like registering jobs, seeding data,
   * or connecting to external services.
   *
   * @param hook - Async function to run on startup
   *
   * @example
   * ```typescript
   * createService(router, { name: 'workers' })
   *   .onStartup(async () => {
   *     await registerPluginJobs();
   *   })
   *   .serve()
   * ```
   */
  onStartup(hook: () => Promise<void>): ServiceBuilder<TRouter, TCustom> {
    this.startupHooks.push(hook);
    return this;
  }

  /**
   * Registers an async teardown hook to run during graceful shutdown.
   *
   * Hooks run in reverse registration order when `RunningService.stop()` is
   * called or when the listener receives a handled OS signal.
   *
   * @param hook - Async or sync teardown function to run on shutdown
   *
   * @example
   * ```typescript
   * createService(router, { name: 'users' })
   *   .onShutdown(async () => {
   *     await db.close();
   *   })
   *   .serve()
   * ```
   */
  onShutdown(hook: ShutdownHook): ServiceBuilder<TRouter, TCustom> {
    this.shutdownHooks.push(hook);
    return this;
  }

  /**
   * Configures health check endpoints.
   *
   * - /health - Comprehensive health check with all registered checks
   * - /health/live - Simple liveness probe
   * - /health/ready - Readiness probe with dependency checks
   *
   * @param options - Health check configuration
   */
  withHealth(
    options?: { checks?: HealthCheck[]; includeDetails?: boolean },
  ): ServiceBuilder<TRouter, TCustom> {
    if (this.healthConfigured) return this;
    this.healthConfigured = true;

    if (options?.checks) {
      this.healthChecks.push(...options.checks);
    }
    this.healthIncludeDetails = options?.includeDetails ?? true;
    return this;
  }

  private installHealth(): void {
    if (!this.healthConfigured || this.healthInstalled) return;
    this.app.get(
      '/health',
      createHealthHandler({
        checks: this.healthChecks,
        version: this.config.version,
        includeDetails: this.healthIncludeDetails,
      }),
    );
    this.app.get('/health/live', createLivenessHandler());
    this.app.get('/health/ready', createReadinessHandler(this.readinessChecks));
    this.healthInstalled = true;
  }

  /**
   * Adds custom middleware to the service.
   *
   * Middleware is registered immediately, in call order, so it runs before the
   * authentication, authorization, and body-limit stages that `build()`
   * installs, and after any `withCors()` / `withLogger()` called earlier.
   *
   * @param middleware - Service middleware handler
   */
  use(middleware: ServiceMiddleware): ServiceBuilder<TRouter, TCustom> {
    this.app.use('*', middleware);
    return this;
  }

  /**
   * Adds a custom route to the service.
   *
   * @param method - HTTP method
   * @param path - Route path
   * @param handler - Route handler
   */
  route(
    method: ServiceRouteMethod,
    path: string,
    handler: ServiceHandler,
  ): ServiceBuilder<TRouter, TCustom> {
    this.deferredRoutes.push({ method, path, handler });
    return this;
  }

  /** Registers an authorizing SSE stream proxy mount on the service. */
  withStreamProxy(mount: StreamProxyMount): ServiceBuilder<TRouter, TCustom> {
    this.streamProxies.push(mount);
    return this;
  }

  /**
   * Configures the service root endpoint with service info.
   */
  withServiceInfo(): ServiceBuilder<TRouter, TCustom> {
    this.serviceInfoConfigured = true;
    this.app.get('/', (c: Context) =>
      c.json({
        service: this.config.name,
        version: this.config.version ?? '1.0.0',
        message: 'NetScript service is running. Open /api/docs for the oRPC playground.',
        endpoints: this.serviceInfoEndpoints(),
      }));
    return this;
  }

  /** Advertise custom routes mounted by build(), not routes added afterward. */
  private serviceInfoEndpoints(): Record<string, string> {
    const endpoints: Record<string, string> = {
      rpc: '/api/rpc/*',
      openapi: '/api/*',
      spec: '/api/openapi.json',
      docs: '/api/docs',
      playground: '/api/docs',
      health: '/health',
    };

    for (const route of this.installedRoutes) {
      endpoints[`${route.method.toUpperCase()} ${route.path}`] = route.path;
    }

    return endpoints;
  }

  /**
   * Builds and returns the service app instance.
   * Adds error handlers and returns the app for further customization.
   */
  build(): ServiceApp {
    for (const options of this.corsOptions) assertServiceCorsOptions(options);
    const preparedStreams = this.prepareStreamProxies();
    this.installAuth(preparedStreams);
    this.installBodyLimit();
    this.installHealth();
    this.installDeferredRoutes(preparedStreams);
    this.app.notFound(createNotFoundHandler(this.config.name));
    this.app.onError(createErrorHandler(this.config.name));
    return this.app;
  }

  private prepareStreamProxies(): readonly PreparedStreamProxyMount[] {
    return prepareStreamProxyMounts({
      mounts: this.streamProxies,
      hasAuthn: this.authnOptions !== null,
      deferredRoutes: this.deferredRoutes,
      healthConfigured: this.healthConfigured,
      openApiConfigured: this.openApiConfigured,
      docsConfigured: this.docsConfigured,
      serviceInfoConfigured: this.serviceInfoConfigured,
      rpcConfigured: this.rpcConfigured,
      rpcOptions: this.rpcOptions,
      router: this.router,
    });
  }

  private installAuth(preparedStreams: readonly PreparedStreamProxyMount[]): void {
    if (this.authInstalled) return;
    const policyResolver = this.bindContractPolicy();
    const boundContract = getBoundContractAuthorizer(policyResolver);
    this.boundInternalCaller = boundContract?.isInternalCaller;
    this.boundContractAuth = boundContract;
    if (preparedStreams.length > 0) {
      this.app.use('*', createPreAuthnStreamGuardMiddleware(preparedStreams));
    }
    const authn = this.authnOptions
      ? createAuthnMiddleware({
        ...this.authnOptions,
        policyResolver,
        serviceId: this.serviceId,
        serviceName: this.config.name,
      })
      : undefined;
    const authz = this.authzOptions
      ? createAuthzMiddleware({
        ...this.authzOptions,
        authorizer: boundContract?.authorizer ?? this.authzOptions.authorizer,
        protect: this.authnOptions?.protect,
        allowAnonymous: this.authnOptions?.allowAnonymous,
        policyResolver,
        serviceId: this.serviceId,
      })
      : undefined;
    if (authn) this.app.use('*', authn);
    if (authz) this.app.use('*', authz);
    this.authInstalled = true;
  }

  private installBodyLimit(): void {
    if (this.bodyLimitInstalled) return;
    this.bodyLimitInstalled = true;
    if (this.bodyLimitMiddleware) {
      this.app.use('*', this.bodyLimitMiddleware);
    }
  }

  private bindContractPolicy(): ProcedurePolicyResolver | undefined {
    const authorizer = this.authzOptions?.authorizer;
    if (!authorizer || !isContractPolicyAuthorizer(authorizer)) return undefined;

    return authorizer.bind({
      ...resolveRpcWiringPaths(this.rpcOptions ?? undefined),
      rpcAliases: this.rpcOptions?.rpcAliases,
      deprecatedRpcRoutes: this.rpcOptions?.deprecatedRpcRoutes,
      streamMounts: this.streamProxies,
    });
  }

  private installDeferredRoutes(preparedStreams: readonly PreparedStreamProxyMount[]): void {
    if (this.deferredRoutesInstalled) return;
    this.deferredRoutesInstalled = true;

    if (preparedStreams.length > 0) {
      installStreamProxyRoutes(this.app, preparedStreams, this.boundInternalCaller);
    }

    if (this.openApiConfigured) {
      this.app.get(
        '/api/openapi.json',
        createOpenAPISpec(this.router, {
          title: this.openApiOptions?.title ?? `${this.config.name} API`,
          version: this.config.version ?? '1.0.0',
          description: this.openApiOptions?.description,
          errorStatusMap: this.rpcOptions?.errorStatusMap,
        }),
      );
    }

    if (this.docsConfigured) {
      this.app.get('/api/docs/scalar.js', createScalarJs());
      this.app.get(
        '/api/docs',
        createScalarDocs({
          specUrl: this.docsOptions?.specUrl ?? '/api/openapi.json',
          title: `${this.config.name} API`,
        }),
      );
    }

    if (this.rpcConfigured) {
      const { rpcPath } = resolveRpcWiringPaths(this.rpcOptions ?? undefined);
      this.rpcPreflightMatcher = createRpcPathMatcher(
        this.rpcOptions?.rpcRouter ?? this.router,
        [rpcPath, ...(this.rpcOptions?.rpcAliases ?? [])],
      );
      this.wrappedCanonicalRouter = wrapAndWireServiceRpc({
        app: this.app,
        router: this.router,
        serviceName: this.config.name,
        pipelineConfig: this.pipelineConfig(),
        pipelineCache: this.pipelineCache,
        rpcOptions: this.rpcOptions,
        enableResponseHeaders: this.procedureRateLimitStages.length > 0,
        buildContext: (c, traceContext) => this.buildRpcContext(c, traceContext),
      });
    }

    const routes = [...this.deferredRoutes];
    for (const route of routes) {
      if (route.method === 'all') {
        this.app.all(route.path, route.handler);
      } else {
        this.app[route.method](route.path, route.handler);
      }
    }
    this.installedRoutes = routes;
  }

  private pipelineConfig() {
    return buildServicePipelineConfig({
      serviceId: this.serviceId,
      serviceName: this.config.name,
      authnOptions: this.authnOptions,
      authzOptions: this.authzOptions,
      boundContractAuth: this.boundContractAuth,
      procedureRateLimitStages: this.procedureRateLimitStages,
      lifecycleTracker: this.lifecycleTracker,
      dbExecutionContext: this.dbExecutionContextResolver,
    });
  }

  /** Starts a non-listening {@link StartedService} lifecycle handle. */
  async start(options?: StartOptions): Promise<StartedService> {
    if (this.started || this.deferredRoutesInstalled) {
      throw new Error(
        this.started
          ? `[netscript.service] ServiceBuilder.start() was already called for "${this.config.name}".`
          : `[netscript.service] ServiceBuilder.start() must be called before build() for "${this.config.name}".`,
      );
    }
    this.started = true;
    try {
      return await startServiceLifecycle({
        serviceId: this.serviceId,
        serviceName: this.config.name,
        startupHooks: this.startupHooks,
        shutdownHooks: this.shutdownHooks,
        databaseResources: this.databaseResources,
        options,
        buildWithLifecycle: (tracker) => {
          this.lifecycleTracker = tracker;
          const app = this.build();
          const wrappedRouter = this.wrappedCanonicalRouter ??
            wrapRouterWithProcedurePipeline(this.router, this.pipelineConfig(), this.pipelineCache);
          this.wrappedCanonicalRouter = wrappedRouter;
          return { app, wrappedRouter };
        },
      });
    } catch (error) {
      this.started = false;
      this.lifecycleTracker = undefined;
      throw error;
    }
  }

  /**
   * Builds the app and starts the server.
   *
   * @param options - Server options
   */
  async serve(options?: ServeOptions): Promise<RunningService> {
    await ensureLogging();

    // Run startup hooks before binding the listener.
    for (const hook of this.startupHooks) {
      await hook();
    }

    const app = this.build();
    return startServiceListener(
      app,
      this.config.name,
      this.config.port ?? 3000,
      options,
      this.shutdownHooks,
      options?.disposeDatabaseOnSignal === false
        ? []
        : [() => disconnectServiceDatabases(this.databaseResources)],
      this.rpcOptions?.traceDetail === 'compact' ? captureDenoServerSpan : undefined,
    );
  }
}

function isContractPolicyAuthorizer(
  authorizer: AuthorizerPort,
): authorizer is ContractPolicyAuthorizerPort {
  return 'bind' in authorizer && typeof authorizer.bind === 'function';
}
