import { assertEquals, assertRejects } from '@std/assert';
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
  const third = store.consume(request);
  abort.abort();
  assertEquals((await store.consume({ ...request, key: 'other' })).allowed, true);
  assertEquals(reads, 2);
  blocked.reject(new Error('unavailable'));
  await Promise.all([first, second]);
  assertEquals((await third).allowed, true);
  assertEquals(reads, 3);
});
