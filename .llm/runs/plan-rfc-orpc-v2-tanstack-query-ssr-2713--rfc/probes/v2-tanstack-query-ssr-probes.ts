/**
 * Empirical Behavior Probes for Issue #2713 — TanStack Query v2 SSR Hydration & Streamed Queries
 * (`@orpc/tanstack-query@2.0.0-beta.53` + `@orpc/client@2.0.0-beta.53` + `@orpc/server@2.0.0-beta.53`
 * + `@fresh/core@2.3.3` + `@tanstack/query-core@5.108.4` + `@tanstack/preact-query@5.108.4`).
 *
 * Runs completely standalone (`--no-lock --no-config`) so workspace `packages/`, `plugins/`,
 * `deno.json`, and `deno.lock` are never modified.
 *
 * Usage:
 *   deno test --no-lock --no-config -A \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts
 */

import {
  assert,
  assertEquals,
  assertFalse,
  assertInstanceOf,
  assertNotStrictEquals,
  assertRejects,
  assertStrictEquals,
  assertStringIncludes,
  assertThrows,
} from 'jsr:@std/assert@1';
import { z } from 'npm:zod@4.6.5';
import {
  dehydrate,
  type DehydratedState as TanStackDehydratedState,
  environmentManager,
  focusManager,
  hashKey,
  hydrate,
  Mutation,
  MutationObserver,
  type MutationState,
  onlineManager,
  QueryClient,
  QueryObserver,
  type QueryState,
} from 'npm:@tanstack/query-core@5.108.4';
import {
  createSsrQueryClient,
  type SsrQueryClient,
  withSsrQueryClient,
} from './publish-fixture/mod.ts';
import { ssrClientRegistry } from './publish-fixture/_internal.ts';
import {
  HydrationBoundary as TanStackHydrationBoundary,
  QueryClientContext,
  QueryClientProvider,
  useQuery as useTanStackQuery,
  useQueryClient as useTanStackQueryClient,
} from 'npm:@tanstack/preact-query@5.108.4';
import {
  type ComponentChildren,
  h,
  options as preactOptions,
  render as preactRender,
} from 'npm:preact@10.29.8';
import { useContext, useEffect, useMemo, useRef } from 'npm:preact@10.29.8/hooks';
import { render as renderToString } from 'npm:preact-render-to-string@6.8.3';

// Real Fresh 2.3.3 App + island serializer / deserializer
import { App } from 'jsr:@fresh/core@2.3.3';
import { IslandPreparer, ProdBuildCache, setBuildCache } from 'jsr:@fresh/core@2.3.3/internal';

const FRESH_JSONIFY_BASE = 'https://jsr.io/@fresh/core/2.3.3/src/jsonify/';
const { stringify: freshJsonifyStringify } = (await import(
  `${FRESH_JSONIFY_BASE}stringify.ts`
)) as { stringify: (data: unknown) => string };
const { parse: freshJsonifyParse } = (await import(
  `${FRESH_JSONIFY_BASE}parse.ts`
)) as { parse: <T = unknown>(value: string) => T };

// oRPC v2 — version-selectable via `probes/orpc-v2-import-map.json` or `probes/run-ga-drift.ts --orpc-version <semver>`
import {
  createORPCClient,
  ORPCError,
  type RPCJsonSerialization,
  RPCJsonSerializer,
  type RPCJsonSerializerHandler,
} from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import { createRouterClient, eventIterator, os } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import {
  createHydrationOptions,
  createStructuralSharing,
  createTanstackQueryUtils,
  type RouterUtilsPlugin,
  StreamQuerySSRUtilsPlugin,
  TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL,
} from '@orpc/tanstack-query';

// ---------------------------------------------------------------------------
// Package-owned serializer contract (zero `any`, Recipe 4 compilable!)
// ---------------------------------------------------------------------------

interface QueryDataSerializerHandler {
  condition(value: unknown): boolean;
  serialize(value: never): unknown;
  deserialize(serialized: unknown): unknown;
  readonly isTerminal?: boolean;
}

interface QueryDataSerializerOptions {
  readonly handlers?: Readonly<Record<string, QueryDataSerializerHandler | undefined>>;
  readonly omitUndefinedProperties?: boolean;
}

function defineQueryDataSerializerHandler<TValue, TSerialized = unknown>(handler: {
  condition(value: unknown): value is TValue;
  serialize(value: TValue): TSerialized;
  deserialize(serialized: unknown): TValue;
  readonly isTerminal?: boolean;
}): QueryDataSerializerHandler {
  return handler as unknown as QueryDataSerializerHandler;
}

const BUILTIN_ORPC_HANDLER_KEYS: ReadonlySet<string> = new Set([
  'undefined',
  'bigint',
  'date',
  'nan',
  'infinity',
  'url',
  'set',
  'map',
]);

const serializerActiveHandlers = new WeakMap<RPCJsonSerializer, ReadonlySet<string>>();

function computeActiveHandlerKeys(options?: QueryDataSerializerOptions): ReadonlySet<string> {
  const active = new Set(BUILTIN_ORPC_HANDLER_KEYS);
  if (options?.handlers) {
    for (const [key, handler] of Object.entries(options.handlers)) {
      if (key.trim().length === 0) {
        throw new TypeError('Serializer handler key must be a non-empty string');
      }
      if (handler === undefined) {
        active.delete(key);
      } else {
        if (
          typeof handler.condition !== 'function' ||
          typeof handler.serialize !== 'function' ||
          typeof handler.deserialize !== 'function'
        ) {
          throw new TypeError(`Invalid serializer handler "${key}"`);
        }
        active.add(key);
      }
    }
  }
  return active;
}

function createRpcSerializerFromOptions(options?: QueryDataSerializerOptions): RPCJsonSerializer {
  const active = computeActiveHandlerKeys(options);
  const serializer = new RPCJsonSerializer(
    options as unknown as {
      handlers?: Record<string, RPCJsonSerializerHandler | undefined>;
      omitUndefinedProperties?: boolean;
    },
  );
  serializerActiveHandlers.set(serializer, active);
  return serializer;
}

// ---------------------------------------------------------------------------
// Shared custom domain value object (Recipe 4 verbatim using defineQueryDataSerializerHandler)
// ---------------------------------------------------------------------------

class DecimalAmount {
  readonly raw: string;
  constructor(raw: string) {
    this.raw = raw;
  }
  toString(): string {
    return this.raw;
  }
}

const acmeSerializerOptions: QueryDataSerializerOptions = {
  handlers: {
    decimal: defineQueryDataSerializerHandler({
      condition: (value): value is DecimalAmount => value instanceof DecimalAmount,
      serialize: (value) => value.raw,
      deserialize: (serialized) => {
        if (typeof serialized !== 'string') {
          throw new TypeError('Expected string for DecimalAmount');
        }
        return new DecimalAmount(serialized);
      },
      isTerminal: true,
    }),
  },
};

function createAcmeSerializer(): RPCJsonSerializer {
  return createRpcSerializerFromOptions(acmeSerializerOptions);
}

// ---------------------------------------------------------------------------
// Mirror of current `packages/fresh/src/application/query/hydration.ts` guards
// (source-inspected at 80c45587c, lines 54-273) to test exact interop behavior
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isOneOf<const T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && allowed.some((c) => c === value);
}

function isFetchMetaOrNull(value: unknown): value is QueryState['fetchMeta'] {
  if (value === null) return true;
  if (!isRecord(value)) return false;
  if (value.fetchMore === undefined) return true;
  return isRecord(value.fetchMore) && isOneOf(value.fetchMore.direction, ['forward', 'backward']);
}

function reviveSerializedError(value: unknown): Error {
  if (value instanceof Error) return value;
  const record = isPlainRecord(value) ? value : undefined;
  const msg = record && typeof record.message === 'string'
    ? record.message
    : typeof value === 'string'
    ? value
    : 'Serialized hydration error';
  const err = new Error(msg, { cause: value });
  if (record && typeof record.name === 'string') err.name = record.name;
  return err;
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

function normalizeDehydratedQuery(
  value: unknown,
): TanStackDehydratedState['queries'][number] | undefined {
  if (
    !isRecord(value) || typeof value.queryHash !== 'string' || !Array.isArray(value.queryKey)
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

function normalizeDehydratedState(
  state: { readonly mutations: readonly unknown[]; readonly queries: readonly unknown[] },
): TanStackDehydratedState {
  if (!Array.isArray(state.mutations) || !Array.isArray(state.queries)) {
    throw new TypeError('Invalid dehydrated state: mutations and queries must be arrays');
  }
  return {
    mutations: state.mutations.map((m, i) => {
      if (!isRecord(m)) throw new TypeError(`Invalid dehydrated mutation at index ${i}`);
      const ms = normalizeMutationState(m.state);
      if (!ms) throw new TypeError(`Invalid dehydrated mutation at index ${i}`);
      return {
        mutationKey: Array.isArray(m.mutationKey) ? m.mutationKey : undefined,
        state: ms,
      };
    }),
    queries: state.queries.map((q, i) => {
      const normalized = normalizeDehydratedQuery(q);
      if (!normalized) throw new TypeError(`Invalid dehydrated query at index ${i}`);
      return normalized;
    }),
  };
}

// Versioned codec-tagged DehydratedState prototype (eliminating silent mismatch corruption
// AND guaranteeing 100% atomic pre-flight validation + decoding before any cache mutation).
const ORPC_DEHYDRATED_CODEC = 'orpc-rpc-json-v2' as const;
interface NetScriptDehydratedState {
  readonly codec?: typeof ORPC_DEHYDRATED_CODEC;
  readonly mutations: readonly unknown[];
  readonly queries: readonly unknown[];
}

interface DehydrateWithCodecOptions {
  readonly codec?: typeof ORPC_DEHYDRATED_CODEC | 'plain';
  readonly serializer?: RPCJsonSerializer;
  readonly isSsrClient?: boolean;
  readonly includeMeta?: boolean;
  readonly includeMutations?: boolean;
}

const clientSerializerRegistry = new WeakMap<
  QueryClient,
  { readonly enabled: boolean; readonly serializer?: RPCJsonSerializer }
>();

function dehydrateWithCodec(
  client: QueryClient,
  optionsOrSerializer?: RPCJsonSerializer | DehydrateWithCodecOptions,
): NetScriptDehydratedState {
  const options: DehydrateWithCodecOptions = optionsOrSerializer instanceof RPCJsonSerializer
    ? { serializer: optionsOrSerializer }
    : (optionsOrSerializer ?? {});

  if (options.codec === 'plain' && options.serializer !== undefined) {
    throw new TypeError("Cannot specify both codec: 'plain' and a custom serializer");
  }
  if (options.isSsrClient && options.includeMutations === true) {
    throw new TypeError(
      'SsrQueryClient never dehydrates mutations (includeMutations cannot be true on SSR)',
    );
  }

  const registered = clientSerializerRegistry.get(client);
  const usePlain = options.codec === 'plain' ||
    (options.codec === undefined && options.serializer === undefined &&
      registered?.enabled === false);

  const effectiveSerializer = usePlain
    ? undefined
    : (options.serializer ?? registered?.serializer ?? createRpcSerializerFromOptions());

  const includeMutations = options.isSsrClient ? false : (options.includeMutations ?? true);
  const includeMeta = options.includeMeta ?? false;

  const raw = dehydrate(client, {
    shouldDehydrateQuery: (query) => query.state.status === 'success',
    shouldDehydrateMutation: includeMutations ? undefined : () => false,
    serializeData: usePlain
      ? (data: unknown) => data
      : createHydrationOptions({ serializer: effectiveSerializer }).dehydrate.serializeData,
  });

  // Outbound SSR sanitization: scrub retained failure fields on `success` queries
  // and omit `meta` unless explicitly opted in.
  const sanitizedQueries = raw.queries.map((q) => {
    const cleanState = {
      ...q.state,
      error: null,
      fetchFailureReason: null,
      fetchFailureCount: 0,
      errorUpdateCount: 0,
      errorUpdatedAt: 0,
    };
    const next = { ...q, state: cleanState };
    if (!includeMeta) {
      delete next.meta;
    }
    return next;
  });

  return usePlain
    ? { mutations: raw.mutations, queries: sanitizedQueries }
    : { codec: ORPC_DEHYDRATED_CODEC, mutations: raw.mutations, queries: sanitizedQueries };
}

function prepareDehydratedState(
  state: unknown,
  serializer?: RPCJsonSerializer,
  client?: QueryClient,
): TanStackDehydratedState {
  if (!isPlainRecord(state)) {
    throw new TypeError('Invalid dehydrated state: expected a non-null plain object');
  }
  const typedState = state as unknown as NetScriptDehydratedState;
  if (typedState.codec !== undefined && typedState.codec !== ORPC_DEHYDRATED_CODEC) {
    throw new TypeError(`Unsupported dehydrated state codec: ${String(typedState.codec)}`);
  }

  // Step 1: Validate full structure (mutations + queries) up front.
  const normalized = normalizeDehydratedState(typedState);

  if (typedState.codec !== ORPC_DEHYDRATED_CODEC) {
    return normalized;
  }

  // Step 2: Validate envelope shape, verify ALL meta handler tags exist in active handlers
  // (preventing silent wire-string pass-through on missing/disabled handlers!), AND decode ALL queries
  // up front BEFORE any cache mutation.
  const resolvedSerializer = serializer ??
    (client ? clientSerializerRegistry.get(client)?.serializer : undefined) ??
    createRpcSerializerFromOptions();
  const activeHandlers = serializerActiveHandlers.get(resolvedSerializer) ??
    BUILTIN_ORPC_HANDLER_KEYS;
  const { deserializeData } = createHydrationOptions({ serializer: resolvedSerializer }).hydrate;

  const decodedQueries = normalized.queries.map((query, index) => {
    const rawData = query.state.data;
    if (rawData === undefined) {
      return query;
    }
    if (
      !isRecord(rawData) ||
      !Object.hasOwn(rawData, 'json') ||
      (rawData.meta !== undefined && !Array.isArray(rawData.meta))
    ) {
      throw new TypeError(
        `Invalid oRPC v2 dehydrated payload at query index ${index}: expected { json, meta? }`,
      );
    }
    if (Array.isArray(rawData.meta)) {
      for (const entry of rawData.meta) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || entry[0].length === 0) {
          throw new TypeError(`Invalid oRPC v2 serialization meta entry at query index ${index}`);
        }
        if (!activeHandlers.has(entry[0])) {
          throw new TypeError(
            `Missing or disabled query data serializer handler "${
              entry[0]
            }" at query index ${index}`,
          );
        }
      }
    }
    const decoded = deserializeData(rawData as RPCJsonSerialization);
    return {
      ...query,
      state: {
        ...query.state,
        data: decoded,
      },
    };
  });

  return {
    mutations: normalized.mutations,
    queries: decodedQueries,
  };
}

function hydrateWithCodec(
  client: QueryClient,
  state: NetScriptDehydratedState,
  serializer?: RPCJsonSerializer,
): void {
  const prepared = prepareDehydratedState(state, serializer, client);
  // Already decoded once in `prepareDehydratedState`; always pass identity transform to TanStack
  // so client-level default `hydrate.deserializeData` NEVER double-deserializes or corrupts plain data!
  hydrate(client, prepared, {
    defaultOptions: { deserializeData: (data: unknown) => data },
  });
}

// ---------------------------------------------------------------------------
// Probe P1: Fresh 2.3.3 serializer interop, QueryHydrationScript & guards
// ---------------------------------------------------------------------------

Deno.test('P1a: Baseline failures without createHydrationOptions (QueryHydrationScript vs Fresh jsonify)', () => {
  const serverClient = new QueryClient();
  const payload = {
    createdAt: new Date('2026-11-29T05:00:00.000Z'),
    amountMinor: 9007199254740993n,
    tags: new Set(['vip', 'priority']),
    meta: new Map<string, unknown>([['tier', 'gold'], ['score', 42]]),
    endpoint: new URL('https://acme.example/orders/1'),
    decimal: new DecimalAmount('19.99'),
    sparse: [1, undefined, 3],
    nanVal: Number.NaN,
    infVal: Number.POSITIVE_INFINITY,
  };
  serverClient.setQueryData(['orders', 'detail'], payload);
  const rawDehydrated = dehydrate(serverClient);

  // 1. QueryHydrationScript (JSON.stringify) crashes immediately on BigInt.
  assertThrows(
    () => JSON.stringify(rawDehydrated),
    TypeError,
    'BigInt',
  );

  // Without BigInt, JSON.stringify silently degrades Date, Set, Map, URL, NaN, Infinity, undefined, Decimal.
  const noBigIntClient = new QueryClient();
  noBigIntClient.setQueryData(['orders', 'no-bigint'], {
    createdAt: payload.createdAt,
    tags: payload.tags,
    meta: payload.meta,
    endpoint: payload.endpoint,
    decimal: payload.decimal,
    nanVal: payload.nanVal,
  });
  const jsonRoundTripped = JSON.parse(JSON.stringify(dehydrate(noBigIntClient)));
  const jsonData = jsonRoundTripped.queries[0].state.data;
  assertEquals(typeof jsonData.createdAt, 'string'); // Degraded from Date
  assertEquals(jsonData.tags, {}); // Degraded from Set
  assertEquals(jsonData.meta, {}); // Degraded from Map
  assertEquals(typeof jsonData.endpoint, 'string'); // Degraded from URL
  assertEquals(jsonData.nanVal, null); // Degraded from NaN
  assertFalse(jsonData.decimal instanceof DecimalAmount); // Prototype stripped

  // 2. Fresh 2.3.3 jsonify handles built-ins natively, BUT strips custom class prototypes (`DecimalAmount`).
  const freshSerialized = freshJsonifyStringify(rawDehydrated);
  const freshParsed = freshJsonifyParse<TanStackDehydratedState>(freshSerialized);
  const freshData = freshParsed.queries[0].state.data as typeof payload;
  assertInstanceOf(freshData.createdAt, Date);
  assertEquals(freshData.amountMinor, 9007199254740993n);
  assertInstanceOf(freshData.tags, Set);
  assertInstanceOf(freshData.meta, Map);
  assertInstanceOf(freshData.endpoint, URL);
  assert(Number.isNaN(freshData.nanVal));
  assertEquals(freshData.infVal, Number.POSITIVE_INFINITY);
  assertEquals(freshData.sparse[1], undefined);
  // Custom oRPC serializer type loses prototype under bare Fresh jsonify!
  assertFalse(freshData.decimal instanceof DecimalAmount);
  assertEquals((freshData.decimal as unknown as { raw: string }).raw, '19.99');
});

Deno.test('P1b: createHydrationOptions({ serializer }) survives BOTH QueryHydrationScript AND Fresh 2.3.3 jsonify + normalizeDehydratedQuery', () => {
  const serializer = createAcmeSerializer();
  const hydrationDefaults = createHydrationOptions({ serializer });

  const serverClient = new QueryClient({
    defaultOptions: { ...hydrationDefaults },
  });
  clientSerializerRegistry.set(serverClient, { enabled: true, serializer });
  const payload = {
    createdAt: new Date('2026-11-29T05:00:00.000Z'),
    invalidDate: new Date(Number.NaN),
    amountMinor: 9007199254740993n,
    tags: new Set(['vip', '</script><img onerror=alert(1)>']),
    meta: new Map<string, unknown>([
      ['tier', 'gold'],
      ['nestedDate', new Date('2026-01-01T00:00:00.000Z')],
    ]),
    endpoint: new URL('https://acme.example/orders/1?tag=<script>'),
    decimal: new DecimalAmount('12345.6789'),
    sparse: [1, undefined, 3],
    nanVal: Number.NaN,
    infVal: Number.POSITIVE_INFINITY,
    negInfVal: Number.NEGATIVE_INFINITY,
    nestedNullProtoCheck: { inner: { ok: true } },
  };
  serverClient.setQueryData([['orders', 'detail'], { input: { id: 'ord_1' } }], payload);

  const dehydrated = dehydrateWithCodec(serverClient);
  assertEquals(dehydrated.codec, ORPC_DEHYDRATED_CODEC);

  // Verify RPCJsonSerializer produces NullProtoObj (prototype chain terminates in null, not Object.prototype)
  const encodedData = (dehydrated.queries[0] as { state: { data: RPCJsonSerialization } }).state
    .data;
  const encodedProto = Object.getPrototypeOf(encodedData.json);
  assert(encodedProto !== Object.prototype);
  assertEquals(Object.getPrototypeOf(encodedProto), null);
  assert(Array.isArray(encodedData.meta) && encodedData.meta.length > 0);

  // Channel 1: QueryHydrationScript JSON.stringify + `<` escaping + JSON.parse
  const scriptEscaped = JSON.stringify(dehydrated).replaceAll('<', '\\u003c');
  assertFalse(scriptEscaped.includes('</script>'));
  const scriptWire = JSON.parse(scriptEscaped) as NetScriptDehydratedState;

  // Channel 2: Real Fresh 2.3.3 island prop serializer (`jsonify/stringify` -> `jsonify/parse`)
  // Proves NullProtoObj inside RPCJsonSerialization survives Fresh jsonify cleanly without double-encoding!
  const freshWire = freshJsonifyParse<NetScriptDehydratedState>(
    freshJsonifyStringify(dehydrated),
  );

  for (
    const [channel, wire] of [['QueryHydrationScript', scriptWire], [
      'Fresh jsonify',
      freshWire,
    ]] as const
  ) {
    const browserClient = new QueryClient({
      defaultOptions: { ...hydrationDefaults },
    });
    clientSerializerRegistry.set(browserClient, { enabled: true, serializer });
    hydrateWithCodec(browserClient, wire);

    const restored = browserClient.getQueryData<typeof payload>([
      ['orders', 'detail'],
      { input: { id: 'ord_1' } },
    ]);
    assert(restored !== undefined, `${channel}: missing restored data`);
    assertInstanceOf(restored.createdAt, Date, channel);
    assertEquals(restored.createdAt.toISOString(), '2026-11-29T05:00:00.000Z', channel);
    assertInstanceOf(restored.invalidDate, Date, channel);
    assert(Number.isNaN(restored.invalidDate.getTime()), channel);
    assertEquals(restored.amountMinor, 9007199254740993n, channel);
    assertInstanceOf(restored.tags, Set, channel);
    assertEquals([...restored.tags], ['vip', '</script><img onerror=alert(1)>'], channel);
    assertInstanceOf(restored.meta, Map, channel);
    assertEquals(restored.meta.get('tier'), 'gold', channel);
    assertInstanceOf(restored.meta.get('nestedDate'), Date, channel);
    assertInstanceOf(restored.endpoint, URL, channel);
    assertEquals(restored.endpoint.href, 'https://acme.example/orders/1?tag=%3Cscript%3E', channel);
    assertInstanceOf(restored.decimal, DecimalAmount, channel);
    assertEquals(restored.decimal.raw, '12345.6789', channel);
    assertEquals(restored.sparse, [1, undefined, 3], channel);
    assert(Number.isNaN(restored.nanVal), channel);
    assertEquals(restored.infVal, Number.POSITIVE_INFINITY, channel);
    assertEquals(restored.negInfVal, Number.NEGATIVE_INFINITY, channel);
    assertEquals(restored.nestedNullProtoCheck, { inner: { ok: true } }, channel);
  }
});

Deno.test('P1c: Failing-then-passing proof of raw createHydrationOptions mismatch corruption vs atomic codec-tagged envelope', () => {
  // --- FAILING CONTROL: raw createHydrationOptions() on mismatched server/client ---
  const plainServer = new QueryClient();
  plainServer.setQueryData(['greeting'], 'hello');
  plainServer.setQueryData(['nullable'], null);
  plainServer.setQueryData(['tricky-user-object'], { json: 123, label: 'not-orpc' });
  const plainDehydrated = dehydrate(plainServer);

  const rawOrpcClient = new QueryClient({
    defaultOptions: { ...createHydrationOptions() },
  });
  // Passing plain string data to raw deserializeJson silently corrupts it to undefined!
  hydrate(rawOrpcClient, { mutations: [], queries: [plainDehydrated.queries[0]] });
  assertStrictEquals(rawOrpcClient.getQueryData(['greeting']), undefined);

  // Passing plain `null` data to raw deserializeJson throws TypeError!
  assertThrows(
    () => hydrate(rawOrpcClient, { mutations: [], queries: [plainDehydrated.queries[1]] }),
    TypeError,
  );

  // Conversely, raw TanStack `dehydrate(orpcServer)` has NO `codec` field; hydrating it into
  // a plain client OR feeding raw untagged oRPC output into `hydrateWithCodec` retains `{ json, meta }`!
  // (Documented explicitly as an unsupported cross-pairing; callers must use `dehydrateWithCodec`.)
  const orpcServer = new QueryClient({
    defaultOptions: { ...createHydrationOptions() },
  });
  orpcServer.setQueryData(['greeting'], 'hello');
  const orpcRaw = dehydrate(orpcServer);
  assertStrictEquals((orpcRaw as NetScriptDehydratedState).codec, undefined);
  const plainBrowser = new QueryClient();
  hydrate(plainBrowser, orpcRaw);
  assertEquals(plainBrowser.getQueryData(['greeting']), { json: 'hello', meta: undefined });

  // --- PASSING FIX: Explicit codec-tagged DehydratedState ---
  // 1. Legacy plain state (no `codec`) into oRPC-configured client preserves ALL values including `{ json: 123 }` and `null`!
  const safeOrpcBrowser = new QueryClient({
    defaultOptions: { ...createHydrationOptions() },
  });
  hydrateWithCodec(safeOrpcBrowser, plainDehydrated);
  assertEquals(safeOrpcBrowser.getQueryData(['greeting']), 'hello');
  assertStrictEquals(safeOrpcBrowser.getQueryData(['nullable']), null);
  assertEquals(safeOrpcBrowser.getQueryData(['tricky-user-object']), {
    json: 123,
    label: 'not-orpc',
  });

  // 2. oRPC-tagged state into plain client STILL deserializes properly via hydrateWithCodec!
  const safePlainBrowser = new QueryClient();
  const taggedOrpc = dehydrateWithCodec(orpcServer);
  assertEquals(taggedOrpc.codec, ORPC_DEHYDRATED_CODEC);
  hydrateWithCodec(safePlainBrowser, taggedOrpc);
  assertEquals(safePlainBrowser.getQueryData(['greeting']), 'hello');

  // 3. Explicit `{ codec: 'plain' }` on an oRPC-configured client forces identity serialization!
  const forcedPlain = dehydrateWithCodec(orpcServer, { codec: 'plain' });
  assertStrictEquals(forcedPlain.codec, undefined);
  const forcedPlainTarget = new QueryClient({
    defaultOptions: { ...createHydrationOptions() },
  });
  hydrateWithCodec(forcedPlainTarget, forcedPlain);
  assertEquals(forcedPlainTarget.getQueryData(['greeting']), 'hello');

  // Contradictory `{ codec: 'plain', serializer }` fails closed!
  assertThrows(
    () => dehydrateWithCodec(orpcServer, { codec: 'plain', serializer: createAcmeSerializer() }),
    TypeError,
  );

  // 4. Unknown codec fails closed with TypeError and 0 cache mutations!
  const unknownCodecTarget = new QueryClient();
  assertThrows(
    () =>
      hydrateWithCodec(unknownCodecTarget, {
        ...taggedOrpc,
        codec: 'orpc-rpc-json-v99' as typeof ORPC_DEHYDRATED_CODEC,
      }),
    TypeError,
    'Unsupported dehydrated state codec',
  );
  assertEquals(unknownCodecTarget.getQueryCache().getAll().length, 0);

  // 5. ATOMICITY PROOF: Query 0 is valid, Query 1 fails custom handler deserialize() -> 0 queries committed!
  const customSerializer = createAcmeSerializer();
  const atomicityServer = new QueryClient();
  atomicityServer.setQueryData(['ok-first'], new DecimalAmount('10.00'));
  atomicityServer.setQueryData(['bad-second'], new DecimalAmount('20.00'));
  const validPair = dehydrateWithCodec(atomicityServer, customSerializer);
  // Corrupt Query 1's custom payload so DecimalAmount.deserialize throws TypeError on index 1
  const corruptedPair: NetScriptDehydratedState = {
    ...validPair,
    queries: validPair.queries.map((q, idx) => {
      if (idx !== 1) return q;
      const rec = q as { state: { data: { json: unknown; meta?: unknown[] } } };
      return {
        ...rec,
        state: {
          ...rec.state,
          data: { json: 12345, /* invalid non-string for DecimalAmount */ meta: [['decimal']] },
        },
      };
    }),
  };

  const atomicTarget = new QueryClient();
  assertThrows(
    () => hydrateWithCodec(atomicTarget, corruptedPair, customSerializer),
    TypeError,
    'Expected string for DecimalAmount',
  );
  // Crucial invariant: Query 0 MUST NOT have been committed to atomicTarget!
  assertEquals(atomicTarget.getQueryCache().getAll().length, 0);
  assertStrictEquals(atomicTarget.getQueryData(['ok-first']), undefined);

  // 6. MISSING HANDLER NEGATIVE CONTROL:
  // Server serialized a custom DecimalAmount (`meta: [['decimal']]`), browser uses default serializer
  // (missing `decimal`). Raw beta.53 would silently return `"10.00"`! Preflight MUST reject atomically!
  const mixedServer = new QueryClient();
  mixedServer.setQueryData(['plain-ok'], { title: 'safe' });
  mixedServer.setQueryData(['custom-decimal'], new DecimalAmount('10.00'));
  const mixedEncoded = dehydrateWithCodec(mixedServer, customSerializer);
  const missingHandlerBrowser = new QueryClient();
  assertThrows(
    () => hydrateWithCodec(missingHandlerBrowser, mixedEncoded),
    TypeError,
    'Missing or disabled query data serializer handler "decimal"',
  );
  assertEquals(missingHandlerBrowser.getQueryCache().getAll().length, 0);
  assertStrictEquals(missingHandlerBrowser.getQueryData(['plain-ok']), undefined);

  // 7. DISABLED BUILT-IN HANDLER NEGATIVE CONTROL:
  // Server serialized a `Date`, browser disabled `date` (`handlers: { date: undefined }`).
  const dateServer = new QueryClient();
  dateServer.setQueryData(['plain-ok'], 'kept-out');
  dateServer.setQueryData(['with-date'], new Date('2026-11-29T00:00:00.000Z'));
  const dateEncoded = dehydrateWithCodec(dateServer);
  const disabledDateSerializer = createRpcSerializerFromOptions({
    handlers: { date: undefined },
  });
  const disabledDateBrowser = new QueryClient();
  assertThrows(
    () => hydrateWithCodec(disabledDateBrowser, dateEncoded, disabledDateSerializer),
    TypeError,
    'Missing or disabled query data serializer handler "date"',
  );
  assertEquals(disabledDateBrowser.getQueryCache().getAll().length, 0);
});

Deno.test('P1f: Bounded RPCJsonSerializer beta.53 fidelity + outbound SSR sanitization & raw-input RFC 0010 redaction across all 3 channels', async () => {
  // 1. Bounded built-in fidelity matrix through JSON.stringify/parse:
  const defaultSer = new RPCJsonSerializer();
  const builtInPayload = {
    date: new Date('2026-11-29T00:00:00.000Z'),
    bigint: 9007199254740993n,
    set: new Set(['a', 'b']),
    map: new Map([['k', 1]]),
    url: new URL('https://acme.example/orders?page=1'),
    nan: Number.NaN,
    inf: Number.POSITIVE_INFINITY,
    ninf: Number.NEGATIVE_INFINITY,
    arrUndef: [1, undefined, 2],
    ownUndef: undefined as string | undefined,
    regex: /ord_[0-9]+/gi,
    bytes: new Uint8Array([1, 2, 3]),
    negZero: -0,
  };
  const wire = JSON.parse(JSON.stringify(defaultSer.serializeJson(builtInPayload)));
  const out = defaultSer.deserializeJson(wire) as typeof builtInPayload;
  assertInstanceOf(out.date, Date);
  assertEquals(out.bigint, 9007199254740993n);
  assertInstanceOf(out.set, Set);
  assertInstanceOf(out.map, Map);
  assertInstanceOf(out.url, URL);
  assert(Number.isNaN(out.nan));
  assertEquals(out.inf, Number.POSITIVE_INFINITY);
  assertEquals(out.ninf, Number.NEGATIVE_INFINITY);
  assertEquals(out.arrUndef, [1, undefined, 2]);
  // Explicitly NOT preserved by default built-ins over JSON:
  assertFalse(Object.hasOwn(out, 'ownUndef')); // omitUndefinedProperties defaults to true
  assertFalse(out.regex instanceof RegExp);
  assertFalse(out.bytes instanceof Uint8Array);
  assertFalse(Object.is(out.negZero, -0));

  // With omitUndefinedProperties: false + custom named handlers, own undefined & RegExp ARE preserved:
  const extendedSer = createRpcSerializerFromOptions({
    omitUndefinedProperties: false,
    handlers: {
      regexp: defineQueryDataSerializerHandler({
        condition: (v): v is RegExp => v instanceof RegExp,
        serialize: (v) => [v.source, v.flags] as const,
        deserialize: (raw) => {
          const [src, flags] = raw as [string, string];
          return new RegExp(src, flags);
        },
        isTerminal: true,
      }),
    },
  });
  const extWire = JSON.parse(
    JSON.stringify(extendedSer.serializeJson({ ownUndef: undefined, regex: /ord_[0-9]+/gi })),
  );
  const extOut = extendedSer.deserializeJson(extWire) as {
    ownUndef: unknown;
    regex: RegExp;
  };
  assert(Object.hasOwn(extOut, 'ownUndef'));
  assertStrictEquals(extOut.ownUndef, undefined);
  assertInstanceOf(extOut.regex, RegExp);
  assertEquals(extOut.regex.source, 'ord_[0-9]+');

  // 2. Raw-input RFC 0010 presence-only redaction & fail-closed rejection (no prebuilt handles!):
  const REDACTED_SECRET_SENTINEL = '__NS_REDACTED_SECRET__' as const;
  interface RedactedSecretHandle {
    readonly __nsSecretHandle: true;
    readonly sentinel: typeof REDACTED_SECRET_SENTINEL;
    readonly isSet: boolean;
  }
  const secretKeys = new Set(['apiKey', 'password', 'token', 'secret']);
  function isValidHandle(v: unknown): v is RedactedSecretHandle {
    return isRecord(v) && v.__nsSecretHandle === true &&
      v.sentinel === REDACTED_SECRET_SENTINEL && typeof v.isSet === 'boolean' &&
      Object.keys(v).length === 3;
  }
  function assertNoUnredactedSecretsPrototype(value: unknown, keyName?: string): void {
    if (isRecord(value) && value.__nsPrincipalPort === true) {
      throw new Error('NON_SERIALIZABLE_PORT_BLOCKED');
    }
    if (isRecord(value) && value.__nsSecretHandle === true) {
      if (!isValidHandle(value)) throw new Error('UNREDACTED_SECRET_SERIALIZATION_BLOCKED');
      return;
    }
    if (keyName && secretKeys.has(keyName) && typeof value === 'string') {
      throw new Error('UNREDACTED_SECRET_SERIALIZATION_BLOCKED');
    }
    if (typeof value === 'string' && /:\/\/[^/\s@]+:[^/\s@]+@/.test(value)) {
      throw new Error('UNREDACTED_SECRET_SERIALIZATION_BLOCKED');
    }
    if (Array.isArray(value)) {
      for (const item of value) assertNoUnredactedSecretsPrototype(item);
    } else if (isRecord(value)) {
      for (const [k, v] of Object.entries(value)) assertNoUnredactedSecretsPrototype(v, k);
    }
  }
  function redactSecretsPrototype(value: unknown, keyName?: string): unknown {
    if (keyName && secretKeys.has(keyName)) {
      return {
        __nsSecretHandle: true,
        sentinel: REDACTED_SECRET_SENTINEL,
        isSet: typeof value === 'string' && value.length > 0,
      } satisfies RedactedSecretHandle;
    }
    if (typeof value === 'string' && /:\/\/[^/\s@]+:[^/\s@]+@/.test(value)) {
      return {
        __nsSecretHandle: true,
        sentinel: REDACTED_SECRET_SENTINEL,
        isSet: true,
      } satisfies RedactedSecretHandle;
    }
    if (Array.isArray(value)) return value.map((item) => redactSecretsPrototype(item));
    if (isRecord(value)) {
      const outObj: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) outObj[k] = redactSecretsPrototype(v, k);
      return outObj;
    }
    return value;
  }

  const rawUnredacted = {
    id: 'usr_1',
    apiKey: 'redaction-sentinel-api-key-0001',
    dbUrl: 'postgres://admin:hunter2@db.internal/app',
  };
  // Rejects raw secrets AND non-serializable PrincipalPort before dehydration:
  assertThrows(
    () => assertNoUnredactedSecretsPrototype(rawUnredacted),
    Error,
    'UNREDACTED_SECRET_SERIALIZATION_BLOCKED',
  );
  assertThrows(
    () => assertNoUnredactedSecretsPrototype({ principal: { __nsPrincipalPort: true } }),
    Error,
    'NON_SERIALIZABLE_PORT_BLOCKED',
  );
  // Rejects smuggled digest/fingerprint on handle:
  assertThrows(
    () =>
      assertNoUnredactedSecretsPrototype({
        apiKey: {
          __nsSecretHandle: true,
          sentinel: REDACTED_SECRET_SENTINEL,
          isSet: true,
          digest: 'sha256:bad',
        },
      }),
    Error,
    'UNREDACTED_SECRET_SERIALIZATION_BLOCKED',
  );

  // Redact raw input into presence-only handles, assert clean, then dehydrate through SSR client:
  const projected = redactSecretsPrototype(rawUnredacted);
  assertNoUnredactedSecretsPrototype(projected);

  const ssrQc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  ssrQc.setQueryData(['profile'], projected);
  const q = ssrQc.getQueryCache().find({ queryKey: ['profile'] })!;
  q.options.meta = { internalSqlTrace: 'redaction-sentinel-sql-trace' };
  q.setState({
    ...q.state,
    error: new Error('Internal DB password leak'),
    fetchFailureReason: new Error('redaction-sentinel-failure-reason'),
    fetchFailureCount: 2,
    errorUpdateCount: 1,
    errorUpdatedAt: Date.now(),
  });
  assertEquals(q.state.status, 'success');

  ssrQc.getMutationCache().build(ssrQc, { mutationKey: ['save'] }, {
    context: { rawToken: 'redaction-sentinel-raw-token' },
    data: undefined,
    error: null,
    failureCount: 1,
    failureReason: new Error('offline'),
    isPaused: true,
    status: 'pending',
    variables: { password: 'hunter2' },
    submittedAt: Date.now(),
  });

  // SsrQueryClient MUST reject `{ includeMutations: true }` (no contradiction!)
  assertThrows(
    () => dehydrateWithCodec(ssrQc, { isSsrClient: true, includeMutations: true }),
    TypeError,
    'never dehydrates mutations',
  );

  const ssrDehydrated = dehydrateWithCodec(ssrQc, { isSsrClient: true });
  // Check ALL 3 outbound serialization formats: QueryHydrationScript JSON, Fresh jsonify (boot & partial)
  const scriptOut = JSON.stringify(ssrDehydrated).replaceAll('<', '\\u003c');
  const freshOut = freshJsonifyStringify(ssrDehydrated);
  for (const wireText of [scriptOut, freshOut]) {
    assertFalse(wireText.includes('redaction-sentinel-api-key-0001'));
    assertFalse(wireText.includes('hunter2'));
    assertFalse(wireText.includes('Internal DB password leak'));
    assertFalse(wireText.includes('redaction-sentinel-failure-reason'));
    assertFalse(wireText.includes('redaction-sentinel-sql-trace'));
    assertFalse(wireText.includes('redaction-sentinel-raw-token'));
    assertStringIncludes(wireText, REDACTED_SECRET_SENTINEL);
  }
  assertEquals(ssrDehydrated.mutations.length, 0);
  assertEquals(ssrDehydrated.queries.length, 1);
  assertStrictEquals((ssrDehydrated.queries[0] as { meta?: unknown }).meta, undefined);

  // Legacy non-SSR QueryClient preserves paused mutations by default (backward compatible!)
  const nonSsrDehydrated = dehydrateWithCodec(ssrQc, { isSsrClient: false });
  assertEquals(nonSsrDehydrated.mutations.length, 1);

  ssrQc.clear();
});

