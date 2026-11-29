/**
 * Shared package-private Fetch RPCLink builder for HTTP and in-process SDK transports.
 *
 * @module
 */

import type { ClientOptions } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import { ClientRetryPlugin, type ClientRetryPluginContext } from '@orpc/client/plugins';
import { SpanNames } from '@netscript/telemetry/attributes';
import { contextWithSpan, injectContext } from '@netscript/telemetry/context';
import { getTracer, SpanKind, withSpan } from '@netscript/telemetry/tracer';
import type { PreparedSdkClientCall } from './client-contributions/adapter-ports.ts';
import {
  stableV1PreparedCall,
  type StableV1TransportContext,
} from './client-contributions/stable-v1-adapter.ts';
import { createPartitionedDedupePlugin } from './partitioned-dedupe-plugin.ts';
import type { ResolvedCallTransportPolicy, ResolvedTransportPolicy } from './transport-policy.ts';
import type { ClientLinkPort } from '../ports/client-link-factory.ts';

type FetchRpcRuntimeClientContext =
  & StableV1TransportContext<object>
  & ClientRetryPluginContext;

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
  /** Underlying WHATWG Fetch transport. */
  readonly transportFetch: typeof globalThis.fetch;
}

function preparedCallFromOptions(
  options: Readonly<{
    readonly context?: FetchRpcRuntimeClientContext;
    readonly preparedCall?: PreparedSdkClientCall<object>;
  }>,
): PreparedSdkClientCall<object> {
  const prepared = options.preparedCall ?? options.context?.[stableV1PreparedCall];
  if (prepared === undefined) {
    throw new TypeError('SDK Fetch RPC transport requires a resolved logical call');
  }
  return prepared;
}

function stableV1CodecMethod(
  policy: ResolvedTransportPolicy,
  call: ResolvedCallTransportPolicy,
): 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' {
  // Stable v1's declaration is narrower than Fetch's method space; the owned policy validates the
  // actual NetScript method before this adapter invokes the codec callback.
  const opaquePolicy: object = policy;
  const method = Reflect.get(opaquePolicy, 'method');
  return Reflect.apply(method, policy, [call]);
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
 * Accepts `string | URL | Request` inputs and merges `init?.headers` so both oRPC v1
 * (`Request`) and oRPC v2 (`string` URL + `init.headers`) preserve contributed and content-type
 * headers before W3C trace injection.
 */
export function createTracedRpcFetch(
  options: TracedRpcFetchOptions,
): (
  request: string | URL | Request,
  init: RequestInit | undefined,
  meta: Readonly<{ readonly context?: FetchRpcRuntimeClientContext }>,
) => Promise<Response> {
  const { serviceName, propagateTraceContext, transportFetch } = options;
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
        }
        // Disallow redirects on RPC calls so contributed credentials and trace headers cannot leak
        // across origins; placed after `...init` so upstream init options cannot override it.
        const nextInit: RequestInit = {
          ...init,
          headers,
          redirect: 'error',
        };
        const preparedCall = context?.[stableV1PreparedCall];
        const resolvedCache = context?.cache ?? preparedCall?.call.transportPolicy.cache;
        if (context?.cache !== undefined) {
          nextInit.cache = context.cache;
        } else if (resolvedCache !== undefined && resolvedCache !== 'default') {
          nextInit.cache = resolvedCache;
        } else if ('cache' in nextInit && nextInit.cache === undefined) {
          delete nextInit.cache;
        }
        const resolvedSignal = context?.signal ?? preparedCall?.call.signal;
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
  StableV1TransportContext<object>,
  PreparedSdkClientCall<object>
> {
  const tracedFetch = createTracedRpcFetch({
    serviceName,
    propagateTraceContext,
    transportFetch,
  });

  const link: unknown = new RPCLink<FetchRpcRuntimeClientContext>({
    // Resolve lazily from the logical epoch descriptor rather than touching env at import time.
    url: (options: FetchRpcRuntimeClientOptions) => {
      const prepared = preparedCallFromOptions(options);
      return new URL(prepared.call.transport.rpcPath, prepared.call.transport.origin).toString();
    },
    method: (options: FetchRpcRuntimeClientOptions) =>
      stableV1CodecMethod(
        transportPolicy,
        preparedCallFromOptions(options).call.transportPolicy,
      ),
    fallbackMethod: transportPolicy.fallbackMethod,
    maxUrlLength: transportPolicy.maxUrlLength,
    headers: (options: FetchRpcRuntimeClientOptions) => {
      const prepared = preparedCallFromOptions(options);
      const headers: Record<string, string> = {
        ...prepared.contributedHeaders.values,
        'Content-Type': 'application/json',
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
      new ClientRetryPlugin<FetchRpcRuntimeClientContext>({
        default: {
          retry: 0,
        },
      }),
      createPartitionedDedupePlugin({
        transportPolicy,
        resolvePreparedCall: preparedCallFromOptions,
      }),
    ],
    fetch: (request, init, meta) => tracedFetch(request, init, meta),
  });

  return link as ClientLinkPort<
    StableV1TransportContext<object>,
    PreparedSdkClientCall<object>
  >;
}
