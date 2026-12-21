/**
 * TanStack Query hydration utilities for streaming SSR.
 *
 * These helpers enable prefetching into a QueryClient on the server, then
 * dehydrating the state for client-side hydration in islands.
 *
 * NOTE: For most use cases, the `initialData` + promise props pattern is
 * simpler and recommended (see RFC 17 §5.2). These utilities are for advanced
 * scenarios where a full QueryClient dehydration/hydration cycle is needed.
 *
 * @module
 */

import { type RPCJsonSerialization, RPCJsonSerializer } from '@orpc/client';
import { createHydrationOptions } from '@orpc/tanstack-query';
import { getQueryClientHydrationConfig } from '@netscript/sdk/query-client/hydration';
import { ssrClientRegistry } from '../query-ssr/_internal.ts';
import type { HydrateFromDehydratedOptions } from '../query-ssr/hydration-codec.ts';
import { dehydrate, hydrate } from '@tanstack/query-core';
import type {
  DehydratedState as TanStackDehydratedState,
  MutationState,
  QueryState,
} from '@tanstack/query-core';
import type { DehydratedState, IslandQueryClient } from './query-types.ts';

type TanStackDehydratedMutation = TanStackDehydratedState['mutations'][number];
type TanStackDehydratedQuery = TanStackDehydratedState['queries'][number];

const codec = 'orpc-rpc-json-v2';
const builtins = ['undefined', 'bigint', 'date', 'nan', 'infinity', 'url', 'set', 'map'];

function hydrationOptions(settings: HydrateFromDehydratedOptions['serializer']) {
  const tags = new Set(builtins);
  for (const [tag, handler] of Object.entries(settings?.handlers ?? {})) {
    if (!tag.trim()) throw new TypeError('Expected a nonempty serializer name');
    if (handler === undefined) tags.delete(tag);
    else {
      if (
        typeof handler?.condition !== 'function' || typeof handler.serialize !== 'function' ||
        typeof handler.deserialize !== 'function'
      ) throw new TypeError('Invalid serializer ' + tag);
      tags.add(tag);
    }
  }
  return { tags, ...createHydrationOptions({ serializer: new RPCJsonSerializer(settings) }) };
}

/** Serialize successful queries for an island. Request clients never expose mutations. */
export function dehydrateQueryClient(
  queryClient:
    | IslandQueryClient
    | (
      & Pick<
        IslandQueryClient,
        'fetchQuery' | 'getQueryData' | 'setQueryData' | 'cancelQueries' | 'clear'
      >
      & AsyncDisposable
      & {
        readonly signal: AbortSignal;
        dispose(): Promise<void>;
      }
    ),
  options: NonNullable<Parameters<typeof hydrateFromDehydrated>[2]> & {
    /** Include public query metadata. */
    readonly includeMeta?: boolean;
    /** Include paused mutations outside request-scoped clients. */
    readonly includeMutations?: boolean;
  } = {},
): DehydratedState {
  const request = ssrClientRegistry.get(queryClient);
  if (!request && !('getQueryCache' in queryClient)) {
    throw new TypeError('Expected a query client created by TanStack or createSsrQueryClient');
  }
  if (request?.isDisposed()) throw new DOMException('Disposed SSR query client', 'AbortError');
  if (request && options.includeMutations) {
    throw new TypeError('SSR clients cannot dehydrate mutations');
  }
  const client = request?.queryClient ?? queryClient as IslandQueryClient;
  const config = options.serializer ?? request?.serializer ??
    getQueryClientHydrationConfig(client)?.serializer;
  const { mutations, queries } = dehydrate(client, {
    ...hydrationOptions(config).dehydrate,
    shouldDehydrateQuery: (query) =>
      query.state.status === 'success' && query.state.data !== undefined,
    ...(request || options.includeMutations === false
      ? { shouldDehydrateMutation: () => false }
      : {}),
  });
  return {
    codec,
    mutations,
    queries: queries.map((query) => {
      const clean = {
        ...query,
        state: {
          ...query.state,
          error: null,
          fetchFailureReason: null,
          fetchFailureCount: 0,
          errorUpdateCount: 0,
          errorUpdatedAt: 0,
        },
      };
      if (!options.includeMeta) delete clean.meta;
      return clean;
    }),
  };
}