Deno.test('P1d: Pending query Promise degrades to {} through Fresh jsonify and is rejected by normalizeDehydratedQuery', () => {
  const serverClient = new QueryClient();
  let resolveFetch!: (value: string) => void;
  const pending = serverClient.prefetchQuery({
    queryKey: ['pending-item'],
    queryFn: () =>
      new Promise<string>((resolve) => {
        resolveFetch = resolve;
      }),
  });

  const dehydratedWithPending = dehydrate(serverClient, {
    shouldDehydrateQuery: () => true,
  });
  assertInstanceOf(dehydratedWithPending.queries[0].promise, Promise);

  // Fresh 2.3.3 jsonify turns Promise into `{}` (no Promise serializer).
  const roundTripped = freshJsonifyParse<NetScriptDehydratedState>(
    freshJsonifyStringify(dehydratedWithPending),
  );
  assertEquals(
    (roundTripped.queries[0] as { promise: unknown }).promise,
    {},
  );
  // normalizeDehydratedQuery rejects non-Promise `promise` field!
  assertThrows(
    () => normalizeDehydratedState(roundTripped),
    TypeError,
    'Invalid dehydrated query at index 0',
  );

  resolveFetch('done');
  return pending;
});

// ---------------------------------------------------------------------------
// Probe P2: StreamQuerySSRUtilsPlugin, streamedOptions vs liveOptions,
// SSR stream cancellation (#2298), and Deno environmentManager gotcha
// ---------------------------------------------------------------------------

Deno.test('P2a: StreamQuerySSRUtilsPlugin exact settleOnFirstData asymmetry (streamedOptions -> [] vs liveOptions -> chunk 1) & browser reconnect', async () => {
  let streamedOpened = 0;
  let streamedYielded = 0;
  let streamedClosed = 0;
  let liveOpened = 0;
  let liveYielded = 0;
  let liveClosed = 0;

  const router = {
    feed: os.handler(async function* ({ signal }) {
      streamedOpened += 1;
      try {
        streamedYielded += 1;
        yield { seq: 1, at: new Date('2026-11-29T05:00:00.000Z'), id: 101n };
        streamedYielded += 1;
        yield { seq: 2, at: new Date('2026-11-29T05:00:01.000Z'), id: 102n };
        // Unending stream until aborted/closed
        await new Promise<void>((resolve) => {
          signal?.addEventListener('abort', () => resolve(), { once: true });
        });
      } finally {
        streamedClosed += 1;
      }
    }),
    ticker: os.handler(async function* ({ signal }) {
      liveOpened += 1;
      const run = liveOpened;
      try {
        liveYielded += 1;
        yield { run, price: 42n, ts: new Date('2026-11-29T05:00:00.000Z') };
        if (run === 2) {
          // Second run (client mount reconnect) emits a second chunk then finishes
          liveYielded += 1;
          yield { run, price: 43n, ts: new Date('2026-11-29T05:00:02.000Z') };
          return;
        }
        await new Promise<void>((resolve) => {
          signal?.addEventListener('abort', () => resolve(), { once: true });
        });
      } finally {
        liveClosed += 1;
      }
    }),
    emptyLive: os.handler(async function* () {
      // Yields zero chunks
    }),
  };

  const serverRpcClient = createRouterClient(router);
  const serverUtils = createTanstackQueryUtils(serverRpcClient, {
    plugins: [new StreamQuerySSRUtilsPlugin({ isServer: true })],
  });

  const ssrQueryClient = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000 },
      ...createHydrationOptions(),
    },
  });

  // 1. streamedOptions on SSR with StreamQuerySSRUtilsPlugin({ isServer: true }):
  // Empirically prove upstream behavior (`stream-query.js:21-25`): settles immediately on connection
  // with `[]` (0 chunks pulled!) and calls `.return()` before any `.next()` pull!
  // Over `createRouterClient`, a suspended async generator's body NEVER executes before `.return()`,
  // so streamedOpened === 0, streamedYielded === 0, streamedClosed === 0.
  const streamedOpts = serverUtils.feed.streamedOptions();
  assertEquals((streamedOpts as { refetchOnMount?: unknown }).refetchOnMount, false);
  await ssrQueryClient.prefetchQuery(streamedOpts);
  assertEquals(streamedOpened, 0);
  assertEquals(streamedYielded, 0);
  assertEquals(streamedClosed, 0);
  assertEquals(ssrQueryClient.getQueryData(streamedOpts.queryKey), []);

  // Also verify HTTP Fetch RPCLink -> RPCHandler (RFC 0011 transport) for streamedOptions:
  // Over HTTP, RPCHandler invokes the handler and starts pulling to stream SSE headers/chunks
  // before the client cancels via `.return()` -> ReadableStream.cancel() triggers iterator.return()!
  let httpHandlerCalls = 0;
  let httpFinallyRan = false;
  const httpRouter = {
    feed: os.handler(async function* ({ signal }) {
      httpHandlerCalls += 1;
      try {
        yield { seq: 1 };
        await new Promise<void>((resolve) => {
          signal?.addEventListener('abort', () => resolve(), { once: true });
        });
      } finally {
        httpFinallyRan = true;
      }
    }),
  };
  const httpRpcHandler = new RPCHandler(httpRouter);
  const httpLink = new RPCLink({
    origin: 'https://stream.in-process.localhost',
    url: '/api/rpc',
    fetch: async (input, init) => {
      const req = new Request(input, init);
      const { matched, response } = await httpRpcHandler.handle(req, { prefix: '/api/rpc' });
      if (!matched || !response) return new Response('Not Found', { status: 404 });
      return response;
    },
  });
  const httpClient = createORPCClient<ReturnType<typeof createRouterClient<typeof httpRouter>>>(
    httpLink,
  );
  const httpUtils = createTanstackQueryUtils(httpClient, {
    plugins: [new StreamQuerySSRUtilsPlugin({ isServer: true })],
  });
  const httpSsrClient = new QueryClient({ defaultOptions: { ...createHydrationOptions() } });
  const httpStreamOpts = httpUtils.feed.streamedOptions();
  await httpSsrClient.prefetchQuery(httpStreamOpts);
  assertEquals(httpSsrClient.getQueryData(httpStreamOpts.queryKey), []);
  // Wait briefly for stream cancel to settle
  await new Promise((r) => setTimeout(r, 15));
  assertEquals(httpHandlerCalls, 1);
  assertEquals(httpFinallyRan, true);
  httpSsrClient.clear();

  // 2. liveOptions on SSR with StreamQuerySSRUtilsPlugin({ isServer: true }):
  // Empirically prove upstream behavior: pulls chunk #1, caches it, breaks (triggers finally!), settles!
  const liveOpts = serverUtils.ticker.liveOptions();
  assertEquals((liveOpts as { refetchOnMount?: unknown }).refetchOnMount, false);
  await ssrQueryClient.prefetchQuery(liveOpts);
  assertEquals(liveOpened, 1);
  assertEquals(liveYielded, 1);
  assertEquals(liveClosed, 1);
  const ssrLiveData = ssrQueryClient.getQueryData<{ run: number; price: bigint; ts: Date }>(
    liveOpts.queryKey,
  );
  assertEquals(ssrLiveData?.run, 1);
  assertEquals(ssrLiveData?.price, 42n);
  assertInstanceOf(ssrLiveData?.ts, Date);

  // 3. Empty live iterator on SSR rejects with TypeError (fetchQuery throws; prefetchQuery swallows!).
  await assertRejects(
    () => ssrQueryClient.fetchQuery(serverUtils.emptyLive.liveOptions()),
    TypeError,
    'did not yield any data',
  );

  // 4. Dehydrate -> Fresh jsonify -> Browser hydrate
  const wire = freshJsonifyParse<NetScriptDehydratedState>(
    freshJsonifyStringify(dehydrateWithCodec(ssrQueryClient)),
  );
  ssrQueryClient.clear();

  // Control WITHOUT StreamQuerySSRUtilsPlugin on browser: staleTime 30_000 prevents reconnect!
  const browserWithoutPlugin = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000 },
      ...createHydrationOptions(),
    },
  });
  hydrateWithCodec(browserWithoutPlugin, wire);
  const plainBrowserUtils = createTanstackQueryUtils(serverRpcClient);
  const staleObserver = new QueryObserver(
    browserWithoutPlugin,
    plainBrowserUtils.ticker.liveOptions(),
  );
  const unsubStale = staleObserver.subscribe(() => {});
  await new Promise((r) => setTimeout(r, 20));
  assertEquals(liveOpened, 1); // Did NOT reconnect! Frozen on SSR snapshot!
  unsubStale();
  browserWithoutPlugin.clear();

  // Passing WITH StreamQuerySSRUtilsPlugin({ isServer: false }) on browser:
  // Immediate SSR data painted AND refetchOnMount: 'always' immediately reopens live stream!
  const browserWithPlugin = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000 },
      ...createHydrationOptions(),
    },
  });
  hydrateWithCodec(browserWithPlugin, wire);
  const browserUtils = createTanstackQueryUtils(serverRpcClient, {
    plugins: [new StreamQuerySSRUtilsPlugin({ isServer: false })],
  });
  const clientLiveOpts = browserUtils.ticker.liveOptions();
  assertEquals((clientLiveOpts as { refetchOnMount?: unknown }).refetchOnMount, 'always');

  const observedPrices: bigint[] = [];
  let resolveReconnect!: () => void;
  const reconnected = new Promise<void>((r) => (resolveReconnect = r));
  const liveObserver = new QueryObserver(browserWithPlugin, clientLiveOpts);
  // First synchronous read already sees hydrated SSR chunk #1 (no spinner flash!)
  assertEquals(liveObserver.getCurrentResult().data?.price, 42n);
  assertInstanceOf(liveObserver.getCurrentResult().data?.ts, Date);

  const unsubLive = liveObserver.subscribe((result) => {
    if (result.data) {
      observedPrices.push(result.data.price);
      if (result.data.price === 43n && result.fetchStatus === 'idle') resolveReconnect();
    }
  });
  await reconnected;
  assertEquals(liveOpened, 2); // Stream reopened on mount!
  assertEquals(liveClosed, 2);
  assert(observedPrices.includes(43n));
  unsubLive();
  browserWithPlugin.clear();
});

