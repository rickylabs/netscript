/**
 * Shared types, symbols, caches, and pure helpers for NetScript's oRPC
 * procedure pipeline.
 *
 * @module
 */

import { type AnyMiddleware, type AnyProcedure, Procedure } from '@orpc/server';
import type { Logger } from '@netscript/logger';
import type { AuthnSideEffects, Principal } from '../auth/types.ts';
import type { PreparedProcedureRateLimitStage } from '../rate-limit/middleware/procedure-rate-limit.ts';
import { isVerifiedPrincipalTrusted } from '../runtime/verified-principal.ts';
import { isHttpAuthnExemptForService } from '../runtime/http-auth-edge-state.ts';
import type { ServiceLifecycleTracker } from '../runtime/started-service.ts';
import type { ServiceEnvironment } from '../types.ts';
import type { ProcedureAuthConfig } from './procedure-auth.ts';

/** Machine-readable configuration error codes emitted by NetScript's oRPC procedure pipeline. */
export const SERVICE_PIPELINE_ERROR_CODES: {
  readonly CROSS_SERVICE_MOUNT: 'ROUTER_CLIENT_CROSS_SERVICE_MOUNT';
} = {
  CROSS_SERVICE_MOUNT: 'ROUTER_CLIENT_CROSS_SERVICE_MOUNT',
} as const;

/** Stable configuration error code union for {@link ServicePipelineConfigError}. */
export type ServicePipelineErrorCode =
  (typeof SERVICE_PIPELINE_ERROR_CODES)[keyof typeof SERVICE_PIPELINE_ERROR_CODES];

/**
 * Configuration error thrown when a service's oRPC procedure pipeline detects an
 * unsafe or incompatible composition (such as remounting a procedure already wrapped
 * by a different service instance).
 */
export class ServicePipelineConfigError extends Error {
  /** Machine-readable diagnostic code. */
  readonly code: ServicePipelineErrorCode;

  /**
   * Creates a typed procedure-pipeline configuration error.
   *
   * @param code - Stable diagnostic error code.
   * @param message - Actionable error description.
   */
  constructor(code: ServicePipelineErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = 'ServicePipelineConfigError';
    this.code = code;
  }
}

/** Internal context symbol tracking which service pipelines already executed for one invocation. */
export const PIPELINE_EXECUTED_SYMBOL: unique symbol = Symbol(
  'netscript.service.pipeline.executed',
);

/** Internal context symbol carrying HTTP edge request metadata into procedure middleware. */
export const HTTP_REQUEST_METADATA_SYMBOL: unique symbol = Symbol(
  'netscript.service.http.request-metadata',
);

/**
 * Private response-headers channel used when a caller's context already owns a
 * non-`Headers` `resHeaders` property.
 */
export const PROCEDURE_RESPONSE_HEADERS_SYMBOL: unique symbol = Symbol(
  'netscript.service.procedure.response-headers',
);

/** Shared correlation symbol aligned with `@netscript/logger/orpc`. */
export const CORRELATION_REQUEST_ID_SYMBOL: symbol = Symbol.for('netscript.request-id');

/** Per-request HTTP edge metadata forwarded privately on oRPC initial context. */
export interface HttpRequestMetadata {
  /** Raw Web Platform request received by the service HTTP edge. */
  readonly request: Request;
  /** Stable Hono request context identity (preserved across `withBodyLimit` `Request` replacement). */
  readonly httpContext?: object;
  /** Optional socket/host environment attached to the HTTP request. */
  readonly env?: ServiceEnvironment;
  /** Optional request-scoped logger attached by `withLogger()`. */
  readonly logger?: Logger;
}

/** Configuration for wrapping a service router with NetScript's procedure pipeline. */
export interface ProcedurePipelineConfig {
  /** Unique symbol identifying this service builder instance. */
  readonly serviceId: symbol;
  /** Service name used in diagnostics. */
  readonly serviceName: string;
  /** Optional procedure-level authentication and authorization configuration. */
  readonly auth?: ProcedureAuthConfig;
  /** Validated declarative procedure rate-limit stages executed in registration order. */
  readonly rateLimitStages?: readonly PreparedProcedureRateLimitStage[];
  /** Optional started-service lifecycle tracker for in-flight draining and stream detachment. */
  readonly lifecycle?: ServiceLifecycleTracker;
  /**
   * `'canonical'` (default) wraps each distinct mount path with its own path-scoped
   * policy binding; `'rpc-alias'` reuses an unambiguous canonical wrapper for flat
   * `withRPC({ rpcRouter })` compatibility aliases.
   */
  readonly wrapMode?: 'canonical' | 'rpc-alias';
}

/** Internal tracking entry for canonical raw-leaf uniqueness across router mounts. */
export interface CanonicalLeafEntry {
  readonly wrapped: AnyProcedure;
  readonly pathKey: string;
  ambiguous: boolean;
}

