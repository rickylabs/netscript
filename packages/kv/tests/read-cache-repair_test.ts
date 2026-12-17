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
  const saturated = Promise.withResolvers<void>();
  const cache = createReadCache(Object.assign(new MemoryKvAdapter(), fills), {
    namespace: 'repair-v1',
    ttlMs: 3000,
    evictionMs: 500,
    ...options,
    onEvent(event) {
      events.push(event);
      if (event === 'repaired') repaired.resolve();
      if (event === 'evictionCapacity') saturated.resolve();
    },
  });
  return { cache, events, repaired: repaired.promise, saturated: saturated.promise };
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

Deno.test('read cache: stalled retries leave capacity for unrelated repairs', async () => {
  const stalled = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  let calls = 0;
  const { cache, repaired } = setup((_key, signal) => {
    if (++calls <= 5) throw new Error('offline');
    if (signals.length === 4) return Promise.resolve();
    signals.push(signal);
    return stalled.promise;
  }, { evictionMs: 50 });
  try {
    await cache.evict(Array.from({ length: 5 }, (_, i) => cache.key(String(i))));
    await deadline(repaired, 900);
    assert(signals.some((signal) => signal.aborted));
    assertEquals(signals.length, 4);
  } finally {
    await cache.close();
    stalled.resolve();
  }
});

Deno.test('read cache: one stalled key can occupy at most two physical retry slots', async () => {
  const stalled = Promise.withResolvers<void>();
  let calls = 0;
  const { cache, saturated, events } = setup(() => {
    if (++calls === 1) throw new Error('offline');
    return stalled.promise;
  }, { evictionMs: 35 });
  try {
    assertEquals(await cache.evict([cache.key('hot')]), 'queued');
    await deadline(saturated, 2000);
    assertEquals(calls, 3, 'one inline failure and two unresolved retries');
    stalled.resolve();
    await delay(0);
    assert(!events.includes('repaired'), 'an expired attempt cannot acknowledge the repair');
  } finally {
    await cache.close();
    stalled.resolve();
  }
});

Deno.test('read cache: shutdown reports drops without storage errors before and during eviction', async () => {
  const pending = Promise.withResolvers<void>();
  let calls = 0;
  const { cache, events } = setup(() => {
    calls++;
    return pending.promise;
  });
  const key = cache.key('a');
  const inline = cache.evict([key]);
  await cache.close();
  assertEquals(await inline, 'dropped');
  assertEquals(await cache.evict([key]), 'dropped');
  pending.reject(new Error('late failure'));
  await delay(0);
  assertEquals(calls, 1);
  assertEquals(events, ['dropped', 'dropped']);
});

Deno.test('read cache: synchronous store throws do not count as simultaneous retries', async () => {
  let active = 0;
  let peak = 0;
  let attempts = 0;
  const retried = Promise.withResolvers<void>();
  const { cache } = setup(() => {
    try {
      peak = Math.max(peak, ++active);
      if (++attempts === 12) retried.resolve();
      throw new Error('offline');
    } finally {
      active--;
    }
  });
  try {
    await cache.evict(Array.from({ length: 6 }, (_, i) => cache.key(String(i))));
    await deadline(retried.promise, 1000);
    assertEquals(peak, 1);
  } finally {
    await cache.close();
  }
});

Deno.test('read cache: timed-out repairs remain charged until settlement, with bounded overflow', async () => {
  const gates = Array.from({ length: 16 }, () => Promise.withResolvers<void>());
  const full = Promise.withResolvers<void>();
  const attempted = new Set<string>();
  let dispatched = 0;
  let outstanding = 0;
  let peak = 0;
  const { cache, events, repaired } = setup(([key]) => {
    const id = String(key);
    if (!attempted.has(id)) {
      attempted.add(id);
      throw new Error('inline failed');
    }
    const gate = gates[dispatched++];
    if (!gate) return Promise.resolve();
    peak = Math.max(peak, ++outstanding);
    if (outstanding === 16) full.resolve();
    return gate.promise.finally(() => outstanding--);
  }, { evictionMs: 35, ttlMs: 5000 });
  try {
    await cache.evict(gates.map((_, i) => cache.key(String(i))));
    await deadline(full.promise, 1500);
    await cache.evict([cache.key('overflow')]);
    await delay(300);
    assertEquals(dispatched, 16);
    assertEquals(peak, 16);
    assert(events.includes('evictionCapacity'));
    gates[0].reject(new Error('late'));
    await deadline(repaired, 1800);
    assertEquals(outstanding, 15);
  } finally {
    await cache.close();
    for (const gate of gates) gate.resolve();
  }
});

Deno.test('read cache: uncooperative inline attempts have a hard bound and leave retry capacity', async () => {
  const stalled = Promise.withResolvers<void>();
  let calls = 0;
  const { cache, events, repaired } = setup(() => {
    calls++;
    return calls <= 256 ? stalled.promise : Promise.resolve();
  }, { evictionMs: 30 });
  try {
    await Promise.all(Array.from({ length: 257 }, (_, i) => cache.evict([cache.key(String(i))])));
    assertEquals(calls, 256);
    assert(events.includes('evictionCapacity'));
    await deadline(repaired, 1000);
  } finally {
    await cache.close();
    stalled.resolve();
  }
});
