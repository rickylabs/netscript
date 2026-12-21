import { canonicalMutationsFingerprint as fingerprint } from '../src/application/query/hydration-script.tsx';
import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { dehydrate, QueryClient } from '@tanstack/query-core';
import { renderToString } from 'preact-render-to-string';
import { createNetScriptQueryClient } from '@netscript/sdk/query-client';
import { defineQueryDataSerializerHandler } from '@netscript/sdk/query-client/hydration';
import {
  type DehydratedState,
  dehydrateQueryClient,
  hydrateFromDehydrated,
  HydrationBoundary,
  QueryHydrationScript,
  QueryIsland,
  useQueryClient,
} from '../src/application/query/mod.ts';
import { createSsrQueryClient } from '../src/application/query-ssr/mod.ts';

class Money {
  constructor(readonly cents: number) {}
}

const currency = defineQueryDataSerializerHandler({
  condition: (value): value is Money => value instanceof Money,
  serialize: (money) => money.cents,
  deserialize: (value) => {
    if (typeof value !== 'number') throw new TypeError('Expected cents');
    return new Money(value);
  },
});
const serializer = { handlers: { money: currency }, omitUndefinedProperties: false };

function throughScript(state: DehydratedState): DehydratedState {
  const html = renderToString(<QueryHydrationScript state={state} />);
  const payload = html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>'));
  assert(!/[<>\u2028\u2029]/u.test(payload));
  return JSON.parse(payload);
}

Deno.test('SSR hydration preserves all built-ins and custom types through props and JSON scripts', async () => {
  await using source = createSsrQueryClient({ serializer });
  const data = {
    at: new Date('2026-12-01T01:23:45.678Z'),
    cost: new Money(123),
    link: new URL('https://example.com'),
    ids: new Set([2n, 3n]),
    index: new Map([['a', 1n]]),
    numbers: [Infinity, -Infinity, NaN],
    missing: undefined,
    text: '</script>\u2028\u2029<script>',
  };
  source.setQueryData(['order'], data);
  const state = dehydrateQueryClient(source);
  assertEquals(state.codec, 'orpc-rpc-json-v2');
  for (const wire of [state, throughScript(state)]) {
    const browser = createNetScriptQueryClient({ hydration: serializer, gcTime: Infinity });
    hydrateFromDehydrated(browser, wire);
    const result = browser.getQueryData<typeof data>(['order']);
    assert(result);
    assert(Object.hasOwn(result, 'missing'));
    assertInstanceOf(result.cost, Money);
    assertEquals(result, data);
    const target = new QueryClient();
    hydrateFromDehydrated(target, throughScript(dehydrateQueryClient(browser)), { serializer });
    assertEquals(target.getQueryData(['order']), data);
    browser.clear();
    target.clear();
  }
});

Deno.test('successful entries without data cannot invalidate the rest of the snapshot', () => {
  const source = new QueryClient();
  source.setQueryData(['empty'], 'previous');
  source.getQueryCache().find({ queryKey: ['empty'] })!.setState({
    status: 'success',
    data: undefined,
  });
  source.setQueryData(['present'], null);
  const snapshot = dehydrateQueryClient(source);
  assertEquals(snapshot.queries.length, 1);
  const target = new QueryClient();
  hydrateFromDehydrated(target, throughScript(snapshot));
  assertEquals(target.getQueryState(['empty']), undefined);
  assertEquals(target.getQueryData(['present']), null);
});

