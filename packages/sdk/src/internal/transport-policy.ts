/**
 * NetScript-owned SDK transport policy resolution.
 *
 * @module
 */

import { type AnyContractRouter as ORPCAnyContractRouter, ProcedureContract } from '@orpc/contract';
import { createOrpcProcedureMetadataPort } from './client-contributions/orpc-adapter.ts';
import type { SdkClientProcedureDescriptor } from '../ports/sdk-client-contribution.ts';
import type {
  ContractLike,
  SdkClientHttpMethod,
  SdkClientTransportPolicy,
  ServiceClientContext,
} from '../ports/service-client.ts';

/** Cache modes that procedure metadata may contribute to transport resolution. */
export type SdkClientPolicyCache = 'no-store' | 'default' | 'force-cache';

/** One immutable transport decision for a logical SDK call epoch. */
export interface ResolvedCallTransportPolicy {
  /** Opaque identity for this request's cookie store. */
  readonly cookieScope?: object;
  /** Normalized contract procedure shared with contribution preparation. */
  readonly procedure: SdkClientProcedureDescriptor;
  /** Final contract-derived or explicitly overridden HTTP method. */
  readonly method: SdkClientHttpMethod;
  /** Cache mode selected from call context, procedure metadata, or the default. */
  readonly cache: SdkClientPolicyCache;
}

/** One immutable cache-group descriptor consumed by the RPC adapter. */
export interface ResolvedTransportCacheGroup<
  TCache extends 'force-cache' | 'default',
> {
  /** Cache group identity represented by this descriptor. */
  readonly cache: TCache;
  /** Return whether one resolved call belongs to this group. */
  readonly condition: (call: ResolvedCallTransportPolicy) => boolean;
  /** RPC interceptor context projected for the selected group. */
  readonly context: TCache extends 'force-cache' ? Readonly<{ cache: 'force-cache' }>
    : Readonly<Record<never, never>>;
}

/** Package-private transport policy consumed by every SDK client transport. */
export interface ResolvedTransportPolicy {
  readonly timeout?: number;
  readonly streamingTimeout?: number;
  readonly retryAfter?: SdkClientTransportPolicy['retryAfter'];
  readonly cookieJar?: SdkClientTransportPolicy['cookieJar'];
  readonly credentials?: SdkClientTransportPolicy['credentials'];
  readonly requestCompression?: SdkClientTransportPolicy['requestCompression'];
  /** Whether answers depend on a cookie, which no response-cache partition declares. */
  readonly directOnly: boolean;
  /** Resolve one immutable decision for a logical call epoch. */
  readonly resolveCall: (
    path: readonly string[],
    input: unknown,
    context: Readonly<ServiceClientContext>,
  ) => ResolvedCallTransportPolicy;
  /** Project the final HTTP method for the RPC codec. */
  readonly method: (call: ResolvedCallTransportPolicy) => SdkClientHttpMethod;
  /** RPC URL-overflow method owned by NetScript. */
  readonly fallbackMethod: 'POST';
  /** RPC maximum encoded GET URL length owned by NetScript. */
  readonly maxUrlLength: 2083;
  /** Return whether one resolved call may be deduplicated. */
  readonly dedupePredicate: (call: ResolvedCallTransportPolicy) => boolean;
  /** Ordered RPC cache group descriptors. */
  readonly cacheGroups: readonly [
    ResolvedTransportCacheGroup<'force-cache'>,
    ResolvedTransportCacheGroup<'default'>,
  ];
}

const HTTP_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);

