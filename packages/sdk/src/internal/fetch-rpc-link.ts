/**
 * Shared package-private Fetch RPCLink builder for HTTP and in-process SDK transports.
 *
 * @module
 */

import { listenAbort, runWithSignal } from '@orpc/shared';
import type { ClientOptions } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import {
  CookieJar,
  CookieJarLinkPlugin,
  RequestCompressionLinkPlugin,
  RetryAfterLinkPlugin,
  RetryLinkPlugin,
  type RetryLinkPluginContext,
} from '@orpc/client/plugins';
import { SpanNames } from '@netscript/telemetry/attributes';
import { contextWithSpan, injectContext } from '@netscript/telemetry/context';
import { getTracer, SpanKind, withSpan } from '@netscript/telemetry/tracer';
import type { PreparedSdkClientCall } from './client-contributions/adapter-ports.ts';
import {
  orpcPreparedCall,
  type OrpcTransportContext,
} from './client-contributions/orpc-adapter.ts';
import { createPartitionedDedupePlugin } from './partitioned-dedupe-plugin.ts';
import type { ResolvedTransportPolicy } from './transport-policy.ts';
import type { ClientLinkPort } from '../ports/client-link-factory.ts';

type FetchRpcRuntimeClientContext =
  & OrpcTransportContext<object>
  & RetryLinkPluginContext;

type FetchRpcRuntimeClientOptions = ClientOptions<FetchRpcRuntimeClientContext> & {
  readonly preparedCall?: PreparedSdkClientCall<object>;
};

const RPC_CLIENT_TRACER = '@netscript/sdk';

/** Options for the shared package-private Fetch RPC client link builder. */
export interface FetchRpcClientLinkOptions {
  /** Fully resolved NetScript-owned transport policy. */
  readonly transportPolicy: ResolvedTransportPolicy;
  /** Logical service name recorded on outbound RPC CLIENT spans. */
  readonly serviceName: string;
  /** Whether W3C trace headers should be attached automatically. */
  readonly propagateTraceContext: boolean;
  /** Trace header provider used when propagation is enabled. */
  readonly getTraceHeaders: () => Record<string, string>;
  /** Underlying WHATWG Fetch transport (network HTTP or in-process adapter). */
  readonly fetch: typeof globalThis.fetch;
}

/** Options for the traced WHATWG Fetch wrapper used inside `RPCLink`. */
export interface TracedRpcFetchOptions {
  /** Logical service name recorded on outbound RPC CLIENT spans. */
  readonly serviceName: string;
  /** Whether W3C trace headers should be attached automatically. */
  readonly propagateTraceContext: boolean;
  /** Fetch credentials mode; the runtime default applies when omitted. */
  readonly credentials?: RequestCredentials;
  /** Underlying WHATWG Fetch transport. */
  readonly transportFetch: typeof globalThis.fetch;
}

function preparedCallFromOptions(
  options: Readonly<{
    readonly context?: FetchRpcRuntimeClientContext;
    readonly preparedCall?: PreparedSdkClientCall<object>;
  }>,
): PreparedSdkClientCall<object> {
  const prepared = options.preparedCall ?? options.context?.[orpcPreparedCall];
  if (prepared === undefined) {
    throw new TypeError('SDK Fetch RPC transport requires a resolved logical call');
  }
  return prepared;
}

