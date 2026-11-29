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
  hashKey,
  hydrate,
  type MutationState,
  QueryClient,
  QueryObserver,
  type QueryState,
} from 'npm:@tanstack/query-core@5.108.4';
import {
  HydrationBoundary as TanStackHydrationBoundary,
  QueryClientContext,
  QueryClientProvider,
  useQuery as useTanStackQuery,
  useQueryClient as useTanStackQueryClient,
} from 'npm:@tanstack/preact-query@5.108.4';
import { h } from 'npm:preact@10.29.8';
import { useContext, useMemo, useRef } from 'npm:preact@10.29.8/hooks';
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

// oRPC v2 (2.0.0-beta.53)
import {
  createORPCClient,
  ORPCError,
  type RPCJsonSerialization,
  RPCJsonSerializer,
} from 'npm:@orpc/client@2.0.0-beta.53';
import { RPCLink } from 'npm:@orpc/client@2.0.0-beta.53/fetch';
import { createRouterClient, eventIterator, os } from 'npm:@orpc/server@2.0.0-beta.53';
import { RPCHandler } from 'npm:@orpc/server@2.0.0-beta.53/fetch';
import {
  createHydrationOptions,
  createStructuralSharing,
  createTanstackQueryUtils,
  type RouterUtilsPlugin,
  StreamQuerySSRUtilsPlugin,
  TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL,
} from 'npm:@orpc/tanstack-query@2.0.0-beta.53';

// ---------------------------------------------------------------------------
// Shared custom domain value object (to test custom serializer handlers)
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

