/**
 * Service client factory for discovered oRPC services.
 *
 * @module
 */

import { cloneORPCError, createORPCClient, ORPCError, ResponseError } from '@orpc/client';
import { getErrorHttpStatus } from './errors.ts';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import { getTraceContext } from '@netscript/telemetry/context';
import { createHttpClientLink } from './http-client-link.ts';
import {
  hasDirectOnlySdkClientContribution,
  resolveSdkClientCachePartition,
  type SdkClientCachePartition,
  validateSdkClientContributions,
} from '../internal/client-contributions/prepared-call.ts';
import {
  getSdkClientTransportFactory,
  type SdkClientTransportFactory,
} from '../internal/client-transport-symbol.ts';
import { createStableV1ProcedureMetadataPort } from '../internal/client-contributions/stable-v1-adapter.ts';
import { resolveTransportPolicy } from '../internal/transport-policy.ts';
import type {
  ContractLike,
  CreateServiceClientOptions,
  ServiceClient,
  ServiceClientContext,
  ServiceClientTransport,
  ServiceUrlResolver,
} from '../ports/service-client.ts';
import type { SdkClientContributionContext } from '../ports/sdk-client-contribution.ts';

/** Package-private cache policy attached to an SDK-created service client. */
export interface ServiceClientContributionRuntime {
  readonly directOnly: boolean;
  readonly partition: (
    procedurePath: readonly string[],
    context: Readonly<Record<string, unknown>>,
  ) => SdkClientCachePartition;
}

const contributionRuntimeByClient = new WeakMap<object, ServiceClientContributionRuntime>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolveProcedureNode(contract: object, path: readonly string[]): unknown {
  let node: unknown = contract;
  for (const segment of path) {
    if (!isRecord(node) || !(segment in node)) {
      throw new TypeError(`Service client procedure does not exist: ${path.join('.')}`);
    }
    node = node[segment];
  }
  return node;
}

/** Read contribution cache policy for a client created by this package. */
export function getServiceClientContributionRuntime(
  client: object,
): ServiceClientContributionRuntime | undefined {
  return contributionRuntimeByClient.get(client);
}

function getTraceHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};

  try {
    const traceContext = getTraceContext();
    if (traceContext?.traceparent) {
      headers.traceparent = traceContext.traceparent;
      if (traceContext.tracestate) {
        headers.tracestate = traceContext.tracestate;
      }
    }
  } catch {
    // Telemetry may be unavailable for some runtimes/tests.
  }

  return headers;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const HTTP_FORBIDDEN_TRANSPORT_FIELDS = ['app', 'registry', 'mode'] as const;

type ResolvedTransportBinding =
  | { readonly kind: 'http' }
  | { readonly kind: 'factory'; readonly factory: SdkClientTransportFactory };

function resolveTransportBinding(
  transport: ServiceClientTransport | undefined,
  resolveServiceUrl: ServiceUrlResolver | undefined,
): ResolvedTransportBinding {
  if (transport === undefined) {
    return { kind: 'http' };
  }
  if (!isPlainObject(transport)) {
    throw new TypeError(
      "Invalid service client transport: expected an object with kind 'http' or 'in-process'.",
    );
  }

  const kind = transport.kind;
  if (kind === 'http') {
    for (const field of HTTP_FORBIDDEN_TRANSPORT_FIELDS) {
      if (Object.hasOwn(transport, field)) {
        throw new TypeError(
          `HTTP service client transport does not accept '${field}'. Use createInProcessTransport() from '@netscript/sdk/in-process' for in-process bindings.`,
        );
      }
    }
    if (getSdkClientTransportFactory(transport) !== undefined) {
      throw new TypeError(
        'HTTP service client transport must not carry a custom transport factory.',
      );
    }
    return { kind: 'http' };
  }

  if (kind === 'in-process') {
    if (resolveServiceUrl !== undefined) {
      throw new TypeError(
        "resolveServiceUrl applies only to HTTP transport and cannot be combined with transport kind 'in-process'.",
      );
    }
    const factory = getSdkClientTransportFactory(transport);
    if (factory === undefined) {
      throw new TypeError(
        "Invalid 'in-process' transport: construct it with createInProcessTransport() or createInProcessServiceClient() from '@netscript/sdk/in-process'.",
      );
    }
    return { kind: 'factory', factory };
  }

  const factory = getSdkClientTransportFactory(transport);
  if (typeof kind === 'string' && factory !== undefined) {
    if (resolveServiceUrl !== undefined) {
      throw new TypeError(
        `resolveServiceUrl applies only to HTTP transport and cannot be combined with transport kind '${kind}'.`,
      );
    }
    return { kind: 'factory', factory };
  }

  throw new TypeError(
    "Invalid service client transport kind: expected 'http' or 'in-process'.",
  );
}

/**
 * Create a type-safe service client using Aspire service discovery and oRPC.
 *
 * @param options - Service client configuration.
 * @returns Typed service client.
 */
export function createServiceClient<
  TContract extends ContractLike,
  const TContributions extends readonly object[] = readonly [],
>({
  contract,
  serviceName,
  routerName,
  protocol = 'http',
  apiPath = '/api/rpc',
  apiVersion = 'v1',
  propagateTraceContext = true,
  resolveServiceUrl,
  transport,
  contributions,
  transportPolicy: transportPolicyOverride,
}: CreateServiceClientOptions<TContract, TContributions>): ServiceClient<
  TContract,
  ServiceClientContext & SdkClientContributionContext<TContributions>
> {
  const resolvedTransport = resolveTransportBinding(transport, resolveServiceUrl);
  const transportPolicy = resolveTransportPolicy(contract, {
    transportPolicy: transportPolicyOverride,
  });
  const contributionTuple = validateSdkClientContributions(contributions ?? []);
  const procedureMetadata = createStableV1ProcedureMetadataPort();
  const pathSegment = routerName ?? serviceName;
  const rpcPath = buildServiceRpcPath({
    routerName: pathSegment,
    apiPath,
    apiVersion,
  });
  const link = resolvedTransport.kind === 'http'
    ? createHttpClientLink({
      transportPolicy,
      serviceName,
      protocol,
      rpcPath,
      propagateTraceContext,
      getTraceHeaders,
      resolveServiceUrl,
      contributions,
    })
    : resolvedTransport.factory({
      transportPolicy,
      serviceName,
      rpcPath,
      propagateTraceContext,
      getTraceHeaders,
      contributions,
    });

  const statusLink: typeof link = {
    async call(path, input, options) {
      try {
        return await link.call(path, input, options);
      } catch (error) {
        // HTTP middleware can reject a request before it reaches the RPC codec.
        if (error instanceof ResponseError) {
          throw Object.assign(error, { status: error.response.status });
        }
        // The v2 wire error omits status. Keep it on the SDK error only.
        if (!(error instanceof ORPCError)) throw error;
        const status = getErrorHttpStatus(error);
        if (status === undefined) throw error;
        throw Object.assign(cloneORPCError(error), { status });
      }
    },
  };
  const client = createORPCClient(statusLink) as ServiceClient<
    TContract,
    ServiceClientContext & SdkClientContributionContext<TContributions>
  >;
  contributionRuntimeByClient.set(
    client,
    Object.freeze({
      directOnly: hasDirectOnlySdkClientContribution(contributionTuple),
      partition: (
        procedurePath: readonly string[],
        context: Readonly<Record<string, unknown>>,
      ) =>
        resolveSdkClientCachePartition(
          contributionTuple,
          context,
          procedureMetadata.describe(
            resolveProcedureNode(contract, procedurePath),
            procedurePath,
          ),
        ),
    }),
  );
  return client;
}