Deno.test('SSR excludes mutations, stored failures and query metadata for the handle and callback client', async () => {
  const request = createSsrQueryClient();
  let raw: QueryClient | undefined;
  await request.fetchQuery({
    queryKey: ['ok'],
    meta: { secret: 'omit-meta' },
    queryFn: ({ client }) => {
      raw = client;
      return 1;
    },
  });
  const query = raw!.getQueryCache().find({ queryKey: ['ok'] })!;
  query.setState({
    error: new Error('secret'),
    fetchFailureReason: new Error('omit-reason'),
    fetchFailureCount: 2,
    errorUpdateCount: 1,
    errorUpdatedAt: 123,
  });
  await request.prefetchQuery({
    queryKey: ['failed'],
    queryFn: () => Promise.reject(new Error('hidden')),
  });
  for (const client of [request, raw!]) {
    assertThrows(() => dehydrateQueryClient(client, { includeMutations: true }), TypeError);
    const state = dehydrateQueryClient(client);
    assertEquals(state.queries.length, 1);
    assertEquals(state.mutations, []);
    assert(!JSON.stringify(state).includes('omit-'));
    assertStringIncludes(
      JSON.stringify(dehydrateQueryClient(client, { includeMeta: true })),
      'omit-meta',
    );
    const target = new QueryClient();
    hydrateFromDehydrated(target, state);
    const restored = target.getQueryState(['ok'])!;
    assertEquals([
      restored.error,
      restored.fetchFailureReason,
      restored.errorUpdatedAt,
      restored.errorUpdateCount,
      restored.fetchFailureCount,
    ], [null, null, 0, 0, 0]);
    target.clear();
  }
  await request.dispose();
  for (const client of [request, raw!]) {
    assertThrows(() => dehydrateQueryClient(client), DOMException);
  }
});

Deno.test('Hydration validates every entry before writing any query or mutation', () => {
  const source = new QueryClient();
  source.setQueryData(['first'], 1);
  source.setQueryData(['last'], new Money(42));
  const state = dehydrateQueryClient(source, { serializer });
  const target = new QueryClient();
  target.setQueryData(['kept'], true);
  const badData = [
    null,
    {},
    { json: 1, meta: false },
    { json: 1, meta: [null] },
    { json: 1, meta: [[]] },
    { json: 1, meta: [['unknown']] },
    { json: 1, meta: [['date', {}]] },
    { json: {}, meta: [['date', 'missing']] },
    { json: 'bad', meta: [['money']] },
    { json: 1, blobs: [] },
  ];
  const failed: unknown[] = [
    null,
    [],
    dehydrate(source),
    { ...state, codec: 'plain' },
    new Date(),
    { ...state, queries: [...state.queries, null] },
  ];
  for (const data of badData) {
    const fixture = JSON.parse(JSON.stringify(state));
    fixture.queries[1].state.data = data;
    failed.push(fixture);
  }
  for (const entry of failed) {
    assertThrows(
      () => Reflect.apply(hydrateFromDehydrated, null, [target, entry, { serializer }]),
      TypeError,
    );
    assertEquals(target.getQueryCache().getAll().length, 1);
    assertEquals(target.getMutationCache().getAll(), []);
  }
  for (const config of [undefined, { handlers: { money: undefined } }]) {
    assertThrows(
      () => hydrateFromDehydrated(target, state, { serializer: config }),
      TypeError,
      'Missing or disabled',
    );
    assertEquals(target.getQueryData(['first']), undefined);
  }
  assertEquals(target.getQueryData(['kept']), true);
  source.clear();
  target.clear();
});

Deno.test('HydrationBoundary renders new queries synchronously in either nesting order and respects an explicit client', () => {
  const source = new QueryClient();
  source.setQueryData(['row'], 'visible', { updatedAt: 300 });
  const state = dehydrateQueryClient(source);
  function Read() {
    const client = useQueryClient();
    return <span>{client.getQueryData<string>(['row'])}</span>;
  }
  for (
    const tree of [
      <HydrationBoundary key='alone' state={state}>
        <Read />
      </HydrationBoundary>,
      <HydrationBoundary key='outer' state={state}>
        <QueryIsland>
          <Read />
        </QueryIsland>
      </HydrationBoundary>,
      <QueryIsland key='inner'>
        <HydrationBoundary state={state}>
          <Read />
        </HydrationBoundary>
      </QueryIsland>,
    ]
  ) {
    assertEquals(renderToString(tree), '<span>visible</span>');
  }
  const parent = new QueryClient();
  const explicit = new QueryClient();
  explicit.setQueryData(['row'], 'current', { updatedAt: 100 });
  assertEquals(
    renderToString(
      <QueryIsland queryClient={parent}>
        <HydrationBoundary queryClient={explicit} state={state}>
          <Read />
        </HydrationBoundary>
      </QueryIsland>,
    ),
    '<span>current</span>',
  );
  assertEquals(parent.getQueryData(['row']), undefined);
  assertEquals(explicit.getQueryData(['row']), 'current');
  source.clear();
  parent.clear();
  explicit.clear();
});