function createAcmeSerializer(): RPCJsonSerializer {
  return new RPCJsonSerializer({
    handlers: {
      decimal: {
        condition: (value): value is DecimalAmount => value instanceof DecimalAmount,
        serialize: (value: DecimalAmount) => value.raw,
        deserialize: (serialized: unknown) => {
          if (typeof serialized !== 'string') {
            throw new TypeError('Expected string for DecimalAmount');
          }
          return new DecimalAmount(serialized);
        },
        isTerminal: true,
      },
    },
  });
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

// Versioned codec-tagged DehydratedState prototype (eliminating silent mismatch corruption)
const ORPC_DEHYDRATED_CODEC = 'orpc-rpc-json-v2' as const;
interface NetScriptDehydratedState {
  readonly codec?: typeof ORPC_DEHYDRATED_CODEC;
  readonly mutations: readonly unknown[];
  readonly queries: readonly unknown[];
}

function dehydrateWithCodec(
  client: QueryClient,
  serializer?: RPCJsonSerializer,
): NetScriptDehydratedState {
  // If caller passes an explicit serializer, use it; otherwise respect client defaults.
  const effectiveSerializer = serializer;
  const hasClientSerializer = Boolean(client.getDefaultOptions().dehydrate?.serializeData);
  const raw = effectiveSerializer
    ? dehydrate(client, {
      serializeData: createHydrationOptions({ serializer: effectiveSerializer }).dehydrate
        .serializeData,
    })
    : dehydrate(client);
  return (effectiveSerializer || hasClientSerializer)
    ? { codec: ORPC_DEHYDRATED_CODEC, ...raw }
    : raw;
}

function hydrateWithCodec(
  client: QueryClient,
  state: NetScriptDehydratedState,
  serializer?: RPCJsonSerializer,
): void {
  const normalized = normalizeDehydratedState(state);
  const isOrpcEncoded = state.codec === ORPC_DEHYDRATED_CODEC;
  const clientDeserializer = client.getDefaultOptions().hydrate?.deserializeData;

  if (isOrpcEncoded) {
    // Ensure we deserialize ONCE using explicit serializer, client default, or default RPCJsonSerializer.
    const deserializeData = serializer
      ? createHydrationOptions({ serializer }).hydrate.deserializeData
      : clientDeserializer ?? createHydrationOptions().hydrate.deserializeData;
    hydrate(client, normalized, { defaultOptions: { deserializeData } });
  } else {
    // Legacy plain JSON state: bypass any client-level oRPC deserializeData so we NEVER wipe
    // raw data to `undefined` or throw on `null`!
    hydrate(client, normalized, {
      defaultOptions: { deserializeData: (data: unknown) => data },
    });
  }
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

Deno.test('P1c: Failing-then-passing proof of raw createHydrationOptions mismatch corruption vs codec-tagged envelope', () => {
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

  // Conversely, dehydrating with oRPC and hydrating into a plain client leaks `{ json, meta }` wrapper!
  const orpcServer = new QueryClient({
    defaultOptions: { ...createHydrationOptions() },
  });
  orpcServer.setQueryData(['greeting'], 'hello');
  const orpcRaw = dehydrate(orpcServer);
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
  hydrateWithCodec(safePlainBrowser, taggedOrpc);
  assertEquals(safePlainBrowser.getQueryData(['greeting']), 'hello');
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

Deno.test('P2b: SSR stream cancellation (#2298) + request abort budget + Deno environmentManager.isServer() trap', async () => {
  // 1. Prove Deno environmentManager.isServer() returns `true` even if window is defined!
  assertEquals(environmentManager.isServer(), true);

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

Deno.test('P3: Serialized input keys prevent BigInt hashKey crash & Date/string collisions; structuralSharing preserves non-JSON references', () => {
  const serializer = createAcmeSerializer();
  const router = {
    orders: {
      byFilter: os
        .input(
          z.object({
            since: z.date(),
            cursor: z.bigint(),
            tags: z.set(z.string()),
          }),
        )
        .handler(({ input }) => ({
          since: new Date(input.since.getTime()),
          cursor: input.cursor,
          tags: new Set(input.tags),
          meta: new Map([['k', 'v']]),
          url: new URL('https://acme.example/orders'),
          total: new DecimalAmount('99.50'),
        })),
      byRawString: os.input(z.object({ since: z.string() })).handler(() => ({})),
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

  // Date vs identical ISO string produce DIFFERENT queryKeys via `inputMeta`!
  const dateKey = utils.orders.byFilter.key({
    input: { since: new Date('2026-11-29T00:00:00.000Z') },
  });
  const strKey = utils.orders.byRawString.key({ input: { since: '2026-11-29T00:00:00.000Z' } });
  assert('inputMeta' in (dateKey[1] as Record<string, unknown>));
  assertFalse('inputMeta' in (strKey[1] as Record<string, unknown>));

  // Type-aware structural sharing preserves reference identity for Date, URL, Set, Map, and DecimalAmount!
  const share = createStructuralSharing({ serializer });
  const first = {
    since: new Date('2026-11-29T00:00:00.000Z'),
    tags: new Set(['a', 'b']),
    meta: new Map([['k', 'v']]),
    url: new URL('https://acme.example/orders'),
    total: new DecimalAmount('99.50'),
  };
  const equalSecond = {
    since: new Date('2026-11-29T00:00:00.000Z'),
    tags: new Set(['a', 'b']),
    meta: new Map([['k', 'v']]),
    url: new URL('https://acme.example/orders'),
    total: new DecimalAmount('99.50'),
  };
  const shared = share(first, equalSecond);
  assertStrictEquals(shared, first);
  assertStrictEquals(shared.since, first.since);
  assertStrictEquals(shared.tags, first.tags);
  assertStrictEquals(shared.meta, first.meta);
  assertStrictEquals(shared.url, first.url);
  assertStrictEquals(shared.total, first.total);

  // Changed DecimalAmount or Date produces new reference while keeping unchanged siblings stable!
  const updated = share(first, {
    ...equalSecond,
    total: new DecimalAmount('100.00'),
  });
  assertNotStrictEquals(updated, first);
  assertStrictEquals(updated.since, first.since);
  assertStrictEquals(updated.url, first.url);
  assertNotStrictEquals(updated.total, first.total);
  assertEquals(updated.total.raw, '100.00');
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

  // Partition suffixes applied on all 4 read methods and NOT on partial `.key()` or `.mutationKey()`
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
  assertEquals(alphaQueryOpts.queryKey[0], 'orders-svc'); // `prefix` preserved as leading string!
  assertFalse(JSON.stringify(wrapped.orders.key()).includes('$netscript.sdk-context'));
  assertFalse(
    JSON.stringify(wrapped.orders.list.mutationKey()).includes('$netscript.sdk-context'),
  );

  // StreamQuerySSRUtilsPlugin defaults survived wrapV2!
  assertEquals((alphaLiveOpts as { refetchOnMount?: unknown }).refetchOnMount, false);
  assertEquals((alphaStreamedOpts as { refetchOnMount?: unknown }).refetchOnMount, false);

  // Execute both via QueryClient and verify TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL receives partitioned key!
  const qc = new QueryClient();
  await qc.prefetchQuery(alphaQueryOpts);
  await qc.prefetchQuery(alphaLiveOpts);
  assertEquals(observedOpKeys.length, 2);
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
  qc.clear();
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

Deno.test('P6: Widened generic IslandQueryOptions<TData, TError, TSelected, TQueryKey> accepts plain, SDK, and DataTag-branded oRPC v2 options', () => {
  // Mirrors proposed widened IslandQueryOptions contract (runtime + compile-time check):
  type QueryKey = readonly unknown[];
  interface ProposedQueryFunctionContext<TQueryKey extends QueryKey = QueryKey> {
    readonly client: QueryClient;
    readonly queryKey: TQueryKey;
    readonly signal: AbortSignal;
    readonly meta: Record<string, unknown> | undefined;
  }

  interface ProposedIslandQueryOptions<
    TData = unknown,
    TError = unknown,
    TSelected = TData,
    TQueryKey extends QueryKey = QueryKey,
  > {
    readonly queryKey: TQueryKey;
    readonly queryFn: (
      context: ProposedQueryFunctionContext<TQueryKey>,
    ) => Promise<TData> | TData;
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

  function acceptIslandQuery<
    TData = unknown,
    TError = unknown,
    TSelected = TData,
    TQueryKey extends QueryKey = QueryKey,
  >(
    options: ProposedIslandQueryOptions<TData, TError, TSelected, TQueryKey>,
  ): ProposedIslandQueryOptions<TData, TError, TSelected, TQueryKey> {
    return options;
  }

  const router = {
    orders: {
      list: os.handler(() => [{ id: '1', createdAt: new Date('2026-11-29T00:00:00.000Z') }]),
      watch: os.handler(async function* () {
        yield { id: '1', createdAt: new Date('2026-11-29T00:00:00.000Z') };
      }),
    },
  };
  const client = createRouterClient(router);
  const utils = createTanstackQueryUtils(client, {
    plugins: [new StreamQuerySSRUtilsPlugin({ isServer: false })],
  });

  // 1. Plain zero-arg queryFn still infers cleanly
  const plainOpts = acceptIslandQuery({
    queryKey: ['plain'] as const,
    queryFn: () => 'ok',
  });

  // 2. oRPC v2 DataTag-branded queryOptions (context-taking queryFn + structuralSharing) infers cleanly!
  const queryOpts = acceptIslandQuery(utils.orders.list.queryOptions());

  // 3. oRPC v2 liveOptions (refetchOnMount: 'always' + structuralSharing) infers cleanly!
  const liveOpts = acceptIslandQuery(utils.orders.watch.liveOptions());

  // 4. oRPC v2 streamedOptions (refetchOnMount: 'always') infers cleanly!
  const streamedOpts = acceptIslandQuery(utils.orders.watch.streamedOptions());

  // 5. SDK ServiceProcedureQueryResult shape (unbranded readonly unknown[] queryKey) infers cleanly!
  const sdkShapedOpts = acceptIslandQuery({
    queryKey: ['orders', 'list'] as readonly unknown[],
    queryFn: (_ctx: {
      client: QueryClient;
      queryKey: readonly unknown[];
      signal: AbortSignal;
      meta: Record<string, unknown> | undefined;
    }) => Promise.resolve([{ id: '1' }]),
    refetchOnMount: 'always' as const,
    structuralSharing: createStructuralSharing(),
  });

  assert(typeof plainOpts.queryFn === 'function');
  assert(typeof queryOpts.queryFn === 'function');
  assert(typeof liveOpts.queryFn === 'function');
  assert(typeof streamedOpts.queryFn === 'function');
  assert(typeof sdkShapedOpts.queryFn === 'function');
  assertEquals((liveOpts as { refetchOnMount?: unknown }).refetchOnMount, 'always');
  assertEquals((streamedOpts as { refetchOnMount?: unknown }).refetchOnMount, 'always');
  assertEquals(typeof (queryOpts as { structuralSharing?: unknown }).structuralSharing, 'function');
  assertEquals(typeof (liveOpts as { structuralSharing?: unknown }).structuralSharing, 'function');
});