const TRANSPORT_POLICY_FIELDS: ReadonlySet<string> = new Set([
  'method',
  'timeout',
  'streamingTimeout',
  'retryAfter',
  'cookieJar',
  'credentials',
  'requestCompression',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSdkClientHttpMethod(value: unknown): value is SdkClientHttpMethod {
  return typeof value === 'string' && HTTP_METHODS.has(value);
}

interface ValidatedTransportPolicy {
  readonly timeout?: number;
  readonly streamingTimeout?: number;
  readonly retryAfter?: SdkClientTransportPolicy['retryAfter'];
  readonly cookieJar?: SdkClientTransportPolicy['cookieJar'];
  readonly credentials?: SdkClientTransportPolicy['credentials'];
  readonly requestCompression?: SdkClientTransportPolicy['requestCompression'];
  readonly method?: (
    options: Parameters<NonNullable<SdkClientTransportPolicy['method']>>[0],
  ) => unknown;
}

function validateTransportPolicy(value: unknown): Readonly<ValidatedTransportPolicy> {
  if (value === undefined) return Object.freeze({});
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => !TRANSPORT_POLICY_FIELDS.has(key))
  ) {
    throw new TypeError(
      'SDK transportPolicy accepts only method, timeout, streamingTimeout, retryAfter, cookieJar, credentials and requestCompression',
    );
  }
  function duration(name: string, ms: unknown): number | undefined {
    if (ms === undefined) return;
    if (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 1 || ms > 2_147_483_647) {
      throw new RangeError(
        `SDK transportPolicy.${name} must be an integer between 1 and 2147483647 milliseconds`,
      );
    }
    return ms;
  }
  const compression = value.requestCompression;
  let requestCompression: SdkClientTransportPolicy['requestCompression'];
  if (compression !== undefined) {
    if (
      !isRecord(compression) ||
      Object.keys(compression).some((k) => k !== 'threshold' && k !== 'encoding')
    ) {
      throw new TypeError('requestCompression accepts threshold and encoding');
    }
    const { threshold = 1024, encoding = 'gzip' } = compression;
    if (typeof threshold !== 'number' || !Number.isSafeInteger(threshold) || threshold < 0) {
      throw new RangeError('requestCompression.threshold must be a non-negative safe integer');
    }
    if (encoding !== 'gzip' && encoding !== 'deflate' && encoding !== 'deflate-raw') {
      throw new TypeError('Unsupported request compression encoding');
    }
    requestCompression = Object.freeze({ threshold, encoding });
  }
  const retry = value.retryAfter;
  let retryAfter: SdkClientTransportPolicy['retryAfter'];
  if (retry !== undefined) {
    if (
      !isRecord(retry) || typeof retry.maxAttempts !== 'number' ||
      !Number.isSafeInteger(retry.maxAttempts) || retry.maxAttempts < 1 ||
      Object.keys(retry).some((k) => k !== 'maxAttempts' && k !== 'maxWaitMs')
    ) {
      throw new TypeError('retryAfter requires a positive integer maxAttempts and maxWaitMs');
    }
    const maxWaitMs = duration('retryAfter.maxWaitMs', retry.maxWaitMs);
    if (maxWaitMs === undefined) throw new TypeError('retryAfter requires maxWaitMs');
    retryAfter = Object.freeze({ maxAttempts: retry.maxAttempts, maxWaitMs });
  }
  const select = value.cookieJar;
  if (select !== undefined && typeof select !== 'function') {
    throw new TypeError('cookieJar must be a function returning the current Request');
  }
  const cookieJar = select === undefined ? undefined : (): Request => {
    const request = Reflect.apply(select, value, []);
    if (!(request instanceof Request)) {
      throw new TypeError('cookieJar must return the current Request');
    }
    return request;
  };
  const credentials = value.credentials;
  if (
    credentials !== undefined && credentials !== 'omit' && credentials !== 'same-origin' &&
    credentials !== 'include'
  ) {
    throw new TypeError(
      "SDK transportPolicy.credentials must be 'omit', 'same-origin' or 'include'",
    );
  }
  if (credentials !== undefined && cookieJar !== undefined) {
    throw new TypeError(
      'SDK transportPolicy accepts credentials or cookieJar: a client has one source of cookies',
    );
  }
  const candidate = value.method;
  if (candidate !== undefined && typeof candidate !== 'function') {
    throw new TypeError('SDK transportPolicy.method must be a function');
  }
  const method = typeof candidate === 'function'
    ? (options: Parameters<NonNullable<SdkClientTransportPolicy['method']>>[0]): unknown =>
      Reflect.apply(candidate, value, [options])
    : undefined;
  return Object.freeze({
    retryAfter,
    requestCompression,
    cookieJar,
    credentials,
    timeout: duration('timeout', value.timeout),
    streamingTimeout: duration('streamingTimeout', value.streamingTimeout),
    ...(method === undefined ? {} : { method }),
  });
}

function isOrpcContractRouter(value: unknown): value is ORPCAnyContractRouter {
  if (value instanceof ProcedureContract) return true;
  if (!isRecord(value) || '~orpc' in value) return false;
  const children = Object.values(value);
  return children.length > 0 && children.every(isOrpcContractRouter);
}

function resolveProcedureNode(contract: object, path: readonly string[]) {
  let node: unknown = contract;
  for (const segment of path) {
    if (!isRecord(node) || !(segment in node)) {
      throw new TypeError(`Service client procedure does not exist: ${path.join('.')}`);
    }
    node = node[segment];
  }
  if (!(node instanceof ProcedureContract)) {
    throw new TypeError(`Service client path is not a procedure: ${path.join('.')}`);
  }
  return node;
}