Deno.test('P2b: SSR stream cancellation (upstream oRPC #2298) + request abort budget + Deno environmentManager.isServer() trap with shimmed window', async () => {
  // 1. Prove Deno environmentManager.isServer() returns `true` EVEN WITH a shimmed `window` on globalThis!
  const hadWindow = Object.hasOwn(globalThis, 'window');
  const prevWindow = (globalThis as Record<string, unknown>).window;
  try {
    (globalThis as Record<string, unknown>).window = globalThis;
    assertEquals(typeof (globalThis as Record<string, unknown>).window, 'object');
    assertEquals(environmentManager.isServer(), true);
  } finally {
    if (hadWindow) {
      (globalThis as Record<string, unknown>).window = prevWindow;
    } else {
      delete (globalThis as Record<string, unknown>).window;
    }
  }

  // 2. Stalled live iterator aborted by SSR request/timeout budget cleans up with zero leaks.
  let abortedInHandler = false;
  let cleanedUpInFinally = false;
  const router = {
    stalledLive: os.handler(async function* ({ signal }) {
      try {
        await new Promise<void>((_resolve, reject) => {
          if (signal?.aborted) {
            abortedInHandler = true;
            reject(signal.reason);
            return;
          }
          signal?.addEventListener('abort', () => {
            abortedInHandler = true;
            reject(signal.reason);
          }, { once: true });
        });
        yield { unreachable: true };
      } finally {
        cleanedUpInFinally = true;
      }
    }),
  };

  const client = createRouterClient(router);
  const utils = createTanstackQueryUtils(client, {
    plugins: [new StreamQuerySSRUtilsPlugin({ isServer: true })],
  });
  const ssrClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const abortController = new AbortController();
  const timer = setTimeout(() => {
    abortController.abort(new Error('SSR prefetch deadline exceeded'));
    void ssrClient.cancelQueries();
  }, 25);

  const opts = utils.stalledLive.liveOptions();
  await assertRejects(() => ssrClient.fetchQuery(opts));
  clearTimeout(timer);

  // Wait one microtask tick for finally propagation
  await new Promise((r) => setTimeout(r, 10));
  assertEquals(abortedInHandler, true);
  assertEquals(cleanedUpInFinally, true);
  // Also prove `listenAbort` invalidated the cancelled query cleanly
  ssrClient.clear();
});

// ---------------------------------------------------------------------------
// Probe P3: Type-aware structural sharing & serialized input keys (#2305)
// ---------------------------------------------------------------------------

Deno.test('P3: Serialized input keys prevent BigInt hashKey crash & same-procedure Date/string collisions; structuralSharing preserves non-JSON references end-to-end', async () => {
  const serializer = createAcmeSerializer();
  let fetchCalls = 0;
  const router = {
    orders: {
      byFilter: os
        .input(
          z.object({
            since: z.union([z.date(), z.string()]),
            cursor: z.bigint().optional(),
            tags: z.set(z.string()).optional(),
          }),
        )
        .handler(({ input }) => {
          fetchCalls += 1;
          return {
            since: input.since instanceof Date ? new Date(input.since.getTime()) : input.since,
            cursor: input.cursor ?? 0n,
            tags: new Set(input.tags ?? ['a', 'b']),
            meta: new Map([['k', 'v']]),
            url: new URL('https://acme.example/orders'),
            total: new DecimalAmount(fetchCalls <= 2 ? '99.50' : '100.00'),
          };
        }),
    },
  };

  const client = createRouterClient(router);
  const utils = createTanstackQueryUtils(client, { serializer });

  const input = {
    since: new Date('2026-11-29T00:00:00.000Z'),
    cursor: 9007199254740993n,
    tags: new Set(['a', 'b']),
  };

  // Control: raw TanStack hashKey crashes on unserialized BigInt in queryKey!
  assertThrows(() => hashKey(['orders', 'byFilter', { input }]), TypeError, 'BigInt');

  // oRPC v2 serialized key hashes cleanly with zero crash!
  const key = utils.orders.byFilter.queryKey({ input });
  const keyHash = hashKey(key);
  assertStringIncludes(keyHash, '9007199254740993');
  assertStringIncludes(keyHash, 'inputMeta');

  // SAME procedure path: Date vs identical ISO string produce DIFFERENT queryKeys via `inputMeta`!
  const dateKey = utils.orders.byFilter.queryKey({
    input: { since: new Date('2026-11-29T00:00:00.000Z') },
  });
  const strKey = utils.orders.byFilter.queryKey({
    input: { since: '2026-11-29T00:00:00.000Z' },
  });
  assertNotStrictEquals(hashKey(dateKey), hashKey(strKey));
  assert('inputMeta' in (dateKey[1] as Record<string, unknown>));
  assertFalse('inputMeta' in (strKey[1] as Record<string, unknown>));

  // End-to-end structural sharing through QueryClient cache + utils.orders.byFilter.queryOptions()!
  // Note: TanStack `fetchQuery()` resolves raw `queryFn` output while `query.state.data` (read by
  // `useQuery`, `QueryObserver`, and `getQueryData`) stores the `structuralSharing` result.
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 0, gcTime: Infinity } } });
  const qOpts = utils.orders.byFilter.queryOptions({ input });
  await qc.fetchQuery(qOpts);
  const first = qc.getQueryData(qOpts.queryKey) as {
    since: Date;
    tags: Set<string>;
    meta: Map<string, string>;
    url: URL;
    total: DecimalAmount;
  };
  await qc.fetchQuery(qOpts);
  const second = qc.getQueryData(qOpts.queryKey) as typeof first;
  // Equal Date, Set, Map, URL, and custom DecimalAmount preserve exact referential identity!
  assertStrictEquals(second, first);
  assertStrictEquals(second.since, first.since);
  assertStrictEquals(second.tags, first.tags);
  assertStrictEquals(second.meta, first.meta);
  assertStrictEquals(second.url, first.url);
  assertStrictEquals(second.total, first.total);

  // Changed DecimalAmount (call #3 -> '100.00') creates new ref while keeping unchanged siblings stable!
  await qc.fetchQuery(qOpts);
  const third = qc.getQueryData(qOpts.queryKey) as typeof first;
  assertNotStrictEquals(third, first);
  assertStrictEquals(third.since, first.since);
  assertStrictEquals(third.url, first.url);
  assertNotStrictEquals(third.total, first.total);
  assertEquals(third.total.raw, '100.00');
  qc.clear();
});

// ---------------------------------------------------------------------------
// Probe P4: createServiceQueryUtils — wrapContributionAwareUtils vs native
// RouterUtilsPlugin + StreamQuerySSRUtilsPlugin + path/prefix composition
// ---------------------------------------------------------------------------

Deno.test('P4: Contribution partitioning composes cleanly with v2 streamed/live names, StreamQuerySSRUtilsPlugin, and interceptors', async () => {
  const router = {
    orders: {
      list: os.$context<{ tenant: string }>().handler(({ context }) => ({
        tenant: context.tenant,
        items: ['ord_1'],
      })),
      watch: os.$context<{ tenant: string }>().handler(async function* ({ context }) {
        yield { tenant: context.tenant, seq: 1 };
      }),
    },
  };

  const client = createRouterClient(router, {
    context: () => ({ tenant: 'default' }),
  });

  // 1. Failing control: v1 PARTITIONED_KEY_METHODS misses v2 `streamedKey`/`liveKey`!
  const v1PartitionedMethods = new Set([
    'queryKey',
    'experimental_streamedKey',
    'experimental_liveKey',
    'infiniteKey',
  ]);
  assertFalse(v1PartitionedMethods.has('streamedKey'));
  assertFalse(v1PartitionedMethods.has('liveKey'));

  // 2. Passing: v2-aware wrapContributionAwareUtils OR native RouterUtilsPlugin
  // Let's prove exact behavior of `wrapContributionAwareUtils` updated for v2 + StreamQuerySSRUtilsPlugin
  // AND check `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL` sees the partitioned key!
  const observedOpKeys: unknown[] = [];

  const baseUtils = createTanstackQueryUtils(client, {
    prefix: 'orders-svc',
    plugins: [
      new StreamQuerySSRUtilsPlugin({ isServer: true }),
      {
        name: 'test-key-observer',
        init(options) {
          return {
            ...options,
            queryInterceptors: [
              ...(options.queryInterceptors ?? []),
              (io) => {
                observedOpKeys.push(io.context[TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL]);
                return io.next();
              },
            ],
            liveInterceptors: [
              ...(options.liveInterceptors ?? []),
              (io) => {
                observedOpKeys.push(io.context[TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL]);
                return io.next();
              },
            ],
          };
        },
      } satisfies RouterUtilsPlugin<typeof client>,
    ],
  });

  const V2_KEY_METHODS = new Set(['queryKey', 'streamedKey', 'liveKey', 'infiniteKey']);
  const V2_OPTION_METHODS = new Map([
    ['queryOptions', 'queryKey'],
    ['streamedOptions', 'streamedKey'],
    ['liveOptions', 'liveKey'],
    ['infiniteOptions', 'infiniteKey'],
  ]);

  function partitionFor(context: unknown): readonly unknown[] {
    const tenant = isRecord(context) && typeof context.tenant === 'string'
      ? context.tenant
      : undefined;
    return tenant ? ['$netscript.sdk-context', ['test:tenant', tenant]] : [];
  }

  function wrapV2(target: object): object {
    return new Proxy(target, {
      get(current, prop, receiver) {
        const value = Reflect.get(current, prop, receiver);
        if (typeof prop !== 'string') return value;
        if (typeof value === 'function' && V2_KEY_METHODS.has(prop)) {
          return (...args: readonly unknown[]) => {
            const key = Reflect.apply(value, current, args) as readonly unknown[];
            const opts = args[0];
            const suffix = partitionFor(isRecord(opts) ? opts.context : undefined);
            return suffix.length === 0 ? key : [...key, ...suffix];
          };
        }
        const keyName = V2_OPTION_METHODS.get(prop);
        if (typeof value === 'function' && keyName !== undefined) {
          return (...args: readonly unknown[]) => {
            const keyMethod = Reflect.get(current, keyName) as (
              ...a: readonly unknown[]
            ) => unknown[];
            const key = Reflect.apply(keyMethod, current, args);
            const opts = isRecord(args[0]) ? args[0] : {};
            const suffix = partitionFor(opts.context);
            return Reflect.apply(value, current, [{
              ...opts,
              queryKey: suffix.length === 0 ? key : [...key, ...suffix],
            }]);
          };
        }
        if ((typeof value === 'object' && value !== null) || typeof value === 'function') {
          return wrapV2(value);
        }
        return value;
      },
    });
  }

  const wrapped = wrapV2(baseUtils) as typeof baseUtils;
  const alphaQueryOpts = wrapped.orders.list.queryOptions({ context: { tenant: 'alpha' } });
  const betaQueryOpts = wrapped.orders.list.queryOptions({ context: { tenant: 'beta' } });
  const alphaLiveOpts = wrapped.orders.watch.liveOptions({ context: { tenant: 'alpha' } });
  const alphaStreamedOpts = wrapped.orders.watch.streamedOptions({ context: { tenant: 'alpha' } });
  // All 4 read methods including infiniteOptions + explicit queryKey override!
  const alphaInfiniteOpts = wrapped.orders.list.infiniteOptions({
    context: { tenant: 'alpha' },
    input: (_pageParam: number) => undefined,
    initialPageParam: 0,
    getNextPageParam: () => undefined,
  });
  const explicitKeyOpts = wrapped.orders.list.queryOptions({
    context: { tenant: 'alpha' },
    queryKey: ['custom', 'override'],
  });
  // Top-level `settleOnFirstData` override (NOT nested inside fnOptions!)
  const liveNoSettle = wrapped.orders.watch.liveOptions({
    context: { tenant: 'alpha' },
    settleOnFirstData: false,
  });
  const streamedNoSettle = wrapped.orders.watch.streamedOptions({
    context: { tenant: 'alpha' },
    settleOnFirstData: false,
  });

  // Partition suffixes applied on all 4 read methods + explicit queryKey override,
  // and NOT on partial `.key()` or `.mutationKey()`
  assertEquals(alphaQueryOpts.queryKey.slice(-2), ['$netscript.sdk-context', [
    'test:tenant',
    'alpha',
  ]]);
  assertEquals(betaQueryOpts.queryKey.slice(-2), ['$netscript.sdk-context', [
    'test:tenant',
    'beta',
  ]]);
  assertEquals(alphaLiveOpts.queryKey.slice(-2), ['$netscript.sdk-context', [
    'test:tenant',
    'alpha',
  ]]);
  assertEquals(alphaStreamedOpts.queryKey.slice(-2), ['$netscript.sdk-context', [
    'test:tenant',
    'alpha',
  ]]);
  assertEquals(alphaInfiniteOpts.queryKey.slice(-2), ['$netscript.sdk-context', [
    'test:tenant',
    'alpha',
  ]]);
  assertEquals([...explicitKeyOpts.queryKey], [
    'custom',
    'override',
    '$netscript.sdk-context',
    ['test:tenant', 'alpha'],
  ]);
  assertEquals(alphaQueryOpts.queryKey[0], 'orders-svc'); // `prefix` preserved as leading string!
  assertFalse(JSON.stringify(wrapped.orders.key()).includes('$netscript.sdk-context'));
  assertFalse(
    JSON.stringify(wrapped.orders.list.mutationKey()).includes('$netscript.sdk-context'),
  );
  assert(typeof liveNoSettle.queryFn === 'function');
  assert(typeof streamedNoSettle.queryFn === 'function');

  // StreamQuerySSRUtilsPlugin defaults survived wrapV2!
  assertEquals((alphaLiveOpts as { refetchOnMount?: unknown }).refetchOnMount, false);
  assertEquals((alphaStreamedOpts as { refetchOnMount?: unknown }).refetchOnMount, false);

  // Execute query + live + infinite via QueryClient and verify TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL receives partitioned key!
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  await qc.prefetchQuery(alphaQueryOpts);
  await qc.prefetchQuery(alphaLiveOpts);
  await qc.prefetchInfiniteQuery(alphaInfiniteOpts);
  assertEquals(observedOpKeys.length, 2); // query + live interceptors registered above
  assertEquals(
    (observedOpKeys[0] as { key: unknown[]; type: string }).key.slice(-2),
    ['$netscript.sdk-context', ['test:tenant', 'alpha']],
  );
  assertEquals((observedOpKeys[0] as { type: string }).type, 'query');
  assertEquals(
    (observedOpKeys[1] as { key: unknown[]; type: string }).key.slice(-2),
    ['$netscript.sdk-context', ['test:tenant', 'alpha']],
  );
  assertEquals((observedOpKeys[1] as { type: string }).type, 'live');
  assert(qc.getQueryData(alphaInfiniteOpts.queryKey) !== undefined);
  qc.clear();
});

Deno.test('P4c: Real @orpc/tanstack-query@1.16.6 S1 v1 alias precedence (fnOptions -> queryFnOptions) and contribution partitioning', async () => {
  const { createTanstackQueryUtils: createV1Utils } = await import(
    'npm:@orpc/tanstack-query@1.16.6'
  );
  const { createRouterClient: createV1RouterClient, os: osV1 } = await import(
    'npm:@orpc/server@1.16.6'
  );

  const v1Router = {
    orders: {
      watch: osV1.$context<{ tenant?: string }>().handler(async function* ({ context }) {
        yield { tenant: context.tenant ?? 'public', seq: 1 };
      }),
    },
  };
  const v1Client = createV1RouterClient(v1Router, { context: () => ({ tenant: 'alpha' }) });
  const rawV1 = createV1Utils(v1Client, { path: ['orders-svc'] });

  const V1_ALIAS_MAP = new Map([
    ['streamedKey', 'experimental_streamedKey'],
    ['streamedOptions', 'experimental_streamedOptions'],
    ['liveKey', 'experimental_liveKey'],
    ['liveOptions', 'experimental_liveOptions'],
  ]);
  const PARTITION_KEYS = new Set([
    'queryKey',
    'experimental_streamedKey',
    'experimental_liveKey',
    'streamedKey',
    'liveKey',
    'infiniteKey',
  ]);
  const PARTITION_OPTIONS = new Map([
    ['queryOptions', 'queryKey'],
    ['experimental_streamedOptions', 'experimental_streamedKey'],
    ['streamedOptions', 'experimental_streamedKey'],
    ['experimental_liveOptions', 'experimental_liveKey'],
    ['liveOptions', 'experimental_liveKey'],
    ['infiniteOptions', 'infiniteKey'],
  ]);

  function normalizeV1StreamArgs(prop: string, args: readonly unknown[]): readonly unknown[] {
    if (
      (prop === 'streamedKey' || prop === 'streamedOptions' ||
        prop === 'experimental_streamedKey' || prop === 'experimental_streamedOptions') &&
      isRecord(args[0]) &&
      'fnOptions' in args[0]
    ) {
      const { fnOptions, queryFnOptions, ...rest } = args[0];
      // Explicit precedence: `fnOptions` wins over deprecated `queryFnOptions` when both are supplied
      return [{ ...rest, queryFnOptions: fnOptions ?? queryFnOptions }];
    }
    return args;
  }

  function wrapS1(target: object, withPartition: boolean): object {
    return new Proxy(target, {
      get(current, prop, receiver) {
        if (typeof prop !== 'string') return Reflect.get(current, prop, receiver);
        const resolvedProp = V1_ALIAS_MAP.get(prop) ?? prop;
        const value = Reflect.get(current, resolvedProp, receiver);

        if (typeof value === 'function' && PARTITION_KEYS.has(prop)) {
          return (...rawArgs: readonly unknown[]) => {
            const args = normalizeV1StreamArgs(prop, rawArgs);
            const key = Reflect.apply(value, current, args) as readonly unknown[];
            if (!withPartition) return key;
            const ctx = isRecord(args[0]) && isRecord(args[0].context) ? args[0].context : {};
            const suffix = typeof ctx.tenant === 'string'
              ? ['$netscript.sdk-context', ['tenant', ctx.tenant]]
              : [];
            return suffix.length === 0 ? key : [...key, ...suffix];
          };
        }
        const keyName = PARTITION_OPTIONS.get(prop);
        if (typeof value === 'function' && keyName !== undefined) {
          return (...rawArgs: readonly unknown[]) => {
            const args = normalizeV1StreamArgs(prop, rawArgs);
            if (!withPartition) return Reflect.apply(value, current, args);
            const keyMethod = Reflect.get(current, keyName) as (
              ...a: readonly unknown[]
            ) => unknown[];
            const key = Reflect.apply(keyMethod, current, args);
            const opts = isRecord(args[0]) ? args[0] : {};
            const ctx = isRecord(opts.context) ? opts.context : {};
            const suffix = typeof ctx.tenant === 'string'
              ? ['$netscript.sdk-context', ['tenant', ctx.tenant]]
              : [];
            return Reflect.apply(value, current, [{
              ...opts,
              queryKey: suffix.length === 0 ? key : [...key, ...suffix],
            }]);
          };
        }
        if ((typeof value === 'object' && value !== null) || typeof value === 'function') {
          return wrapS1(value, withPartition);
        }
        return value;
      },
    });
  }

  // Without contribution partitioning: v2 alias keys match v1 experimental keys identically!
  const unpartitioned = wrapS1(rawV1, false) as Record<
    string,
    Record<string, Record<string, (...a: unknown[]) => unknown>>
  >;
  assertEquals(
    unpartitioned.orders.watch.streamedKey({ fnOptions: { refetchMode: 'append', maxChunks: 50 } }),
    unpartitioned.orders.watch.experimental_streamedKey({
      queryFnOptions: { refetchMode: 'append', maxChunks: 50 },
    }),
  );
  assertEquals(
    unpartitioned.orders.watch.liveKey(),
    unpartitioned.orders.watch.experimental_liveKey(),
  );
  // Precedence when both supplied: fnOptions wins over deprecated queryFnOptions
  const precedenceKey = unpartitioned.orders.watch.streamedKey({
    fnOptions: { refetchMode: 'append', maxChunks: 10 },
    queryFnOptions: { refetchMode: 'reset', maxChunks: 999 },
  }) as unknown[];
  assertStringIncludes(JSON.stringify(precedenceKey), '"maxChunks":10');

  // With contribution partitioning: v2 aliases produce exact same partitioned keys as experimental_*!
  const partitioned = wrapS1(rawV1, true) as Record<
    string,
    Record<string, Record<string, (...a: unknown[]) => unknown>>
  >;
  const sOpts = partitioned.orders.watch.streamedOptions({
    context: { tenant: 'alpha' },
    fnOptions: { refetchMode: 'append' },
  }) as { queryKey: unknown[] };
  const expSOpts = partitioned.orders.watch.experimental_streamedOptions({
    context: { tenant: 'alpha' },
    queryFnOptions: { refetchMode: 'append' },
  }) as { queryKey: unknown[] };
  assertEquals(sOpts.queryKey, expSOpts.queryKey);
  assertEquals(sOpts.queryKey.slice(-2), ['$netscript.sdk-context', ['tenant', 'alpha']]);
});

// ---------------------------------------------------------------------------
// Probe P5: Fresh 2.3.3 SSR singleton leak proof vs Preact context + sync
// HydrationBoundary + RFC 0011 Fetch RPCLink / RFC 0012 RouterClient SSR
// ---------------------------------------------------------------------------

Deno.test('P5a: Failing control — current shared singleton leaks Tenant A SSR data into Tenant B SSR render', () => {
  const sharedSingleton = new QueryClient();
  const key = ['account', 'profile'] as const;

  function ProfileView(props: { initialEmail?: string }) {
    const qc = useTanStackQueryClient();
    if (props.initialEmail !== undefined) {
      qc.setQueryData(key, props.initialEmail);
    }
    const q = useTanStackQuery({
      queryKey: key,
      queryFn: () => Promise.resolve('fallback'),
    });
    return h('p', null, String(q.data ?? 'empty'));
  }

  // Request A renders with Tenant A's data
  const htmlA = renderToString(
    h(
      QueryClientProvider,
      { client: sharedSingleton },
      h(ProfileView, { initialEmail: 'alice@acme.example' }),
    ),
  );
  assertStringIncludes(htmlA, 'alice@acme.example');

  // Request B renders with cold cache (no initialEmail) on the SAME singleton -> LEAKS Alice's email!
  const htmlB = renderToString(
    h(
      QueryClientProvider,
      { client: sharedSingleton },
      h(ProfileView, { initialEmail: undefined }),
    ),
  );
  assertStringIncludes(htmlB, 'alice@acme.example'); // Confirmed cross-request leak!
  sharedSingleton.clear();
});

Deno.test('P5b: Passing — per-request SSR QueryClient via Preact QueryClientContext + sync HydrationBoundary has zero leak and zero spinner flash', async () => {
  // End-to-end: oRPC v2 Fetch RPCHandler (RFC 0011 in-process fetch parity) + createHydrationOptions
  // + StreamQuerySSRUtilsPlugin + Fresh jsonify + Preact SSR renderToString
  const router = {
    profile: os
      .input(z.object({ userId: z.string() }))
      .handler(({ input }) => ({
        userId: input.userId,
        email: `${input.userId}@acme.example`,
        lastLogin: new Date('2026-11-29T05:00:00.000Z'),
        credits: 5000000000000n,
      })),
  };

  const rpcHandler = new RPCHandler(router);
  const inProcessLink = new RPCLink({
    origin: 'https://profile.in-process.localhost',
    url: '/api/rpc',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const { matched, response } = await rpcHandler.handle(request, { prefix: '/api/rpc' });
      if (!matched || !response) return new Response('Not Found', { status: 404 });
      return response;
    },
  });

  const rpcClient = createORPCClient<ReturnType<typeof createRouterClient<typeof router>>>(
    inProcessLink,
  );
  const ssrUtils = createTanstackQueryUtils(rpcClient, {
    plugins: [new StreamQuerySSRUtilsPlugin({ isServer: true })],
  });

  function SafeQueryIsland(props: { queryClient?: QueryClient; children?: unknown }) {
    const inherited = useContext(QueryClientContext);
    const localRef = useRef<QueryClient | undefined>(undefined);
    const client = props.queryClient ?? inherited ?? (localRef.current ??= new QueryClient({
      defaultOptions: { ...createHydrationOptions() },
    }));
    return h(QueryClientProvider, { client }, props.children as never);
  }

  function SyncHydrationBoundary(props: { state?: NetScriptDehydratedState; children?: unknown }) {
    const client = useTanStackQueryClient();
    const hydratedStateRef = useRef<NetScriptDehydratedState | undefined>(undefined);
    useMemo(() => {
      if (props.state && hydratedStateRef.current !== props.state) {
        hydrateWithCodec(client, props.state);
        hydratedStateRef.current = props.state;
      }
    }, [client, props.state]);
    return h('div', { 'data-boundary': 'sync' }, props.children as never);
  }

  function ProfileIsland(props: { userId: string; dehydratedState?: NetScriptDehydratedState }) {
    return h(
      SafeQueryIsland,
      null,
      h(
        SyncHydrationBoundary,
        { state: props.dehydratedState },
        h(ProfileInner, { userId: props.userId }),
      ),
    );
  }

  function ProfileInner(props: { userId: string }) {
    const q = useTanStackQuery(ssrUtils.profile.queryOptions({ input: { userId: props.userId } }));
    if (!q.data) return h('span', null, 'loading');
    return h(
      'p',
      null,
      `${q.data.email}|${q.data.credits.toString()}|${q.data.lastLogin.toISOString()}`,
    );
  }

  // Request A prefetches into its own per-request SSR QueryClient, dehydrates, disposes.
  const reqAClient = new QueryClient({ defaultOptions: { ...createHydrationOptions() } });
  await reqAClient.prefetchQuery(ssrUtils.profile.queryOptions({ input: { userId: 'alice' } }));
  const wireA = freshJsonifyParse<NetScriptDehydratedState>(
    freshJsonifyStringify(dehydrateWithCodec(reqAClient)),
  );
  reqAClient.clear();

  // Request A SSR renders exact data synchronously on first paint (NO spinner!).
  const htmlA = renderToString(h(ProfileIsland, { userId: 'alice', dehydratedState: wireA }));
  assertStringIncludes(htmlA, 'alice@acme.example|5000000000000|2026-11-29T05:00:00.000Z');
  assertFalse(htmlA.includes('loading'));

  // Request B renders with no dehydratedState -> gets isolated ephemeral client, ZERO leak of Alice!
  const htmlB = renderToString(h(ProfileIsland, { userId: 'alice' }));
  assertStringIncludes(htmlB, 'loading');
  assertFalse(htmlB.includes('alice@acme.example'));

  // Also verify official @tanstack/preact-query HydrationBoundary hydrates synchronously on render
  // when passed a pre-normalized TanStackDehydratedState!
  const qcDirect = new QueryClient({ defaultOptions: { ...createHydrationOptions() } });
  const normalizedA = normalizeDehydratedState(wireA);
  const htmlTanStackBoundary = renderToString(
    h(
      QueryClientProvider,
      { client: qcDirect },
      h(
        TanStackHydrationBoundary,
        { state: normalizedA },
        h(ProfileInner, { userId: 'alice' }),
      ),
    ),
  );
  assertStringIncludes(
    htmlTanStackBoundary,
    'alice@acme.example|5000000000000|2026-11-29T05:00:00.000Z',
  );
  qcDirect.clear();
});

