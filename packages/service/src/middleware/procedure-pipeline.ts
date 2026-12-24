/**
 * oRPC-native procedure pipeline wrapping for NetScript services.
 *
 * Wraps router leaves idempotently with two independent layers:
 * 1. Per-leaf `WRAPPED_PROCEDURE_SERVICE` (`WeakMap<object, symbol>`) traversal so
 *    nested mounts (`{ v1: { orders: wrappedChild } }`), dual `rpcRouter` aliases,
 *    and repeated builds wrap each leaf safely without cross-path policy bleed while
 *    failing closed on cross-service remounts (`ROUTER_CLIENT_CROSS_SERVICE_MOUNT`).
 * 2. Per-invocation context-symbol guard (`PIPELINE_EXECUTED_SYMBOL`) so the
 *    pipeline executes strictly once per service per invocation even across nested
 *    mounts and future oRPC v2 runtimes without upstream middleware deduplication.
 *
 * @module
 */

import { type AnyMiddleware, type AnyProcedure, Lazy, os, Procedure, unlazy } from '@orpc/server';
import { getActiveContext } from '@netscript/telemetry';
import type { PreparedProcedureRateLimitStage } from '../rate-limit/middleware/procedure-rate-limit.ts';
import {
  isAsyncIteratorLike,
  wrapDetachedAsyncIterator,
} from '../runtime/async-context-isolation.ts';
import {
  ADMITTED_HTTP_CALL_SYMBOL,
  type ServiceLifecycleTracker,
} from '../runtime/started-service.ts';
import type { DbExecutionContextResolver, ServiceRouter } from '../types.ts';
import { enforceProcedureAuth, type ProcedureAuthConfig } from './procedure-auth.ts';
import { runWithProcedureDbContext } from './procedure-db-context.ts';
import {
  combineAbortSignals,
  CORRELATION_REQUEST_ID_SYMBOL,
  createProcedurePipelineCache,
  createRequestId,
  HTTP_REQUEST_METADATA_SYMBOL,
  type HttpRequestMetadata,
  isAuthnSideEffectsLike,
  isPrincipalLike,
  PIPELINE_EXECUTED_SYMBOL,
  preserveRouterMetadata,
  PROCEDURE_RESPONSE_HEADERS_SYMBOL,
  type ProcedurePipelineCache,
  type ProcedurePipelineConfig,
  type ProcedurePipelineContext,
  procedureQuotaIdentity,
  readRequestId,
  SERVICE_PIPELINE_ERROR_CODES,
  ServicePipelineConfigError,
  type ServicePipelineErrorCode,
  wrapProcedureHandlerBoundary,
} from './procedure-pipeline-helpers.ts';

export {
  CORRELATION_REQUEST_ID_SYMBOL,
  createProcedurePipelineCache,
  HTTP_REQUEST_METADATA_SYMBOL,
  PIPELINE_EXECUTED_SYMBOL,
  PROCEDURE_RESPONSE_HEADERS_SYMBOL,
  SERVICE_PIPELINE_ERROR_CODES,
  ServicePipelineConfigError,
};
export type {
  HttpRequestMetadata,
  ProcedurePipelineCache,
  ProcedurePipelineConfig,
  ServicePipelineErrorCode,
};

const WRAPPED_PROCEDURE_SERVICE = new WeakMap<object, symbol>();
// Only the registrar can designate a projected copy. RPC and REST retain the original leaf.
const ANONYMOUS_MCP_PROCEDURES = new WeakSet<object>();

/** Marks an authn-only procedure copy with explicit anonymous access for MCP dispatch. */
export function markAnonymousMcpProcedure(copy: object): void {
  ANONYMOUS_MCP_PROCEDURES.add(copy);
}

const CANONICAL_PIPELINES = new WeakMap<object, ProcedurePipelineConfig>();
const CANONICAL_LEAF_PATH = new WeakMap<object, readonly string[]>();
const PIPELINE_MIDDLEWARE_SERVICE = new WeakMap<AnyMiddleware, symbol>();

