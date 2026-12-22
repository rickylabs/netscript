/**
 * Authorized, revocable Durable Streams CDC projection proxy and ack-gated commit
 * publisher for `@netscript/plugin-streams-core`.
 *
 * Bridges PostgreSQL logical WAL CDC projections onto tenant-scoped Durable Streams
 * without exposing raw database polling endpoints or acknowledging WAL commits before
 * durable stream delivery completes.
 *
 * @example
 * ```ts
 * import { createCdcStreamPublisher, type CdcStreamPublisherOptions } from '@netscript/plugin-streams-core/cdc';
 * declare const options: CdcStreamPublisherOptions;
 * const publisher = createCdcStreamPublisher(options);
 * void publisher;
 * ```
 * @module
 */

import { createSystemStreamProxyClock } from './src/adapters/system-stream-proxy-clock.ts';
import {
  type CdcProjectionContract,
  CdcStreamDeliveryError,
  createCdcStreamPublisher,
} from './src/application/cdc-stream-publisher.ts';
import {
  buildBoundCdcStreamProxyMount,
  type CdcStreamProxyOptions,
} from './src/application/proxy/bind-cdc-stream-proxy.ts';

export { CdcStreamDeliveryError, createCdcStreamPublisher };
export type {
  CdcChangePayloadContract,
  CdcCommitContract,
  CdcProjectionContract,
  CdcStreamDeliveryFailureReason,
  CdcStreamPublisher,
  CdcStreamPublisherOptions,
} from './src/application/cdc-stream-publisher.ts';
export type { CdcStreamProxyOptions } from './src/application/proxy/bind-cdc-stream-proxy.ts';

/**
 * Bind a typed stream endpoint contract and CDC projection to a revocable SSE stream proxy
 * mount compatible with `ServiceBuilder.withStreamProxy()` and `defineService({ streamProxies })`.
 *
 * Enforces `endpoint.clientAuth`, fail-closed `authorize` / `recheck` / `revocationSource`,
 * and deterministic stream path binding `/${projection.slotName}/${encodeURIComponent(streamKey)}`.
 *
 * @param endpoint Stream endpoint contract declaring path, `clientAuth`, and `access` policy.
 * @param projection Structural CDC projection contract defining `slotName` and allowed fields.
 * @param options Authorization, `resolveStreamKey`, revocation, and upstream proxy configuration.
 * @returns Frozen stream proxy mount structurally assignable to `StreamProxyMount`.
 * @example
 * ```ts
 * import { defineStreamEndpoint } from '@netscript/contracts/streams';
 * import { bindCdcStreamProxy, type CdcProjectionContract } from '@netscript/plugin-streams-core/cdc';
 * const endpoint = defineStreamEndpoint({
 *   id: 'orders.live',
 *   path: '/streams/orders',
 *   clientAuth: 'bearer',
 *   access: { authentication: 'required' },
 * });
 * const projection: CdcProjectionContract = {
 *   space: 'orders',
 *   name: 'live',
 *   slotName: 'ns_orders_live',
 *   entityType: 'orders.live',
 *   tenantScoped: true,
 *   fields: ['id', 'tenant_id', 'status'],
 * };
 * const mount = bindCdcStreamProxy(endpoint, projection, {
 *   authorize: () => ({ allow: true, grant: { tenantId: 't_1' } }),
 *   recheck: () => ({ allow: true }),
 *   resolveStreamKey: ({ grant }) => `tenant:${grant.tenantId}:orders`,
 * });
 * void mount;
 * ```
 */
export function bindCdcStreamProxy<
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
  }>,
  TGrant = unknown,
  TParams = TEndpoint extends { readonly '~types'?: Readonly<{ readonly params: infer P }> } ? P
    : Readonly<Record<string, string>>,
  TQuery = TEndpoint extends { readonly '~types'?: Readonly<{ readonly query: infer Q }> } ? Q
    : Readonly<Record<string, string>>,
>(
  endpoint: TEndpoint,
  projection: CdcProjectionContract,
  options: CdcStreamProxyOptions<TGrant, TParams, TQuery>,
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
  return buildBoundCdcStreamProxyMount<TParams, TQuery, TGrant, TEndpoint>(
    endpoint,
    projection,
    options,
    createSystemStreamProxyClock(),
  );
}
