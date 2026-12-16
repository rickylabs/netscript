import { assertEquals, assertRejects } from '@std/assert';
import { FakeTime } from '@std/testing/time';
import { DenoKvAdapter, type KvStore, MemoryKvAdapter } from '@netscript/kv';
import { createKvRateLimitStore } from '../src/rate-limit/mod.ts';

async function exercise(kv: KvStore): Promise<void> {
  for (const kind of ['fixed-window', 'gcra'] as const) {
    for (const limit of [1_000_000, 100]) {
      const store = createKvRateLimitStore(kv, { prefix: ['hot', kind, limit], policy: { kind } });
      const request = { key: 'shared', limit, now: 1_000, windowMs: 60_000 };
      const decisions = await Promise.all(
        Array.from({ length: 256 }, () => store.consume(request)),
      );
      assertEquals(decisions.filter((r) => r.allowed).length, Math.min(limit, 256), kind);
    }
  }
}

Deno.test('Deno KV reserves the exact same-key quota under 256 simultaneous calls', async () => {
  await using kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
  await exercise(kv);
});

const url = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');
Deno.test({
  name: 'Redis reserves the exact same-key quota under 256 simultaneous calls',
  ignore: !url,
  async fn() {
    const { RedisKvAdapter } = await import('@netscript/kv/redis');
    await using kv = new RedisKvAdapter({ url, namespace: crypto.randomUUID() });
    await exercise(kv);
  },
});

Deno.test('independent buckets progress and rejected or cancelled waiters do not poison the queue', async () => {
  await using kv = new MemoryKvAdapter();
  const read = kv.get.bind(kv);
  const blocked = Promise.withResolvers<never>();
  let reads = 0;
  kv.get = (key) => ++reads === 1 ? blocked.promise : read(key);
  const store = createKvRateLimitStore(kv, { prefix: ['queued'] });
  const request = { key: 'busy', limit: 1, now: 1, windowMs: 60_000 };
  const first = assertRejects(() => store.consume(request), Error, 'unavailable');
  const abort = new AbortController();
  const second = assertRejects(
    () => store.consume({ ...request, signal: abort.signal }),
    DOMException,
  );
  await Promise.resolve();
  abort.abort();
  await second;
  assertEquals((await store.consume({ ...request, key: 'other' })).allowed, true);
  assertEquals(reads, 2);
  const third = await store.consume(request);
  blocked.reject(new Error('unavailable'));
  await Promise.all([first, second]);
  assertEquals(third.allowed, true);
  assertEquals(reads, 3);
});

for (const kind of ['fixed-window', 'gcra'] as const) {
  Deno.test(
    kind + ' shares an exhausted read across a bounded burst and never caches denials',
    async () => {
      await using kv = new MemoryKvAdapter();
      const store = createKvRateLimitStore(kv, { prefix: ['burst'], policy: { kind } });
      const req = { key: 'same', limit: 1, now: 100, windowMs: 60000 };
      assertEquals((await store.consume(req)).allowed, true);
      const read = kv.get.bind(kv);
      let calls = 0;
      kv.get = async (key) => {
        calls++;
        await new Promise((r) => setTimeout(r, 3));
        return await read(key);
      };
      const results = await Promise.all(Array.from({ length: 500 }, () => store.consume(req)));
      assertEquals(results.filter((r) => r.allowed).length, 0);
      assertEquals(calls, 2);
      assertEquals((await store.consume({ ...req, limit: 2 })).allowed, true);
      assertEquals((await store.consume({ ...req, key: 'other' })).allowed, true);
    },
  );

  Deno.test(
    kind + ' never retries a lost write reply or grants an unconfirmed admission',
    async () => {
      await using kv = new MemoryKvAdapter();
      const storeRequest = { key: 'client', limit: 3, now: 10, windowMs: 60000 };
      const commit = kv.atomic.bind(kv);
      let calls = 0;
      kv.atomic = async (checks, mutations) => {
        calls++;
        await commit(checks, mutations);
        throw new Error('reply lost');
      };
      const store = createKvRateLimitStore(kv, { prefix: ['lost'], policy: { kind } });
      await Promise.all(Array.from({ length: 3 }, () =>
        assertRejects(
          () => store.consume(storeRequest),
          Error,
          'reply lost',
        )));
      assertEquals(calls, 1);
      assertEquals((await store.consume(storeRequest)).allowed, false);
    },
  );
}

Deno.test('one fixed window uses the limit of each caller in order and keeps windows separate', async () => {
  await using kv = new MemoryKvAdapter();
  const store = createKvRateLimitStore(kv, { prefix: ['vary'] });
  const req = { key: 'same', now: 100, windowMs: 1000 };
  const results = await Promise.all(
    [3, 1, 2, 2, 3].map((limit) => store.consume({ ...req, limit })),
  );
  assertEquals(results.map((x) => x.allowed), [true, false, true, false, true]);
  assertEquals((await store.consume({ ...req, limit: 1, now: 1000 })).allowed, true);
});