function resolveCache(
  context: Readonly<ServiceClientContext>,
  procedure: SdkClientProcedureDescriptor,
): SdkClientPolicyCache {
  const explicit = context.cache;
  if (explicit === 'no-store' || explicit === 'default' || explicit === 'force-cache') {
    return explicit;
  }
  return procedure.meta.policy?.cache ?? 'default';
}

/** Reject transport options that only an HTTP request can carry out. */
export function assertTransportIndependentPolicy(policy: ResolvedTransportPolicy): void {
  if (
    policy.cookieJar || policy.credentials || policy.retryAfter || policy.requestCompression
  ) {
    throw new TypeError(
      'cookieJar, credentials, retryAfter and requestCompression require the HTTP transport',
    );
  }
}

/** Resolve the single NetScript-owned transport policy for a service contract. */
export function resolveTransportPolicy<TContract extends ContractLike>(
  contract: TContract,
  options: Readonly<{
    readonly transportPolicy?: SdkClientTransportPolicy;
  }> = {},
): ResolvedTransportPolicy {
  if (!isOrpcContractRouter(contract)) {
    throw new TypeError('Service client contracts must contain oRPC contract procedures');
  }
  const configuredPolicy = validateTransportPolicy(options.transportPolicy);
  const directOnly = configuredPolicy.cookieJar !== undefined ||
    configuredPolicy.credentials === 'include';
  const describeProcedure = createOrpcProcedureMetadataPort();
  const scopes = new WeakMap<Request, object>();

  const resolveCall = (
    path: readonly string[],
    input: unknown,
    context: Readonly<ServiceClientContext>,
  ): ResolvedCallTransportPolicy => {
    const procedureNode = resolveProcedureNode(contract, path);
    const procedure = describeProcedure.describe(procedureNode, path);
    // Keep Desktop and browser links independent of the OpenAPI server and schema runtime.
    const route: unknown = procedureNode['~orpc'].meta['~openapi'];
    const declaredMethod = isRecord(route) ? route.method : undefined;
    const inferredMethod = declaredMethod === 'HEAD'
      ? 'GET'
      : isSdkClientHttpMethod(declaredMethod)
      ? declaredMethod
      : 'POST';
    const method = configuredPolicy.method?.(
      Object.freeze({ procedure, input, inferredMethod }),
    ) ?? inferredMethod;
    if (!isSdkClientHttpMethod(method)) {
      throw new TypeError(`SDK transportPolicy.method returned an invalid HTTP method: ${method}`);
    }
    // Never place the incoming Request or its credentials on the prepared call.
    const request = configuredPolicy.cookieJar?.();
    const cookieScope = request && (scopes.get(request) ?? {});
    if (request && cookieScope) scopes.set(request, cookieScope);
    return Object.freeze({
      ...(cookieScope && { cookieScope }),
      procedure,
      method,
      cache: directOnly ? 'no-store' : resolveCache(context, procedure),
    });
  };

  const forceCacheGroup: ResolvedTransportCacheGroup<'force-cache'> = Object.freeze({
    cache: 'force-cache',
    condition: (call: ResolvedCallTransportPolicy): boolean => call.cache === 'force-cache',
    context: Object.freeze({ cache: 'force-cache' }),
  });
  const defaultGroup: ResolvedTransportCacheGroup<'default'> = Object.freeze({
    cache: 'default',
    condition: (): boolean => true,
    context: Object.freeze({}),
  });
  const cacheGroups: readonly [
    ResolvedTransportCacheGroup<'force-cache'>,
    ResolvedTransportCacheGroup<'default'>,
  ] = Object.freeze([forceCacheGroup, defaultGroup]);

  return Object.freeze({
    resolveCall,
    cookieJar: configuredPolicy.cookieJar,
    credentials: configuredPolicy.credentials,
    directOnly,
    requestCompression: configuredPolicy.requestCompression,
    retryAfter: configuredPolicy.retryAfter,
    timeout: configuredPolicy.timeout,
    streamingTimeout: configuredPolicy.streamingTimeout,
    method: (call: ResolvedCallTransportPolicy): SdkClientHttpMethod => call.method,
    fallbackMethod: 'POST',
    maxUrlLength: 2083,
    dedupePredicate: (call: ResolvedCallTransportPolicy): boolean =>
      call.method === 'GET' && call.cache !== 'no-store',
    cacheGroups,
  });
}
