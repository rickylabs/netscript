/**
 * Package-private oRPC pipeline configuration, context composition, and router
 * wrapping helpers delegated from `ServiceBuilderImpl`.
 *
 * Keeps `service-builder-impl.ts` focused on fluent registration and prevents
 * F-1 growth as procedure-pipeline capabilities evolve.
 *
 * @module
 */

import type { Context, Hono } from 'hono';
import type { Logger } from '@netscript/logger';
import type { BoundContractAuthorizerEntry } from '../auth/contract/procedure-policy-decision.ts';
import type { AuthnOptions, AuthzOptions } from '../auth/options.ts';
import { COMMAND_HTTP_INGRESS, type CommandHttpIngress } from '../middleware/command-ingress.ts';
import type { ProcedureAuthConfig } from '../middleware/procedure-auth.ts';
import {
  CORRELATION_REQUEST_ID_SYMBOL,
  HTTP_REQUEST_METADATA_SYMBOL,
  type HttpRequestMetadata,
  type ProcedurePipelineCache,
  type ProcedurePipelineConfig,
  wrapRouterWithProcedurePipeline,
} from '../middleware/procedure-pipeline.ts';
import type { PreparedProcedureRateLimitStage } from '../rate-limit/middleware/procedure-rate-limit.ts';
import type { ServiceLifecycleTracker } from '../runtime/started-service.ts';
import type {
  ContextFactory,
  DbContext,
  DbExecutionContextResolver,
  ServiceEnvironment,
  ServiceHandlerContext,
  ServiceRouter,
} from '../types.ts';
import { type RpcWiringOptions, wireRpc } from './service-rpc.ts';

/** Inputs required to construct a service's procedure-level auth configuration. */
export interface ProcedureAuthConfigInputs {
  readonly serviceId: symbol;
  readonly serviceName: string;
  readonly authnOptions: AuthnOptions | null;
  readonly authzOptions: AuthzOptions | null;
  readonly boundContractAuth: BoundContractAuthorizerEntry | undefined;
}

/** Builds the procedure-level authn/authz configuration, or `undefined` for public services. */
export function buildServiceProcedureAuthConfig(
  inputs: ProcedureAuthConfigInputs,
): ProcedureAuthConfig | undefined {
  const hasAuthn = inputs.authnOptions !== null;
  const hasAuthz = inputs.authzOptions !== null;
  if (!hasAuthn && !hasAuthz) {
    return undefined;
  }
  return {
    serviceId: inputs.serviceId,
    serviceName: inputs.serviceName,
    authenticator: inputs.authnOptions?.authenticator,
    trustSharedPrincipal: inputs.authnOptions?.trustSharedPrincipal,
    trustedVerifiers: inputs.authnOptions?.trustedVerifiers,
    maxTrustTtlMs: inputs.authnOptions?.maxTrustTtlMs,
    contractAuth: inputs.boundContractAuth
      ? {
        mode: inputs.boundContractAuth.mode,
        policiesByPath: inputs.boundContractAuth.policiesByPath,
        fallback: inputs.boundContractAuth.fallback,
        isInternalCaller: inputs.boundContractAuth.isInternalCaller,
        usesDefaultInternalPredicate: inputs.boundContractAuth.usesDefaultInternalPredicate,
      }
      : undefined,
    hasNonContractAuthz: hasAuthz && inputs.boundContractAuth === undefined,
  };
}

/** Builds a service's oRPC procedure-pipeline configuration. */
export function buildServicePipelineConfig(params: {
  readonly serviceId: symbol;
  readonly serviceName: string;
  readonly authnOptions: AuthnOptions | null;
  readonly authzOptions: AuthzOptions | null;
  readonly boundContractAuth: BoundContractAuthorizerEntry | undefined;
  readonly procedureRateLimitStages: readonly PreparedProcedureRateLimitStage[];
  readonly lifecycleTracker: ServiceLifecycleTracker | undefined;
  readonly dbExecutionContext?: DbExecutionContextResolver;
}): ProcedurePipelineConfig {
  const auth = buildServiceProcedureAuthConfig(params);
  return {
    serviceId: params.serviceId,
    serviceName: params.serviceName,
    ...(auth ? { auth } : {}),
    rateLimitStages: params.procedureRateLimitStages,
    ...(params.lifecycleTracker ? { lifecycle: params.lifecycleTracker } : {}),
    ...(params.dbExecutionContext ? { dbExecutionContext: params.dbExecutionContext } : {}),
  };
}

/**
 * Builds the per-request oRPC initial context for HTTP RPC and OpenAPI projections.
 */