Deno.test('a stalled read times out and cannot submit a late write', async () => {
  await using kv = new MemoryKvAdapter();
  const blocked = Promise.withResolvers<null>();
  const read = kv.get.bind(kv);
  let calls = 0;
  kv.get = (key) => ++calls === 1 ? blocked.promise : read(key);
  const store = createKvRateLimitStore(kv, { prefix: ['stalled'] });
  const req = { key: 'same', limit: 1, now: 1, windowMs: 60000 };
  const error = await assertRejects(() => store.consume(req), DOMException);
  assertEquals(error.name, 'TimeoutError');
  blocked.resolve(null);
  await Promise.resolve();
  assertEquals((await store.consume(req)).allowed, true);
});

Deno.test('staggered same-key calls reserve the exact quota on Deno KV', async () => {
  await using kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
  for (const kind of ['fixed-window', 'gcra'] as const) {
    for (const every of [1, 8]) {
      for (const limit of [1_000_000, 100]) {
        const store = createKvRateLimitStore(kv, {
          prefix: ['stagger', kind, every, limit],
          policy: { kind },
        });
        const calls = [];
        for (let i = 1; i <= 256; i++) {
          calls.push(store.consume({ key: 'one', windowMs: 60000, now: 1000, limit }));
          if (i % every === 0) await Promise.resolve();
        }
        const results = await Promise.all(calls);
        assertEquals(results.filter((r) => r.allowed).length, Math.min(limit, 256), kind);
      }
    }
  }
});

Deno.test('staggered same-key arrivals during one blocked read share exactly one successor', async () => {
  for (const kind of ['fixed-window', 'gcra'] as const) {
    for (const every of [1, 8]) {
      await using kv = new MemoryKvAdapter();
      const barrier = Promise.withResolvers<void>();
      const read = kv.get.bind(kv);
      let reads = 0;
      kv.get = async <T>(key: Parameters<typeof read>[0]) => {
        if (++reads === 1) await barrier.promise;
        return await read<T>(key);
      };
      const store = createKvRateLimitStore(kv, { prefix: ['barrier'], policy: { kind } });
      const calls = [];
      for (let i = 1; i <= 256; i++) {
        calls.push(store.consume({ key: 'one', windowMs: 60000, now: 1000, limit: 100 }));
        if (i % every === 0) await Promise.resolve();
      }
      assertEquals(reads, 1);
      barrier.resolve();
      const results = await Promise.all(calls);
      assertEquals(results.filter((r) => r.allowed).length, 100, kind);
      assertEquals(reads, 2);
    }
  }
});
Deno.test('a fresh caller never inherits an empty group’s cancellation deadline', async () => {
  using clock = new FakeTime(1000);
  await using kv = new MemoryKvAdapter();
  const head = Promise.withResolvers<null>();
  let reads = 0;
  kv.get = () => {
    reads++;
    return head.promise;
  };
  const store = createKvRateLimitStore(kv, { prefix: ['deadline'] });
  const req = { key: 'shared', limit: 1, windowMs: 60_000, now: Date.now() };
  const abort = new AbortController();
  const consume = () =>
    assertRejects(
      () => store.consume({ ...req, signal: abort.signal }),
      DOMException,
      'abort',
    );
  const first = consume();
  await Promise.resolve();
  const second = consume();
  clock.tick(20);
  assertEquals(reads, 2);
  const queued = consume();
  abort.abort();
  await Promise.all([first, second, queued]);
  clock.tick(990);
  const fresh = store.consume({ ...req, now: Date.now() });
  clock.tick(10);
  head.resolve(null);
  assertEquals((await fresh).allowed, true);
  assertEquals(reads, 3);
});

Deno.test('a full stalled lane bounds work and lets queued callers abort promptly', async () => {
  await using kv = new MemoryKvAdapter();
  const head = Promise.withResolvers<null>();
  let calls = 0;
  kv.get = () => {
    calls++;
    return head.promise;
  };
  const store = createKvRateLimitStore(kv, { prefix: ['blocked'] });
  const req = { key: 'one', limit: 1000000, windowMs: 60000, now: 1000 };
  const abort = new AbortController();
  const work = Array.from(
    { length: 768 },
    () =>
      assertRejects(() => store.consume({ ...req, signal: abort.signal }), DOMException, 'abort'),
  );
  assertEquals((await store.consume(req)).allowed, false);
  abort.abort();
  await Promise.all(work);
  assertEquals(calls, 2);
  head.resolve(null);
  await Promise.resolve();
});