/** Validate and decode the complete snapshot before touching either cache. */
export function prepareDehydratedState(
  client: IslandQueryClient,
  state: unknown,
  serializer?: HydrateFromDehydratedOptions['serializer'],
): TanStackDehydratedState {
  if (!isPlainRecord(state) || state.codec !== codec) {
    throw new TypeError('Expected an orpc-rpc-json-v2 dehydrated state');
  }
  const normalized = toMutableDehydratedState(state);
  const { tags, hydrate: { deserializeData } } = hydrationOptions(
    serializer ?? getQueryClientHydrationConfig(client)?.serializer,
  );
  for (const [index, query] of normalized.queries.entries()) {
    const data = query.state.data;
    if (data === undefined && query.state.status !== 'success') continue;
    if (
      !isPlainRecord(data) || !Object.hasOwn(data, 'json') ||
      data.meta !== undefined && !Array.isArray(data.meta) ||
      Object.keys(data).some((key) => key !== 'json' && key !== 'meta')
    ) {
      throw new TypeError('Invalid oRPC payload at query index ' + index);
    }
    for (const item of data.meta ?? []) {
      if (
        !Array.isArray(item) || !tags.has(item[0]) ||
        item.slice(1).some((part) =>
          typeof part !== 'string' && !(Number.isSafeInteger(part) && part >= 0)
        )
      ) {
        throw new TypeError(
          'Missing or disabled serializer or invalid path at query index ' + index,
        );
      }
    }
    try {
      query.state.data = deserializeData(data as RPCJsonSerialization);
    } catch (cause) {
      throw new TypeError('Invalid serialized data at query index ' + index, { cause });
    }
  }
  return normalized;
}

/** Apply already decoded values without running the client's default serializer twice. */
export function applyPreparedState(
  client: IslandQueryClient,
  prepared: TanStackDehydratedState,
): void {
  hydrate(client, prepared, { defaultOptions: { deserializeData: (data: unknown) => data } });
}

/** Restore a snapshot produced by dehydrateQueryClient, with the same named handlers. */
export function hydrateFromDehydrated(
  queryClient: IslandQueryClient,
  dehydratedState: DehydratedState,
  options?: {
    /** Custom JSON serializer handlers structurally identical to `QueryDataSerializerOptions`. */
    readonly serializer?: {
      /** Named handlers extending, overriding, or disabling built-in oRPC handlers. */
      readonly handlers?: Readonly<
        Record<
          string,
          | {
            /** Runtime predicate identifying values handled by this serializer. */
            condition(value: unknown): boolean;
            /** Encode a matched value into JSON-compatible data. */
            serialize(value: never): unknown;
            /** Validate wire data and reconstruct the original value. */
            deserialize(serialized: unknown): unknown;
            /** Skip recursive traversal of serialized output when `true`. */
            readonly isTerminal?: boolean;
          }
          | undefined
        >
      >;
      /** Omit object properties whose value is `undefined`. Default: `true`. */
      readonly omitUndefinedProperties?: boolean;
    };
  },
): void {
  applyPreparedState(
    queryClient,
    prepareDehydratedState(queryClient, dehydratedState, options?.serializer),
  );
}

function toMutableDehydratedState(
  state: Readonly<Record<string, unknown>>,
): TanStackDehydratedState {
  if (!Array.isArray(state.mutations) || !Array.isArray(state.queries)) {
    throw new TypeError('Invalid dehydrated state: mutations and queries must be arrays');
  }
  return {
    mutations: Array.from(state.mutations, (mutation, index) => {
      const normalized = normalizeDehydratedMutation(mutation);
      if (!normalized) {
        throw new TypeError(`Invalid dehydrated mutation at index ${index}`);
      }
      return normalized;
    }),
    queries: Array.from(state.queries, (query, index) => {
      const normalized = normalizeDehydratedQuery(query);
      if (!normalized) {
        throw new TypeError(`Invalid dehydrated query at index ${index}`);
      }
      return normalized;
    }),
  };
}

function normalizeDehydratedMutation(value: unknown): TanStackDehydratedMutation | undefined {
  if (!isRecord(value)) return undefined;
  const state = normalizeMutationState(value.state);
  if (!state) return undefined;

  const mutationKey = value.mutationKey;
  if (mutationKey !== undefined && !isUnknownArray(mutationKey)) return undefined;
  const meta = value.meta;
  if (meta !== undefined && !isRecord(meta)) return undefined;
  const scope = value.scope;
  let normalizedScope: { readonly id: string } | undefined;
  if (scope !== undefined) {
    if (!isRecord(scope) || typeof scope.id !== 'string') return undefined;
    normalizedScope = { id: scope.id };
  }

  return {
    mutationKey,
    state,
    meta,
    scope: normalizedScope,
  };
}