export function buildServiceRpcContext<TCustom extends object>(
  c: Context,
  traceContext: boolean,
  deps: {
    readonly serviceId: symbol;
    readonly serviceName: string;
    readonly contextFactory: ContextFactory<TCustom>;
    readonly database: DbContext | null;
    readonly needsHttpMeta: boolean;
  },
): ServiceHandlerContext<TCustom> {
  let traceHeaders: Readonly<Record<string, string>> | undefined;
  if (traceContext) {
    const traceparent = c.req.header('traceparent');
    const tracestate = c.req.header('tracestate');
    if (traceparent || tracestate) {
      traceHeaders = {
        ...(traceparent ? { traceparent } : {}),
        ...(tracestate ? { tracestate } : {}),
      };
    }
  }

  const rawRequestId = c.get('requestId') ?? c.req.header('x-request-id');
  const httpRequestId = typeof rawRequestId === 'string' && rawRequestId.trim().length > 0
    ? rawRequestId.trim()
    : undefined;
  const rawRequest = 'raw' in c.req && c.req.raw instanceof Request ? c.req.raw : undefined;
  const principal = c.get('principal');
  const ingress: CommandHttpIngress | undefined = rawRequest && Object.freeze({
    serviceId: deps.serviceId,
    serviceName: deps.serviceName,
    principal,
    requestId: httpRequestId,
    idempotencyKey: c.req.header('idempotency-key'),
  });
  const customContext = deps.contextFactory(c);
  const customRequestId = Reflect.get(customContext, 'requestId');
  const hasIncompatibleRequestId = customRequestId !== undefined &&
    typeof customRequestId !== 'string';
  const hasExplicitStringRequestId = typeof customRequestId === 'string' &&
    customRequestId.trim().length > 0;
  const rawLogger = c.get('logger');
  const httpMeta: HttpRequestMetadata | undefined = rawRequest && deps.needsHttpMeta
    ? {
      request: rawRequest,
      httpContext: c,
      env: 'env' in c ? c.env as ServiceEnvironment | undefined : undefined,
      logger: isLoggerLike(rawLogger) ? rawLogger : undefined,
    }
    : undefined;

  return {
    ...customContext,
    ...(ingress ? { [COMMAND_HTTP_INGRESS]: ingress } : {}),
    ...(deps.database ? { db: deps.database } : {}),
    ...(traceHeaders ? { traceHeaders } : {}),
    ...(httpRequestId && !hasIncompatibleRequestId && !hasExplicitStringRequestId
      ? { requestId: httpRequestId }
      : {}),
    ...(httpRequestId && hasIncompatibleRequestId
      ? { [CORRELATION_REQUEST_ID_SYMBOL]: httpRequestId }
      : {}),
    ...(principal ? { principal } : {}),
    ...(httpMeta ? { [HTTP_REQUEST_METADATA_SYMBOL]: httpMeta } : {}),
  } as ServiceHandlerContext<TCustom>;
}

/**
 * Wraps canonical `router` (and optional `rpcRouter` aliases) with NetScript's
 * procedure pipeline and mounts them onto `app`.
 */
export function wrapAndWireServiceRpc<TRouter extends ServiceRouter>(params: {
  readonly app: Hono;
  readonly router: TRouter;
  readonly serviceName: string;
  readonly pipelineConfig: ProcedurePipelineConfig;
  readonly pipelineCache: ProcedurePipelineCache;
  readonly rpcOptions: (RpcWiringOptions & { traceContext?: boolean }) | null;
  readonly enableResponseHeaders: boolean;
  readonly buildContext: (c: Context, traceContext: boolean) => object;
}): TRouter {
  const traceContext = params.rpcOptions?.traceContext !== false;
  const wrappedRouter = wrapRouterWithProcedurePipeline(
    params.router,
    { ...params.pipelineConfig, wrapMode: 'canonical' },
    params.pipelineCache,
  );
  const wrappedRpcRouter = params.rpcOptions?.rpcRouter
    ? wrapRouterWithProcedurePipeline(
      params.rpcOptions.rpcRouter,
      { ...params.pipelineConfig, wrapMode: 'rpc-alias' },
      params.pipelineCache,
    )
    : undefined;

  wireRpc(
    params.app,
    wrappedRouter,
    params.serviceName,
    (c) => params.buildContext(c, traceContext),
    params.rpcOptions || params.enableResponseHeaders
      ? {
        ...params.rpcOptions,
        ...(wrappedRpcRouter ? { rpcRouter: wrappedRpcRouter } : {}),
        ...(params.enableResponseHeaders ? { responseHeaders: true } : {}),
      }
      : undefined,
  );
  return wrappedRouter;
}

function isLoggerLike(value: unknown): value is Logger {
  return typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'warn') === 'function' &&
    typeof Reflect.get(value, 'info') === 'function';
}
