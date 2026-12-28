import { assert, assertEquals, assertRejects } from '@std/assert';
import { deadline, delay } from '@std/async';
import { closeKv, createLazyKv, DenoKvAdapter, getKv, MemoryKvAdapter } from '../mod.ts';
import type { KvKey, WatchableKv, WatchEvent, WatchPrefixOptions } from '../mod.ts';
import { registerKvAdapter, resetKv } from '../application/mod.ts';
import { RedisKvAdapter } from '../redis.ts';

const redisUrl = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');
const PREFIX = ['ready', 'items'];
const wait = <T>(promise: Promise<T>): Promise<T> => deadline(promise, 5_000);
const backends: {
  name: string;
  make: () => WatchableKv | Promise<WatchableKv>;
  ignore?: boolean;
}[] = [
  { name: 'memory', make: () => new MemoryKvAdapter() },
  { name: 'Deno KV', make: async () => new DenoKvAdapter(await Deno.openKv(':memory:')) },
  {
    name: 'Redis',
    ignore: !redisUrl,
    make: () => new RedisKvAdapter({ url: redisUrl!, namespace: `ready-${crypto.randomUUID()}` }),
  },
];

for (const { name, make, ignore } of backends) {
  Deno.test({
    name: `watchPrefix ready: ${name} delivers a write that follows readiness without a pause`,
    ignore,
    async fn() {
      await using kv = await make();
      for (let index = 0; index < 50; index++) await kv.set([...PREFIX, `old-${index}`], 'old');
      const abort = new AbortController();
      const watch = kv.watchPrefix<string>(PREFIX, {
        signal: abort.signal,
        skipInitial: true,
        pollInterval: 50,
      });
      const iterator = watch[Symbol.asyncIterator]();
      const first = iterator.next();
      try {
        assert(watch.ready, 'first-party prefix watches must expose readiness');
        await wait(watch.ready);
        await kv.set([...PREFIX, 'new'], 'new');
        const { value } = await wait(first);
        assertEquals((value as WatchEvent<string>).key, [...PREFIX, 'new']);
        assertEquals((value as WatchEvent<string>).value, 'new');
      } finally {
        abort.abort();
        await iterator.return?.();
      }
    },
  });

  Deno.test({
    name: `watchPrefix ready: ${name} still delivers the current entries first`,
    ignore,
    async fn() {
      await using kv = await make();
      await kv.set([...PREFIX, 'old'], 'old');
      const abort = new AbortController();
      const watch = kv.watchPrefix<string>(PREFIX, { signal: abort.signal, pollInterval: 50 });
      const iterator = watch[Symbol.asyncIterator]();
      const first = iterator.next();
      try {
        await wait(watch.ready!);
        assertEquals((await wait(first)).value?.value, 'old');
        await kv.set([...PREFIX, 'new'], 'new');
        assertEquals((await wait(iterator.next())).value?.value, 'new');
      } finally {
        abort.abort();
        await iterator.return?.();
      }
    },
  });

  Deno.test({
    name: `watchPrefix ready: ${name} rejects when the watch ends before it starts`,
    ignore,
    async fn() {
      await using kv = await make();
      const watch = kv.watchPrefix(PREFIX);
      await watch[Symbol.asyncIterator]().return?.();
      await assertRejects(() => wait(watch.ready!), DOMException);
    },
  });

  Deno.test({
    name: `watchPrefix: ${name} ends an idle wait when the signal aborts`,
    ignore,
    sanitizeOps: true,
    sanitizeResources: true,
    async fn() {
      await using kv = await make();
      for (const skipInitial of [true, false]) {
        const abort = new AbortController();
        const watch = kv.watchPrefix(PREFIX, {
          signal: abort.signal,
          skipInitial,
          pollInterval: 60_000,
        });
        const pending = watch[Symbol.asyncIterator]().next();
        await wait(watch.ready!);
        abort.abort();
        assertEquals((await wait(pending)).done, true);
      }
    },
  });
}

