import { assert, assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import { delay } from '@std/async';
import { MemoryKvAdapter } from '@netscript/kv';
import {
  type CacheKey,
  createReadCache,
  evictCacheKeys,
  type FencedKv,
  type FillStore,
  type OpenFill,
  type ReadCacheEvent,
  ReadCacheUnavailable,
} from '@netscript/kv/singleflight';

const options = { namespace: 'notes-v1', ttlMs: 30_000 };
const miss = { hit: false, generation: 'generation' } as const;

function store(overrides: Partial<FillStore> = {}): FencedKv {
  const fills: FillStore = {
    openFill: () => Promise.resolve(miss),
    fill: () => Promise.resolve(true),
    evict: () => Promise.resolve(),
    ...overrides,
  };
  return Object.assign(new MemoryKvAdapter(), fills);
}

async function unavailable(work: () => Promise<unknown>, reason: ReadCacheUnavailable['reason']) {
  const error = await assertRejects(work, ReadCacheUnavailable);
  assertEquals(error.code, 'READ_CACHE_UNAVAILABLE');
  assertEquals(error.reason, reason);
}

Deno.test('read cache: reject incapable stores and invalid limits before doing work', () => {
  // @ts-expect-error Without the capability there is no get/set fallback.
  assertThrows(() => createReadCache(new MemoryKvAdapter(), options), TypeError);
  const kv = store();
  for (
    const [name, max] of Object.entries({
      ttlMs: 86_400_000,
      loadMs: 30_000,
      evictionMs: 1000,
      waitersPerKey: 4096,
      loaders: 1024,
      repairKeys: 16384,
    })
  ) {
    for (const invalid of [0, -1, 1.5, Infinity, NaN, max + 1]) {
      assertThrows(() => createReadCache(kv, { ...options, [name]: invalid }), RangeError);
    }
    createReadCache(kv, { ...options, [name]: max });
  }
  assertThrows(() => createReadCache(kv, { ...options, namespace: '' }));
});

Deno.test('read cache: private key ownership, UTF-8 boundaries and validated multi-owner eviction', async () => {
  const calls: string[] = [];
  const evict: FillStore['evict'] = ([id]) => {
    calls.push(String(id));
    return Promise.resolve();
  };
  const a = createReadCache(store({ evict }), options);
  const b = createReadCache(store({ evict }), options);
  const first = a.key('a:b', 'c');
  const second = a.key('a', 'b:c');
  const other = b.key('a:b', 'c');
  assertEquals(JSON.stringify(first), '{}');
  assertThrows(() => a.key(''));
  assertThrows(() => a.key('a', '\ud800'));
  assertThrows(() => a.key('é'.repeat(129)));
  const full = 'é'.repeat(128);
  a.key(full);
  assertThrows(() => a.key(full, full, full, full));
  await assertRejects(() => a.evict([other]), TypeError);
  await assertRejects(() => b.read(first, () => Promise.resolve(0)), TypeError);
  await assertRejects(() => evictCacheKeys([first, { ...first }]), TypeError);
  // @ts-expect-error Strings cannot select KV entries.
  await assertRejects(() => a.evict(['notes:1']), TypeError);
  await assertRejects(() => evictCacheKeys(Array<CacheKey>(17).fill(first)), RangeError);
  assertEquals(calls.length, 0);
  assertEquals(await evictCacheKeys([first, second, a.key('a:b', 'c'), other]), 'evicted');
  assertEquals(calls.length, 3);
  assertEquals(new Set(calls).size, 2);
});

Deno.test('read cache: one open per admitted caller, isolated cancellation and bounded waiters/loaders', async () => {
  let opens = 0;
  const gate = Promise.withResolvers<string>();
  const started = Promise.withResolvers<AbortSignal>();
  const kv = store({
    openFill() {
      opens++;
      return Promise.resolve(miss);
    },
  });
  const cache = createReadCache<string>(kv, { ...options, loaders: 1, waitersPerKey: 2 });
  const key = cache.key('tenant', '1');
  const controller = new AbortController();
  const leader = cache.read(key, (signal) => {
    started.resolve(signal);
    return gate.promise;
  }, { signal: controller.signal });
  const signal = await started.promise;
  const unexpected = () => Promise.reject(new Error('duplicate load'));
  const follower = cache.read(key, unexpected);
  await unavailable(() => cache.read(key, unexpected), 'capacity');
  await unavailable(() => cache.read(cache.key('another'), unexpected), 'capacity');
  assertEquals(opens, 3);
  controller.abort(new Error('caller stopped'));
  assertStrictEquals(await assertRejects(() => leader), controller.signal.reason);
  assert(!signal.aborted);
  const replacement = cache.read(key, unexpected);
  await delay(0);
  gate.resolve('one');
  assertEquals(
    await Promise.all([follower, replacement]),
    Array(2).fill({ value: 'one', hit: true }),
  );
  assertEquals(opens, 4);
  await cache.close();
});

Deno.test('read cache: the last cancellation and deadline detach ignored loads without freeing live work', async () => {
  for (const stop of ['cancel', 'timeout', 'close']) {
    const started = Promise.withResolvers<AbortSignal>();
    const gate = Promise.withResolvers<number>();
    let fills = 0;
    const kv = store({
      fill() {
        fills++;
        return Promise.resolve(true);
      },
    });
    const cache = createReadCache<number>(kv, { ...options, loaders: 1, loadMs: 60 });
    const key = cache.key('a');
    const cancel = new AbortController();
    const pending = cache.read(key, (signal) => {
      started.resolve(signal);
      return gate.promise;
    }, { signal: cancel.signal });
    const signal = await started.promise;
    if (stop === 'timeout') await unavailable(() => pending, 'deadline');
    else {
      if (stop === 'cancel') cancel.abort();
      else await cache.close();
      await assertRejects(() => pending, DOMException);
    }
    assert(signal.aborted);
    if (stop !== 'close') {
      await unavailable(() => cache.read(key, () => Promise.resolve(1)), 'capacity');
    }
    gate.resolve(0);
    await delay(0);
    assertEquals(fills, 0);
    if (stop !== 'close') assertEquals((await cache.read(key, () => Promise.resolve(1))).value, 1);
    await cache.close();
    await assertRejects(() => cache.read(key, () => Promise.resolve(1)), DOMException);
    await kv.set(['still-open'], 1);
    await kv.close();
  }
});

Deno.test('read cache: errors, nulls and storage faults never retry the origin or publish a failed read', async () => {
  const events: ReadCacheEvent[] = [];
  const onEvent = (event: ReadCacheEvent) => {
    events.push(event);
    throw new Error('observer');
  };
  const failure = new Error('private detail');
  let loads = 0;
  const origin = () => Promise.resolve(++loads);
  const kv = store({
    openFill() {
      throw failure;
    },
    fill() {
      throw failure;
    },
  });
  const strict = createReadCache<number>(kv, { ...options, onEvent });
  const fallback = createReadCache<number>(kv, {
    ...options,
    onEvent,
    fallbackOnStorageError: true,
  });
  const key = strict.key('tenant');
  await unavailable(() => strict.read(key, origin), 'storage');
  assertEquals(await fallback.read(fallback.key('tenant'), origin), { value: 1, hit: false });
  kv.openFill = () => {
    throw new ReadCacheUnavailable('capacity');
  };
  await unavailable(() => fallback.read(fallback.key('tenant'), origin), 'capacity');
  kv.openFill = () => Promise.resolve(miss);
  assertStrictEquals(
    await assertRejects(() => strict.read(key, () => Promise.reject(failure))),
    failure,
  );
  assertEquals(await strict.read(key, () => Promise.resolve(null)), { value: null, hit: false });
  assertEquals(await strict.read(key, origin), { value: 2, hit: false });
  assertEquals(events, ['lookupError', 'lookupError', 'fillError']);
});

Deno.test('read cache: a new generation cannot join an old flight even before its leader returns', async () => {
  let generation = 'old';
  const cache = createReadCache<string>(
    store({
      openFill<T>(): Promise<OpenFill<T>> {
        return Promise.resolve({ hit: false, generation });
      },
    }),
    options,
  );
  const key = cache.key('a');
  const old = Promise.withResolvers<string>();
  const pending = cache.read(key, () => old.promise);
  await delay(0);
  generation = 'new';
  assertEquals(await cache.read(key, () => Promise.resolve('new')), { hit: false, value: 'new' });
  old.resolve('old');
  assertEquals(await pending, { hit: false, value: 'old' });
});

Deno.test('read cache: pending opens respect caller abort, deadline and close without fallback', async () => {
  let calls = 0;
  const signals: AbortSignal[] = [];
  const blocked = Promise.withResolvers<typeof miss>();
  const cache = createReadCache(
    store({
      openFill(_key, _limits, signal) {
        signals.push(signal);
        return blocked.promise;
      },
    }),
    { ...options, loadMs: 50, fallbackOnStorageError: true, waitersPerKey: 1 },
  );
  const key = cache.key('x');
  const origin = () => Promise.resolve(++calls);
  const controller = new AbortController();
  const cancelled = cache.read(key, origin, { signal: controller.signal });
  controller.abort(new Error('cancelled'));
  assertStrictEquals(await assertRejects(() => cancelled), controller.signal.reason);
  await unavailable(() => cache.read(key, origin), 'deadline');
  const closing = cache.read(key, origin);
  await cache.close();
  await assertRejects(() => closing, DOMException);
  blocked.resolve(miss);
  assertEquals(signals.length, 3);
  assert(signals.every((s) => s.aborted));
  assertEquals(calls, 0);
});

Deno.test('read cache: a shared rejection releases the generation and preserves the origin exception', async () => {
  const cache = createReadCache<number>(store(), { ...options, loaders: 1 });
  const key = cache.key('tenant');
  const gate = Promise.withResolvers<number>();
  const origin = new Error('origin');
  let loads = 0;
  const pending = Promise.all([1, 2, 3].map(() =>
    assertRejects(() =>
      cache.read(key, () => {
        loads++;
        return gate.promise;
      })
    )
  ));
  await delay(0);
  gate.reject(origin);
  for (const error of await pending) assertStrictEquals(error, origin);
  assertEquals(loads, 1);
  assertEquals(await cache.read(key, () => Promise.resolve(2)), { value: 2, hit: false });
  await cache.close();
});