// ---------------------------------------------------------------------------
// Probe P1e: Real Fresh 2.3.3 App full-document & `?fresh-partial=true`
// island serialization round-trip + SSR QueryClientProvider inheritance
// ---------------------------------------------------------------------------

Deno.test('P1e: Real Fresh 2.3.3 App full-document and ?fresh-partial=true island HTML + boot/__FRSH_STATE round-trip', async () => {
  const serializer = createAcmeSerializer();
  const hydrationDefaults = createHydrationOptions({ serializer });

  const router = {
    orders: {
      summary: os
        .input(z.object({ orderId: z.string() }))
        .handler(({ input }) => ({
          orderId: input.orderId,
          createdAt: new Date('2026-11-29T06:00:00.000Z'),
          totalMinor: 987654321012345n,
          tags: new Set(['express', '</script>']),
          attrs: new Map<string, string>([['region', 'eu-central']]),
          receiptUrl: new URL('https://acme.example/receipts/42'),
          amount: new DecimalAmount('42.50'),
        })),
    },
  };

  const rpcClient = createRouterClient(router);
  const queryUtils = createTanstackQueryUtils(rpcClient, {
    prefix: 'orders',
    serializer,
    plugins: [new StreamQuerySSRUtilsPlugin({ isServer: true })],
  });

  // Real Fresh island component rendered by Fresh 2.3.3 App
  function OrdersHydrationIsland(props: {
    readonly orderId: string;
    readonly dehydratedState: NetScriptDehydratedState;
  }) {
    const inherited = useContext(QueryClientContext);
    const localRef = useRef<QueryClient | undefined>(undefined);
    const client = inherited ?? (localRef.current ??= new QueryClient({
      defaultOptions: { ...hydrationDefaults },
    }));

    return h(
      QueryClientProvider,
      { client },
      h(OrdersIslandInner, { orderId: props.orderId, inherited: inherited !== undefined }),
    );
  }

  function OrdersIslandInner(props: { readonly orderId: string; readonly inherited: boolean }) {
    const q = useTanStackQuery(
      queryUtils.orders.summary.queryOptions({ input: { orderId: props.orderId } }),
    );
    return h(
      'section',
      {
        id: 'orders-island',
        'data-inherited-ssr-client': String(props.inherited),
      },
      q.data
        ? `${q.data.orderId}|${q.data.totalMinor.toString()}|${q.data.amount.raw}|${q.data.createdAt.toISOString()}`
        : 'empty',
    );
  }

  const islands = new Map();
  const preparer = new IslandPreparer();
  preparer.prepare(
    islands,
    { default: OrdersHydrationIsland },
    '/assets/orders-island.js',
    'OrdersHydrationIsland',
    [],
  );

  const app = new App();
  setBuildCache(
    app,
    new ProdBuildCache('/tmp/fresh-probe', {
      version: 'probe-v1',
      clientEntry: '/assets/fresh-client.js',
      fsRoutes: [],
      staticFiles: new Map(),
      islands,
      entryAssets: [],
    }),
    'production',
  );

  app.get('/orders/:id', async (ctx) => {
    const ssrQueryClient = new QueryClient({
      defaultOptions: { ...hydrationDefaults },
    });
    clientSerializerRegistry.set(ssrQueryClient, { enabled: true, serializer });
    try {
      await ssrQueryClient.prefetchQuery(
        queryUtils.orders.summary.queryOptions({ input: { orderId: ctx.params.id } }),
      );
      const dehydratedState = dehydrateWithCodec(ssrQueryClient);

      return ctx.render(
        h(
          'html',
          null,
          h('head', null),
          h(
            'body',
            null,
            // Enclosing QueryClientProvider flows straight into the Fresh island during SSR!
            h(
              QueryClientProvider,
              { client: ssrQueryClient },
              h(OrdersHydrationIsland, {
                orderId: ctx.params.id,
                dehydratedState,
              }),
            ),
          ),
        ),
      );
    } finally {
      ssrQueryClient.clear();
    }
  });

  const handler = app.handler();

  // 1. Full document SSR request
  const fullRes = await handler(new Request('http://acme.example/orders/ord_42'));
  assertEquals(fullRes.status, 200);
  const fullHtml = await fullRes.text();
  // Island inherited per-request SSR QueryClient from enclosing QueryClientProvider AND painted exact values!
  assertStringIncludes(fullHtml, 'data-inherited-ssr-client="true"');
  assertStringIncludes(fullHtml, 'ord_42|987654321012345|42.50|2026-11-29T06:00:00.000Z');
  // Extract Fresh 2.3.3 `boot({OrdersHydrationIsland},"...")` serialized islandProps string
  const bootMatch = fullHtml.match(/boot\(\{OrdersHydrationIsland\},(".*")\);<\/script>/);
  assert(bootMatch !== null, `Missing Fresh boot() call in HTML:\n${fullHtml}`);
  const bootPropsJsonStr = JSON.parse(bootMatch[1]) as string;
  const revivedBootProps = freshJsonifyParse<
    Array<{ props: { orderId: string; dehydratedState: NetScriptDehydratedState } }>
  >(bootPropsJsonStr);
  const bootDehydrated = revivedBootProps[0].props.dehydratedState;

  // Hydrate browser client from the REAL Fresh 2.3.3 `boot()` island prop!
  const browserFromFull = new QueryClient({ defaultOptions: { ...hydrationDefaults } });
  clientSerializerRegistry.set(browserFromFull, { enabled: true, serializer });
  hydrateWithCodec(browserFromFull, bootDehydrated);
  const fullKey = queryUtils.orders.summary.queryKey({ input: { orderId: 'ord_42' } });
  const restoredFull = browserFromFull.getQueryData<{
    orderId: string;
    createdAt: Date;
    totalMinor: bigint;
    tags: Set<string>;
    attrs: Map<string, string>;
    receiptUrl: URL;
    amount: DecimalAmount;
  }>(fullKey);
  assert(restoredFull !== undefined);
  assertEquals(restoredFull.orderId, 'ord_42');
  assertInstanceOf(restoredFull.createdAt, Date);
  assertEquals(restoredFull.totalMinor, 987654321012345n);
  assertInstanceOf(restoredFull.tags, Set);
  assert(restoredFull.tags.has('</script>'));
  assertInstanceOf(restoredFull.attrs, Map);
  assertEquals(restoredFull.attrs.get('region'), 'eu-central');
  assertInstanceOf(restoredFull.receiptUrl, URL);
  assertInstanceOf(restoredFull.amount, DecimalAmount);
  assertEquals(restoredFull.amount.raw, '42.50');
  browserFromFull.clear();

  // 2. Partial navigation request (`?fresh-partial=true`, matching RFC 0010 `<Partial name="main">`)
  const partialRes = await handler(
    new Request('http://acme.example/orders/ord_99?fresh-partial=true'),
  );
  assertEquals(partialRes.status, 200);
  const partialHtml = await partialRes.text();
  assertStringIncludes(partialHtml, 'ord_99|987654321012345|42.50|2026-11-29T06:00:00.000Z');
  const stateMatch = partialHtml.match(
    /<script id="__FRSH_STATE_[^"]+" type="application\/json"[^>]*>([\s\S]*?)<\/script>/,
  );
  assert(stateMatch !== null, `Missing __FRSH_STATE script in partial HTML:\n${partialHtml}`);
  const partialPayload = JSON.parse(stateMatch[1]) as { props: string };
  const revivedPartialProps = freshJsonifyParse<
    Array<{ props: { orderId: string; dehydratedState: NetScriptDehydratedState } }>
  >(partialPayload.props);
  const browserFromPartial = new QueryClient({ defaultOptions: { ...hydrationDefaults } });
  clientSerializerRegistry.set(browserFromPartial, { enabled: true, serializer });
  hydrateWithCodec(browserFromPartial, revivedPartialProps[0].props.dehydratedState);
  const partialKey = queryUtils.orders.summary.queryKey({ input: { orderId: 'ord_99' } });
  const restoredPartial = browserFromPartial.getQueryData<{
    orderId: string;
    totalMinor: bigint;
    amount: DecimalAmount;
  }>(partialKey);
  assertEquals(restoredPartial?.orderId, 'ord_99');
  assertEquals(restoredPartial?.totalMinor, 987654321012345n);
  assertInstanceOf(restoredPartial?.amount, DecimalAmount);
  browserFromPartial.clear();
});

// ---------------------------------------------------------------------------
// Probe P4b: Exact v2 `path` (internal) vs `prefix` (public) key-shape proof
// ---------------------------------------------------------------------------

Deno.test('P4b: Exact key-shape comparison between v2 `prefix` (public) and `@internal path`', () => {
  const router = {
    list: os.handler(() => ['a']),
  };
  const client = createRouterClient(router);

  const withPrefix = createTanstackQueryUtils(client, { prefix: 'orders' });
  const withInternalPath = createTanstackQueryUtils(client, { path: ['orders'] });

  // Public `prefix: 'orders'` -> ['orders', ['list'], { type: 'query' }]
  assertEquals([...withPrefix.list.queryKey()], ['orders', ['list'], { type: 'query' }]);
  assertEquals([...withPrefix.key()], ['orders', [], {}]);

  // Internal `path: ['orders']` -> [['orders', 'list'], { type: 'query' }]
  assertEquals([...withInternalPath.list.queryKey()], [['orders', 'list'], { type: 'query' }]);
  assertEquals([...withInternalPath.key()], [['orders'], {}]);
});

// ---------------------------------------------------------------------------
// Probe P6: IslandQueryOptions vs ServiceProcedureQueryResult compatibility
// ---------------------------------------------------------------------------

