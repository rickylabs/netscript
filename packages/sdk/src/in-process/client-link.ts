/**
 * Package-private epoch-pinned in-process RPC client link built over the shared
 * `createFetchRpcClientLink` and `createStableV1ClientLink` pipeline.
 *
 * @module
 */

import type { PreparedSdkClientCall } from '../internal/client-contributions/adapter-ports.ts';
import { createPreparedOutboundHeadersPort } from '../internal/client-contributions/prepared-call.ts';
import {
  createStableV1ClientLink,
  type StableV1TransportContext,
} from '../internal/client-contributions/stable-v1-adapter.ts';
import { createFetchRpcClientLink } from '../internal/fetch-rpc-link.ts';
import type { ResolvedTransportPolicy } from '../internal/transport-policy.ts';
import type { ClientLinkPort } from '../ports/client-link-factory.ts';
import type {
  SdkClientContributionContext,
  SdkClientTransportDescriptor,
} from '../ports/sdk-client-contribution.ts';
import type { ServiceClientContext } from '../ports/service-client.ts';
import { createInProcessFetch } from './fetch-adapter.ts';
import type { InProcessServiceApp, InProcessServiceRegistry } from './registry.ts';
import {
  resolveInProcessOrigin,
  resolveRootAsyncSnapshot,
  type RootAsyncSnapshot,
} from './root-snapshot.ts';

function createInProcessTransportDescriptor(
  serviceName: string,
  rpcPath: string,
): SdkClientTransportDescriptor {
  return Object.freeze({
    kind: 'http' as const,
    inProcess: true as const,
    origin: resolveInProcessOrigin(serviceName),
    rpcPath,
    secure: true,
  });
}

/** Package-private options for constructing an in-process RPC client link. */
export type InProcessClientLinkOptions<
  TContributions extends readonly object[] = readonly [],
> =
  & {
    readonly transportPolicy: ResolvedTransportPolicy;
    readonly serviceName: string;
    readonly rpcPath: string;
    readonly propagateTraceContext: boolean;
    readonly getTraceHeaders: () => Record<string, string>;
    readonly contributions?: TContributions;
    readonly rootSnapshot?: RootAsyncSnapshot;
  }
  & (
    | { readonly app: InProcessServiceApp; readonly registry?: never }
    | { readonly app?: never; readonly registry: InProcessServiceRegistry }
  );

/** Create the package-private in-process client link sharing `createFetchRpcClientLink`. */
export function createInProcessClientLink<
  const TContributions extends readonly object[] = readonly [],
>(
  options: InProcessClientLinkOptions<TContributions>,
): ClientLinkPort<ServiceClientContext & SdkClientContributionContext<TContributions>> {
  const snapshot = resolveRootAsyncSnapshot(options.rootSnapshot);
  const contributionTuple: readonly object[] = options.contributions ?? [];
  const preparation = createPreparedOutboundHeadersPort(contributionTuple);

  if (options.app !== undefined) {
    const directLink = createFetchRpcClientLink({
      transportPolicy: options.transportPolicy,
      serviceName: options.serviceName,
      propagateTraceContext: options.propagateTraceContext,
      getTraceHeaders: options.getTraceHeaders,
      fetch: createInProcessFetch(options.app, options.serviceName, snapshot),
    });

    return createStableV1ClientLink<SdkClientContributionContext<TContributions>>({
      link: directLink,
      preparation,
      transportPolicy: options.transportPolicy,
      resolveTransport: () =>
        createInProcessTransportDescriptor(options.serviceName, options.rpcPath),
      hasContributions: contributionTuple.length > 0,
    });
  }

  const activeRegistry = options.registry;
  const linksByApp = new WeakMap<
    InProcessServiceApp,
    ClientLinkPort<StableV1TransportContext<object>, PreparedSdkClientCall<object>>
  >();

  const getOrCreateLinkForApp = (
    app: InProcessServiceApp,
  ): ClientLinkPort<StableV1TransportContext<object>, PreparedSdkClientCall<object>> => {
    let cached = linksByApp.get(app);
    if (cached === undefined) {
      cached = createFetchRpcClientLink({
        transportPolicy: options.transportPolicy,
        serviceName: options.serviceName,
        propagateTraceContext: options.propagateTraceContext,
        getTraceHeaders: options.getTraceHeaders,
        fetch: createInProcessFetch(app, options.serviceName, snapshot),
      });
      linksByApp.set(app, cached);
    }
    return cached;
  };

  return createStableV1ClientLink<SdkClientContributionContext<TContributions>>({
    resolveEpoch: () => {
      const app = activeRegistry.resolve(options.serviceName);
      return {
        transport: createInProcessTransportDescriptor(options.serviceName, options.rpcPath),
        link: getOrCreateLinkForApp(app),
      };
    },
    preparation,
    transportPolicy: options.transportPolicy,
    hasContributions: contributionTuple.length > 0,
  });
}