/**
 * Wraps every oRPC procedure leaf in `router` with NetScript's procedure pipeline.
 *
 * Preserves contract metadata, supports lazy
 * router branches, scopes canonical wrappers by mount path so shared leaves mounted
 * at multiple paths never inherit another path's policy, binds unambiguous flat
 * `rpcRouter` aliases to their single canonical wrapper, and throws
 * {@link ServicePipelineConfigError} (`ROUTER_CLIENT_CROSS_SERVICE_MOUNT`) when a
 * leaf already owned by another service instance is remounted.
 */
export function wrapRouterWithProcedurePipeline<TRouter extends ServiceRouter>(
  router: TRouter,
  config: ProcedurePipelineConfig,
  cache: ProcedurePipelineCache = createProcedurePipelineCache(),
): TRouter {
  const rateLimitStages = [...(config.rateLimitStages ?? [])];
  const middleware = createProcedurePipelineMiddleware(
    config.serviceId,
    config.auth,
    rateLimitStages,
    config.lifecycle,
    config.dbExecutionContext,
  );
  const activeAncestors = new WeakSet<object>();
  const isAliasMode = config.wrapMode === 'rpc-alias';

  const getCached = (target: object, pathKey: string): object | undefined =>
    cache.byLeafAndPath.get(target)?.get(pathKey);

  const setCached = (target: object, pathKey: string, wrapped: object): void => {
    let byPath = cache.byLeafAndPath.get(target);
    if (!byPath) {
      byPath = new Map<string, object>();
      cache.byLeafAndPath.set(target, byPath);
    }
    byPath.set(pathKey, wrapped);
  };

  const wrapLeaf = (leaf: AnyProcedure, path: readonly string[]): AnyProcedure => {
    // oRPC augments lazy router leaves by cloning them. The ordered middleware
    // survives the clone and retains ownership even when leaf identity changes.
    const ownerService = WRAPPED_PROCEDURE_SERVICE.get(leaf) ??
      leaf['~orpc'].orderedMiddlewares.map(({ middleware }) =>
        PIPELINE_MIDDLEWARE_SERVICE.get(middleware)
      ).find((owner) => owner !== undefined);
    if (ownerService === config.serviceId) {
      return leaf;
    }
    if (ownerService !== undefined) {
      const label = path.length > 0 ? path.join('.') : '<root>';
      throw new ServicePipelineConfigError(
        SERVICE_PIPELINE_ERROR_CODES.CROSS_SERVICE_MOUNT,
        `Procedure "${label}" is already wrapped by another service pipeline and cannot be remounted under "${config.serviceName}".`,
      );
    }

    const pathKey = path.join('.');
    if (isAliasMode) {
      const canonical = cache.canonicalLeaves.get(leaf);
      if (canonical && !canonical.ambiguous) {
        return canonical.wrapped;
      }
    }

    const cached = getCached(leaf, pathKey);
    if (cached instanceof Procedure) {
      return cached;
    }

    const wrappedLeaf = wrapProcedureHandlerBoundary(
      leaf,
      middleware,
      config.serviceId,
      config.lifecycle,
    );

    WRAPPED_PROCEDURE_SERVICE.set(wrappedLeaf, config.serviceId);
    CANONICAL_LEAF_PATH.set(wrappedLeaf, Object.freeze([...path]));
    setCached(leaf, pathKey, wrappedLeaf);

    if (!isAliasMode) {
      const existingCanonical = cache.canonicalLeaves.get(leaf);
      if (!existingCanonical) {
        cache.canonicalLeaves.set(leaf, { wrapped: wrappedLeaf, pathKey, ambiguous: false });
      } else if (existingCanonical.pathKey !== pathKey) {
        existingCanonical.ambiguous = true;
      }
    }

    return wrappedLeaf;
  };

  const walkValue = (value: unknown, path: readonly string[]): unknown => {
    if (value instanceof Lazy) {
      const ownerService = WRAPPED_PROCEDURE_SERVICE.get(value);
      if (ownerService === config.serviceId) {
        return value;
      }
      if (ownerService !== undefined) {
        const label = path.length > 0 ? path.join('.') : '<root>';
        throw new ServicePipelineConfigError(
          SERVICE_PIPELINE_ERROR_CODES.CROSS_SERVICE_MOUNT,
          `Lazy router "${label}" is already wrapped by another service pipeline and cannot be remounted under "${config.serviceName}".`,
        );
      }

      const pathKey = path.join('.');
      const cached = getCached(value, pathKey);
      if (cached !== undefined) {
        return cached;
      }

      const finalLazy = preserveRouterMetadata(
        new Lazy({
          ...value['~orpc'],
          async loader() {
            const { default: resolved } = await unlazy(value);
            return await unlazy(walkValue(resolved, path));
          },
        }),
        value,
      );
      WRAPPED_PROCEDURE_SERVICE.set(finalLazy, config.serviceId);
      setCached(value, pathKey, finalLazy);
      return finalLazy;
    }

    if (value instanceof Procedure) {
      return wrapLeaf(value, path);
    }

    if (typeof value === 'object' && value !== null) {
      return walkObjectBranch(value, path);
    }

    return value;
  };

  const walkObjectBranch = (
    node: object,
    path: readonly string[],
  ): Record<string, unknown> => {
    if (activeAncestors.has(node)) {
      const label = path.length > 0 ? path.join('.') : '<root>';
      throw new TypeError(`Circular router branch "${label}" cannot be wrapped.`);
    }
    activeAncestors.add(node);
    try {
      const wrapped: Record<string, unknown> = {};
      for (const key in node) {
        Object.defineProperty(wrapped, key, {
          value: walkValue(Reflect.get(node, key), [...path, key]),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return preserveRouterMetadata(wrapped, node);
    } finally {
      activeAncestors.delete(node);
    }
  };

  const wrapped = walkValue(router, []) as TRouter;
  if (!isAliasMode) CANONICAL_PIPELINES.set(wrapped, config);
  return wrapped;
}

/** Identifies the service policy bound to a canonical router before transport projection. */
export function canonicalPipeline(router: object): ProcedurePipelineConfig | undefined {
  return CANONICAL_PIPELINES.get(router);
}

/** Checks ownership and the original mount path before a transport clones the leaf. */
export function isCanonicalLeaf(leaf: object, serviceId: symbol, path: readonly string[]): boolean {
  const canonical = CANONICAL_LEAF_PATH.get(leaf);
  return canonical !== undefined && WRAPPED_PROCEDURE_SERVICE.get(leaf) === serviceId &&
    path.length === canonical.length && path.every((part, i) => part === canonical[i]);
}

/** Reports whether a procedure leaf was already wrapped by a NetScript service pipeline. */
export function getWrappedProcedureServiceId(procedure: object): symbol | undefined {
  return WRAPPED_PROCEDURE_SERVICE.get(procedure);
}

function createProcedurePipelineMiddleware(
  serviceId: symbol,
  authConfig: ProcedureAuthConfig | undefined,
  rateLimitStages: readonly PreparedProcedureRateLimitStage[],
  lifecycle: ServiceLifecycleTracker | undefined,
  dbExecutionContext: DbExecutionContextResolver | undefined,
): AnyMiddleware {
  const middleware: AnyMiddleware = os.$context<ProcedurePipelineContext>().middleware(
    async ({ context, path, procedure, signal, errors, next }) => {
      const executed = context[PIPELINE_EXECUTED_SYMBOL];
      if (executed?.has(serviceId)) {
        return await next();
      }
      const needsReentryMarker = countServiceMiddlewares(procedure, serviceId) > 1;
      const nextExecuted = needsReentryMarker
        ? new Set([...(executed ?? []), serviceId])
        : executed;

      const httpMeta = context[HTTP_REQUEST_METADATA_SYMBOL];
      const alreadyAdmittedHttp = httpMeta?.env !== undefined &&
        Reflect.get(httpMeta.env, ADMITTED_HTTP_CALL_SYMBOL) === serviceId;
      const leaveCall = lifecycle?.enterCall(alreadyAdmittedHttp);
      const effectiveSignal = combineAbortSignals(signal, lifecycle?.shutdownSignal);
      let streamOwnsResources = false;
      let ownedScope: { readonly end: () => void } | undefined;

      try {
        const requestId = readRequestId(context) ?? createRequestId();
        const preserveCallerRequestId = context.requestId !== undefined &&
          typeof context.requestId !== 'string';
        const candidatePrincipal = isPrincipalLike(context.principal)
          ? context.principal
          : undefined;
        const canonicalPath = CANONICAL_LEAF_PATH.get(procedure) ?? path;

        let verifiedPrincipal = candidatePrincipal;
        if (
          authConfig?.authenticator && !authConfig.contractAuth &&
          !authConfig.hasNonContractAuthz &&
          ANONYMOUS_MCP_PROCEDURES.has(procedure)
        ) {
          verifiedPrincipal = undefined;
        } else if (authConfig) {
          const authOutcome = await enforceProcedureAuth(authConfig, {
            procedure,
            errors,
            path: canonicalPath,
            candidatePrincipal,
            headers: context.headers,
            authnSideEffects: isAuthnSideEffectsLike(context.authnSideEffects)
              ? context.authnSideEffects
              : undefined,
            httpRequest: httpMeta?.request,
            httpContext: httpMeta?.httpContext,
            logger: httpMeta?.logger,
            requestId,
            signal: effectiveSignal,
          });
          verifiedPrincipal = authOutcome.principal;
          ownedScope = authOutcome.ownedScope;
        }

        if (rateLimitStages.length > 0) {
          const clientAddress = typeof context.clientAddress === 'string'
            ? context.clientAddress
            : undefined;
          const resHeaders = context[PROCEDURE_RESPONSE_HEADERS_SYMBOL] instanceof Headers
            ? context[PROCEDURE_RESPONSE_HEADERS_SYMBOL]
            : context.resHeaders instanceof Headers
            ? context.resHeaders
            : undefined;

          for (const stage of rateLimitStages) {
            await stage.enforce({
              ...(stage.variable
                ? procedureQuotaIdentity(
                  authConfig,
                  procedure,
                  canonicalPath,
                  verifiedPrincipal,
                  httpMeta?.httpContext,
                )
                : { principal: verifiedPrincipal }),
              clientAddress,
              httpRequest: httpMeta?.request,
              httpEnv: httpMeta?.env,
              procedurePath: canonicalPath,
              signal: effectiveSignal,
              resHeaders,
              logger: httpMeta?.logger,
              errors,
            });
          }
        }

        const { result, detachOutside } = await runWithProcedureDbContext(
          dbExecutionContext,
          { principal: verifiedPrincipal, requestId, routePath: canonicalPath },
          () =>
            next({
              context: {
                ...(authConfig ? { principal: verifiedPrincipal } : {}),
                ...(preserveCallerRequestId ? {} : { requestId }),
                [CORRELATION_REQUEST_ID_SYMBOL]: requestId,
                ...(nextExecuted !== undefined ? { [PIPELINE_EXECUTED_SYMBOL]: nextExecuted } : {}),
                [HTTP_REQUEST_METADATA_SYMBOL]: undefined,
              },
            }),
        );

        if (isAsyncIteratorLike(result.output) && (lifecycle || ownedScope || detachOutside)) {
          const targetOtelCtx = getActiveContext();
          const scopeToRelease = ownedScope;
          ownedScope = undefined;
          streamOwnsResources = true;
          const onSettled = (): void => {
            scopeToRelease?.end();
            leaveCall?.();
          };
          const detachedIterator = wrapDetachedAsyncIterator(
            result.output,
            lifecycle
              ? (fn) => lifecycle.cleanAsyncRoot.runDetached(fn, targetOtelCtx)
              : detachOutside
              ? (fn) => detachOutside(fn)
              : (fn) => fn(),
            onSettled,
            lifecycle?.closeSignal,
          );
          return {
            ...result,
            output: detachedIterator,
          };
        }

        return result;
      } finally {
        ownedScope?.end();
        if (!streamOwnsResources) {
          leaveCall?.();
        }
      }
    },
  );
  // oRPC names the span after the function. A minified service loses the name in the source.
  Object.defineProperty(middleware, 'name', { value: 'policy' });
  PIPELINE_MIDDLEWARE_SERVICE.set(middleware, serviceId);
  return middleware;
}

function countServiceMiddlewares(procedure: AnyProcedure, serviceId: symbol): number {
  let count = 0;
  for (const { middleware: mw } of procedure['~orpc'].orderedMiddlewares) {
    if (PIPELINE_MIDDLEWARE_SERVICE.get(mw) === serviceId) {
      count += 1;
    }
  }
  return count;
}
