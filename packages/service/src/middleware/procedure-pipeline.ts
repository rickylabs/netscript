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

import {
  type AnyMiddleware,
  type AnyProcedure,
  type AnyRouter,
  createAccessibleLazyRouter,
  enhanceRouter,
  getHiddenRouterContract,
  getLazyMeta,
  isLazy,
  isProcedure,
  lazy,
  os,
  setHiddenRouterContract,
  unlazy,
} from '@orpc/server';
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
import type { ServiceRouter } from '../types.ts';
import { enforceProcedureAuth, type ProcedureAuthConfig } from './procedure-auth.ts';
import {
  attachHiddenContract,
  combineAbortSignals,
  CORRELATION_REQUEST_ID_SYMBOL,
  createProcedurePipelineCache,
  createRequestId,
  hasContractError,
  HTTP_REQUEST_METADATA_SYMBOL,
  type HttpRequestMetadata,
  isAuthnSideEffectsLike,
  isPrincipalLike,
  PIPELINE_EXECUTED_SYMBOL,
  PROCEDURE_RESPONSE_HEADERS_SYMBOL,
  type ProcedurePipelineCache,
  type ProcedurePipelineConfig,
  type ProcedurePipelineContext,
  procedureQuotaIdentity,
  readHiddenContract,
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
const CANONICAL_LEAF_PATH = new WeakMap<object, readonly string[]>();
const PIPELINE_MIDDLEWARE_SERVICE = new WeakMap<AnyMiddleware, symbol>();

/**
 * Wraps every oRPC procedure leaf in `router` with NetScript's procedure pipeline.
 *
 * Preserves hidden contract references (`getHiddenRouterContract`), supports lazy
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
    const ownerService = WRAPPED_PROCEDURE_SERVICE.get(leaf);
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
    if (cached && isProcedure(cached)) {
      return cached;
    }

    const enhanced = enhanceRouter(leaf, {
      middlewares: [middleware],
      errorMap: {},
      dedupeLeadingMiddlewares: false,
    });
    const wrappedLeaf = wrapProcedureHandlerBoundary(
      enhanced,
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
    if (isLazy(value)) {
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

      const laziedMeta = getLazyMeta(value);
      const hiddenContract = readHiddenContract(value);
      const wrappedLazy = lazy(async () => {
        const { default: resolved } = await unlazy(value);
        const wrapped = walkValue(resolved, path);
        const unwrapped = await unlazy(wrapped);
        return { default: unwrapped.default as AnyRouter };
      }, laziedMeta);
      const accessible = createAccessibleLazyRouter(wrappedLazy);
      const finalLazy = hiddenContract !== undefined
        ? attachHiddenContract(accessible, hiddenContract)
        : accessible;
      WRAPPED_PROCEDURE_SERVICE.set(finalLazy, config.serviceId);
      setCached(value, pathKey, finalLazy);
      return finalLazy;
    }

    if (isProcedure(value)) {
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
      const hiddenContract = getHiddenRouterContract(node as AnyRouter);
      if (hiddenContract !== undefined) {
        return setHiddenRouterContract(wrapped as AnyRouter, hiddenContract) as Record<
          string,
          unknown
        >;
      }
      return wrapped;
    } finally {
      activeAncestors.delete(node);
    }
  };

  return walkValue(router, []) as TRouter;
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
): AnyMiddleware {
  const middleware: AnyMiddleware = os.$context<ProcedurePipelineContext>().middleware(
    async ({ context, path, procedure, signal, next }) => {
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
        if (authConfig) {
          const authOutcome = await enforceProcedureAuth(authConfig, {
            procedure,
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
          const isRateLimitedDefined = hasContractError(procedure, 'RATE_LIMITED');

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
              isRateLimitedDefined,
              isUnauthorizedDefined: stage.variable && hasContractError(procedure, 'UNAUTHORIZED'),
              isServiceUnavailableDefined: stage.variable &&
                hasContractError(procedure, 'SERVICE_UNAVAILABLE'),
            });
          }
        }

        const result = await next({
          context: {
            ...(authConfig ? { principal: verifiedPrincipal } : {}),
            ...(preserveCallerRequestId ? {} : { requestId }),
            [CORRELATION_REQUEST_ID_SYMBOL]: requestId,
            ...(nextExecuted !== undefined ? { [PIPELINE_EXECUTED_SYMBOL]: nextExecuted } : {}),
            [HTTP_REQUEST_METADATA_SYMBOL]: undefined,
          },
        });

        if (isAsyncIteratorLike(result.output) && (lifecycle || ownedScope)) {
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
  PIPELINE_MIDDLEWARE_SERVICE.set(middleware, serviceId);
  return middleware;
}

function countServiceMiddlewares(procedure: AnyProcedure, serviceId: symbol): number {
  let count = 0;
  for (const mw of procedure['~orpc'].middlewares) {
    if (PIPELINE_MIDDLEWARE_SERVICE.get(mw) === serviceId) {
      count += 1;
    }
  }
  return count;
}