function resolveFetchRequestUrl(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function mergeFetchHeaders(
  input: string | URL | Request,
  initHeaders?: HeadersInit,
): Headers {
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  if (initHeaders !== undefined) {
    const overrideHeaders = new Headers(initHeaders);
    for (const key of new Set(overrideHeaders.keys())) {
      headers.delete(key);
    }
    for (const [key, value] of overrideHeaders.entries()) {
      headers.append(key, value);
    }
  }
  return headers;
}

function invokeTransportFetch(
  transportFetch: typeof globalThis.fetch,
  bindGlobalThis: boolean,
  request: string | URL | Request,
  init: RequestInit,
): Promise<Response> {
  // Bind `globalThis` when the ambient WHATWG fetch was captured at link creation so browser
  // `Window.prototype.fetch` WebIDL brand checks pass even if `globalThis.fetch` is later
  // reassigned, and invoke custom transports unbound so `options` is never `this`.
  if (bindGlobalThis) {
    return Reflect.apply(transportFetch, globalThis, [request, init]);
  }
  return transportFetch(request, init);
}

/**
 * Create the traced Fetch callback installed on oRPC's `RPCLink`.
 *
 * Merge Fetch headers before W3C trace injection. oRPC passes a URL string and
 * `init.headers`. Custom transports may also supply a Request.
 */
export function createTracedRpcFetch(
  options: TracedRpcFetchOptions,
): (
  request: string | URL | Request,
  init: RequestInit | undefined,
  meta: Readonly<{ readonly context?: FetchRpcRuntimeClientContext }>,
) => Promise<Response> {
  const { serviceName, propagateTraceContext, credentials, transportFetch } = options;
  const bindGlobalThis = transportFetch === globalThis.fetch;
  return async (request, init, { context }) => {
    const requestUrl = resolveFetchRequestUrl(request);
    return await withSpan(
      getTracer(RPC_CLIENT_TRACER),
      SpanNames.RPC_CLIENT,
      async (span) => {
        const headers = mergeFetchHeaders(request, init?.headers);
        if (propagateTraceContext) {
          const injected = injectContext({}, contextWithSpan(span));
          for (const [key, value] of Object.entries(injected)) {
            headers.set(key, value);
          }
        } else {
          // The upstream tracing plugin can inject these before invoking fetch.
          headers.delete('traceparent');
          headers.delete('tracestate');
          headers.delete('baggage');
        }
        // Disallow redirects on RPC calls so contributed credentials and trace headers cannot leak
        // across origins; placed after `...init` so upstream init options cannot override it.
        const nextInit: RequestInit = {
          ...init,
          headers,
          redirect: 'error',
        };
        if (credentials !== undefined) nextInit.credentials = credentials;
        const preparedCall = context?.[orpcPreparedCall];
        const resolvedCache = context?.cache ?? preparedCall?.call.transportPolicy.cache;
        if (credentials === 'include' || preparedCall?.call.transportPolicy.cookieScope) {
          nextInit.cache = 'no-store';
        } else if (context?.cache !== undefined) {
          nextInit.cache = context.cache;
        } else if (resolvedCache !== undefined && resolvedCache !== 'default') {
          nextInit.cache = resolvedCache;
        } else if ('cache' in nextInit && nextInit.cache === undefined) {
          delete nextInit.cache;
        }
        // The prepared signal combines the caller's signal with any configured deadline.
        const resolvedSignal = preparedCall?.call.signal ?? context?.signal;
        if (resolvedSignal !== undefined) {
          nextInit.signal = resolvedSignal;
        } else if ('signal' in nextInit && nextInit.signal === undefined) {
          delete nextInit.signal;
        }
        return await invokeTransportFetch(transportFetch, bindGlobalThis, request, nextInit);
      },
      {
        kind: SpanKind.CLIENT,
        attributes: {
          'rpc.system': 'orpc',
          'rpc.service': serviceName,
          'netscript.rpc.transport': 'orpc',
          'server.address': new URL(requestUrl).hostname,
        },
      },
    );
  };
}

/**
 * Create the shared package-private `RPCLink` transport shared by HTTP and in-process links.
 */
export function createFetchRpcClientLink({
  transportPolicy,
  serviceName,
  propagateTraceContext,
  getTraceHeaders,
  fetch: transportFetch,
}: FetchRpcClientLinkOptions): ClientLinkPort<
  OrpcTransportContext<object>,
  PreparedSdkClientCall<object>
> {
  const tracedFetch = createTracedRpcFetch({
    serviceName,
    propagateTraceContext,
    credentials: transportPolicy.credentials,
    transportFetch,
  });

  const retry = transportPolicy.retryAfter;
  const jars = new WeakMap<object, Map<string, CookieJar>>();
  // beta.55 retries before decoding a lazy response. Only discard the body
  // once the next attempt starts, since the last response belongs to the codec.
  interface RetryAttempt {
    started?: number;
    pending?: ReadableStream;
  }
  const active = new WeakMap<PreparedSdkClientCall<object>, RetryAttempt>();
  const link: unknown = new RPCLink<FetchRpcRuntimeClientContext>({
    // Resolve lazily from the logical epoch descriptor rather than touching env at import time.
    origin: (options) => preparedCallFromOptions(options).call.transport.origin.origin,
    url: (options) => {
      const { rpcPath } = preparedCallFromOptions(options).call.transport;
      if (!rpcPath.startsWith('/')) throw new TypeError('RPC path must start with a slash');
      return `/${rpcPath.slice(1)}`;
    },
    method: (options) =>
      transportPolicy.method(preparedCallFromOptions(options).call.transportPolicy),
    fallbackMethod: transportPolicy.fallbackMethod,
    // The v2 codec measures the relative URL. Our budget covers the entire URL.
    maxUrlLength: (options) =>
      transportPolicy.maxUrlLength -
      preparedCallFromOptions(options).call.transport.origin.origin.length,
    headers: (options: FetchRpcRuntimeClientOptions) => {
      const prepared = preparedCallFromOptions(options);
      const headers: Record<string, string> = {
        ...prepared.contributedHeaders.values,
        'X-NetScript-RPC-Protocol': 'orpc-v2',
      };

      if (propagateTraceContext) {
        const explicitHeaders = options?.context?.traceHeaders;
        if (explicitHeaders?.traceparent) {
          headers.traceparent = explicitHeaders.traceparent;
          if (explicitHeaders.tracestate) {
            headers.tracestate = explicitHeaders.tracestate;
          }
        } else {
          Object.assign(headers, getTraceHeaders());
        }
      }

      return headers;
    },
    plugins: [
      new RetryLinkPlugin<FetchRpcRuntimeClientContext>({
        default: {
          retry: 0,
        },
      }),
      ...(transportPolicy.cookieJar
        ? [
          new CookieJarLinkPlugin<FetchRpcRuntimeClientContext>({
            origin: (options) => preparedCallFromOptions(options).call.transport.origin.origin,
            jar(options) {
              const { transportPolicy, transport } = preparedCallFromOptions(options).call;
              const scope = transportPolicy.cookieScope;
              if (!scope) throw new TypeError('HTTP cookie jar requires an incoming request');
              const stores = jars.get(scope) ?? new Map<string, CookieJar>();
              jars.set(scope, stores);
              const origin = transport.origin.origin;
              const jar = stores.get(origin) ?? new CookieJar();
              stores.set(origin, jar);
              return jar;
            },
          }),
        ]
        : []),
      ...(retry
        ? [
          new RetryAfterLinkPlugin<FetchRpcRuntimeClientContext>({
            maxAttempts: retry.maxAttempts,
            timeout(_response, options) {
              const prepared = preparedCallFromOptions(options);
              const deadline = prepared.call.deadline;
              const started = active.get(prepared)?.started;
              // The plugin compares its own elapsed transport time plus the proposed wait.
              return deadline === undefined || started === undefined
                ? retry.maxWaitMs
                : Math.min(retry.maxWaitMs, deadline - started);
            },
            shouldRetry(response, options) {
              // An explicit per-call retry policy owns the attempt count.
              return options.request.method === 'GET' &&
                preparedCallFromOptions(options).call.context.retry === undefined &&
                (response.status === 429 || response.status === 503);
            },
          }),
        ]
        : []),
      ...(transportPolicy.requestCompression
        ? [
          new RequestCompressionLinkPlugin<FetchRpcRuntimeClientContext>(
            transportPolicy.requestCompression,
          ),
        ]
        : []),
      createPartitionedDedupePlugin({
        transportPolicy,
        resolvePreparedCall: preparedCallFromOptions,
      }),
    ],
    async fetch(request, init, meta) {
      if (!retry) return await tracedFetch(request, init, meta);
      const prepared = preparedCallFromOptions(meta);
      const attempt = active.get(prepared);
      if (!attempt) return await tracedFetch(request, init, meta);
      attempt.started ??= Date.now();
      const previous = attempt.pending;
      attempt.pending = undefined;
      if (previous && !previous.locked) {
        previous.cancel().catch(() => {});
      }
      const response = await tracedFetch(request, init, meta);
      if ((response.status === 429 || response.status === 503) && response.body) {
        if (prepared.call.signal?.aborted) {
          response.body.cancel(prepared.call.signal.reason).catch(() => {});
          throw prepared.call.signal.reason;
        }
        attempt.pending = response.body;
      }
      return response;
    },
  });

  const raw = link as ClientLinkPort<
    OrpcTransportContext<object>,
    PreparedSdkClientCall<object>
  >;
  if (!retry) return raw;
  return {
    async call(path, input, options) {
      const prepared = preparedCallFromOptions({ preparedCall: options.preparedCall });
      const { signal } = prepared.call;
      const attempt: RetryAttempt = {};
      active.set(prepared, attempt);
      // beta.55 returns the last 429/503 if its sleep is aborted. Preserve
      // the caller's reason and release the unread body before decoding.
      const unlisten = listenAbort(signal, (reason) => {
        if (attempt.pending && !attempt.pending.locked) {
          attempt.pending.cancel(reason).catch(() => {});
        }
      });
      try {
        return await runWithSignal(signal, () => raw.call(path, input, options));
      } finally {
        unlisten();
        active.delete(prepared);
      }
    },
  };
}
