/**
 * Public in-process transport token factory and convenience service-client constructor.
 *
 * @module
 */

import { createServiceClient } from '../client/service-client.ts';
import { attachSdkClientTransportFactory } from '../internal/client-transport-symbol.ts';
import type { SdkClientContributionContext } from '../ports/sdk-client-contribution.ts';
import type {
  ContractLike,
  CreateServiceClientOptions,
  ServiceClient,
  ServiceClientContext,
  ServiceClientTransport,
} from '../ports/service-client.ts';
import { createInProcessClientLink } from './client-link.ts';
import { resolveRootAsyncSnapshot } from './root-snapshot.ts';
import {
  assertValidInProcessServiceApp,
  getDefaultInProcessServiceRegistry,
  type InProcessServiceApp,
  type InProcessServiceRegistry,
} from './registry.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertValidRegistry(registry: unknown): asserts registry is InProcessServiceRegistry {
  if (
    registry === null ||
    typeof registry !== 'object' ||
    typeof Reflect.get(registry, 'resolve') !== 'function'
  ) {
    throw new TypeError(
      'Invalid in-process service registry: expected an object exposing a resolve(serviceName) method.',
    );
  }
}

/**
 * Create a frozen `ServiceClientTransport` handle for `createServiceClient()` or `defineServices()`.
 *
 * Stamps a package-private symbol binding to the in-process Web Fetch RPC link so browser-safe SDK
 * entrypoints never import server runtime async-context modules (`node:async_hooks`, `node:crypto`).
 * Captures (or reuses) the composition-root `AsyncLocalStorage.snapshot()`, failing closed with
 * `InProcessServiceError('IN_PROCESS_ROOT_CONTEXT_ACTIVE')` if called inside an active request
 * scope before composition-root capture.
 *
 * @param options - Direct `{ app }` binding, scoped `{ registry }` binding, or omitted for the default registry.
 * @returns Frozen `ServiceClientTransport` handle ready for `createServiceClient()` or `defineServices()`.
 * @throws {TypeError} When both `app` and `registry` are provided, or `registry`/`rootSnapshot` is malformed.
 * @throws {InProcessServiceError} With `IN_PROCESS_SERVICE_INVALID` for invalid `app`, or `IN_PROCESS_ROOT_CONTEXT_ACTIVE` when uninitialized capture runs inside active async context.
 * @example
 * ```ts
 * import { createServiceClient } from '@netscript/sdk/client';
 * import { createInProcessTransport } from '@netscript/sdk/in-process';
 *
 * const transport = createInProcessTransport({ app: { fetch: () => new Response('ok') } });
 * void createServiceClient;
 * void transport;
 * ```
 */
export function createInProcessTransport(
  options?:
    | {
      readonly app: InProcessServiceApp;
      readonly registry?: never;
      readonly rootSnapshot?: <T>(fn: () => T) => T;
    }
    | {
      readonly app?: never;
      readonly registry?: InProcessServiceRegistry;
      readonly rootSnapshot?: <T>(fn: () => T) => T;
    },
): ServiceClientTransport {
  if (options !== undefined && !isPlainObject(options)) {
    throw new TypeError('createInProcessTransport() options must be a plain object when provided.');
  }

  const record: Record<string, unknown> = options === undefined ? {} : options;
  const hasApp = Object.hasOwn(record, 'app') && record.app !== undefined;
  const hasRegistry = Object.hasOwn(record, 'registry') && record.registry !== undefined;

  if (hasApp && hasRegistry) {
    throw new TypeError(
      'createInProcessTransport() accepts either app or registry, not both.',
    );
  }

  if (hasApp) {
    assertValidInProcessServiceApp(record.app);
  }
  if (hasRegistry) {
    assertValidRegistry(record.registry);
  }

  const explicitSnapshot = record.rootSnapshot;
  if (explicitSnapshot !== undefined && typeof explicitSnapshot !== 'function') {
    throw new TypeError('In-process transport rootSnapshot must be a function.');
  }

  // Validate or capture the composition-root snapshot eagerly so invalid in-request capture fails closed.
  const snapshot = resolveRootAsyncSnapshot(
    explicitSnapshot as (<T>(fn: () => T) => T) | undefined,
  );

  if (hasApp) {
    const boundApp = record.app as InProcessServiceApp;
    return attachSdkClientTransportFactory(
      { kind: 'in-process', mode: 'direct' },
      (input) =>
        createInProcessClientLink({
          ...input,
          app: boundApp,
          rootSnapshot: snapshot,
        }),
    );
  }

  const boundRegistry = hasRegistry
    ? record.registry as InProcessServiceRegistry
    : getDefaultInProcessServiceRegistry();

  return attachSdkClientTransportFactory(
    { kind: 'in-process', mode: 'registry' },
    (input) =>
      createInProcessClientLink({
        ...input,
        registry: boundRegistry,
        rootSnapshot: snapshot,
      }),
  );
}

/**
 * Options for creating a typed service client directly bound to an in-process service app
 * or registry via `createInProcessServiceClient()`.
 */
export type CreateInProcessServiceClientOptions<
  TContract extends ContractLike,
  TContributions extends readonly object[] = readonly [],
> =
  & Omit<
    CreateServiceClientOptions<TContract, TContributions>,
    'transport' | 'resolveServiceUrl' | 'protocol'
  >
  & (
    | {
      readonly app: InProcessServiceApp;
      readonly registry?: never;
      readonly rootSnapshot?: <T>(fn: () => T) => T;
    }
    | {
      readonly app?: never;
      readonly registry?: InProcessServiceRegistry;
      readonly rootSnapshot?: <T>(fn: () => T) => T;
    }
  );

/**
 * Create a type-safe service client targeting a mounted in-process `ServiceApp` or registry.
 *
 * Delegates directly to `createServiceClient()` so transport policy, RFC 0001 contribution
 * validation, canonical RPC path resolution, and query-cache partition registration execute
 * through one single path.
 *
 * @param options - Service client and in-process binding configuration.
 * @returns Typed service client with identical inference to `createServiceClient()`.
 * @example
 * ```ts
 * import { createInProcessServiceClient } from '@netscript/sdk/in-process';
 *
 * void createInProcessServiceClient;
 * ```
 */
export function createInProcessServiceClient<
  TContract extends ContractLike,
  const TContributions extends readonly object[] = readonly [],
>(
  options: CreateInProcessServiceClientOptions<TContract, TContributions>,
): ServiceClient<
  TContract,
  ServiceClientContext & SdkClientContributionContext<TContributions>
> {
  if (!isPlainObject(options)) {
    throw new TypeError('createInProcessServiceClient() requires an options object.');
  }

  const record: Record<string, unknown> = options;
  const binding: Record<string, unknown> = {};
  if (Object.hasOwn(record, 'app') && record.app !== undefined) {
    binding.app = record.app;
  }
  if (Object.hasOwn(record, 'registry') && record.registry !== undefined) {
    binding.registry = record.registry;
  }
  if (Object.hasOwn(record, 'rootSnapshot') && record.rootSnapshot !== undefined) {
    binding.rootSnapshot = record.rootSnapshot;
  }

  const transport = createInProcessTransport(
    binding as Parameters<typeof createInProcessTransport>[0],
  );

  const {
    app: _app,
    registry: _registry,
    rootSnapshot: _rootSnapshot,
    ...rest
  } = options;

  return createServiceClient<TContract, TContributions>({
    ...rest,
    transport,
  });
}
