import type { StreamEndpointContract } from '@netscript/contracts/streams';
import type { StreamProxyMount, StreamProxyMountContext } from '@netscript/service';
import type { StreamProxyOptions } from '../../domain/stream-proxy-contract.ts';
import type { StreamProxyClockPort } from '../../ports/stream-proxy-ports.ts';
import { buildCdcStreamPath, type CdcProjectionContract } from '../cdc-stream-publisher.ts';
import { buildBoundStreamProxyMount } from './bind-stream-proxy.ts';

/**
 * Authorization, routing, revocation, and upstream options for {@link bindCdcStreamProxy}.
 *
 * Replaces raw `resolvePath` with fail-closed `resolveStreamKey(ctx)` so every admitted
 * subscriber binds strictly to `/${projection.slotName}/${encodeURIComponent(streamKey)}`.
 */
export interface CdcStreamProxyOptions<
  TGrant = unknown,
  TParams = Readonly<Record<string, string>>,
  TQuery = Readonly<Record<string, string>>,
> {
  /** Admission policy running before stream-key resolution and upstream SSE connect. */
  readonly authorize: (
    context: Readonly<{
      readonly request: Request;
      readonly params: TParams;
      readonly query: TQuery;
      readonly credentialMode: 'bearer' | 'cookie';
      readonly principal?: Readonly<{
        readonly subject: string;
        readonly scopes: readonly string[];
        readonly roles: readonly string[];
        readonly scheme: 'api-key' | 'bearer' | 'trusted-header' | 'custom';
        readonly claims: Readonly<Record<string, unknown>>;
      }>;
      readonly signal: AbortSignal;
    }>,
  ) =>
    | Readonly<{
      readonly allow: true;
      readonly grant: TGrant;
      readonly expiresAtMs?: number;
      readonly responseHeaders?: Readonly<Record<string, string>>;
      readonly setCookies?: readonly string[];
    }>
    | Readonly<{
      readonly allow: false;
      readonly status: 401 | 403;
      readonly reason: string;
    }>
    | Promise<
      | Readonly<{
        readonly allow: true;
        readonly grant: TGrant;
        readonly expiresAtMs?: number;
        readonly responseHeaders?: Readonly<Record<string, string>>;
        readonly setCookies?: readonly string[];
      }>
      | Readonly<{
        readonly allow: false;
        readonly status: 401 | 403;
        readonly reason: string;
      }>
    >;
  /** Re-authorization hook invoked post-subscribe, pre-delivery, on expiry, idle, and revocation. */
  readonly recheck: (
    context: Readonly<{
      readonly grant: TGrant;
      readonly streamPath: string;
      readonly reason:
        | 'post-subscribe'
        | 'before-delivery'
        | 'idle-interval'
        | 'expiry'
        | 'revocation-signal';
      readonly signal: AbortSignal;
    }>,
  ) =>
    | Readonly<{ readonly allow: true; readonly expiresAtMs?: number }>
    | Readonly<{ readonly allow: false; readonly reason: string }>
    | Promise<
      | Readonly<{ readonly allow: true; readonly expiresAtMs?: number }>
      | Readonly<{ readonly allow: false; readonly reason: string }>
    >;
  /** Derive the authorized tenant-scoped CDC stream key for an admitted subscriber grant. */
  readonly resolveStreamKey: (
    context: Readonly<{
      readonly request: Request;
      readonly params: TParams;
      readonly query: TQuery;
      readonly grant: TGrant;
      readonly signal: AbortSignal;
    }>,
  ) => string | Promise<string>;
  /** Optional stream path prefix (defaults to `/${projection.slotName}`). */
  readonly streamPathPrefix?: string;
  /** Exact cross-origin allowlist for cookie clients. */
  readonly allowedOrigins?: readonly string[];
  /** Whether direct navigation is allowed for cookie streams (defaults to `false`). */
  readonly allowDirectNavigation?: boolean;
  /** Periodic idle re-check interval in milliseconds, or `null` to disable periodic polling. */
  readonly recheckEveryMs?: number | null;
  /** Optional shared revocation source for immediate mid-stream subscriber termination. */
  readonly revocationSource?: Readonly<{
    subscribe(
      grant: TGrant,
      onRevoke: (
        signal?: Readonly<{ readonly action?: 'recheck' | 'revoked'; readonly reason?: string }>,
      ) => void,
    ): (() => void | Promise<void>) | Promise<() => void | Promise<void>>;
  }>;
  /** Maximum milliseconds for any single policy or auth callback. */
  readonly policyTimeoutMs?: number;
  /** Maximum milliseconds for upstream SSE connect. */
  readonly upstreamConnectTimeoutMs?: number;
  /** Default offset when `?offset=` is omitted. */
  readonly defaultOffset?: '-1' | 'now';
  /** Maximum concurrent active readers on this proxy mount. */
  readonly maxActiveReaders?: number;
  /** Optional per-grant concurrent reader cap. */
  readonly maxReadersPerKey?: Readonly<{
    readonly key: (grant: TGrant) => string;
    readonly max: number;
  }>;
  /** Optional Durable Streams base URL override (defaults to `getStreamsUrl()`). */
  readonly baseUrl?: string | (() => string);
  /** Optional server-side upstream auth header provider. */
  readonly upstreamAuth?: (
    context?: Readonly<{ readonly signal: AbortSignal }>,
  ) => Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>;
  /** Optional custom `fetch` implementation for upstream connections. */
  readonly fetch?: typeof fetch;
  /** Optional non-secret lifecycle close observer. */
  readonly onClose?: (
    event: Readonly<{
      readonly streamPath: string;
      readonly reason:
        | 'completed'
        | 'revoked'
        | 'expired'
        | 'client-cancelled'
        | 'shutdown'
        | 'upstream-error'
        | 'policy-error'
        | 'frame-limit-exceeded';
      readonly deliveredUnits: number;
    }>,
  ) => void;
}