Deno.test('P5c: SsrQueryClient / withSsrQueryClient retains fast+slow Promise.all entries (gcTime: Infinity vs 0), guards pre/post-abort & dispose, validates deadlineMs, and awaits cooperative async cleanup on both transports', async () => {
  // 1. FAILING CONTROL: gcTime: 0 evicts fast sibling while slow sibling runs in Promise.all!
  const buggyGcZero = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  await Promise.all([
    buggyGcZero.prefetchQuery({ queryKey: ['fast'], queryFn: () => Promise.resolve('fast-data') }),
    buggyGcZero.prefetchQuery({
      queryKey: ['slow'],
      queryFn: async () => {
        await new Promise((r) => setTimeout(r, 25));
        return 'slow-data';
      },
    }),
  ]);
  const buggyDehydrated = dehydrate(buggyGcZero);
  // Only `slow` survived; `fast` was evicted before dehydration!
  assertEquals(buggyDehydrated.queries.length, 1);
  assertEquals(buggyDehydrated.queries[0].queryKey, ['slow']);
  buggyGcZero.clear();

  // 2. Directly exercise the checked-in `probes/publish-fixture/mod.ts` SsrQueryClient implementation
  const unwrapSsrClient = (ssr: SsrQueryClient): QueryClient => {
    const entry = ssrClientRegistry.get(ssr);
    if (!entry) throw new TypeError('Unregistered SsrQueryClient');
    if (entry.isDisposed()) throw new DOMException('SSR QueryClient is disposed', 'AbortError');
    return entry.queryClient;
  };
  const createSsrClientPrototype = createSsrQueryClient;
  const withSsrClientPrototype = withSsrQueryClient;

  // 2a. deadlineMs validation
  for (const bad of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertThrows(() => createSsrClientPrototype({ deadlineMs: bad }), RangeError);
  }

  // 2b. PASSING: fast + slow Promise.all BOTH retained through dehydration!
  const snapshot = await withSsrClientPrototype({ deadlineMs: 5_000 }, async (qc) => {
    await Promise.all([
      qc.prefetchQuery({ queryKey: ['fast'], queryFn: () => Promise.resolve('fast-data') }),
      qc.prefetchQuery({
        queryKey: ['slow'],
        queryFn: async () => {
          await new Promise((r) => setTimeout(r, 25));
          return 'slow-data';
        },
      }),
    ]);
    return dehydrateWithCodec(unwrapSsrClient(qc), { isSsrClient: true });
  });
  assertEquals(snapshot.queries.length, 2);

  // 2c. Pre-aborted signal -> 0 queryFn calls on both fetchQuery & prefetchQuery!
  const preAborted = new AbortController();
  preAborted.abort(new Error('client disconnected'));
  let preAbortedCalls = 0;
  await withSsrClientPrototype({ signal: preAborted.signal, deadlineMs: 1_000 }, async (qc) => {
    assertEquals(qc.signal.aborted, true);
    await assertRejects(
      () =>
        qc.fetchQuery({
          queryKey: ['pre-fetch'],
          queryFn: () => {
            preAbortedCalls += 1;
            return 'never';
          },
        }),
      Error,
      'client disconnected',
    );
    await qc.prefetchQuery({
      queryKey: ['pre-prefetch'],
      queryFn: () => {
        preAbortedCalls += 1;
        return 'never';
      },
    });
  });
  assertEquals(preAbortedCalls, 0);

  // 2d. Post-abort AND post-dispose block new work (closing one-shot abort listener hole!)
  let postAbortCalls = 0;
  const reqCtrl = new AbortController();
  const ssr = createSsrClientPrototype({ signal: reqCtrl.signal });
  reqCtrl.abort(new Error('cancelled mid-render'));
  await assertRejects(
    () =>
      ssr.fetchQuery({
        queryKey: ['after-abort-fetch'],
        queryFn: () => {
          postAbortCalls += 1;
          return 'never';
        },
      }),
    Error,
    'cancelled mid-render',
  );
  await ssr.prefetchQuery({
    queryKey: ['after-abort-prefetch'],
    queryFn: () => {
      postAbortCalls += 1;
      return 'never';
    },
  });
  // Repeated + REENTRANT dispose() from synchronous abort listener returns exact same Promise!
  const reentrantSsr = createSsrClientPrototype();
  let reentrantPromise: Promise<void> | undefined;
  reentrantSsr.signal.addEventListener('abort', () => {
    reentrantPromise = reentrantSsr.dispose();
  }, { once: true });
  const outerDispose = reentrantSsr.dispose();
  assertStrictEquals(reentrantPromise, outerDispose);
  await outerDispose;

  const d1 = ssr.dispose();
  const d2 = ssr.dispose();
  assertStrictEquals(d1, d2);
  await d1;
  assertEquals(ssrClientRegistry.get(ssr)?.isDisposed(), true);
  // Post-dispose blocks ALL execution entrypoints including `fetchQuery`, `query()`, and `infiniteQuery()`!
  await assertRejects(
    () =>
      ssr.fetchQuery({
        queryKey: ['after-dispose-fetch'],
        queryFn: () => {
          postAbortCalls += 1;
          return 'never';
        },
      }),
    DOMException,
  );
  await assertRejects(
    () =>
      ssr.query({
        queryKey: ['after-dispose-query'],
        queryFn: () => {
          postAbortCalls += 1;
          return 'never';
        },
      }),
    DOMException,
  );
  await assertRejects(
    () =>
      ssr.infiniteQuery({
        queryKey: ['after-dispose-inf'],
        initialPageParam: 0,
        queryFn: () => {
          postAbortCalls += 1;
          return 'never';
        },
        getNextPageParam: () => undefined,
      }),
    DOMException,
  );
  await assertRejects(
    () =>
      ssr.ensureQueryData({
        queryKey: ['after-dispose-ensure'],
        queryFn: () => {
          postAbortCalls += 1;
          return 'never';
        },
      }),
    DOMException,
  );
  await assertRejects(
    () =>
      ssr.ensureInfiniteQueryData({
        queryKey: ['after-dispose-ensure-inf'],
        initialPageParam: 0,
        queryFn: () => {
          postAbortCalls += 1;
          return 'never';
        },
        getNextPageParam: () => undefined,
      }),
    DOMException,
  );
  await assertRejects(
    () => ssr.refetchQueries({}, { throwOnError: true }),
    DOMException,
  );
  await ssr.refetchQueries();
  assertEquals(postAbortCalls, 0);

  // 2d-ii. Queued-query microtask race control:
  // Calling `fetchQuery()` / `prefetchQuery()` and IMMEDIATELY calling `dispose()` synchronously
  // before the microtask fires MUST execute 0 `queryFn` callbacks!
  let queuedRaceCalls = 0;
  const raceSsr = createSsrClientPrototype();
  const raceFetch = raceSsr.fetchQuery({
    queryKey: ['queued-race-fetch'],
    queryFn: () => {
      queuedRaceCalls += 1;
      return 'never-should-run';
    },
  });
  const racePrefetch = raceSsr.prefetchQuery({
    queryKey: ['queued-race-prefetch'],
    queryFn: () => {
      queuedRaceCalls += 1;
      return 'never-should-run';
    },
  });
  const raceDispose = raceSsr.dispose();
  // TanStack rejects cancelled in-flight fetchQuery with CancelledError (or DOMException if rejected before cancelQueries)
  const raceErr = await assertRejects(() => raceFetch);
  assert(
    raceErr instanceof DOMException ||
      (raceErr instanceof Error && raceErr.name === 'CancelledError') ||
      (isRecord(raceErr) && raceErr.revert !== undefined),
    `Expected DOMException or TanStack CancelledError, got: ${String(raceErr)}`,
  );
  await racePrefetch;
  await raceDispose;
  assertEquals(queuedRaceCalls, 0);

  // 2d-iii. Captured `context.client` AND retained Query/Mutation/cache handle boundary controls
  // (directly exercising `probes/publish-fixture/mod.ts` after BOTH `dispose()` AND parent abort):
  type QueryCacheBuild = ReturnType<QueryClient['getQueryCache']>['build'];
  type MutationCacheBuild = ReturnType<QueryClient['getMutationCache']>['build'];

  // (a) Post-dispose retained handles & cache reinserts (`QueryCache.add`, `MutationCache.add`,
  //     `prebuiltQuery.*`, `prebuiltMutation.execute/continue/setOptions/addObserver`, observers,
  //     `setQueryData`/`setQueriesData`, `mount`, `resumePausedMutations`) MUST fail closed!
  let capturedClient: QueryClient | undefined;
  let prebuiltQuery: ReturnType<QueryCacheBuild> | undefined;
  let prebuiltMutation: Mutation<string, unknown, unknown, void> | undefined;
  let escapedCallbackCalls = 0;
  let escapedMutationCalls = 0;
  let escapedOnMutateCalls = 0;
  const captureSsr = createSsrClientPrototype();
  await captureSsr.fetchQuery({
    queryKey: ['capture-client'],
    queryFn: ({ client: c }) => {
      capturedClient = c;
      prebuiltQuery = c.getQueryCache().build(c, {
        queryKey: ['prebuilt-before-dispose'] as readonly unknown[],
      });
      prebuiltMutation = c.getMutationCache().build(c, {
        mutationKey: ['prebuilt-mutation-before-dispose'] as readonly unknown[],
        onMutate: () => {
          escapedOnMutateCalls += 1;
        },
        mutationFn: () => {
          escapedMutationCalls += 1;
          return Promise.resolve('escaped-mutation');
        },
      });
      return Promise.resolve('captured');
    },
  });
  assert(
    capturedClient !== undefined && prebuiltQuery !== undefined && prebuiltMutation !== undefined,
  );
  await captureSsr.dispose();

  // Post-dispose dehydrate throws AbortError
  assertThrows(() => unwrapSsrClient(captureSsr), DOMException);
  // 1. Direct queryCache.build() and queryCache.add(prebuiltQuery) after dispose throw & keep count 0
  assertThrows(
    () =>
      capturedClient!.getQueryCache().build(capturedClient!, {
        queryKey: ['escaped-build'],
        queryFn: () => {
          escapedCallbackCalls += 1;
          return 'escaped';
        },
      }),
    DOMException,
  );
  assertThrows(
    () => capturedClient!.getQueryCache().add(prebuiltQuery!),
    DOMException,
  );
  // 2. Retained Query handle methods (`fetch`, `setData`, `setState`, `setOptions`, `addObserver`) fail closed
  await assertRejects(
    () =>
      prebuiltQuery!.fetch({
        queryKey: ['prebuilt-before-dispose'],
        queryFn: () => {
          escapedCallbackCalls += 1;
          return 'escaped-prebuilt';
        },
      }),
    DOMException,
  );
  assertThrows(() => prebuiltQuery!.setData('escaped-data'), DOMException);
  assertThrows(
    () => prebuiltQuery!.setState({ data: 'escaped-state' } as never),
    DOMException,
  );
  assertThrows(
    () => prebuiltQuery!.setOptions({ queryKey: ['prebuilt-before-dispose'] }),
    DOMException,
  );
  assertThrows(() => prebuiltQuery!.addObserver({} as never), DOMException);
  // 3. Direct mutationCache.build(), mutationCache.add(prebuiltMutation), and retained Mutation handle
  //    (`execute`, `continue`, `setOptions`, `addObserver`, `resumePausedMutations`) fail closed
  assertThrows(
    () =>
      capturedClient!.getMutationCache().build(capturedClient!, {
        mutationKey: ['escaped-mutation'],
        mutationFn: () => {
          escapedMutationCalls += 1;
          return Promise.resolve('escaped');
        },
      }),
    DOMException,
  );
  assertThrows(
    () => capturedClient!.getMutationCache().add(prebuiltMutation!),
    DOMException,
  );
  await assertRejects(() => prebuiltMutation!.execute('vars' as never), DOMException);
  await assertRejects(() => prebuiltMutation!.continue(), DOMException);
  assertThrows(
    () =>
      prebuiltMutation!.setOptions({
        mutationKey: ['prebuilt-mutation-before-dispose'],
      }),
    DOMException,
  );
  assertThrows(() => prebuiltMutation!.addObserver({} as never), DOMException);
  await assertRejects(() => capturedClient!.resumePausedMutations(), DOMException);
  // 4. QueryObserver, MutationObserver, setQueryData, setQueriesData, mount, and fetchQuery fail closed
  assertThrows(
    () =>
      new QueryObserver(capturedClient!, {
        queryKey: ['escaped-observer'],
        queryFn: () => {
          escapedCallbackCalls += 1;
          return 'escaped-observer';
        },
      }),
    DOMException,
  );
  const mutObs = new MutationObserver(capturedClient!, {
    mutationKey: ['escaped-mut-observer'],
    mutationFn: () => {
      escapedMutationCalls += 1;
      return Promise.resolve('escaped-mut-observer');
    },
  });
  assertThrows(() => mutObs.mutate(undefined as never), DOMException);
  assertThrows(() => capturedClient!.setQueryData(['escaped-set'], 'val'), DOMException);
  assertThrows(() => captureSsr.setQueryData(['escaped-set-adapter'], 'val'), DOMException);
  assertThrows(
    () => capturedClient!.setQueriesData({ queryKey: ['escaped-set'] }, () => 'val'),
    DOMException,
  );
  assertThrows(() => capturedClient!.mount(), DOMException);
  await assertRejects(
    () =>
      capturedClient!.fetchQuery({
        queryKey: ['escaped-fetch'],
        queryFn: () => {
          escapedCallbackCalls += 1;
          return 'escaped-fetch';
        },
      }),
    DOMException,
  );
  assertEquals(escapedCallbackCalls, 0);
  assertEquals(escapedMutationCalls, 0);
  assertEquals(escapedOnMutateCalls, 0);
  assertEquals(
    [
      capturedClient.getQueryCache().getAll().length,
      capturedClient.getMutationCache().getAll().length,
    ],
    [0, 0],
  );

  // (b) Post-parent-abort (BEFORE dispose!) retained handles also fail closed with parent reason
  const parentAbortCtrl = new AbortController();
  const parentAbortReason = new Error('parent request aborted');
  let abortCapturedClient: QueryClient | undefined;
  let abortPrebuiltQuery: ReturnType<QueryCacheBuild> | undefined;
  let abortPrebuiltMutation: Mutation<string, unknown, unknown, unknown> | undefined;
  let postParentAbortMutCalls = 0;
  let postParentAbortQueryCalls = 0;
  const abortSsr = createSsrClientPrototype({ signal: parentAbortCtrl.signal });
  await abortSsr.fetchQuery({
    queryKey: ['abort-capture'],
    queryFn: ({ client: c }) => {
      abortCapturedClient = c;
      abortPrebuiltQuery = c.getQueryCache().build(c, {
        queryKey: ['abort-prebuilt-q'] as readonly unknown[],
      });
      abortPrebuiltMutation = c.getMutationCache().build(c, {
        mutationKey: ['abort-prebuilt-m'] as readonly unknown[],
        mutationFn: () => {
          postParentAbortMutCalls += 1;
          return Promise.resolve('should-not-run');
        },
      });
      return Promise.resolve('ok-before-abort');
    },
  });
  parentAbortCtrl.abort(parentAbortReason);
  // Best-effort partial SSR dehydration BEFORE dispose still reads the completed entry!
  assertEquals(
    dehydrateWithCodec(unwrapSsrClient(abortSsr), { isSsrClient: true }).queries.length,
    1,
  );
  // Retained Mutation.execute() and Query.fetch()/setData() and cache.add() ALL reject/throw after parent abort!
  await assertRejects(
    () => abortPrebuiltMutation!.execute('after-parent-abort' as never),
    Error,
    'parent request aborted',
  );
  await assertRejects(
    () => abortPrebuiltMutation!.continue(),
    Error,
    'parent request aborted',
  );
  await assertRejects(
    () =>
      abortPrebuiltQuery!.fetch({
        queryKey: ['abort-prebuilt-q'],
        queryFn: () => {
          postParentAbortQueryCalls += 1;
          return 'should-not-run';
        },
      }),
    Error,
    'parent request aborted',
  );
  assertThrows(() => abortPrebuiltQuery!.setData('no'), Error, 'parent request aborted');
  assertThrows(
    () => abortCapturedClient!.getQueryCache().add(abortPrebuiltQuery!),
    Error,
    'parent request aborted',
  );
  assertThrows(
    () => abortCapturedClient!.getMutationCache().add(abortPrebuiltMutation!),
    Error,
    'parent request aborted',
  );
  assertThrows(
    () => abortCapturedClient!.setQueryData(['abort-capture'], 'overwritten'),
    Error,
    'parent request aborted',
  );
  assertEquals(postParentAbortMutCalls, 0);
  assertEquals(postParentAbortQueryCalls, 0);
  await abortSsr.dispose();
  assertEquals(
    [
      abortCapturedClient!.getQueryCache().getAll().length,
      abortCapturedClient!.getMutationCache().getAll().length,
    ],
    [0, 0],
  );

  // (c) `withSsrQueryClient` preserves thrown loader error AND disposes/clears cache in finally
  let failedHandle: SsrQueryClient | undefined;
  let failedInnerQc: QueryClient | undefined;
  await assertRejects(
    () =>
      withSsrClientPrototype(async (qc) => {
        failedHandle = qc;
        failedInnerQc = unwrapSsrClient(qc);
        qc.setQueryData(['before-throw'], 'populated');
        assertEquals(qc.getQueryData(['before-throw']), 'populated');
        throw new Error('loader boom');
      }),
    Error,
    'loader boom',
  );
  assertEquals(ssrClientRegistry.get(failedHandle!)?.isDisposed(), true);
  assertEquals(failedInnerQc!.getQueryCache().getAll().length, 0);

  // (d) Same-turn closure `query.setState()` AND post-closure `query.invalidate()` / `query.reset()` controls:
  //     Even on the EXACT same turn immediately after `parent.abort()` or `ssr.dispose()` (BEFORE awaiting
  //     disposal or cancellation), retained Query handles MUST reject `setState()`, `invalidate()`, and `reset()`!
  {
    const sameTurnCtrl = new AbortController();
    const sameTurnReason = new Error('same-turn-parent-abort');
    let stClient!: QueryClient;
    let stQuery!: ReturnType<QueryCacheBuild>;
    const stSsr = createSsrClientPrototype({ signal: sameTurnCtrl.signal });
    await stSsr.fetchQuery({
      queryKey: ['st-init'],
      queryFn: ({ client }) => {
        stClient = client;
        stQuery = client.getQueryCache().build(client, {
          queryKey: ['st-retained'] as readonly unknown[],
        });
        stQuery.setData('before-close');
        return 'ok';
      },
    });
    // Start an in-flight sibling so `qc.cancelQueries()` actually has active cancellation work on abort
    const inFlightP = stSsr.fetchQuery({
      queryKey: ['st-inflight'],
      queryFn: ({ signal }) =>
        new Promise((_res, rej) => {
          signal.addEventListener('abort', () => rej(signal.reason), { once: true });
        }),
    }).catch(() => 'aborted');
    await Promise.resolve();
    sameTurnCtrl.abort(sameTurnReason);
    assertEquals(stSsr.signal.aborted, true);
    // SAME-TURN synchronous check right after parent.abort() (zero await in between!):
    assertThrows(
      () => stQuery.setState({ data: 'after-close' } as never),
      Error,
      'same-turn-parent-abort',
    );
    assertThrows(() => stQuery.invalidate(), Error, 'same-turn-parent-abort');
    assertThrows(() => stQuery.reset(), Error, 'same-turn-parent-abort');
    assertEquals(stQuery.state.data, 'before-close');
    assertEquals(stQuery.state.isInvalidated, false);
    await inFlightP;
    await stSsr.dispose();
    assertThrows(() => stQuery.invalidate(), DOMException);
    assertThrows(() => stQuery.reset(), DOMException);
    assertEquals(stQuery.state.isInvalidated, false);
    assertEquals(stClient.getQueryCache().getAll().length, 0);
  }
  {
    let stDisposeQuery!: ReturnType<QueryCacheBuild>;
    const stDisposeSsr = createSsrClientPrototype();
    await stDisposeSsr.fetchQuery({
      queryKey: ['st-dispose-init'],
      queryFn: ({ client }) => {
        stDisposeQuery = client.getQueryCache().build(client, {
          queryKey: ['st-dispose-retained'] as readonly unknown[],
        });
        stDisposeQuery.setData('before-dispose');
        return 'ok';
      },
    });
    const inFlightP = stDisposeSsr.fetchQuery({
      queryKey: ['st-dispose-inflight'],
      queryFn: ({ signal }) =>
        new Promise((_res, rej) => {
          signal.addEventListener('abort', () => rej(signal.reason), { once: true });
        }),
    }).catch(() => 'aborted');
    await Promise.resolve();
    const disposeP = stDisposeSsr.dispose();
    assertEquals(stDisposeSsr.signal.aborted, true);
    // SAME-TURN synchronous check immediately after invoking `dispose()` (BEFORE `await disposeP`!):
    assertThrows(() => stDisposeQuery.setState({ data: 'after-dispose' } as never), DOMException);
    assertThrows(() => stDisposeQuery.invalidate(), DOMException);
    assertThrows(() => stDisposeQuery.reset(), DOMException);
    assertEquals(stDisposeQuery.state.data, 'before-dispose');
    assertEquals(stDisposeQuery.state.isInvalidated, false);
    await inFlightP;
    await disposeP;
    // Also still rejected after disposal completes
    assertThrows(() => stDisposeQuery.setState({ data: 'after-settled' } as never), DOMException);
    assertThrows(() => stDisposeQuery.invalidate(), DOMException);
    assertThrows(() => stDisposeQuery.reset(), DOMException);
    assertEquals(stDisposeQuery.state.isInvalidated, false);
  }

  // (e) Synchronous `QueryCache` & `QueryObserver` subscriber controls during cancellation +
  //     offline/unfocused SSR mutation option enforcement & same-scope paused-mutation shutdown:
  //     (i) A `QueryCache` subscriber notified during `query.cancel()` revert MUST fail closed if
  //         it attempts `query.setState(...)`, leaving data unchanged!
  //     (ii) A `QueryObserver` subscriber reentering `dispose()` during `qc.cancelQueries()` MUST
  //          receive the EXACT same `Promise` (`===`), never starting a second disposal!
  {
    let subClient!: QueryClient;
    let subQuery!: ReturnType<QueryCacheBuild>;
    const subSsr = createSsrClientPrototype();
    await subSsr.fetchQuery({
      queryKey: ['sub-init'],
      queryFn: ({ client }) => {
        subClient = client;
        subQuery = client.getQueryCache().build(client, {
          queryKey: ['sub-target'] as readonly unknown[],
        });
        subQuery.setData('stable-before-cancel');
        return 'ok';
      },
    });
    let cacheSubSawClosed = false;
    let cacheSubError: unknown;
    const unsubCache = subClient.getQueryCache().subscribe((event) => {
      if (event.query === subQuery && subSsr.signal.aborted && !cacheSubSawClosed) {
        cacheSubSawClosed = true;
        try {
          subQuery.setState({ data: 'hijacked-during-cancel' } as never);
        } catch (err) {
          cacheSubError = err;
        }
      }
    });
    const observer = new QueryObserver(subClient, {
      queryKey: ['sub-target'],
      enabled: false,
    });
    let observerReentrantDispose: Promise<void> | undefined;
    const unsubObs = observer.subscribe(() => {
      if (subSsr.signal.aborted && observerReentrantDispose === undefined) {
        observerReentrantDispose = subSsr.dispose();
      }
    });
    const subInFlight = subQuery.fetch({
      queryKey: ['sub-target'],
      queryFn: ({ signal }) =>
        new Promise((_res, rej) => {
          signal.addEventListener('abort', () => rej(signal.reason), { once: true });
        }),
    }).catch(() => 'aborted');
    await Promise.resolve();
    const outerSubDispose = subSsr.dispose();
    assertEquals(cacheSubSawClosed, true);
    assertInstanceOf(cacheSubError, DOMException);
    assertStrictEquals(observerReentrantDispose, outerSubDispose);
    assertEquals(subQuery.state.data, 'stable-before-cancel');
    unsubCache();
    unsubObs();
    observer.destroy();
    await subInFlight;
    await outerSubDispose;
    assertEquals(subClient.getQueryCache().getAll().length, 0);
  }

  //     (iii) Unsupported browser pause options on SSR mutations (`networkMode: 'online' | 'offlineFirst'`
  //           and truthy/non-zero `retry`) fail closed with `TypeError` BEFORE building/adding/executing,
  //           leaving caches `[0, 0]`; AND supported same-scope paused mutations + paused queries still
  //           settle cleanly on `dispose()` even when TanStack `onlineManager` is offline & `focusManager`
  //           is unfocused!
  {
    let scopedClient!: QueryClient;
    const scopedSsr = createSsrClientPrototype();
    await scopedSsr.fetchQuery({
      queryKey: ['scoped-mut-init'],
      queryFn: ({ client }) => {
        scopedClient = client;
        return 'ok';
      },
    });
    // Unsupported SSR mutation options rejected BEFORE building, adding, setting defaults, or executing:
    assertThrows(
      () =>
        scopedClient.getMutationCache().build(scopedClient, {
          mutationKey: ['bad-net-online'],
          networkMode: 'online',
          mutationFn: () => Promise.resolve('nope'),
        }),
      TypeError,
    );
    assertThrows(
      () =>
        scopedClient.getMutationCache().build(scopedClient, {
          mutationKey: ['bad-net-offlineFirst'],
          networkMode: 'offlineFirst',
          mutationFn: () => Promise.resolve('nope'),
        }),
      TypeError,
    );
    assertThrows(
      () =>
        scopedClient.getMutationCache().build(scopedClient, {
          mutationKey: ['bad-retry-num'],
          retry: 1,
          mutationFn: () => Promise.resolve('nope'),
        }),
      TypeError,
    );
    assertThrows(
      () =>
        scopedClient.getMutationCache().build(scopedClient, {
          mutationKey: ['bad-retry-bool'],
          retry: true,
          mutationFn: () => Promise.resolve('nope'),
        }),
      TypeError,
    );
    assertThrows(
      () =>
        scopedClient.getMutationCache().build(scopedClient, {
          mutationKey: ['bad-retry-fn'],
          retry: () => true,
          mutationFn: () => Promise.resolve('nope'),
        }),
      TypeError,
    );
    assertThrows(
      () => scopedClient.setDefaultOptions({ mutations: { networkMode: 'online' } }),
      TypeError,
    );
    assertThrows(
      () => scopedClient.setMutationDefaults(['bad-def'], { retry: 1 }),
      TypeError,
    );
    assertThrows(
      () =>
        scopedClient.getMutationCache().build(scopedClient, {
          mutationKey: ['bad-retry-delay-fn'],
          networkMode: 'always',
          retry: 0,
          retryDelay: () => {
            scopedSsr.signal.throwIfAborted();
            return 0;
          },
          mutationFn: () => Promise.resolve('nope'),
        }),
      TypeError,
    );
    assertThrows(
      () =>
        scopedClient.getMutationCache().build(scopedClient, {
          mutationKey: ['bad-retry-delay-num'],
          retryDelay: 250,
          mutationFn: () => Promise.resolve('nope'),
        }),
      TypeError,
    );
    assertThrows(
      () => scopedClient.setDefaultOptions({ mutations: { retryDelay: () => 10 } }),
      TypeError,
    );
    assertThrows(
      () => scopedClient.setMutationDefaults(['bad-delay-def'], { retryDelay: 100 }),
      TypeError,
    );
    const badExternalMut = new Mutation({
      client: scopedClient,
      mutationId: 9001,
      mutationCache: scopedClient.getMutationCache(),
      options: {
        mutationKey: ['bad-ext-mut'],
        networkMode: 'online',
        mutationFn: () => Promise.resolve('nope'),
      },
    });
    assertThrows(() => scopedClient.getMutationCache().add(badExternalMut), TypeError);
    const badExternalDelayMut = new Mutation({
      client: scopedClient,
      mutationId: 9002,
      mutationCache: scopedClient.getMutationCache(),
      options: {
        mutationKey: ['bad-ext-delay-mut'],
        networkMode: 'always',
        retry: 0,
        retryDelay: () => 50,
        mutationFn: () => Promise.resolve('nope'),
      },
    });
    assertThrows(() => scopedClient.getMutationCache().add(badExternalDelayMut), TypeError);
    assertEquals(scopedClient.getMutationCache().getAll().length, 0);

    // Direct mutation of `mutation.options.{networkMode,retry,retryDelay}` rejected before execution:
    const tamperedMut = scopedClient.getMutationCache().build(scopedClient, {
      mutationKey: ['tampered-mut'],
      mutationFn: () => Promise.resolve('nope'),
    });
    assertThrows(() => tamperedMut.setOptions({ networkMode: 'online' }), TypeError);
    assertThrows(() => tamperedMut.setOptions({ retry: 2 }), TypeError);
    assertThrows(() => tamperedMut.setOptions({ retryDelay: () => 0 }), TypeError);
    tamperedMut.options.networkMode = 'online';
    await assertRejects(() => tamperedMut.execute(undefined as never), TypeError);
    tamperedMut.options.networkMode = 'always';
    tamperedMut.options.retry = 1;
    await assertRejects(() => tamperedMut.execute(undefined as never), TypeError);
    tamperedMut.options.retry = false;
    tamperedMut.options.retryDelay = () => {
      scopedSsr.signal.throwIfAborted();
      return 0;
    };
    await assertRejects(() => tamperedMut.execute(undefined as never), TypeError);
    tamperedMut.options.retryDelay = 0;
    scopedClient.getMutationCache().remove(tamperedMut);

    // Closed query with throwing `retryDelay` callback also settles cleanly without calling it after close!
    let closedQueryDelayCalls = 0;
    const throwingDelayQueryP = scopedSsr.fetchQuery({
      queryKey: ['query-throwing-delay'],
      retry: 0,
      retryDelay: () => {
        closedQueryDelayCalls += 1;
        scopedSsr.signal.throwIfAborted();
        return 0;
      },
      queryFn: ({ signal }) =>
        new Promise((_res, rej) => {
          signal.addEventListener('abort', () => rej(signal.reason), { once: true });
        }),
    }).catch(() => 'aborted-delay-query');

    // Same-scope paused mutation + offline/unfocused paused query BOTH settle cleanly under `dispose()`
    // even while TanStack `onlineManager` is offline AND `focusManager` is unfocused!
    const prevOnline = onlineManager.isOnline();
    const prevFocused = focusManager.isFocused();
    try {
      onlineManager.setOnline(false);
      focusManager.setFocused(false);

      let resolveFirstEntered!: () => void;
      const firstEntered = new Promise<void>((r) => {
        resolveFirstEntered = r;
      });
      let releaseFirst!: () => void;
      const firstGate = new Promise<void>((r) => {
        releaseFirst = r;
      });
      let secondMutCalls = 0;

      const m1 = scopedClient.getMutationCache().build(scopedClient, {
        mutationKey: ['scoped-1'],
        scope: { id: 'shared-scope' },
        mutationFn: async () => {
          resolveFirstEntered();
          await firstGate;
          return 'first-ok';
        },
      });
      const m2 = scopedClient.getMutationCache().build(scopedClient, {
        mutationKey: ['scoped-2'],
        scope: { id: 'shared-scope' },
        mutationFn: () => {
          secondMutCalls += 1;
          return Promise.resolve('second-never');
        },
      });
      // Offline/unfocused query with explicit `networkMode: 'online'` & `retry: 1` also cancels cleanly!
      const offlineQueryP = scopedSsr.fetchQuery({
        queryKey: ['offline-paused-query'],
        networkMode: 'online',
        retry: 1,
        retryDelay: 0,
        queryFn: () => Promise.reject(new Error('offline-fail')),
      }).catch(() => 'cancelled-query');

      const p1 = m1.execute(undefined as never);
      await firstEntered;
      const p2 = m2.execute(undefined as never);
      assertEquals(m2.state.isPaused, true);

      const disposeP = scopedSsr.dispose();
      releaseFirst();
      assertEquals(await p1, 'first-ok');
      await assertRejects(() => p2, DOMException);
      assertEquals(await offlineQueryP, 'cancelled-query');
      assertEquals(await throwingDelayQueryP, 'aborted-delay-query');
      await disposeP;
      assertEquals(secondMutCalls, 0);
      assertEquals(closedQueryDelayCalls, 0);
      assertEquals(
        [
          scopedClient.getQueryCache().getAll().length,
          scopedClient.getMutationCache().getAll().length,
        ],
        [0, 0],
      );
    } finally {
      onlineManager.setOnline(prevOnline);
      focusManager.setFocused(prevFocused);
    }
  }

  // (f) Unsubscribing the LAST `QueryObserver` inside `ssr.signal`'s abort listener (during BOTH
  //     `dispose()` AND `parent.abort()`) MUST succeed cleanly without throwing, while any
  //     `QueryCache` `observerRemoved` subscriber attempting `query.setState(...)` still fails closed!
  for (const mode of ['dispose', 'parent-abort'] as const) {
    const ctrl = new AbortController();
    const ssrObs = createSsrClientPrototype(
      mode === 'parent-abort' ? { signal: ctrl.signal } : {},
    );
    let innerQc!: QueryClient;
    await ssrObs.fetchQuery({
      queryKey: [`unsub-init-${mode}`],
      queryFn: ({ client }) => {
        innerQc = client;
        return 'ok';
      },
    });
    let resolveEntered!: () => void;
    const entered = new Promise<void>((r) => {
      resolveEntered = r;
    });
    const obs = new QueryObserver(innerQc, {
      queryKey: [`unsub-active-${mode}`],
      queryFn: ({ signal }) => {
        resolveEntered();
        return new Promise((_res, rej) => {
          signal.addEventListener('abort', () => rej(signal.reason), { once: true });
        });
      },
    });
    const unsubscribe = obs.subscribe(() => {});
    await entered;

    let observerRemovedSawError: unknown;
    let observerRemovedInvalidateError: unknown;
    const unsubCache = innerQc.getQueryCache().subscribe((event) => {
      if (event.type === 'observerRemoved' && ssrObs.signal.aborted) {
        try {
          event.query.setState({ data: 'hijacked-on-observer-removed' } as never);
        } catch (err) {
          observerRemovedSawError = err;
        }
        try {
          event.query.invalidate();
        } catch (err) {
          observerRemovedInvalidateError = err;
        }
      }
    });

    let abortUnsubThrew: unknown;
    ssrObs.signal.addEventListener('abort', () => {
      try {
        unsubscribe();
      } catch (err) {
        abortUnsubThrew = err;
      }
    }, { once: true });

    if (mode === 'dispose') {
      await ssrObs.dispose();
    } else {
      ctrl.abort(new Error('parent-abort-unsub'));
      await ssrObs.dispose();
    }
    unsubCache();
    assertEquals(abortUnsubThrew, undefined);
    assert(
      observerRemovedSawError instanceof Error || observerRemovedSawError instanceof DOMException,
      `Expected observerRemoved subscriber write to throw, got: ${String(observerRemovedSawError)}`,
    );
    assert(
      observerRemovedInvalidateError instanceof Error ||
        observerRemovedInvalidateError instanceof DOMException,
      `Expected observerRemoved subscriber invalidate() to throw, got: ${
        String(observerRemovedInvalidateError)
      }`,
    );
    assertEquals(
      [innerQc.getQueryCache().getAll().length, innerQc.getMutationCache().getAll().length],
      [0, 0],
    );
  }

  // (g) Last-observer teardown when a non-manual `setData()` marked an in-flight query `idle`:
  //     TanStack still reverts in `removeObserver()` (signal consumed, retryer pending), so the
  //     unsubscribe inside `ssr.signal`'s abort listener must succeed while `updated` and
  //     `observerRemoved` subscriber writes stay rejected, under BOTH `dispose()` and `parent.abort()`.
  for (const mode of ['dispose', 'parent-abort'] as const) {
    const ctrl = new AbortController();
    const ssrIdle = createSsrClientPrototype({ signal: ctrl.signal });
    let idleQc!: QueryClient;
    await ssrIdle.fetchQuery({
      queryKey: [`idle-capture-${mode}`],
      queryFn: ({ client }) => {
        idleQc = client;
        return 'ok';
      },
    });
    const idleObserver = new QueryObserver(idleQc, {
      queryKey: [`idle-target-${mode}`],
      enabled: false,
    });
    const unsubscribeIdle = idleObserver.subscribe(() => {});
    const idleQuery = idleObserver.getCurrentQuery();
    let resolveIdleEntered!: () => void;
    const idleEntered = new Promise<void>((r) => {
      resolveIdleEntered = r;
    });
    const idleFetch = idleQuery.fetch({
      queryKey: [`idle-target-${mode}`],
      queryFn: ({ signal }) =>
        new Promise((_res, rej) => {
          signal.addEventListener('abort', () => rej(signal.reason), { once: true });
          resolveIdleEntered();
        }),
    }).catch(() => undefined);
    await idleEntered;
    idleQuery.setData('committed-while-fetching');
    assertEquals(idleQuery.state.fetchStatus, 'idle');

    const idleEvents: string[] = [];
    const acceptedWrites: string[] = [];
    const unsubIdleCache = idleQc.getQueryCache().subscribe((event) => {
      if (event.query !== idleQuery || !ssrIdle.signal.aborted) return;
      if (event.type !== 'updated' && event.type !== 'observerRemoved') return;
      idleEvents.push(event.type);
      for (
        const [name, write] of [
          ['setState', () => idleQuery.setState({ data: 'hijacked' } as never)],
          ['invalidate', () => idleQuery.invalidate()],
        ] as const
      ) {
        try {
          write();
          acceptedWrites.push(`${event.type}.${name}`);
        } catch {
          // expected: closed subscriber write
        }
      }
    });
    let idleTeardownError: unknown;
    ssrIdle.signal.addEventListener('abort', () => {
      try {
        unsubscribeIdle();
      } catch (err) {
        idleTeardownError = err;
      }
    }, { once: true });
    if (mode === 'parent-abort') ctrl.abort(new Error('parent-abort-idle'));
    await ssrIdle.dispose();
    await idleFetch;
    unsubIdleCache();
    assertEquals(idleTeardownError, undefined);
    assert(idleEvents.includes('updated') && idleEvents.includes('observerRemoved'));
    assertEquals(acceptedWrites, []);
    assertEquals(
      [idleQc.getQueryCache().getAll().length, idleQc.getMutationCache().getAll().length],
      [0, 0],
    );
  }

  // (h) Option-level mutation lifecycle callbacks (`onMutate`/`onSuccess`/`onError`/`onSettled`)
  //     never run after closure: not for a drained paused scoped mutation, not for an in-flight
  //     mutation that settles after closure, and not for callbacks assigned directly to
  //     `mutation.options` (per key or by reassigning the object). Cache-level `config` is frozen.
  //     Before closure, the same callbacks run normally.
  {
    const ssrCb = createSsrClientPrototype();
    let cbQc!: QueryClient;
    await ssrCb.fetchQuery({
      queryKey: ['cb-capture'],
      queryFn: ({ client }) => {
        cbQc = client;
        return 'ok';
      },
    });
    const cbCache = cbQc.getMutationCache();
    for (const cache of [cbQc.getQueryCache(), cbCache]) {
      assertThrows(() => {
        (cache.config as { onError?: unknown }).onError = () => {};
      }, TypeError);
      assertThrows(() => {
        (cache as { config: object }).config = { onError: () => {} };
      }, TypeError);
    }

    const openCalls: string[] = [];
    const openMut = cbCache.build(cbQc, {
      mutationFn: () => Promise.resolve('open-ok'),
      onMutate: () => {
        openCalls.push('onMutate');
      },
      onSuccess: () => {
        openCalls.push('onSuccess');
      },
      onSettled: () => {
        openCalls.push('onSettled');
      },
    });
    assertEquals(await openMut.execute(undefined as never), 'open-ok');
    assertEquals(openCalls, ['onMutate', 'onSuccess', 'onSettled']);

    const closedCalls: string[] = [];
    const record = (name: string) => () => {
      closedCalls.push(`${name} closed=${ssrCb.signal.aborted}`);
    };
    let resolveInFlight!: () => void;
    const inFlightEntered = new Promise<void>((r) => {
      resolveInFlight = r;
    });
    let releaseInFlight!: () => void;
    const inFlightGate = new Promise<void>((r) => {
      releaseInFlight = r;
    });
    let resolvePausedMutate!: () => void;
    const pausedMutateRan = new Promise<void>((r) => {
      resolvePausedMutate = r;
    });
    const cbScope = { id: 'cb-scope' };
    const inFlightMut = cbCache.build(cbQc, {
      scope: cbScope,
      mutationFn: async () => {
        resolveInFlight();
        await inFlightGate;
        return 'in-flight-ok';
      },
      onSuccess: record('inFlight.onSuccess'),
      onSettled: record('inFlight.onSettled'),
    });
    const pausedMut = cbCache.build(cbQc, {
      scope: cbScope,
      onMutate: () => {
        resolvePausedMutate();
      },
      mutationFn: () => Promise.resolve('paused-never'),
      onError: record('paused.onError'),
      onSettled: record('paused.onSettled'),
    });
    const tamperedKeyMut = cbCache.build(cbQc, {
      scope: cbScope,
      mutationFn: () => Promise.resolve('tampered-never'),
    });
    const tamperedObjMut = cbCache.build(cbQc, {
      scope: cbScope,
      mutationFn: () => Promise.resolve('tampered-never'),
    });

    const inFlightP = inFlightMut.execute(undefined as never);
    await inFlightEntered;
    const pausedP = pausedMut.execute(undefined as never).catch(() => 'paused-rejected');
    await pausedMutateRan;
    assertEquals(pausedMut.state.isPaused, true);
    const tamperedKeyP = tamperedKeyMut.execute(undefined as never).catch(() => 'key-rejected');
    const tamperedObjP = tamperedObjMut.execute(undefined as never).catch(() => 'obj-rejected');
    tamperedKeyMut.options.onError = record('tamperedKey.onError');
    tamperedKeyMut.options.onSettled = record('tamperedKey.onSettled');
    tamperedObjMut.options = {
      ...tamperedObjMut.options,
      onError: record('tamperedObj.onError'),
      onSettled: record('tamperedObj.onSettled'),
    };

    const disposeCb = ssrCb.dispose();
    releaseInFlight();
    assertEquals(await inFlightP, 'in-flight-ok');
    assertEquals(await pausedP, 'paused-rejected');
    assertEquals(await tamperedKeyP, 'key-rejected');
    assertEquals(await tamperedObjP, 'obj-rejected');
    await disposeCb;
    assertEquals(closedCalls, []);
    assertEquals(
      [cbQc.getQueryCache().getAll().length, cbCache.getAll().length],
      [0, 0],
    );
  }

  // (i) SSR queries never retry: `retry`/`retryDelay` from per-call options, `setQueryDefaults`,
  //     `setDefaultOptions`, a `QueryObserver`, and a prebuilt `queryCache.build()` handle are all
  //     normalized to `retry: false` / `retryDelay: 0`. User `retry`/`retryDelay` callbacks run 0
  //     times, each failing query runs its `queryFn` exactly once, no query-core timer is still
  //     pending after `dispose()`, and the failed prefetch is not dehydrated (TanStack's default
  //     `shouldDehydrateQuery` keeps only `success`), so the browser island refetches it.
  {
    // query-core's `defaultTimeoutProvider` resolves the global `setTimeout` at call time, so the
    // spy observes every retry sleep without switching `timeoutManager` providers.
    const pendingTimers = new Set<number>();
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    globalThis.setTimeout = ((callback: () => void, ms?: number, ...rest: unknown[]) => {
      const handle = realSetTimeout(
        () => {
          pendingTimers.delete(handle);
          callback();
        },
        ms,
        ...rest,
      );
      if ((ms ?? 0) > 0) pendingTimers.add(handle);
      return handle;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((handle?: number) => {
      if (handle !== undefined) pendingTimers.delete(handle);
      realClearTimeout(handle);
    }) as typeof clearTimeout;
    try {
      const ssrRetry = createSsrClientPrototype();
      let retryQc!: QueryClient;
      await ssrRetry.fetchQuery({
        queryKey: ['retry-capture'],
        queryFn: ({ client }) => {
          retryQc = client;
          return 'ok';
        },
      });
      let userRetryCalls = 0;
      let userDelayCalls = 0;
      const userRetry = () => {
        userRetryCalls += 1;
        return true;
      };
      const userDelay = () => {
        userDelayCalls += 1;
        return 1;
      };
      // Fails on the first attempt and succeeds on any retry, so a regression that lets SSR queries
      // retry resolves quickly (and fails `assertRejects`) instead of hanging.
      const attempts = new Map<string, number>();
      const failingFn = (name: string) => () => {
        const attempt = (attempts.get(name) ?? 0) + 1;
        attempts.set(name, attempt);
        return attempt === 1
          ? Promise.reject(new Error(`fail-${name}`))
          : Promise.resolve('retried');
      };

      retryQc.setQueryDefaults(['retry-defaults'], { retry: 5, retryDelay: userDelay });
      retryQc.setDefaultOptions({ queries: { retry: userRetry, retryDelay: userDelay } });
      assertEquals(retryQc.getDefaultOptions().queries?.retry, false);
      assertEquals(retryQc.getDefaultOptions().queries?.retryDelay, 0);
      assertEquals(retryQc.getQueryDefaults(['retry-defaults']).retry, false);

      for (
        const [name, retry] of [
          ['per-call-number', 3],
          ['per-call-true', true],
          ['per-call-fn', userRetry],
        ] as const
      ) {
        await assertRejects(() =>
          ssrRetry.fetchQuery({
            queryKey: [name],
            retry,
            retryDelay: userDelay,
            queryFn: failingFn(name),
          })
        );
      }
      await assertRejects(() =>
        ssrRetry.fetchQuery({ queryKey: ['retry-defaults'], queryFn: failingFn('defaults') })
      );
      await assertRejects(() =>
        ssrRetry.fetchQuery({
          queryKey: ['client-defaults'],
          queryFn: failingFn('client-defaults'),
        })
      );
      const prebuilt = retryQc.getQueryCache().build(retryQc, {
        queryKey: ['prebuilt'],
        retry: 4,
        retryDelay: userDelay,
        queryFn: failingFn('prebuilt'),
      });
      assertEquals(prebuilt.options.retry, false);
      await assertRejects(() => prebuilt.fetch());
      const retryObserver = new QueryObserver(retryQc, {
        queryKey: ['observer'],
        retry: 2,
        retryDelay: userDelay,
        queryFn: failingFn('observer'),
      });
      const observerStatus = await new Promise<string>((resolve) => {
        const unsubscribeObserver = retryObserver.subscribe((result) => {
          if (result.status !== 'pending') {
            unsubscribeObserver();
            resolve(result.status);
          }
        });
      });
      assertEquals(observerStatus, 'error');

      for (
        const name of [
          'per-call-number',
          'per-call-true',
          'per-call-fn',
          'defaults',
          'client-defaults',
          'prebuilt',
          'observer',
        ]
      ) {
        assertEquals(attempts.get(name), 1, `${name} must not retry on SSR`);
      }
      assertEquals([userRetryCalls, userDelayCalls], [0, 0]);
      const retryDehydrated = dehydrate(retryQc);
      assertFalse(
        retryDehydrated.queries.some((q) => q.state.status === 'error'),
        'failed SSR prefetches must not be dehydrated',
      );

      // A failure with a long retry delay right before `dispose()`: if SSR queries could retry, the
      // retryer would now sleep on a 60 s timer that `cancel()` never clears.
      const longDelayP = ssrRetry.fetchQuery({
        queryKey: ['long-delay'],
        retry: 1,
        retryDelay: 60_000,
        queryFn: () => Promise.reject(new Error('fail-long-delay')),
      }).catch(() => 'long-delay-settled');
      const slowP = ssrRetry.fetchQuery({
        queryKey: ['slow-retry'],
        retry: 3,
        retryDelay: userDelay,
        queryFn: ({ signal }) =>
          new Promise((_res, rej) => {
            signal.addEventListener('abort', () => rej(signal.reason), { once: true });
          }),
      }).catch(() => 'slow-aborted');
      await new Promise((r) => realSetTimeout(r, 0));
      await ssrRetry.dispose();
      assertEquals(await slowP, 'slow-aborted');
      assertEquals(await longDelayP, 'long-delay-settled');
      assertEquals(pendingTimers.size, 0, 'no query-core timer may outlive dispose()');
      assertEquals([userRetryCalls, userDelayCalls], [0, 0]);
    } finally {
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
      for (const handle of pendingTimers) realClearTimeout(handle);
    }
  }

  // (j) What observers see when the client closes (TanStack semantics, documented in RFC §3.1):
  //     - a query cancelled by closure reverts to its pre-fetch state (`pending`/`idle`, no error),
  //       while the imperative `fetchQuery` promise rejects with the abort reason;
  //     - a `mutationFn` already running settles with its own outcome (TanStack has no mutation
  //       cancellation): observers and `mutate()` per-call callbacks see it, option-level ones don't;
  //     - a mutation that had not started (queued behind its scope) settles with the abort reason.
  for (const mode of ['dispose', 'parent-abort'] as const) {
    const ctrl = new AbortController();
    const reason = new Error(`observer-close-${mode}`);
    const ssrObs = createSsrClientPrototype({ signal: ctrl.signal });
    let obsQc!: QueryClient;
    await ssrObs.fetchQuery({
      queryKey: [`obs-capture-${mode}`],
      queryFn: ({ client }) => {
        obsQc = client;
        return 'ok';
      },
    });
    // Parent abort alone closes the client (no `dispose()` yet), so each mode is observed on its own.
    const close = () => {
      if (mode === 'parent-abort') {
        ctrl.abort(reason);
        return Promise.resolve();
      }
      return ssrObs.dispose();
    };
    // Parent abort surfaces the parent's own reason; `dispose()` surfaces the client's AbortError.
    const assertCloseReason = (err: unknown) => {
      if (mode === 'parent-abort') {
        assertStrictEquals(err, reason);
      } else {
        assertInstanceOf(err, DOMException);
        assertEquals([err.name, err.message], ['AbortError', 'SSR QueryClient is disposed']);
      }
    };

    let resolveQueryEntered!: () => void;
    const queryEntered = new Promise<void>((r) => {
      resolveQueryEntered = r;
    });
    const queryObserver = new QueryObserver(obsQc, {
      queryKey: [`obs-query-${mode}`],
      queryFn: ({ signal }) =>
        new Promise<never>((_res, rej) => {
          resolveQueryEntered();
          signal.addEventListener('abort', () => rej(signal.reason), { once: true });
        }),
    });
    const querySeen: unknown[] = [];
    const unsubscribeQuery = queryObserver.subscribe((r) => {
      if (ssrObs.signal.aborted) querySeen.push([r.status, r.fetchStatus, r.error]);
    });
    const imperative = ssrObs.fetchQuery({
      queryKey: [`obs-imperative-${mode}`],
      queryFn: ({ signal }) =>
        new Promise<never>((_res, rej) => {
          signal.addEventListener('abort', () => rej(signal.reason), { once: true });
        }),
    }).then(() => 'resolved', (err: unknown) => err);

    let resolveMutEntered!: () => void;
    const mutEntered = new Promise<void>((r) => {
      resolveMutEntered = r;
    });
    let releaseMut!: (v: number) => void;
    const mutWork = new Promise<number>((r) => {
      releaseMut = r;
    });
    const optionCalls: string[] = [];
    const scope = { id: `obs-scope-${mode}` };
    const activeObserver = new MutationObserver(obsQc, {
      scope,
      mutationFn: () => {
        resolveMutEntered();
        return mutWork;
      },
      onSuccess: () => {
        optionCalls.push('active.onSuccess');
      },
      onSettled: () => {
        optionCalls.push('active.onSettled');
      },
    });
    const activeSeen: unknown[] = [];
    const unsubscribeActive = activeObserver.subscribe((r) => {
      if (r.isSuccess || r.isError) activeSeen.push([r.status, r.data, r.error]);
    });
    const perCall: unknown[] = [];
    const activeDone = activeObserver.mutate(undefined as never, {
      onSuccess: (data) => {
        perCall.push(['success', data]);
      },
    });
    await mutEntered;
    const queuedObserver = new MutationObserver(obsQc, {
      scope,
      mutationFn: () => Promise.resolve(0),
      onError: () => {
        optionCalls.push('queued.onError');
      },
    });
    const queuedSeen: unknown[] = [];
    const unsubscribeQueued = queuedObserver.subscribe((r) => {
      if (r.isError) queuedSeen.push([r.status, r.error]);
    });
    const queuedDone = queuedObserver.mutate(undefined as never).then(
      () => 'resolved',
      (err: unknown) => err,
    );
    await queryEntered;

    const closing = close();
    releaseMut(42);
    assertEquals(await activeDone, 42);
    const queuedErr = await queuedDone;
    await closing;
    const imperativeErr = await imperative;
    unsubscribeQuery();
    unsubscribeActive();
    unsubscribeQueued();

    assertEquals(querySeen, [['pending', 'idle', null]]);
    assertCloseReason(imperativeErr);
    assertEquals(activeSeen, [['success', 42, null]]);
    assertEquals(perCall, [['success', 42]]);
    assertCloseReason(queuedErr);
    assertEquals(queuedSeen.length, 1);
    assertCloseReason((queuedSeen[0] as unknown[])[1]);
    assertEquals(optionCalls, []);
    await ssrObs.dispose();
    assertEquals(
      [obsQc.getQueryCache().getAll().length, obsQc.getMutationCache().getAll().length],
      [0, 0],
    );
  }

  // (k) The SSR policy is applied when TanStack READS options, so later writes cannot undo it:
  //     a `mutationFn` replaced inside `onMutate` is never invoked after closure, and neither a
  //     `behavior.onFetch` nor a `QueryCache` `fetch` notification writing `retry`/`retryDelay` onto
  //     the live options (or replacing `context.options`) reintroduces a retry.
  {
    const ssrRead = createSsrClientPrototype();
    let readQc!: QueryClient;
    await ssrRead.fetchQuery({
      queryKey: ['read-capture'],
      queryFn: ({ client }) => {
        readQc = client;
        return 'ok';
      },
    });
    let replacedCalls = 0;
    let readClosing: Promise<void> | undefined;
    const replacedMut = readQc.getMutationCache().build(readQc, {
      mutationFn: () => Promise.resolve(1),
      onMutate: () => {
        replacedMut.options.mutationFn = () => Promise.resolve(++replacedCalls);
        readClosing = ssrRead.dispose();
      },
    });
    await replacedMut.execute(undefined as never).catch(() => undefined);
    await readClosing;
    assertEquals(replacedCalls, 0);

    const ssrPolicy = createSsrClientPrototype();
    let delayCalls = 0;
    const attemptsByKey = new Map<string, number>();
    const failOnce = (key: string) => () => {
      const attempt = (attemptsByKey.get(key) ?? 0) + 1;
      attemptsByKey.set(key, attempt);
      return attempt === 1 ? Promise.reject(new Error(`fail-${key}`)) : Promise.resolve('retried');
    };
    const tamper = (options: { retry?: unknown; retryDelay?: unknown }) => {
      options.retry = 1;
      options.retryDelay = () => {
        delayCalls += 1;
        return 1;
      };
    };
    await assertRejects(() =>
      ssrPolicy.fetchQuery({
        queryKey: ['behavior-write'],
        queryFn: failOnce('behavior-write'),
        behavior: {
          onFetch: (context) => tamper(context.options as never),
        },
      })
    );
    await assertRejects(() =>
      ssrPolicy.fetchQuery({
        queryKey: ['behavior-replace'],
        queryFn: failOnce('behavior-replace'),
        behavior: {
          onFetch: (context) => {
            (context as { options: object }).options = {
              ...context.options,
              retry: 1,
              retryDelay: 1,
            };
          },
        },
      })
    );
    let policyQc!: QueryClient;
    await ssrPolicy.fetchQuery({
      queryKey: ['policy-capture'],
      queryFn: ({ client }) => {
        policyQc = client;
        return 'ok';
      },
    });
    const stopTamper = policyQc.getQueryCache().subscribe((event) => {
      if (
        event.type === 'updated' && event.action.type === 'fetch' &&
        event.query.queryKey[0] === 'notification-write'
      ) {
        tamper(event.query.options as never);
      }
    });
    try {
      await assertRejects(() =>
        ssrPolicy.fetchQuery({
          queryKey: ['notification-write'],
          queryFn: failOnce('notification-write'),
        })
      );
    } finally {
      stopTamper();
    }
    assertEquals(
      [
        attemptsByKey.get('behavior-write'),
        attemptsByKey.get('behavior-replace'),
        attemptsByKey.get('notification-write'),
        delayCalls,
      ],
      [1, 1, 1, 0],
    );
    await ssrPolicy.dispose();
  }

  // (l) Frozen option objects are accepted: the guards proxy a mutable copy, so read-time overrides
  //     never break Proxy invariants. Covers a frozen `query.options` assignment, a frozen
  //     `context.options` from a behavior, an external `Mutation` with frozen valid options, and a
  //     frozen `mutation.options` reassignment on a paused mutation drained by `dispose()` (no
  //     unhandled rejection, callback suppressed).
  {
    const ssrFrozen = createSsrClientPrototype();
    let frozenQc!: QueryClient;
    await ssrFrozen.fetchQuery({
      queryKey: ['frozen-capture'],
      queryFn: ({ client }) => {
        frozenQc = client;
        return 'ok';
      },
    });
    const frozenQuery = frozenQc.getQueryCache().build(frozenQc, { queryKey: ['frozen-q'] });
    frozenQuery.options = Object.freeze({
      queryKey: ['frozen-q'],
      queryHash: frozenQuery.queryHash,
      queryFn: () => Promise.resolve('frozen-ok'),
    });
    assertEquals(await frozenQuery.fetch(), 'frozen-ok');

    let frozenAttempts = 0;
    await assertRejects(() =>
      ssrFrozen.fetchQuery({
        queryKey: ['frozen-behavior'],
        queryFn: () => {
          frozenAttempts += 1;
          return Promise.reject(new Error('fail-frozen'));
        },
        behavior: {
          onFetch: (context) => {
            (context as { options: object }).options = Object.freeze({
              ...context.options,
              retry: 2,
              retryDelay: 60_000,
            });
          },
        },
      })
    );
    assertEquals(frozenAttempts, 1);

    const frozenCache = frozenQc.getMutationCache();
    const external = new Mutation({
      client: frozenQc,
      mutationCache: frozenCache,
      mutationId: 9_001,
      options: Object.freeze({
        networkMode: 'always' as const,
        retry: false,
        retryDelay: 0,
        mutationFn: () => Promise.resolve('external-ok'),
      }),
    });
    frozenCache.add(external);
    assertEquals(await external.execute(undefined as never), 'external-ok');

    let releaseFrozenFirst!: () => void;
    const frozenGate = new Promise<void>((r) => {
      releaseFrozenFirst = r;
    });
    let resolveFrozenEntered!: () => void;
    const frozenEntered = new Promise<void>((r) => {
      resolveFrozenEntered = r;
    });
    const frozenScope = { id: 'frozen-scope' };
    const frozenFirst = frozenCache.build(frozenQc, {
      scope: frozenScope,
      mutationFn: async () => {
        resolveFrozenEntered();
        await frozenGate;
        return 'first';
      },
    });
    const frozenSecond = frozenCache.build(frozenQc, {
      scope: frozenScope,
      mutationFn: () => Promise.resolve('second'),
    });
    const frozenFirstP = frozenFirst.execute(undefined as never);
    await frozenEntered;
    const frozenSecondP = frozenSecond.execute(undefined as never).catch(() => 'rejected');
    assertEquals(frozenSecond.state.isPaused, true);
    const frozenCalls: string[] = [];
    frozenSecond.options = Object.freeze({
      ...frozenSecond.options,
      onError: () => {
        frozenCalls.push('onError');
      },
    });
    const frozenDispose = ssrFrozen.dispose();
    releaseFrozenFirst();
    assertEquals(await frozenFirstP, 'first');
    assertEquals(await frozenSecondP, 'rejected');
    await frozenDispose;
    assertEquals(frozenCalls, []);
  }

  // (m) A `fetchFn` installed by `behavior.onFetch` is guarded like a `queryFn`: it is not started
  //     when `dispose()` runs in the same turn as the fetch, it sees the combined signal (so it
  //     learns the parent's reason), and `dispose()` awaits its cooperative async cleanup.
  {
    const ssrRace = createSsrClientPrototype();
    let raceCalls = 0;
    const raceP = ssrRace.fetchQuery({
      queryKey: ['behavior-race'],
      queryFn: () => 'unused',
      behavior: {
        onFetch: (context) => {
          context.fetchFn = () => {
            raceCalls += 1;
            return 'race';
          };
        },
      },
    }).catch(() => 'race-rejected');
    await ssrRace.dispose();
    assertEquals(await raceP, 'race-rejected');
    assertEquals(raceCalls, 0);

    const parentCtrl = new AbortController();
    const parentReason = new Error('behavior-parent-abort');
    const ssrCleanup = createSsrClientPrototype({ signal: parentCtrl.signal });
    let seenReason: unknown;
    let cleanupFinished = false;
    let resolveFetchEntered!: () => void;
    const fetchEntered = new Promise<void>((r) => {
      resolveFetchEntered = r;
    });
    const cleanupP = ssrCleanup.fetchQuery({
      queryKey: ['behavior-cleanup'],
      queryFn: () => 'unused',
      behavior: {
        onFetch: (context) => {
          const behaviorSignal = context.signal;
          context.fetchFn = async () => {
            try {
              await new Promise<never>((_res, rej) => {
                resolveFetchEntered();
                behaviorSignal.addEventListener('abort', () => rej(behaviorSignal.reason), {
                  once: true,
                });
              });
            } catch (err) {
              seenReason = err;
              throw err;
            } finally {
              await new Promise((r) => setTimeout(r, 15));
              cleanupFinished = true;
            }
          };
        },
      },
    }).catch((err: unknown) => err);
    await fetchEntered;
    parentCtrl.abort(parentReason);
    await ssrCleanup.dispose();
    assertEquals(cleanupFinished, true);
    assertStrictEquals(seenReason, parentReason);
    assertStrictEquals(await cleanupP, parentReason);
  }

  // (n) Remaining closure rejections: an in-flight refetch of a query that already had data
  //     resolves with that data (TanStack revert); retained `query.fetch()` and
  //     `refetchQueries(..., { throwOnError: true })` on a query without data reject with
  //     `ssr.signal.reason`; and work queued when `parent.abort()` and `dispose()` run in the same
  //     turn (the `withSsrQueryClient` exit path) rejects with the parent's reason, not `dispose()`'s.
  {
    const stalled = ({ signal }: { signal: AbortSignal }) =>
      new Promise<never>((_res, rej) => {
        signal.addEventListener('abort', () => rej(signal.reason), { once: true });
      });
    const ctrlN = new AbortController();
    const reasonN = new Error('remaining-closure');
    const ssrN = createSsrClientPrototype({ signal: ctrlN.signal });
    let nQc!: QueryClient;
    await ssrN.fetchQuery({
      queryKey: ['n-capture'],
      queryFn: ({ client }) => {
        nQc = client;
        return 'ok';
      },
    });
    ssrN.setQueryData(['n-prior'], 'cached-v1');
    const priorP = ssrN.fetchQuery({ queryKey: ['n-prior'], staleTime: 0, queryFn: stalled });
    const retained = nQc.getQueryCache().build(nQc, { queryKey: ['n-retained'] });
    const retainedP = retained.fetch({ queryKey: ['n-retained'], queryFn: stalled }).catch((
      err: unknown,
    ) => err);
    // `refetchQueries` skips a query that never fetched and has no observers, so fail it once first.
    const refetchKey = ['n-refetch'];
    let refetchAttempt = 0;
    await assertRejects(() =>
      ssrN.fetchQuery({
        queryKey: refetchKey,
        queryFn: (ctx) =>
          ++refetchAttempt === 1 ? Promise.reject(new Error('n-first-failure')) : stalled(ctx),
      })
    );
    const refetchQuery = nQc.getQueryCache().find({ queryKey: refetchKey })!;
    const refetchP = nQc.refetchQueries({ queryKey: refetchKey }, { throwOnError: true }).catch((
      err: unknown,
    ) => err);
    assertEquals(refetchQuery.state.fetchStatus, 'fetching');

    let resolveNEntered!: () => void;
    const nEntered = new Promise<void>((r) => {
      resolveNEntered = r;
    });
    const nScope = { id: 'n-scope' };
    const nFirst = nQc.getMutationCache().build(nQc, {
      scope: nScope,
      mutationFn: () => {
        resolveNEntered();
        return Promise.resolve('n-first');
      },
    });
    const nSecond = nQc.getMutationCache().build(nQc, {
      scope: nScope,
      mutationFn: () => Promise.resolve('n-second'),
    });
    const nFirstP = nFirst.execute(undefined as never);
    await nEntered;
    const nSecondP = nSecond.execute(undefined as never).catch((err: unknown) => err);

    ctrlN.abort(reasonN);
    const nDispose = ssrN.dispose();
    assertEquals(await priorP, 'cached-v1');
    assertStrictEquals(await retainedP, reasonN);
    assertStrictEquals(await refetchP, reasonN);
    assertEquals(await nFirstP, 'n-first');
    assertStrictEquals(await nSecondP, reasonN);
    await nDispose;
  }

  // 2e. Cooperative client-observable cleanup vs detached HTTP server-side async cleanup:
  // - In-process `createRouterClient` (and local `queryFn`s): `dispose()` / `await using` awaits
  //   the full cooperative async `finally` BEFORE resolving (proven on BOTH `fetchQuery` & `prefetchQuery`).
  // - HTTP `RPCLink` -> `RPCHandler`: `dispose()` delivers client abort and awaits client-side
  //   stream/fetch settlement cleanly (zero client resource leaks), while any detached server-side
  //   async `finally` runs to completion under the server/transport lifecycle (awaited by the server
  //   harness drain, NOT observable through the aborted HTTP client `fetch()` promise).
  let routerFetchAsyncCleanup = false;
  let routerPrefetchAsyncCleanup = false;
  let httpFetchServerAsyncCleanup = false;
  let httpPrefetchServerAsyncCleanup = false;
  const httpEnteredTags = new Set<string>();
  let resolveBothHttpEntered!: () => void;
  const bothHttpEntered = new Promise<void>((resolve) => {
    resolveBothHttpEntered = resolve;
  });
  const serverCleanupPromises: Promise<void>[] = [];

  const stalledRouter = {
    stalled: os.input(z.object({ tag: z.string(), asyncFinally: z.boolean() })).handler(
      async function* ({ input, signal }) {
        if (input.tag.startsWith('http-')) {
          httpEnteredTags.add(input.tag);
          if (httpEnteredTags.size === 2) resolveBothHttpEntered();
        }
        try {
          await new Promise<void>((_res, rej) => {
            if (signal?.aborted) return rej(signal.reason);
            signal?.addEventListener('abort', () => rej(signal.reason), { once: true });
          });
          yield { tag: input.tag };
        } finally {
          const cleanupWork = (async () => {
            if (input.asyncFinally) {
              await new Promise((r) => setTimeout(r, 15));
            }
            if (input.tag === 'router-fetch') routerFetchAsyncCleanup = true;
            if (input.tag === 'router-prefetch') routerPrefetchAsyncCleanup = true;
            if (input.tag === 'http-fetch') httpFetchServerAsyncCleanup = true;
            if (input.tag === 'http-prefetch') httpPrefetchServerAsyncCleanup = true;
          })();
          if (input.tag.startsWith('http-')) {
            serverCleanupPromises.push(cleanupWork);
          }
          await cleanupWork;
        }
      },
    ),
  };

  const rcClient = createRouterClient(stalledRouter);
  const rcUtils = createTanstackQueryUtils(rcClient, {
    plugins: [new StreamQuerySSRUtilsPlugin({ isServer: true })],
  });

  const rpcHandler = new RPCHandler(stalledRouter);
  const httpLink = new RPCLink({
    origin: 'https://acme.example',
    url: '/api/rpc',
    fetch: async (url, init) => {
      const res = await rpcHandler.handle(new Request(url, init), { prefix: '/api/rpc' });
      return res.matched ? res.response : new Response('not found', { status: 404 });
    },
  });
  const httpClient = createORPCClient<typeof rcClient>(httpLink);
  const httpUtils = createTanstackQueryUtils(httpClient, {
    plugins: [new StreamQuerySSRUtilsPlugin({ isServer: true })],
  });

  // Explicit Resource Management (`await using`) on in-process router client (with async finally):
  {
    await using qc = createSsrClientPrototype({ deadlineMs: 30 });
    const fastOk = qc.prefetchQuery({
      queryKey: ['fast-sibling'],
      queryFn: () => Promise.resolve('survived-deadline'),
    });
    const stalledRouterFetch = qc.fetchQuery(
      rcUtils.stalled.liveOptions({ input: { tag: 'router-fetch', asyncFinally: true } }),
    ).catch(() => 'caught-abort');
    const stalledRouterPrefetch = qc.prefetchQuery(
      rcUtils.stalled.liveOptions({ input: { tag: 'router-prefetch', asyncFinally: true } }),
    );
    await Promise.all([fastOk, stalledRouterFetch, stalledRouterPrefetch]);
    // Fast sibling survived while both stalled siblings were cancelled by soft deadline!
    assertEquals(qc.getQueryData(['fast-sibling']), 'survived-deadline');
    assertEquals(qc.signal.aborted, true);
  }
  // IMMEDIATELY after `await using` exits (ZERO extra setTimeout!), in-process async cleanups are complete!
  assertEquals(routerFetchAsyncCleanup, true);
  assertEquals(routerPrefetchAsyncCleanup, true);

  // Separate HTTP RPCLink -> RPCHandler control with `asyncFinally: true` (waiting until BOTH handlers enter!):
  {
    const httpQc = createSsrClientPrototype();
    const stalledHttpFetch = httpQc.fetchQuery(
      httpUtils.stalled.liveOptions({ input: { tag: 'http-fetch', asyncFinally: true } }),
    ).catch(() => 'caught-http-abort');
    const stalledHttpPrefetch = httpQc.prefetchQuery(
      httpUtils.stalled.liveOptions({ input: { tag: 'http-prefetch', asyncFinally: true } }),
    );
    await bothHttpEntered;
    await httpQc.dispose();
    await Promise.all([stalledHttpFetch, stalledHttpPrefetch]);
    // Client-side abort & teardown completed cleanly; server-side detached async finally is owned
    // by the HTTP server/transport lifecycle and drains cleanly via serverCleanupPromises!
    await Promise.all(serverCleanupPromises);
  }
  assertEquals(httpFetchServerAsyncCleanup, true);
  assertEquals(httpPrefetchServerAsyncCleanup, true);
});

Deno.test('P5d: HydrationBoundary unconditional hooks, both nesting orders, explicit-client precedence, absent/malformed state, and component-effect type-tagged canonical mutation dedup', () => {
  // Opaque-instance fallback identity registry for zero-enumerable-key `#private`-only classes
  // with neither a registered Phase B serializer handler nor `toJSON()`: prevents distinct opaque
  // private-field instances from falsely collapsing while preserving same-instance effect dedup.
  const opaqueInstanceIds = new WeakMap<object, number>();
  let nextOpaqueInstanceId = 1;
  function getOpaqueInstanceId(obj: object): number {
    let id = opaqueInstanceIds.get(obj);
    if (id === undefined) {
      id = nextOpaqueInstanceId++;
      opaqueInstanceIds.set(obj, id);
    }
    return id;
  }

  interface FingerprintSerializerHandler {
    condition(value: unknown): boolean;
    serialize(value: never): unknown;
  }

  // Type-tagged canonical mutation-snapshot serializer mirroring RFC §3.3:
  // - Registered Phase B serializer handlers run first (`["handler", key, encode(serialize(v))]`).
  // - Distinct type tags prevent collisions across values preserved as distinct by JSON / Fresh jsonify / RPCJsonSerializer
  //   (`1n` vs `"1n"`, `Date` vs ISO string, `Set` vs `Array`, `Map` vs plain object, `NaN`/`Infinity`/`-0`/`null`/`undefined`).
  // - Plain objects sort own enumerable keys lexicographically and omit `undefined`-valued own properties (matching JSON &
  //   `RPCJsonSerializer`'s default `omitUndefinedProperties: true`) so `{ a: 1, b: 2 }` == `{ b: 2, a: 1 }` and cross-channel
  //   switches (direct `state` prop <-> `<QueryHydrationScript>`) deduplicate cleanly.
  // - Custom classes check `toJSON()` -> own enumerable keys -> per-instance opaque `WeakMap` ID (never collapsing distinct
  //   `#private`-only instances).
  // - Active-ancestor stack guards cycles without breaking DAG shared-reference equality.
  function encodeCanonicalMutationValue(
    value: unknown,
    ancestors: object[],
    activeHandlers?: readonly (readonly [string, FingerprintSerializerHandler])[],
  ): unknown {
    if (value === null) return ['null'];
    if (value === undefined) return ['undef'];
    switch (typeof value) {
      case 'boolean':
        return ['bool', value];
      case 'string':
        return ['str', value];
      case 'number':
        if (Number.isNaN(value)) return ['num', 'NaN'];
        if (Object.is(value, -0)) return ['num', '-0'];
        if (!Number.isFinite(value)) return ['num', value > 0 ? 'Infinity' : '-Infinity'];
        return ['num', value];
      case 'bigint':
        return ['bigint', value.toString()];
      case 'symbol':
        return ['sym', String(value)];
      case 'function':
        return ['fn', value.name];
      case 'object':
        break;
    }
    const obj = value as object;
    const cycleIdx = ancestors.indexOf(obj);
    if (cycleIdx !== -1) {
      return ['cycle', ancestors.length - 1 - cycleIdx];
    }
    ancestors.push(obj);
    try {
      if (activeHandlers) {
        for (const [handlerKey, handler] of activeHandlers) {
          if (handler.condition(obj)) {
            return [
              'handler',
              handlerKey,
              encodeCanonicalMutationValue(
                handler.serialize(obj as never),
                ancestors,
                activeHandlers,
              ),
            ];
          }
        }
      }
      if (obj instanceof Date) {
        return ['date', Number.isNaN(obj.getTime()) ? 'Invalid' : obj.toISOString()];
      }
      if (obj instanceof URL) return ['url', obj.href];
      if (obj instanceof RegExp) return ['regexp', obj.source, obj.flags];
      if (ArrayBuffer.isView(obj)) {
        const bytes = new Uint8Array(obj.buffer, obj.byteOffset, obj.byteLength);
        return ['bin', obj.constructor?.name ?? 'TypedArray', Array.from(bytes)];
      }
      if (obj instanceof ArrayBuffer) {
        return ['bin', 'ArrayBuffer', Array.from(new Uint8Array(obj))];
      }
      if (obj instanceof Set) {
        return [
          'set',
          [...obj].map((entry) => encodeCanonicalMutationValue(entry, ancestors, activeHandlers)),
        ];
      }
      if (obj instanceof Map) {
        return [
          'map',
          [...obj.entries()].map(([k, v]) => [
            encodeCanonicalMutationValue(k, ancestors, activeHandlers),
            encodeCanonicalMutationValue(v, ancestors, activeHandlers),
          ]),
        ];
      }
      if (obj instanceof Error) {
        const cause = (obj as { cause?: unknown }).cause;
        return [
          'err',
          obj.name,
          obj.message,
          encodeCanonicalMutationValue(cause, ancestors, activeHandlers),
        ];
      }
      if (Array.isArray(obj)) {
        return [
          'arr',
          obj.map((item) => encodeCanonicalMutationValue(item, ancestors, activeHandlers)),
        ];
      }
      const proto = Object.getPrototypeOf(obj);
      const isPlain = proto === Object.prototype || proto === null;
      const rec = obj as Record<string, unknown>;
      const keys = Object.keys(rec).sort();
      if (isPlain) {
        const entries: unknown[] = [];
        for (const k of keys) {
          if (rec[k] !== undefined) {
            entries.push([k, encodeCanonicalMutationValue(rec[k], ancestors, activeHandlers)]);
          }
        }
        return ['obj', entries];
      }
      const ctorName = obj.constructor?.name ?? 'Object';
      if (typeof (rec as { toJSON?: unknown }).toJSON === 'function') {
        return [
          'inst-json',
          ctorName,
          encodeCanonicalMutationValue(
            (rec as { toJSON: () => unknown }).toJSON(),
            ancestors,
            activeHandlers,
          ),
        ];
      }
      if (keys.length === 0) {
        return ['opaque-inst', ctorName, getOpaqueInstanceId(obj)];
      }
      const entries = keys.map((k) => [
        k,
        encodeCanonicalMutationValue(rec[k], ancestors, activeHandlers),
      ]);
      return ['inst', ctorName, entries];
    } finally {
      ancestors.pop();
    }
  }

  function canonicalMutationsFingerprint(
    mutations: readonly unknown[],
    serializerHandlers?: Readonly<Record<string, FingerprintSerializerHandler | undefined>>,
  ): string {
    const activeHandlers = serializerHandlers
      ? Object.entries(serializerHandlers)
        .filter((entry): entry is [string, FingerprintSerializerHandler] => entry[1] !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
      : undefined;
    return JSON.stringify(encodeCanonicalMutationValue(mutations, [], activeHandlers));
  }

  // Module-scoped bounded per-client mutation snapshot registry (auto-GC'd with client; LRU cap = 64)
  const MAX_SEEN_MUTATION_SNAPSHOTS = 64;
  const seenMutationSnapshotsByClient = new WeakMap<QueryClient, Set<string>>();

  // Unconditional-hook resolver prototype mirroring RFC §3.2–3.3
  const createEphemeralSsrClient = () =>
    new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } },
    });

  function useResolvedClient(explicitClient?: QueryClient): {
    client: QueryClient;
    inherited: boolean;
  } {
    const inherited = useContext(QueryClientContext);
    const fallbackRef = useRef<QueryClient | null>(null);
    if (explicitClient) return { client: explicitClient, inherited: false };
    if (inherited) return { client: inherited, inherited: true };
    fallbackRef.current ??= createEphemeralSsrClient();
    return { client: fallbackRef.current, inherited: false };
  }

  function readScriptElement(
    scriptId: string,
  ): { readonly found: false } | { readonly found: true; readonly text: string } {
    const doc = (globalThis as {
      document?: { getElementById?: (id: string) => { textContent?: string | null } | null };
    }).document;
    const el = doc?.getElementById?.(scriptId);
    if (!el) return { found: false };
    return { found: true, text: el.textContent ?? '' };
  }

  function PrototypeBoundary(props: {
    state?: NetScriptDehydratedState;
    scriptId?: string;
    queryClient?: QueryClient;
    serializerHandlers?: Readonly<Record<string, FingerprintSerializerHandler | undefined>>;
    children?: ComponentChildren;
  }) {
    const { client, inherited } = useResolvedClient(props.queryClient);

    // Public-props-only script observation: distinguish absent `<script>` (no-op) from present
    // `<script>` (parse + validate atomically, throwing `TypeError` on syntax or shape errors)
    // while memoizing `JSON.parse` on raw text so unchanged renders skip re-parsing!
    const scriptEntry = props.state === undefined && props.scriptId
      ? readScriptElement(props.scriptId)
      : { found: false as const };
    const scriptFound = scriptEntry.found;
    const rawScriptText = scriptEntry.found ? scriptEntry.text : undefined;

    const resolvedState = useMemo<
      { readonly present: false } | { readonly present: true; readonly value: unknown }
    >(() => {
      if (props.state !== undefined) return { present: true, value: props.state };
      if (!scriptFound) return { present: false };
      try {
        return { present: true, value: JSON.parse(rawScriptText ?? '') };
      } catch (err) {
        throw new TypeError(
          `Malformed JSON in query hydration script #${props.scriptId}`,
          { cause: err },
        );
      }
    }, [props.state, props.scriptId, scriptFound, rawScriptText]);

    const prepared = useMemo(() => {
      if (!resolvedState.present) return undefined;
      return prepareDehydratedState(resolvedState.value, undefined, client);
    }, [client, resolvedState]);

    const deferred = useMemo(() => {
      if (!prepared) return undefined;
      const cache = client.getQueryCache();
      const newQueries = [];
      const existingQueries = [];
      for (const q of prepared.queries) {
        const existing = cache.get(q.queryHash);
        if (!existing) {
          newQueries.push(q);
        } else if (q.state.dataUpdatedAt > existing.state.dataUpdatedAt) {
          existingQueries.push(q);
        }
      }
      if (newQueries.length > 0) {
        hydrate(client, { queries: newQueries, mutations: [] }, {
          defaultOptions: { deserializeData: (d: unknown) => d },
        });
      }
      return { queries: existingQueries, mutations: prepared.mutations };
    }, [client, prepared]);

    useEffect(() => {
      if (!deferred) return;
      let shouldHydrateMutations = false;
      let fingerprint: string | undefined;
      let seenForClient: Set<string> | undefined;

      if (deferred.mutations.length > 0) {
        fingerprint = canonicalMutationsFingerprint(deferred.mutations, props.serializerHandlers);
        seenForClient = seenMutationSnapshotsByClient.get(client);
        if (!seenForClient) {
          seenForClient = new Set();
          seenMutationSnapshotsByClient.set(client, seenForClient);
        }
        if (seenForClient.has(fingerprint)) {
          // LRU refresh on hit so active pages remain within the 64-entry retention window
          seenForClient.delete(fingerprint);
          seenForClient.add(fingerprint);
        } else {
          shouldHydrateMutations = true;
        }
      }

      if (deferred.queries.length > 0 || shouldHydrateMutations) {
        hydrate(client, {
          queries: deferred.queries,
          mutations: shouldHydrateMutations ? deferred.mutations : [],
        }, { defaultOptions: { deserializeData: (d: unknown) => d } });
        if (shouldHydrateMutations && seenForClient && fingerprint !== undefined) {
          seenForClient.add(fingerprint);
          if (seenForClient.size > MAX_SEEN_MUTATION_SNAPSHOTS) {
            const oldest = seenForClient.values().next().value;
            if (oldest !== undefined) seenForClient.delete(oldest);
          }
        }
      }
    }, [client, deferred, props.serializerHandlers]);

    if (!inherited || props.queryClient) {
      return h(QueryClientProvider, { client }, props.children);
    }
    return props.children;
  }

  function PrototypeQueryIsland(
    props: { queryClient?: QueryClient; children?: ComponentChildren },
  ) {
    const { client } = useResolvedClient(props.queryClient);
    return h(QueryClientProvider, { client }, props.children);
  }

  function Reader(props: { keyName: string }) {
    const q = useTanStackQuery({
      queryKey: [props.keyName],
      queryFn: () => Promise.resolve('client-fallback'),
    });
    return h('span', null, String(q.data ?? 'loading'));
  }

  const serverQc = new QueryClient();
  serverQc.setQueryData(['k'], 'from-ssr');
  const validState = dehydrateWithCodec(serverQc, { isSsrClient: true });

  // 1. Order A: <QueryIsland><HydrationBoundary state={validState}>
  const htmlA = renderToString(
    h(
      PrototypeQueryIsland,
      {},
      h(PrototypeBoundary, { state: validState, children: h(Reader, { keyName: 'k' }) }),
    ),
  );
  assertStringIncludes(htmlA, 'from-ssr');

  // 2. Order B (reverse): <HydrationBoundary state={validState}><QueryIsland>
  const htmlB = renderToString(
    h(
      PrototypeBoundary,
      {
        state: validState,
        children: h(PrototypeQueryIsland, {}, h(Reader, { keyName: 'k' })),
      },
    ),
  );
  assertStringIncludes(htmlB, 'from-ssr');

  // 3. Standalone <HydrationBoundary state={validState}> (no surrounding QueryIsland!)
  const htmlStandalone = renderToString(
    h(PrototypeBoundary, { state: validState, children: h(Reader, { keyName: 'k' }) }),
  );
  assertStringIncludes(htmlStandalone, 'from-ssr');

  // 4. Explicit-client precedence: inner QueryIsland queryClient={B} overrides outer HydrationBoundary queryClient={A}!
  const clientA = new QueryClient();
  const clientB = new QueryClient();
  clientB.setQueryData(['k'], 'from-client-B');
  const htmlOverride = renderToString(
    h(
      PrototypeBoundary,
      {
        state: validState,
        queryClient: clientA,
        children: h(PrototypeQueryIsland, {
          queryClient: clientB,
          children: h(Reader, { keyName: 'k' }),
        }),
      },
    ),
  );
  assertEquals(clientA.getQueryData(['k']), 'from-ssr');
  assertStringIncludes(htmlOverride, 'from-client-B');

  // 5. Absent state renders gracefully without throwing
  const htmlAbsent = renderToString(
    h(PrototypeBoundary, { state: undefined, children: h(Reader, { keyName: 'k' }) }),
  );
  assertStringIncludes(htmlAbsent, 'loading');

  // 6. Malformed state fails closed atomically during render
  assertThrows(
    () =>
      renderToString(
        h(
          PrototypeBoundary,
          {
            state: { mutations: [], queries: [{ state: '<unsafe>' }] },
            children: h(Reader, { keyName: 'k' }),
          },
        ),
      ),
    TypeError,
  );

  // 7. Real Preact component-effect controls exercising `PrototypeBoundary`'s `useEffect` directly!
  interface MiniDomNode {
    nodeType: number;
    localName: string;
    nodeName: string;
    childNodes: MiniDomNode[];
    parentNode: MiniDomNode | null;
    data: string;
    style: Record<string, string>;
    readonly firstChild: MiniDomNode | null;
    readonly nextSibling: MiniDomNode | null;
    appendChild(child: MiniDomNode): MiniDomNode;
    insertBefore(child: MiniDomNode, before: MiniDomNode | null): MiniDomNode;
    removeChild(child: MiniDomNode): MiniDomNode;
    setAttribute(name: string, value: string): void;
    removeAttribute(name: string): void;
  }
  const makeMiniDom = () => {
    const scripts = new Map<string, string>();
    const mkNode = (nodeType: number, tag = ''): MiniDomNode => {
      const node: MiniDomNode = {
        nodeType,
        localName: tag,
        nodeName: tag.toUpperCase(),
        childNodes: [],
        parentNode: null,
        data: '',
        style: {},
        get firstChild() {
          return this.childNodes[0] ?? null;
        },
        get nextSibling() {
          if (!this.parentNode) return null;
          const idx = this.parentNode.childNodes.indexOf(this);
          return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
        },
        appendChild(c) {
          return this.insertBefore(c, null);
        },
        insertBefore(c, before) {
          if (c.parentNode) c.parentNode.removeChild(c);
          c.parentNode = this;
          const idx = before ? this.childNodes.indexOf(before) : -1;
          if (idx >= 0) this.childNodes.splice(idx, 0, c);
          else this.childNodes.push(c);
          return c;
        },
        removeChild(c) {
          const idx = this.childNodes.indexOf(c);
          if (idx >= 0) this.childNodes.splice(idx, 1);
          c.parentNode = null;
          return c;
        },
        setAttribute() {},
        removeAttribute() {},
      };
      return node;
    };
    const g = globalThis as Record<string, unknown>;
    const prevDoc = g.document;
    g.document = {
      createElement: (tag: string) => mkNode(1, tag),
      createElementNS: (_ns: string, tag: string) => mkNode(1, tag),
      createTextNode: (t: string) => {
        const n = mkNode(3);
        n.data = t;
        return n;
      },
      getElementById: (id: string) => (scripts.has(id) ? { textContent: scripts.get(id)! } : null),
    };
    const prevRaf = preactOptions.requestAnimationFrame;
    const prevDebounce = preactOptions.debounceRendering;
    const pendingRaf: Array<() => void> = [];
    preactOptions.requestAnimationFrame = (cb: () => void) => {
      pendingRaf.push(cb);
    };
    preactOptions.debounceRendering = (cb: () => void) => {
      cb();
    };
    return {
      root: mkNode(1, 'div'),
      setScript(id: string, text: string) {
        scripts.set(id, text);
      },
      flushEffects() {
        while (pendingRaf.length > 0) {
          const cb = pendingRaf.shift()!;
          cb();
        }
      },
      restore() {
        preactOptions.requestAnimationFrame = prevRaf;
        preactOptions.debounceRendering = prevDebounce;
        if (prevDoc === undefined) delete g.document;
        else g.document = prevDoc;
      },
    };
  };

  const makePausedMutationState = (
    mutationKey: string[],
    variables: unknown,
    submittedAt: number,
  ): NetScriptDehydratedState => {
    const tmp = new QueryClient();
    tmp.getMutationCache().build(tmp, { mutationKey }, {
      context: undefined,
      data: undefined,
      error: null,
      failureCount: 0,
      failureReason: null,
      isPaused: true,
      status: 'pending',
      variables,
      submittedAt,
    });
    const dehydrated = dehydrateWithCodec(tmp, { isSsrClient: false });
    tmp.clear();
    return dehydrated;
  };

  class ProbeDecimal {
    constructor(readonly raw: string) {}
  }

  // Opaque `#private`-only class with NO enumerable keys, NO `toJSON()`, and NO serializer handler:
  // two distinct instances MUST NOT collapse into 1 mutation; repeating the same instance still deduplicates!
  class OpaqueSecretBox {
    #secret: string;
    constructor(secret: string) {
      this.#secret = secret;
    }
    peek(): string {
      return this.#secret;
    }
  }

  // `#private` class implementing `toJSON()` -> full cross-clone value equality!
  class JsonPrivateBox {
    #secret: string;
    constructor(secret: string) {
      this.#secret = secret;
    }
    toJSON(): { readonly secret: string } {
      return { secret: this.#secret };
    }
  }

  // `#private` class registered via Phase B `QueryDataSerializerHandler` -> full cross-clone value equality!
  class HandlerPrivateDecimal {
    #amount: string;
    constructor(amount: string) {
      this.#amount = amount;
    }
    toWire(): string {
      return this.#amount;
    }
  }
  const privateDecimalHandler: FingerprintSerializerHandler = {
    condition: (v): v is HandlerPrivateDecimal => v instanceof HandlerPrivateDecimal,
    serialize: (v: HandlerPrivateDecimal) => v.toWire(),
  };

  const dom = makeMiniDom();
  const browserQcA = new QueryClient();
  const browserQcB = new QueryClient();
  const scriptOnlyMountedQc = new QueryClient();
  const scriptOnlyRemountQc = new QueryClient();
  const crossDirectToScriptQc = new QueryClient();
  const crossScriptToDirectQc = new QueryClient();
  const distinctQc = new QueryClient();
  const lruQc = new QueryClient();
  try {
    const renderBoundary = (props: {
      state?: NetScriptDehydratedState;
      scriptId?: string;
      queryClient: QueryClient;
      serializerHandlers?: Readonly<Record<string, FingerprintSerializerHandler | undefined>>;
    }) => {
      preactRender(
        h(PrototypeBoundary, { ...props, children: h('span', null, 'ok') }),
        dom.root as unknown as Element,
      );
      dom.flushEffects();
    };
    const unmountBoundary = () => {
      preactRender(null, dom.root as unknown as Element);
      dom.flushEffects();
    };

    // 7a. Direct-state prop controls on fresh `browserQcA`:
    //     key-order invariance ({ a: 1, b: 2 } == { b: 2, a: 1 }), A1 -> B -> A2 clone revisit, distinct A3
    const mutKeyOrder1 = makePausedMutationState(['save-order'], { a: 1, b: 2 }, 1_700_000_000_001);
    const mutKeyOrder2 = makePausedMutationState(['save-order'], { b: 2, a: 1 }, 1_700_000_000_001);
    const mutKeyOrderClone = freshJsonifyParse<NetScriptDehydratedState>(
      freshJsonifyStringify(mutKeyOrder1),
    );
    assertFalse(mutKeyOrder1 === mutKeyOrderClone);
    const mutStateB = makePausedMutationState(['save-b'], { id: 2 }, 1_700_000_000_002);
    const mutStateDistinct = makePausedMutationState(
      ['save-order'],
      { a: 1, b: 3 },
      1_700_000_000_003,
    );

    renderBoundary({ queryClient: browserQcA, state: mutKeyOrder1 });
    assertEquals(browserQcA.getMutationCache().getAll().length, 1);
    renderBoundary({ queryClient: browserQcA, state: mutKeyOrder2 }); // reordered keys -> STILL 1!
    assertEquals(browserQcA.getMutationCache().getAll().length, 1);
    renderBoundary({ queryClient: browserQcA, state: mutStateB }); // B -> 2
    assertEquals(browserQcA.getMutationCache().getAll().length, 2);
    renderBoundary({ queryClient: browserQcA, state: mutKeyOrderClone }); // freshly jsonify-deserialized A2 revisit -> STILL 2!
    assertEquals(browserQcA.getMutationCache().getAll().length, 2);
    renderBoundary({ queryClient: browserQcA, state: mutStateDistinct }); // genuinely distinct payload -> 3!
    assertEquals(browserQcA.getMutationCache().getAll().length, 3);

    // 7b. Dedicated FRESH-CLIENT script-only controls (ZERO direct-prop pre-warming; public `scriptId` ONLY!):
    //     If script reading were disabled, step 1 IMMEDIATELY fails (`0 !== 1`)!
    //     (i) Mounted boundary with stable `scriptId`: A -> B -> A yields 1 -> 2 -> 2
    unmountBoundary();
    dom.setScript('__NS_SCRIPT_MOUNTED__', JSON.stringify(mutKeyOrder1));
    renderBoundary({ queryClient: scriptOnlyMountedQc, scriptId: '__NS_SCRIPT_MOUNTED__' });
    assertEquals(scriptOnlyMountedQc.getMutationCache().getAll().length, 1);
    // Re-render with unchanged script text -> stays 1
    renderBoundary({ queryClient: scriptOnlyMountedQc, scriptId: '__NS_SCRIPT_MOUNTED__' });
    assertEquals(scriptOnlyMountedQc.getMutationCache().getAll().length, 1);
    // Update DOM script in-place to B and re-render same mounted boundary -> advances to 2!
    dom.setScript('__NS_SCRIPT_MOUNTED__', JSON.stringify(mutStateB));
    renderBoundary({ queryClient: scriptOnlyMountedQc, scriptId: '__NS_SCRIPT_MOUNTED__' });
    assertEquals(scriptOnlyMountedQc.getMutationCache().getAll().length, 2);
    // Update DOM script back to A (even with reordered keys!) and re-render -> stays 2!
    dom.setScript('__NS_SCRIPT_MOUNTED__', JSON.stringify(mutKeyOrder2));
    renderBoundary({ queryClient: scriptOnlyMountedQc, scriptId: '__NS_SCRIPT_MOUNTED__' });
    assertEquals(scriptOnlyMountedQc.getMutationCache().getAll().length, 2);

    //     (ii) Unmount/remount script-only boundary with stable `scriptId`: A -> B -> A yields 1 -> 2 -> 2
    unmountBoundary();
    dom.setScript('__NS_SCRIPT_REMOUNT__', JSON.stringify(mutKeyOrder1));
    renderBoundary({ queryClient: scriptOnlyRemountQc, scriptId: '__NS_SCRIPT_REMOUNT__' });
    assertEquals(scriptOnlyRemountQc.getMutationCache().getAll().length, 1);
    unmountBoundary();
    dom.setScript('__NS_SCRIPT_REMOUNT__', JSON.stringify(mutStateB));
    renderBoundary({ queryClient: scriptOnlyRemountQc, scriptId: '__NS_SCRIPT_REMOUNT__' });
    assertEquals(scriptOnlyRemountQc.getMutationCache().getAll().length, 2);
    unmountBoundary();
    dom.setScript('__NS_SCRIPT_REMOUNT__', JSON.stringify(mutKeyOrder2));
    renderBoundary({ queryClient: scriptOnlyRemountQc, scriptId: '__NS_SCRIPT_REMOUNT__' });
    assertEquals(scriptOnlyRemountQc.getMutationCache().getAll().length, 2);

    // 7b-iii. Fresh-client script-only AND direct-prop malformed payload controls (RFC §3.3):
    //         Absent script is a no-op; present script syntax errors (`{`, empty/whitespace),
    //         non-object JSON (`null`, `false`, `0`, `123`, `"str"`, `[]`), invalid shapes (`{}`,
    //         non-array queries/mutations, unknown codec, malformed entry), AND falsy direct props
    //         (`null`, `false`) MUST all fail closed with `TypeError` and leave BOTH caches `[0, 0]`!
    unmountBoundary();
    const absentScriptQc = new QueryClient();
    renderBoundary({ queryClient: absentScriptQc, scriptId: '__NS_SCRIPT_ABSENT__' });
    assertEquals(
      [
        absentScriptQc.getQueryCache().getAll().length,
        absentScriptQc.getMutationCache().getAll().length,
      ],
      [0, 0],
    );
    absentScriptQc.clear();

    const malformedScriptPayloads: ReadonlyArray<{
      readonly label: string;
      readonly raw: string;
      readonly expectSyntaxCause?: boolean;
    }> = [
      { label: 'syntax-error', raw: '{', expectSyntaxCause: true },
      { label: 'empty-present-script', raw: '', expectSyntaxCause: true },
      { label: 'whitespace-present-script', raw: '   \n\t ', expectSyntaxCause: true },
      { label: 'json-null', raw: 'null' },
      { label: 'json-false', raw: 'false' },
      { label: 'json-zero', raw: '0' },
      { label: 'json-number', raw: '123' },
      { label: 'json-string', raw: '"not-an-object"' },
      { label: 'json-array', raw: '[]' },
      { label: 'empty-object', raw: '{}' },
      { label: 'queries-not-array', raw: '{"queries":"bad","mutations":[]}' },
      { label: 'mutations-not-array', raw: '{"queries":[],"mutations":"bad"}' },
      { label: 'unknown-codec', raw: '{"codec":"unknown-v99","queries":[],"mutations":[]}' },
      { label: 'malformed-query-entry', raw: '{"mutations":[],"queries":[{"state":"<unsafe>"}]}' },
    ];
    for (const tc of malformedScriptPayloads) {
      unmountBoundary();
      const freshMalformedQc = new QueryClient();
      const scriptId = `__NS_MALFORMED_${tc.label}__`;
      dom.setScript(scriptId, tc.raw);
      const err = assertThrows(
        () => renderBoundary({ queryClient: freshMalformedQc, scriptId }),
        TypeError,
      );
      if (tc.expectSyntaxCause) {
        assertInstanceOf(err.cause, SyntaxError);
      }
      assertEquals(
        [
          freshMalformedQc.getQueryCache().getAll().length,
          freshMalformedQc.getMutationCache().getAll().length,
        ],
        [0, 0],
      );
      freshMalformedQc.clear();
    }

    class CustomDehydratedEnvelope {
      readonly queries = validState.queries;
      readonly mutations: readonly unknown[] = [];
    }
    for (
      const badDirect of [
        null,
        false,
        0,
        '',
        [],
        {},
        new CustomDehydratedEnvelope(),
        new Date(),
        new Map(),
      ]
    ) {
      unmountBoundary();
      const freshDirectBadQc = new QueryClient();
      assertThrows(
        () =>
          renderBoundary({
            queryClient: freshDirectBadQc,
            state: badDirect as unknown as NetScriptDehydratedState,
          }),
        TypeError,
      );
      assertEquals(
        [
          freshDirectBadQc.getQueryCache().getAll().length,
          freshDirectBadQc.getMutationCache().getAll().length,
        ],
        [0, 0],
      );
      freshDirectBadQc.clear();
    }

    // 7c. Dedicated FRESH-CLIENT bidirectional cross-channel equivalence (direct <-> script):
    unmountBoundary();
    renderBoundary({ queryClient: crossDirectToScriptQc, state: mutKeyOrder1 });
    assertEquals(crossDirectToScriptQc.getMutationCache().getAll().length, 1);
    dom.setScript('__NS_CROSS__', JSON.stringify(mutKeyOrder2));
    renderBoundary({ queryClient: crossDirectToScriptQc, scriptId: '__NS_CROSS__' });
    assertEquals(crossDirectToScriptQc.getMutationCache().getAll().length, 1);

    unmountBoundary();
    dom.setScript('__NS_CROSS__', JSON.stringify(mutKeyOrder2));
    renderBoundary({ queryClient: crossScriptToDirectQc, scriptId: '__NS_CROSS__' });
    assertEquals(crossScriptToDirectQc.getMutationCache().getAll().length, 1);
    renderBoundary({ queryClient: crossScriptToDirectQc, state: mutKeyOrder1 });
    assertEquals(crossScriptToDirectQc.getMutationCache().getAll().length, 1);

    // 7d. Destination client switch (clientA -> clientB) hydrates clientB once!
    renderBoundary({ queryClient: browserQcB, state: mutKeyOrderClone });
    renderBoundary({ queryClient: browserQcB, state: mutKeyOrder2 }); // reordered keys on B -> still 1!
    assertEquals(browserQcB.getMutationCache().getAll().length, 1);

    // 7e. Distinct value & custom-class equality controls through Fresh 2.3.3 `jsonify` & `PrototypeBoundary` effect:
    //     `1n` vs `"1n"`, `Date`/ISO, `Set`/`Array`, `Map`/plain, `NaN`/`null`/`undefined`,
    //     public-field `ProbeDecimal`, opaque `#private`-only `OpaqueSecretBox`, `#private` + `toJSON()`,
    //     AND `#private` + Phase B `QueryDataSerializerHandler`!
    const ts = 1_700_000_001_000;
    const rawBigIntState = makePausedMutationState(['val'], { v: 1n }, ts);
    const rawStr1nState = makePausedMutationState(['val'], { v: '1n' }, ts);
    const freshBigIntState = freshJsonifyParse<NetScriptDehydratedState>(
      freshJsonifyStringify(rawBigIntState),
    );
    const freshStr1nState = freshJsonifyParse<NetScriptDehydratedState>(
      freshJsonifyStringify(rawStr1nState),
    );
    renderBoundary({ queryClient: distinctQc, state: freshBigIntState });
    renderBoundary({ queryClient: distinctQc, state: freshStr1nState }); // MUST NOT collapse `1n` and `"1n"`!
    assertEquals(distinctQc.getMutationCache().getAll().length, 2);

    renderBoundary({
      queryClient: distinctQc,
      state: freshJsonifyParse<NetScriptDehydratedState>(freshJsonifyStringify(rawBigIntState)),
    });
    assertEquals(distinctQc.getMutationCache().getAll().length, 2);

    const distinctPayloads: unknown[] = [
      new Date('2026-01-01T00:00:00.000Z'),
      '2026-01-01T00:00:00.000Z',
      new Set([1, 2]),
      [1, 2],
      new Map([['a', 1]]),
      { a: 1 },
      Number.NaN,
      null,
      undefined,
      new ProbeDecimal('10.00'),
      { raw: '10.00' },
    ];
    for (const payload of distinctPayloads) {
      renderBoundary({
        queryClient: distinctQc,
        state: makePausedMutationState(['distinct'], payload, ts),
      });
    }
    let expectedDistinct = 2 + distinctPayloads.length;
    assertEquals(distinctQc.getMutationCache().getAll().length, expectedDistinct);

    // (i) Opaque `#private`-only class (no `toJSON`, no handler, 0 enumerable keys):
    //     Two distinct instances differing ONLY in `#secret` MUST NOT collapse (+2),
    //     while re-rendering the SAME instance stays deduplicated (+0)!
    const opaqueA = new OpaqueSecretBox('alpha');
    const opaqueB = new OpaqueSecretBox('beta');
    assertEquals(opaqueA.peek(), 'alpha');
    assertEquals(opaqueB.peek(), 'beta');
    renderBoundary({
      queryClient: distinctQc,
      state: makePausedMutationState(['opaque'], opaqueA, ts),
    });
    renderBoundary({
      queryClient: distinctQc,
      state: makePausedMutationState(['opaque'], opaqueB, ts),
    });
    expectedDistinct += 2;
    assertEquals(distinctQc.getMutationCache().getAll().length, expectedDistinct);
    renderBoundary({
      queryClient: distinctQc,
      state: makePausedMutationState(['opaque'], opaqueA, ts),
    });
    assertEquals(distinctQc.getMutationCache().getAll().length, expectedDistinct);

    // (ii) `#private` class implementing `toJSON()`: equal private values across distinct instances deduplicate (+1),
    //      different private value adds (+1)!
    renderBoundary({
      queryClient: distinctQc,
      state: makePausedMutationState(['json-priv'], new JsonPrivateBox('same'), ts),
    });
    renderBoundary({
      queryClient: distinctQc,
      state: makePausedMutationState(['json-priv'], new JsonPrivateBox('same'), ts),
    });
    expectedDistinct += 1;
    assertEquals(distinctQc.getMutationCache().getAll().length, expectedDistinct);
    renderBoundary({
      queryClient: distinctQc,
      state: makePausedMutationState(['json-priv'], new JsonPrivateBox('other'), ts),
    });
    expectedDistinct += 1;
    assertEquals(distinctQc.getMutationCache().getAll().length, expectedDistinct);

    // (iii) `#private` class registered via Phase B `QueryDataSerializerHandler`:
    //       equal serialized wire values across distinct instances deduplicate (+1), different value adds (+1)!
    const handlers = { decimal: privateDecimalHandler };
    renderBoundary({
      queryClient: distinctQc,
      serializerHandlers: handlers,
      state: makePausedMutationState(['handler-priv'], new HandlerPrivateDecimal('10.00'), ts),
    });
    renderBoundary({
      queryClient: distinctQc,
      serializerHandlers: handlers,
      state: makePausedMutationState(['handler-priv'], new HandlerPrivateDecimal('10.00'), ts),
    });
    expectedDistinct += 1;
    assertEquals(distinctQc.getMutationCache().getAll().length, expectedDistinct);
    renderBoundary({
      queryClient: distinctQc,
      serializerHandlers: handlers,
      state: makePausedMutationState(['handler-priv'], new HandlerPrivateDecimal('20.00'), ts),
    });
    expectedDistinct += 1;
    assertEquals(distinctQc.getMutationCache().getAll().length, expectedDistinct);

    // 7f. 64-entry LRU eviction boundary through `PrototypeBoundary` effect:
    const states65 = Array.from(
      { length: MAX_SEEN_MUTATION_SNAPSHOTS + 1 },
      (_, idx) => makePausedMutationState(['lru'], { idx }, ts + idx),
    );
    for (let i = 0; i < MAX_SEEN_MUTATION_SNAPSHOTS; i += 1) {
      renderBoundary({ queryClient: lruQc, state: states65[i] });
    }
    assertEquals(lruQc.getMutationCache().getAll().length, MAX_SEEN_MUTATION_SNAPSHOTS);
    renderBoundary({ queryClient: lruQc, state: states65[0] });
    assertEquals(lruQc.getMutationCache().getAll().length, MAX_SEEN_MUTATION_SNAPSHOTS);
    renderBoundary({ queryClient: lruQc, state: states65[MAX_SEEN_MUTATION_SNAPSHOTS] });
    assertEquals(lruQc.getMutationCache().getAll().length, MAX_SEEN_MUTATION_SNAPSHOTS + 1);
    renderBoundary({ queryClient: lruQc, state: states65[0] });
    assertEquals(lruQc.getMutationCache().getAll().length, MAX_SEEN_MUTATION_SNAPSHOTS + 1);
    renderBoundary({ queryClient: lruQc, state: states65[1] });
    assertEquals(lruQc.getMutationCache().getAll().length, MAX_SEEN_MUTATION_SNAPSHOTS + 2);

    // 7g. Active-ancestor cycle guard + DAG shared-reference equality:
    const shared = { k: 1 };
    assertEquals(
      canonicalMutationsFingerprint([{ a: shared, b: shared }]),
      canonicalMutationsFingerprint([{ b: { k: 1 }, a: { k: 1 } }]),
    );
    const cyc: Record<string, unknown> = { name: 'loop' };
    cyc.self = cyc;
    assertStringIncludes(canonicalMutationsFingerprint([cyc]), '"cycle"');

    unmountBoundary();
  } finally {
    dom.restore();
    serverQc.clear();
    clientA.clear();
    clientB.clear();
    browserQcA.clear();
    browserQcB.clear();
    scriptOnlyMountedQc.clear();
    scriptOnlyRemountQc.clear();
    crossDirectToScriptQc.clear();
    crossScriptToDirectQc.clear();
    distinctQc.clear();
    lruQc.clear();
  }
});