/** Per-service cache coordinating path-safe canonical wrapping and unambiguous RPC aliases. */
export interface ProcedurePipelineCache {
  readonly byLeafAndPath: WeakMap<object, Map<string, object>>;
  readonly canonicalLeaves: WeakMap<object, CanonicalLeafEntry>;
}

/** Internal context shape read by the oRPC procedure pipeline middleware. */
export interface ProcedurePipelineContext extends Record<PropertyKey, unknown> {
  readonly principal?: Principal;
  readonly requestId?: unknown;
  readonly clientAddress?: string;
  readonly headers?: Readonly<Record<string, string>> | Headers;
  readonly authnSideEffects?: AuthnSideEffects;
  readonly resHeaders?: unknown;
  readonly [CORRELATION_REQUEST_ID_SYMBOL]?: string;
  readonly [PIPELINE_EXECUTED_SYMBOL]?: ReadonlySet<symbol>;
  readonly [HTTP_REQUEST_METADATA_SYMBOL]?: HttpRequestMetadata;
  readonly [PROCEDURE_RESPONSE_HEADERS_SYMBOL]?: Headers;
}

/** Creates an isolated wrapping cache for one `ServiceBuilder` instance. */
export function createProcedurePipelineCache(): ProcedurePipelineCache {
  return {
    byLeafAndPath: new WeakMap<object, Map<string, object>>(),
    canonicalLeaves: new WeakMap<object, CanonicalLeafEntry>(),
  };
}

/**
 * Wraps a cloned procedure's handler boundary so:
 * 1. `serviceId` is stripped from `context[PIPELINE_EXECUTED_SYMBOL]` and
 *    `context[HTTP_REQUEST_METADATA_SYMBOL]` is removed before handler code runs,
 *    preventing same-service nested `call(..., { context })` / `{ ...context }` /
 *    `createRouterClient(..., { context })` from bypassing authn, authz, rate
 *    limits, or lifecycle tracking.
 * 2. When `lifecycle` is present, `lifecycle.shutdownSignal` is linked into the
 *    handler's `signal` via `AbortSignal.any`.
 */
export function wrapProcedureHandlerBoundary(
  procedure: AnyProcedure,
  middleware: AnyMiddleware,
  serviceId: symbol,
  lifecycle: ServiceLifecycleTracker | undefined,
): AnyProcedure {
  const originalHandler = procedure['~orpc'].handler;
  return new Procedure({
    ...procedure['~orpc'],
    orderedMiddlewares: [
      { middleware, inputSchemasLengthAtUse: 0, outputSchemasLengthAtUse: 0 },
      ...procedure['~orpc'].orderedMiddlewares,
    ],
    handler: (handlerOptions, input) => {
      const linkedSignal = lifecycle
        ? combineAbortSignals(handlerOptions.signal, lifecycle.shutdownSignal)
        : handlerOptions.signal;
      const sanitizedContext = stripPipelineMarkers(handlerOptions.context, serviceId);
      if (linkedSignal === handlerOptions.signal && sanitizedContext === handlerOptions.context) {
        return originalHandler(handlerOptions, input);
      }
      return originalHandler({
        ...handlerOptions,
        context: sanitizedContext,
        signal: linkedSignal,
      }, input);
    },
  });
}

