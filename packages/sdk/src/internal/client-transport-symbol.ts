/**
 * Package-private transport-factory seam connecting non-HTTP transport handles
 * (such as `@netscript/sdk/in-process` or future transports) to `createServiceClient()`
 * without adding server runtime imports to browser-safe SDK entrypoints.
 *
 * @module
 */

import type { ResolvedTransportPolicy } from './transport-policy.ts';
import type { ClientLinkPort } from '../ports/client-link-factory.ts';
import type { SdkClientContributionContext } from '../ports/sdk-client-contribution.ts';
import type { ServiceClientContext, ServiceClientTransport } from '../ports/service-client.ts';

/** Package-private symbol stamped onto SDK-constructed non-HTTP transport handles. */
export const SDK_CLIENT_TRANSPORT_FACTORY: unique symbol = Symbol(
  'netscript.sdk.client-transport-factory',
);

/** Shared client inputs supplied by `createServiceClient()` to a non-HTTP transport factory. */
export interface SdkClientTransportFactoryInput<
  TContributions extends readonly object[] = readonly [],
> {
  /** Fully resolved NetScript-owned transport policy. */
  readonly transportPolicy: ResolvedTransportPolicy;
  /** Logical service name passed to `createServiceClient()`. */
  readonly serviceName: string;
  /** Canonical RPC path built by `buildServiceRpcPath()`. */
  readonly rpcPath: string;
  /** Whether W3C trace propagation is enabled. */
  readonly propagateTraceContext: boolean;
  /** Trace header provider used when propagation is enabled. */
  readonly getTraceHeaders: () => Record<string, string>;
  /** Explicit validated client-contribution tuple. */
  readonly contributions?: TContributions;
}

/** Package-private link builder stamped onto non-HTTP transport handles. */
export type SdkClientTransportFactory = <
  const TContributions extends readonly object[] = readonly [],
>(
  input: SdkClientTransportFactoryInput<TContributions>,
) => ClientLinkPort<ServiceClientContext & SdkClientContributionContext<TContributions>>;

/** Read the stamped transport factory when present on a transport handle. */
export function getSdkClientTransportFactory(
  transport: object,
): SdkClientTransportFactory | undefined {
  const candidate: unknown = Reflect.get(transport, SDK_CLIENT_TRANSPORT_FACTORY);
  return typeof candidate === 'function' ? candidate as SdkClientTransportFactory : undefined;
}

/** Stamp a non-enumerable package-private transport factory onto a transport descriptor and freeze it. */
export function attachSdkClientTransportFactory<TTransport extends ServiceClientTransport>(
  transport: TTransport,
  factory: SdkClientTransportFactory,
): Readonly<TTransport> {
  Object.defineProperty(transport, SDK_CLIENT_TRANSPORT_FACTORY, {
    value: factory,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return Object.freeze(transport);
}