Deno.test('Malformed script snapshots never partially hydrate the client', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const client = new QueryClient();
  const source = new QueryClient();
  source.setQueryData(['first'], 1);
  const state = dehydrateQueryClient(source);
  const fixture = JSON.parse(JSON.stringify(state));
  const invalid = [
    null,
    [],
    true,
    0,
    {},
    { queries: [], mutations: [] },
    { ...state, codec: 'json-v1' },
    { ...state, codec: 'unknown' },
    { ...state, mutations: [{}] },
    { ...state, queries: [...state.queries, null] },
    { ...state, mutations: 0 },
    { ...state, queries: false },
  ];
  fixture.queries[0].state.data = { json: '2026-12-01', meta: [['date']] };
  const malformed = ['', '{', ...invalid.map((x) => JSON.stringify(x))];
  try {
    for (const textContent of malformed) {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: { getElementById: () => ({ textContent }) },
      });
      const failure = assertThrows(() =>
        renderToString(
          <HydrationBoundary queryClient={client}>
            <span />
          </HydrationBoundary>,
        ), TypeError);
      if (textContent === '' || textContent === '{') assertInstanceOf(failure.cause, SyntaxError);
      assertEquals(client.getQueryCache().getAll(), []);
      assertEquals(client.getMutationCache().getAll(), []);
    }
    // Explicit properties win even if the script contains a malformed snapshot.
    renderToString(
      <HydrationBoundary state={fixture} queryClient={client}>
        <span />
      </HydrationBoundary>,
    );
    assertInstanceOf(client.getQueryData(['first']), Date);
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
    source.clear();
    client.clear();
  }
});

Deno.test('Paused mutation fingerprints distinguish opaque objects, wire representations and named handlers', () => {
  class Opaque {
    #id: number;
    constructor(id: number) {
      this.#id = id;
    }
    read() {
      return this.#id;
    }
  }
  class PublicId extends Opaque {
    toJSON() {
      return this.read();
    }
  }
  const id = new Opaque(1);
  assert(fingerprint([id]) !== fingerprint([new Opaque(1)]));
  assertEquals(fingerprint([id]), fingerprint([id]));
  assertEquals(fingerprint([new PublicId(1)]), fingerprint([new PublicId(1)]));
  assert(fingerprint([new PublicId(1)]) !== fingerprint([new PublicId(2)]));
  const handler = defineQueryDataSerializerHandler({
    condition: (x): x is Opaque => x instanceof Opaque,
    serialize: (opaque) => opaque.read(),
    deserialize: (value) => new Opaque(Number(value)),
  });
  assertEquals(fingerprint([id], { id: handler }), fingerprint([new Opaque(1)], { id: handler }));
  assert(fingerprint([1n]) !== fingerprint(['1n']));
  assert(fingerprint([new Set([1])]) !== fingerprint([[1]]));
  const repeat = { id: 1 };
  assertEquals(
    fingerprint([{ a: repeat, b: repeat, c: undefined }]),
    fingerprint([{ b: { id: 1 }, a: { id: 1 } }]),
  );
  const cycle: unknown[] = [];
  cycle.push(cycle);
  assertStringIncludes(fingerprint([cycle]), 'cycle');
});