Deno.test({
  name: 'watchPrefix: Redis delivers a waiting write before the removal that a scan finds',
  ignore: !redisUrl,
  async fn() {
    await using kv = new RedisKvAdapter({
      url: redisUrl!,
      namespace: `order-${crypto.randomUUID()}`,
    });
    const [paused, expiring] = [[...PREFIX, 'paused'], [...PREFIX, 'expiring']];
    await kv.set(expiring, 'old');
    const abort = new AbortController();
    const watch = kv.watchPrefix<string>(PREFIX, {
      signal: abort.signal,
      skipInitial: true,
      pollInterval: 50,
    });
    const iterator = watch[Symbol.asyncIterator]();
    const first = iterator.next();
    try {
      await wait(watch.ready!);
      await kv.set(paused, 'new');
      assertEquals((await wait(first)).value?.key, paused);
      // The reader stands at its event: the write waits, expires, and the next scan is due.
      await kv.set(expiring, 'new', { expireIn: 20 });
      await delay(200);
      const events = [await wait(iterator.next()), await wait(iterator.next())];
      assertEquals(events.map(({ value }) => [value?.key, value?.type]), [
        [expiring, 'set'],
        [expiring, 'delete'],
      ]);
    } finally {
      abort.abort();
      await iterator.return?.();
    }
  },
});

Deno.test('watchPrefix ready: the lazy adapter starts with a quiet store that has no readiness', async () => {
  await resetKv();
  const memory = new MemoryKvAdapter();
  const watchPrefix = memory.watchPrefix.bind(memory);
  memory.watchPrefix = <T>(prefix: KvKey, options?: WatchPrefixOptions) => {
    const stream = watchPrefix<T>(prefix, options);
    return { [Symbol.asyncIterator]: () => stream[Symbol.asyncIterator]() };
  };
  registerKvAdapter('redis', () => memory);
  const abort = new AbortController();
  try {
    const watch = createLazyKv({ provider: 'redis', redisUrl: 'redis://quiet.test' })
      .watchPrefix(PREFIX, { signal: abort.signal, skipInitial: true });
    const pending = watch[Symbol.asyncIterator]().next();
    await wait(watch.ready!);
    abort.abort();
    assertEquals((await wait(pending)).done, true);
  } finally {
    abort.abort();
    await resetKv();
  }
});

Deno.test('watchPrefix ready: the memory adapter delivers a write that races the current entries', async () => {
  await using kv = new MemoryKvAdapter();
  await kv.set([...PREFIX, 'a'], 'old');
  await kv.set([...PREFIX, 'b'], 'old');
  const abort = new AbortController();
  const iterator = kv.watchPrefix<string>(PREFIX, { signal: abort.signal })[Symbol.asyncIterator]();
  try {
    assertEquals((await wait(iterator.next())).value?.value, 'old');
    await kv.set([...PREFIX, 'a'], 'new');
    const rest = [await wait(iterator.next()), await wait(iterator.next())];
    assertEquals(rest.map(({ value }) => [value?.key.at(-1), value?.value]), [
      ['b', 'old'],
      ['a', 'new'],
    ]);
  } finally {
    abort.abort();
    await iterator.return?.();
  }
});

Deno.test('watchPrefix ready: the lazy adapter forwards readiness of the shared adapter', async () => {
  const path = await Deno.makeTempFile({ suffix: '.sqlite' });
  const config = { provider: 'deno-kv', path, skipServiceDiscovery: true } as const;
  try {
    const shared = await getKv(config);
    await shared.set([...PREFIX, 'old'], 'old');
    const abort = new AbortController();
    const watch = createLazyKv(config).watchPrefix<string>(PREFIX, {
      signal: abort.signal,
      skipInitial: true,
      pollInterval: 50,
    });
    const iterator = watch[Symbol.asyncIterator]();
    const first = iterator.next();
    await wait(watch.ready!);
    await shared.set([...PREFIX, 'new'], 'new');
    assertEquals((await wait(first)).value?.value, 'new');
    abort.abort();
    await iterator.return?.();
  } finally {
    await closeKv();
    await Deno.remove(path);
  }
});
