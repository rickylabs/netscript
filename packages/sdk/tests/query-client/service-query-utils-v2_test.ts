import { assert, assertEquals, assertStrictEquals, assertThrows } from '@std/assert';
import { dehydrate, hydrate, QueryClient } from '@tanstack/query-core';
import { os, type as inputType } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import { createServiceClient } from '../../src/client/mod.ts';
import { createInProcessTransport } from '../../src/in-process/create-client.ts';
import { defineServices } from '../../src/presets/define-services.ts';
import { createNetScriptQueryClient, createServiceQueryUtils } from '../../src/query-client/mod.ts';
import {
  defineQueryDataSerializerHandler,
  getQueryClientHydrationConfig,
  type QueryDataSerializerOptions,
} from '../../src/query-client/hydration.ts';

class Money {
  constructor(readonly cents: number) {}
}

const serializer: QueryDataSerializerOptions = {
  handlers: {
    money: defineQueryDataSerializerHandler({
      condition(value): value is Money {
        return value instanceof Money;
      },
      serialize: (money) => money.cents,
      deserialize(value) {
        if (typeof value !== 'number') throw new TypeError('invalid cents');
        return new Money(value);
      },
      isTerminal: true,
    }),
  },
};

Deno.test('oRPC JSON hydration restores built-ins and validated custom values across a JSON boundary', () => {
  const source = createNetScriptQueryClient({ retry: false, hydration: serializer });
  const target = createNetScriptQueryClient({ hydration: serializer });
  const other = createNetScriptQueryClient();
  const key = ['ledger'];
  const input = {
    at: new Date(12345),
    total: new Money(500),
    n: 42n,
    ids: new Set([1, 2]),
    omitted: undefined,
  };
  try {
    assertEquals(getQueryClientHydrationConfig(new QueryClient()), undefined);
    assertEquals(getQueryClientHydrationConfig(other), { enabled: true });
    assertStrictEquals(getQueryClientHydrationConfig(source)?.serializer, serializer);
    assertEquals(source.getDefaultOptions().queries?.retry, false);
    source.setQueryData(key, input);
    const wire = JSON.parse(JSON.stringify(dehydrate(source)));
    hydrate(target, wire);
    const data = target.getQueryData<typeof input>(key);
    assert(data?.total instanceof Money);
    assert(data.at instanceof Date);
    assertEquals(data.ids, input.ids);
    assertEquals(data.n, 42n);
    assertEquals(data.total.cents, 500);
    assertEquals(data.at.getTime(), 12345);
    assert(!Object.hasOwn(data, 'omitted'));
    assertEquals(other.getQueryData(key), undefined);
    wire.queries[0].state.data.json.total = '500';
    target.clear();
    assertThrows(() => hydrate(target, wire), TypeError, 'invalid cents');
  } finally {
    source.clear();
    target.clear();
    other.clear();
  }
});

Deno.test('service presets and direct utils use the same prefix and named serializer for keys', () => {
  const contract = { quote: os.input(inputType<Money>()).handler(() => true) };
  const { clients, queryUtils } = defineServices({
    cart: { contract, queryPrefix: 'pricing', querySerializer: serializer, ssrStreaming: 'server' },
  });
  const direct = createServiceQueryUtils(clients.cart, { prefix: 'pricing', serializer });
  const options = { input: new Money(9) };
  const key = direct.quote.queryKey(options);
  assertEquals(key, ['pricing', ['quote'], {
    type: 'query',
    input: 9,
    inputMeta: { '[]': ['money'] },
  }]);
  assertEquals(queryUtils.cart.quote.queryOptions(options).queryKey, key);
  assertEquals(defineServices({ cart: { contract } }).queryUtils.cart.key(), ['cart', [], {}]);
});

for (const mode of ['auto', 'server', 'client', false] as const) {
  Deno.test('streamed and live queries honor SSR mode ' + mode, async () => {
    const contract = {
      watch: os.handler(async function* () {
        yield 1;
        yield 2;
      }),
    };
    const handler = new RPCHandler(contract);
    const client = createServiceClient({
      contract,
      serviceName: 'counter',
      transport: createInProcessTransport({
        app: {
          async fetch(request) {
            const result = await handler.handle(request, { prefix: '/api/rpc/v1/counter' });
            assert(result.matched);
            return result.response;
          },
        },
      }),
    });
    const cache = createNetScriptQueryClient({ retry: false });
    const watch =
      createServiceQueryUtils(client, mode === 'auto' ? {} : { ssrStreaming: mode }).watch;
    const server = mode === 'auto' || mode === 'server';
    const streamed = watch.streamedOptions();
    const live = watch.liveOptions();
    try {
      for (const options of [streamed, live]) {
        assertEquals(
          Reflect.get(options, 'refetchOnMount'),
          server ? false : mode === 'client' ? 'always' : undefined,
        );
      }
      assertEquals(await cache.fetchQuery(streamed), server ? [] : [1, 2]);
      assertEquals(await cache.fetchQuery(live), server ? 1 : 2);
      cache.clear();
      assertEquals(await cache.fetchQuery(watch.streamedOptions({ settleOnFirstData: false })), [
        1,
        2,
      ]);
      assertEquals(await cache.fetchQuery(watch.liveOptions({ settleOnFirstData: true })), 1);
    } finally {
      cache.clear();
    }
  });
}