function normalizeDehydratedQuery(value: unknown): TanStackDehydratedQuery | undefined {
  if (
    !isRecord(value) || typeof value.queryHash !== 'string' ||
    !isUnknownArray(value.queryKey)
  ) {
    return undefined;
  }
  const state = normalizeQueryState(value.state);
  if (!state) return undefined;
  const promise = value.promise;
  if (promise !== undefined && !(promise instanceof Promise)) return undefined;
  const meta = value.meta;
  if (meta !== undefined && !isRecord(meta)) return undefined;
  const queryType = value.queryType;
  if (queryType !== undefined && queryType !== 'infinite') return undefined;
  // `dehydrate()` has stamped every query with `dehydratedAt` since @tanstack/query-core 5.76.2, and
  // 5.103.0 made the field required and dropped the fallback for entries without it (upstream
  // TanStack/query#11436). A missing stamp would reach `hydrate()` as `undefined` and corrupt
  // `dataUpdatedAt`, so reject the entry like any other malformed field.
  const dehydratedAt = value.dehydratedAt;
  if (typeof dehydratedAt !== 'number') return undefined;

  return {
    queryHash: value.queryHash,
    queryKey: value.queryKey,
    state,
    promise,
    meta,
    queryType,
    dehydratedAt,
  };
}

function normalizeMutationState(value: unknown): MutationState | undefined {
  if (!isRecord(value)) return undefined;
  const error = value.error === null ? null : reviveSerializedError(value.error);
  const failureReason = value.failureReason === null
    ? null
    : reviveSerializedError(value.failureReason);
  if (
    typeof value.failureCount !== 'number' ||
    typeof value.isPaused !== 'boolean' ||
    !isOneOf(value.status, ['idle', 'pending', 'success', 'error']) ||
    typeof value.submittedAt !== 'number'
  ) {
    return undefined;
  }

  return {
    context: value.context,
    data: value.data,
    error,
    failureCount: value.failureCount,
    failureReason,
    isPaused: value.isPaused,
    status: value.status,
    variables: value.variables,
    submittedAt: value.submittedAt,
  };
}

function normalizeQueryState(value: unknown): QueryState | undefined {
  if (!isRecord(value)) return undefined;
  const error = value.error === null ? null : reviveSerializedError(value.error);
  const fetchFailureReason = value.fetchFailureReason === null
    ? null
    : reviveSerializedError(value.fetchFailureReason);
  if (
    typeof value.dataUpdateCount !== 'number' ||
    typeof value.dataUpdatedAt !== 'number' ||
    typeof value.errorUpdateCount !== 'number' ||
    typeof value.errorUpdatedAt !== 'number' ||
    typeof value.fetchFailureCount !== 'number' ||
    !isFetchMetaOrNull(value.fetchMeta) ||
    typeof value.isInvalidated !== 'boolean' ||
    !isOneOf(value.status, ['pending', 'error', 'success']) ||
    !isOneOf(value.fetchStatus, ['fetching', 'paused', 'idle'])
  ) {
    return undefined;
  }

  return {
    data: value.data,
    dataUpdateCount: value.dataUpdateCount,
    dataUpdatedAt: value.dataUpdatedAt,
    error,
    errorUpdateCount: value.errorUpdateCount,
    errorUpdatedAt: value.errorUpdatedAt,
    fetchFailureCount: value.fetchFailureCount,
    fetchFailureReason,
    fetchMeta: value.fetchMeta,
    isInvalidated: value.isInvalidated,
    status: value.status,
    fetchStatus: value.fetchStatus,
  };
}

function isFetchMetaOrNull(value: unknown): value is QueryState['fetchMeta'] {
  if (value === null) return true;
  if (!isRecord(value)) return false;
  if (value.fetchMore === undefined) return true;
  return isRecord(value.fetchMore) &&
    isOneOf(value.fetchMore.direction, ['forward', 'backward']);
}

function reviveSerializedError(value: unknown): Error {
  try {
    if (value instanceof Error) return value;
  } catch {
    // A hostile or revoked proxy is still a valid rejection value.
  }

  let record: Readonly<Record<string, unknown>> | undefined;
  try {
    record = isPlainRecord(value) ? value : undefined;
  } catch {
    // Prototype inspection can throw for a revoked proxy; use the fallback message.
  }

  const error = new Error(serializedErrorMessage(value, record), { cause: value });
  if (record) {
    const name = readStringField(record, 'name');
    if (name !== undefined) error.name = name;
    const stack = readStringField(record, 'stack');
    if (stack !== undefined) error.stack = stack;
  }
  return error;
}

function serializedErrorMessage(
  value: unknown,
  record: Readonly<Record<string, unknown>> | undefined,
): string {
  if (record) {
    return readStringField(record, 'message') ?? 'Serialized hydration error';
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return `${value}`;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return 'Serialized hydration error';
}

function readStringField(
  record: Readonly<Record<string, unknown>>,
  field: string,
): string | undefined {
  try {
    const value = record[field];
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

function isOneOf<const TValue extends string>(
  value: unknown,
  allowed: readonly TValue[],
): value is TValue {
  return typeof value === 'string' && allowed.some((candidate) => candidate === value);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}