function stripPipelineMarkers(context: unknown, serviceId: symbol): unknown {
  if (typeof context !== 'object' || context === null) {
    return context;
  }
  const executed = Reflect.get(context, PIPELINE_EXECUTED_SYMBOL);
  const hasServiceMarker = executed instanceof Set && executed.has(serviceId);
  const hasHttpMeta = Object.hasOwn(context, HTTP_REQUEST_METADATA_SYMBOL);
  if (!hasServiceMarker && !hasHttpMeta) {
    return context;
  }

  const copy = Object.create(Object.getPrototypeOf(context));
  const descriptors = Object.getOwnPropertyDescriptors(context);
  for (const key of Reflect.ownKeys(descriptors)) {
    if (key === HTTP_REQUEST_METADATA_SYMBOL) {
      continue;
    }
    if (key === PIPELINE_EXECUTED_SYMBOL && hasServiceMarker) {
      const remaining = new Set<symbol>();
      for (const id of executed) {
        if (id !== serviceId) {
          remaining.add(id);
        }
      }
      if (remaining.size > 0) {
        Object.defineProperty(copy, PIPELINE_EXECUTED_SYMBOL, {
          value: remaining,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      continue;
    }
    const descriptor = descriptors[key as keyof typeof descriptors];
    if (descriptor) {
      Object.defineProperty(copy, key, descriptor);
    }
  }
  return copy;
}

/** Combines an optional caller `AbortSignal` with an optional service shutdown signal. */
export function combineAbortSignals(
  callerSignal: AbortSignal | undefined,
  lifecycleSignal: AbortSignal | undefined,
): AbortSignal | undefined {
  if (!callerSignal) return lifecycleSignal;
  if (!lifecycleSignal) return callerSignal;
  return AbortSignal.any([callerSignal, lifecycleSignal]);
}

/** Structural runtime guard for optional non-HTTP `authnSideEffects` callbacks. */
export function isAuthnSideEffectsLike(value: unknown): value is AuthnSideEffects {
  if (typeof value !== 'object' || value === null) return false;
  const onResponseHeaders = Reflect.get(value, 'onResponseHeaders');
  const onSetCookies = Reflect.get(value, 'onSetCookies');
  return (onResponseHeaders === undefined || typeof onResponseHeaders === 'function') &&
    (onSetCookies === undefined || typeof onSetCookies === 'function');
}

/** Structural runtime guard for candidate `Principal` values supplied on oRPC context. */
export function isPrincipalLike(value: unknown): value is Principal {
  return typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'subject') === 'string' &&
    Array.isArray(Reflect.get(value, 'scopes')) &&
    Array.isArray(Reflect.get(value, 'roles')) &&
    typeof Reflect.get(value, 'claims') === 'object' &&
    Reflect.get(value, 'claims') !== null;
}

/** Reports whether `procedure` declares `code` in its oRPC error map. */
export function hasContractError(procedure: AnyProcedure, code: string): boolean {
  const errorMap = procedure['~orpc'].errorMap;
  return typeof errorMap === 'object' && errorMap !== null && Object.hasOwn(errorMap, code);
}

/** Reads the correlated request ID from symbol slot, context field, or `x-request-id` header. */
export function readRequestId(context: ProcedurePipelineContext): string | undefined {
  const correlated = context[CORRELATION_REQUEST_ID_SYMBOL];
  if (typeof correlated === 'string') {
    const trimmed = correlated.trim();
    if (trimmed.length > 0) return trimmed;
  }
  if (typeof context.requestId === 'string') {
    const trimmed = context.requestId.trim();
    if (trimmed.length > 0) return trimmed;
  }
  const headers = context.headers;
  if (headers instanceof Headers) {
    const value = headers.get('x-request-id')?.trim();
    return value && value.length > 0 ? value : undefined;
  }
  if (typeof headers === 'object' && headers !== null) {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === 'x-request-id' && typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed.length > 0) return trimmed;
      }
    }
  }
  return undefined;
}

/** Generates a short correlation ID when no upstream request ID is supplied. */
export function createRequestId(): string {
  return crypto.randomUUID().split('-')[0];
}

/**
 * Contract-first routers expose their contract through a symbol on a proxy.
 * Forward symbol reads without depending on a private oRPC symbol name.
 */
export function preserveRouterMetadata<T extends object>(wrapped: T, source: object): T {
  return new Proxy(wrapped, {
    get(target, key, receiver) {
      return typeof key === 'symbol' && !Reflect.has(target, key)
        ? Reflect.get(source, key)
        : Reflect.get(target, key, receiver);
    },
  });
}

/** Restrict variable quotas to verified identities, including HTTP short-circuit paths. */
export function procedureQuotaIdentity(
  config: ProcedureAuthConfig | undefined,
  procedure: AnyProcedure,
  path: readonly string[],
  principal: Principal | undefined,
  httpContext?: object,
): { principal?: Principal; requiresPrincipal: boolean } {
  const policy = config?.contractAuth?.policiesByPath.get(path.join('.'));
  const access: unknown = procedure['~orpc'].meta?.access;
  const declaredProtected = typeof access === 'object' && access !== null &&
    Reflect.get(access, 'authentication') !== 'none';
  const exempt = config && httpContext &&
    isHttpAuthnExemptForService(httpContext, config.serviceId);
  const requiresPrincipal = declaredProtected || policy?.authentication === 'required' ||
    (policy?.authentication !== 'none' && !!config?.authenticator && !exempt);
  if (!config || !principal || exempt || policy?.authentication === 'none') {
    return { requiresPrincipal };
  }
  const verified = isVerifiedPrincipalTrusted(principal, {
    serviceId: config.serviceId,
    serviceName: config.serviceName,
    nowMs: (config.now ?? Date.now)(),
    requireInternalAudience: policy?.audience === 'internal',
    usesDefaultInternalPredicate: config.contractAuth?.usesDefaultInternalPredicate ?? true,
    trustSharedPrincipal: config.trustSharedPrincipal,
    trustedVerifiers: config.trustedVerifiers,
  });
  return { principal: verified.trusted ? principal : undefined, requiresPrincipal };
}
