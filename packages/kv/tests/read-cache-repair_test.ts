import { assert, assertEquals } from '@std/assert';
import { deadline, delay } from '@std/async';
import { MemoryKvAdapter } from '@netscript/kv';
import { createReadCache, type FillStore, type ReadCacheEvent } from '@netscript/kv/singleflight';

function setup(evict: FillStore['evict'], options = {}) {
  const fills: FillStore = {
    openFill: () => Promise.resolve({ hit: false, generation: 'a' }),
    fill: () => Promise.resolve(true),
    evict,
  };
  const events: ReadCacheEvent[] = [];
  const repaired = Promise.withResolvers<void>();
  const cache = createReadCache(Object.assign(new MemoryKvAdapter(), fills), {
    namespace: 'repair-v1',
    ttlMs: 3000,
    evictionMs: 500,
    ...options,
    onEvent(event) {
      events.push(event);
      if (event === 'repaired') repaired.resolve();
    },
  });
  return { cache, events, repaired: repaired.promise };
}

Deno.test('read cache: a successful old retry cannot erase a later failed eviction', async () => {
  const started = Promise.withResolvers<void>();
  const first = Promise.withResolvers<void>();
  let calls = 0;
  const { cache, events, repaired } = setup(() => {
    calls++;
    if (calls === 2) {
      started.resolve();
      return first.promise;
    }
    if (calls === 4) return Promise.resolve();
    throw new Error('offline');
  }, { repairKeys: 1 });
  const key = cache.key('a');
  try {
    assertEquals(await cache.evict([key, cache.key('a')]), 'queued');
    await deadline(started.promise, 1000);
    assertEquals(await cache.evict([key]), 'queued');
    first.resolve();
    await deadline(repaired, 1200);
    assertEquals(calls, 4);
    assertEquals(events, ['evictionError', 'queued', 'evictionError', 'queued', 'repaired']);
  } finally {
    await cache.close();
  }
});

Deno.test('read cache: bounded parallel retries, drop new keys at saturation, abort and report on close', async () => {
  const started = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  let calls = 0;
  const { cache, events } = setup((_key, signal) => {
    if (++calls <= 7) throw new Error('offline');
    signals.push(signal);
    if (signals.length === 4) started.resolve();
    return new Promise<void>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  }, { repairKeys: 6 });
  try {
    assertEquals(
      await cache.evict(Array.from({ length: 7 }, (_, i) => cache.key(String(i)))),
      'dropped',
    );
    assertEquals(events.filter((e) => e === 'dropped').length, 1);
    await deadline(started.promise, 1000);
    await delay(60);
    assertEquals(signals.length, 4);
  } finally {
    await cache.close();
    await cache.close();
  }
  assert(signals.every((signal) => signal.aborted));
  assertEquals(events.filter((e) => e === 'abandoned').length, 6);
  assertEquals(await cache.evict([cache.key('closed')]), 'dropped');
  assertEquals(calls, 11);
});

Deno.test('read cache: one inline budget bounds all keys and queued work expires from acknowledgement', async () => {
  const gates = Array.from({ length: 16 }, () => Promise.withResolvers<void>());
  let dispatched = 0;
  const { cache, events } = setup(() => gates[dispatched++].promise, {
    ttlMs: 110,
    evictionMs: 40,
  });
  try {
    const keys = gates.map((_, i) => cache.key(String(i)));
    const pending = cache.evict(keys);
    assertEquals(dispatched, 16, 'dispatch is parallel');
    assertEquals(await deadline(pending, 300), 'queued');
    for (const gate of gates) gate.resolve();
    await delay(150);
    assertEquals(events.filter((e) => e === 'expired').length, 16);
    assertEquals(dispatched, 16);
  } finally {
    await cache.close();
  }
});
