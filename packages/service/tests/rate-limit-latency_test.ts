import { assert, assertEquals, assertRejects } from '@std/assert';
import { FakeTime } from '@std/testing/time';
import { MemoryKvAdapter } from '@netscript/kv';
import { createKvRateLimitStore } from '../src/rate-limit/mod.ts';

for (const kind of ['fixed-window', 'gcra'] as const) {
  for (const delay of [15, 30]) {
    Deno.test(
      kind + ' delayed compare-and-set must not starve earlier requests at ' + delay,
      async () => {
        using clock = new FakeTime(1000);
        await using kv = new MemoryKvAdapter();
        const read = kv.get.bind(kv);
        const write = kv.atomic.bind(kv);
        const sleep = () => new Promise<void>((resolve) => setTimeout(resolve, delay));
        let conflicts = 0;
        kv.get = async <T>(k: Parameters<typeof read>[0]) => {
          await sleep();
          return await read<T>(k);
        };
        kv.atomic = async (...args) => {
          await sleep();
          const result = await write(...args);
          if (!result.ok) conflicts++;
          return result;
        };
        const store = createKvRateLimitStore(kv, { prefix: ['slow'], policy: { kind } });
        const calls: Promise<string>[] = [];
        for (let ms = 0; ms < 1500; ms++) {
          if (ms < 400) {
            calls.push(
              store.consume({ key: 'one', now: Date.now(), windowMs: 60000, limit: 1_000_000 })
                .then((r) => r.allowed ? 'yes' : 'no', (err) => err.name),
            );
          }
          for (let j = 0; j < 32; j++) await Promise.resolve();
          clock.tick(1);
        }
        const got = await Promise.all(calls);
        assert(conflicts > 0, 'schedule must exercise CAS retries');
        assertEquals(
          got.filter((x) => x === 'yes').length,
          400,
        );
      },
    );
  }
}

for (const end of ['abort', 'timeout']) {
  Deno.test('a blocked CAS retry releases its successor on ' + end, async () => {
    using clock = new FakeTime(1000);
    await using kv = new MemoryKvAdapter();
    const fetch = kv.get.bind(kv), write = kv.atomic.bind(kv);
    const retry = Promise.withResolvers<null>();
    const started = Promise.withResolvers<void>();
    let reads = 0, conflicts = 0;
    kv.get = <T>(key: Parameters<typeof fetch>[0]) => {
      if (++reads !== 2) return fetch<T>(key);
      started.resolve();
      return retry.promise;
    };
    kv.atomic = (...args) => ++conflicts === 1 ? Promise.resolve({ ok: false }) : write(...args);
    const store = createKvRateLimitStore(kv, { prefix: ['abandoned'] });
    const controller = new AbortController();
    const input = { key: 'shared', limit: 10, windowMs: 60000, now: Date.now() };
    const first = assertRejects(
      () => store.consume({ ...input, signal: controller.signal }),
      DOMException,
    );
    await started.promise;
    clock.tick(100);
    const second = store.consume(input);
    clock.tick(20);
    assertEquals(reads, 2);
    if (end === 'abort') controller.abort();
    else clock.tick(880);
    await first;
    assertEquals(reads, 3);
    assert((await second).allowed);
    retry.resolve(null);
    await Promise.resolve();
  });
}