/**
 * Internal builder composing `bindStreamProxy` with deterministic CDC projection path
 * binding and fail-closed stream-key verification.
 */
export function buildBoundCdcStreamProxyMount<
  TParams,
  TQuery,
  TGrant = unknown,
  TEndpoint extends Readonly<{
    readonly protocol: Readonly<
      { readonly family: 'netscript.durable-stream-sse'; readonly major: 1 }
    >;
    readonly method: 'GET';
    readonly id: string;
    readonly path: `/${string}`;
    readonly paramNames: readonly string[];
    readonly clientAuth: 'bearer' | 'cookie' | 'bearer-or-cookie';
    readonly access: Readonly<Record<string, unknown>>;
    readonly '~types'?: Readonly<{
      readonly params: unknown;
      readonly query: unknown;
      readonly paramsInput: unknown;
      readonly queryInput: unknown;
    }>;
  }> = StreamEndpointContract<TParams, TQuery, unknown, unknown>,
>(
  endpoint: TEndpoint,
  projection: CdcProjectionContract,
  options: CdcStreamProxyOptions<TGrant, TParams, TQuery>,
  defaultClock: StreamProxyClockPort,
): Readonly<{
  readonly endpoint: TEndpoint;
  readonly guardConfig?: Readonly<{
    readonly allowedOrigins?: readonly string[];
    readonly allowDirectNavigation?: boolean;
  }>;
  handle(
    request: Request,
    context: Readonly<{
      readonly params: Readonly<Record<string, string>>;
      readonly credentialMode: 'bearer' | 'cookie';
      readonly principal?: Readonly<{
        readonly subject: string;
        readonly scopes: readonly string[];
        readonly roles: readonly string[];
        readonly scheme: 'api-key' | 'bearer' | 'trusted-header' | 'custom';
        readonly claims: Readonly<Record<string, unknown>>;
      }>;
      readonly remoteAddr?: Deno.Addr;
      readonly shutdownSignal: AbortSignal;
    }>,
  ): Promise<Response>;
}> {
  if (!projection || typeof projection.slotName !== 'string' || !projection.slotName.trim()) {
    throw new TypeError('[netscript.streams.cdc] bindCdcStreamProxy requires a valid projection');
  }
  if (!options || typeof options.resolveStreamKey !== 'function') {
    throw new TypeError('[netscript.streams.cdc] bindCdcStreamProxy requires resolveStreamKey');
  }
  buildCdcStreamPath(projection.slotName, 'probe', options.streamPathPrefix);

  const proxyOptions: Omit<StreamProxyOptions<TGrant, TParams, TQuery>, 'clientAuth'> = {
    authorize: options.authorize as StreamProxyOptions<TGrant, TParams, TQuery>['authorize'],
    recheck: options.recheck,
    async resolvePath(ctx) {
      const streamKey = await options.resolveStreamKey(ctx);
      if (
        typeof streamKey !== 'string' || !streamKey.trim() || streamKey.includes('\0') ||
        streamKey.includes('..')
      ) {
        throw new Error('[netscript.streams.cdc] resolveStreamKey returned an invalid key');
      }
      return buildCdcStreamPath(projection.slotName, streamKey, options.streamPathPrefix);
    },
    ...(options.allowedOrigins !== undefined ? { allowedOrigins: options.allowedOrigins } : {}),
    ...(options.allowDirectNavigation !== undefined
      ? { allowDirectNavigation: options.allowDirectNavigation }
      : {}),
    ...(options.recheckEveryMs !== undefined ? { recheckEveryMs: options.recheckEveryMs } : {}),
    ...(options.revocationSource !== undefined
      ? { revocationSource: options.revocationSource }
      : {}),
    ...(options.policyTimeoutMs !== undefined ? { policyTimeoutMs: options.policyTimeoutMs } : {}),
    ...(options.upstreamConnectTimeoutMs !== undefined
      ? { upstreamConnectTimeoutMs: options.upstreamConnectTimeoutMs }
      : {}),
    ...(options.defaultOffset !== undefined ? { defaultOffset: options.defaultOffset } : {}),
    ...(options.maxActiveReaders !== undefined
      ? { maxActiveReaders: options.maxActiveReaders }
      : {}),
    ...(options.maxReadersPerKey !== undefined
      ? { maxReadersPerKey: options.maxReadersPerKey }
      : {}),
    ...(options.baseUrl !== undefined ? { baseUrl: options.baseUrl } : {}),
    ...(options.upstreamAuth !== undefined ? { upstreamAuth: options.upstreamAuth } : {}),
    ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
    ...(options.onClose !== undefined ? { onClose: options.onClose } : {}),
  };

  const mount: StreamProxyMount = buildBoundStreamProxyMount<TParams, TQuery, TGrant>(
    endpoint as StreamEndpointContract<TParams, TQuery, unknown, unknown>,
    proxyOptions,
    defaultClock,
  );
  const guardConfig = mount.guardConfig
    ? Object.freeze({
      ...(mount.guardConfig.allowedOrigins !== undefined
        ? { allowedOrigins: mount.guardConfig.allowedOrigins }
        : {}),
      ...(mount.guardConfig.allowDirectNavigation !== undefined
        ? { allowDirectNavigation: mount.guardConfig.allowDirectNavigation }
        : {}),
    })
    : undefined;
  return Object.freeze({
    endpoint,
    ...(guardConfig !== undefined ? { guardConfig } : {}),
    handle(
      request: Request,
      context: Readonly<{
        readonly params: Readonly<Record<string, string>>;
        readonly credentialMode: 'bearer' | 'cookie';
        readonly principal?: Readonly<{
          readonly subject: string;
          readonly scopes: readonly string[];
          readonly roles: readonly string[];
          readonly scheme: 'api-key' | 'bearer' | 'trusted-header' | 'custom';
          readonly claims: Readonly<Record<string, unknown>>;
        }>;
        readonly remoteAddr?: Deno.Addr;
        readonly shutdownSignal: AbortSignal;
      }>,
    ): Promise<Response> {
      return mount.handle(request, context as StreamProxyMountContext);
    },
  });
}