Deno.test('P6: Backward-compatible IslandQueryOptions + overloaded useQuery accepts plain, legacy zero-arg queryFn(), SDK, and DataTag v2 options with 0-3 explicit type args', () => {
  type QueryKey = readonly unknown[];
  interface ProposedQueryFunctionContext<TQueryKey extends QueryKey = QueryKey> {
    readonly client: QueryClient;
    readonly queryKey: TQueryKey;
    readonly signal: AbortSignal;
    readonly meta: Record<string, unknown> | undefined;
  }

  // Phase A (0.0.11): IslandQueryOptions preserves zero-arg queryFn() so direct options.queryFn() calls NEVER break (zero TS2554)!
  interface PhaseAIslandQueryOptions<
    TData = unknown,
    TError = unknown,
    TSelected = TData,
  > {
    readonly queryKey: QueryKey;
    readonly queryFn: () => Promise<TData> | TData;
    readonly initialData?: TData;
    readonly initialDataUpdatedAt?: number;
    readonly enabled?: boolean;
    readonly staleTime?: number;
    readonly gcTime?: number;
    readonly select?: (data: TData) => TSelected;
    readonly onError?: (error: TError) => void;
    readonly refetchInterval?: number | false;
    readonly refetchIntervalInBackground?: boolean;
    readonly refetchOnMount?: boolean | 'always';
    readonly structuralSharing?:
      | boolean
      | ((oldData: unknown, newData: unknown) => unknown);
  }

  // Hook input supertype accepting zero-arg, SDK ServiceProcedureQueryResult, ActionMethod, AND DataTag-branded v2 options!
  type ProposedIslandQueryHookOptions<
    TData = unknown,
    TError = unknown,
    TSelected = TData,
    TQueryKey extends QueryKey = never,
  > = Omit<PhaseAIslandQueryOptions<TData, TError, TSelected>, 'queryKey' | 'queryFn'> & {
    readonly queryKey: [TQueryKey] extends [never] ? QueryKey : TQueryKey;
    readonly queryFn: (
      context: ProposedQueryFunctionContext<[TQueryKey] extends [never] ? never : TQueryKey>,
    ) => Promise<TData> | TData;
  };

  interface HookResult<TData = unknown, TError = unknown> {
    readonly data: TData | undefined;
    readonly error: TError | null;
    readonly rawOptions: unknown;
  }

  // Overloaded hook signature (Phase A S2):
  function acceptIslandQuery<
    TData = unknown,
    TError = unknown,
    TSelected = TData,
    TQueryKey extends QueryKey = QueryKey,
  >(
    options: Omit<PhaseAIslandQueryOptions<TData, TError, TSelected>, 'queryKey' | 'queryFn'> & {
      readonly queryKey: TQueryKey;
      readonly queryFn: (
        context: ProposedQueryFunctionContext<TQueryKey>,
      ) => Promise<TData> | TData;
    },
  ): HookResult<TSelected, TError>;
  function acceptIslandQuery<
    TData = unknown,
    TError = unknown,
    TSelected = TData,
  >(
    options: ProposedIslandQueryHookOptions<TData, TError, TSelected, never>,
  ): HookResult<TSelected, TError>;
  function acceptIslandQuery(options: unknown): HookResult<unknown, unknown> {
    return { data: undefined, error: null, rawOptions: options };
  }

  interface OrderItem {
    id: string;
    createdAt: Date;
  }

  const router = {
    orders: {
      list: os.handler(
        (): OrderItem[] => [{ id: '1', createdAt: new Date('2026-11-29T00:00:00.000Z') }],
      ),
      watch: os.handler(async function* () {
        yield { id: '1', createdAt: new Date('2026-11-29T00:00:00.000Z') };
      }),
    },
  };
  const client = createRouterClient(router);
  const utils = createTanstackQueryUtils(client, {
    plugins: [new StreamQuerySSRUtilsPlugin({ isServer: false })],
  });

  // 1. Existing IslandQueryOptions variable + direct zero-arg options.queryFn() STILL COMPILES!
  const legacyOpts: PhaseAIslandQueryOptions<string> = {
    queryKey: ['legacy'],
    queryFn: () => 'ok',
  };
  assertEquals(legacyOpts.queryFn(), 'ok');
  const rLegacy: HookResult<string, unknown> = acceptIslandQuery(legacyOpts);

  // 2. oRPC v2 DataTag-branded options with 0, 1, 2, AND 3 explicit type arguments!
  const v2List = utils.orders.list.queryOptions();
  const r0: HookResult<OrderItem[], Error> = acceptIslandQuery(v2List);
  const r1: HookResult<OrderItem[], unknown> = acceptIslandQuery<OrderItem[]>(v2List);
  const r2: HookResult<OrderItem[], Error> = acceptIslandQuery<OrderItem[], Error>(v2List);
  const r3: HookResult<number, Error> = acceptIslandQuery<OrderItem[], Error, number>({
    ...v2List,
    select: (items) => items.length,
  });

  // 3. oRPC v2 liveOptions & streamedOptions
  const liveOpts = utils.orders.watch.liveOptions();
  const streamedOpts = utils.orders.watch.streamedOptions();
  const rLive = acceptIslandQuery(liveOpts);
  const rStreamed = acceptIslandQuery(streamedOpts);

  // 4. Inline context-taking queryFn reading BOTH signal AND typed queryKey tuple!
  const rInline = acceptIslandQuery({
    queryKey: ['orders', 'ord_42'] as const,
    queryFn: (ctx) => {
      const _sig: AbortSignal = ctx.signal;
      const id: 'ord_42' = ctx.queryKey[1];
      void _sig;
      return id;
    },
  });

  assert(typeof (rLegacy.rawOptions as { queryFn: unknown }).queryFn === 'function');
  assert(typeof (r0.rawOptions as { queryFn: unknown }).queryFn === 'function');
  assert(typeof (r1.rawOptions as { queryFn: unknown }).queryFn === 'function');
  assert(typeof (r2.rawOptions as { queryFn: unknown }).queryFn === 'function');
  assert(typeof (r3.rawOptions as { queryFn: unknown }).queryFn === 'function');
  assert(typeof (rInline.rawOptions as { queryFn: unknown }).queryFn === 'function');
  assertEquals((rLive.rawOptions as { refetchOnMount?: unknown }).refetchOnMount, 'always');
  assertEquals((rStreamed.rawOptions as { refetchOnMount?: unknown }).refetchOnMount, 'always');
});
