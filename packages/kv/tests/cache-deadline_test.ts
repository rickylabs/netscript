import { assert, assertEquals, assertStrictEquals } from '@std/assert';
import { FakeTime } from '@std/testing/time';
import { MemoryKvAdapter } from '@netscript/kv';
import {
  createReadCache,
  type FillStore,
  type ReadCacheEvent,
  ReadCacheUnavailable,
} from '@netscript/kv/singleflight';

function setup(fallback = true) {
  const opening = Promise.withResolvers<{ hit: false; generation: string }>();
  const origin = Promise.withResolvers<number>();
  const lookups: AbortSignal[] = [];
  const loads: AbortSignal[] = [];
  const events: ReadCacheEvent[] = [];
  let fills = 0;
  const store: FillStore = {
    openFill(_key, _limits, signal) {
      lookups.push(signal);
      return opening.promise;
    },
    fill() {
      fills++;
      return Promise.resolve(true);
    },
    evict: () => Promise.resolve(),
  };
  const cache = createReadCache<number>(Object.assign(new MemoryKvAdapter(), store), {
    ttlMs: 1000,
    loadMs: 500,
    namespace: 'fallback',
    fallbackOnStorageError: fallback,
    onEvent(event) {
      events.push(event);
    },
  });
  const read = (signal?: AbortSignal) =>
    cache.read(cache.key('a'), (s) => {
      loads.push(s);
      return origin.promise;
    }, { signal }).catch((error: unknown) => error);
  return {
    read,
    lookups,
    loads,
    events,
    close: () => cache.close(),
    finish: () => {
      opening.resolve({ hit: false, generation: 'late' });
      origin.resolve(7);
    },
    fills: () => fills,
  };
}

Deno.test('cache lookup: fallback gets time to load without filling a late generation', async () => {
  using clock = new FakeTime();
  const api = setup();
  const pending = api.read();
  clock.tick(249);
  await clock.runMicrotasks();
  assertEquals(api.loads.length, 0);
  clock.tick(1);
  await clock.runMicrotasks();
  const started = api.loads.length;
  api.finish();
  assertEquals(await pending, { value: 7, hit: false });
  assertEquals(started, 1);
  assert(api.lookups[0].aborted);
  assertEquals(api.fills(), 0);
  assertEquals(api.events, ['lookupError']);
  await api.close();
});

Deno.test('cache lookup: a slow origin still loses its last waiter at the original deadline', async () => {
  using clock = new FakeTime();
  const api = setup();
  const pending = api.read();
  clock.tick(250);
  await clock.runMicrotasks();
  clock.tick(250);
  const error = await pending;
  assert(error instanceof ReadCacheUnavailable);
  assertEquals(error.reason, 'deadline');
  api.finish();
  await clock.runMicrotasks();
  assertEquals(api.loads.length, 1);
  assert(api.loads[0].aborted);
  assertEquals(api.fills(), 0);
  await api.close();
});

Deno.test('cache lookup: disabled fallback, cancellation and shutdown issue no origin read', async () => {
  using clock = new FakeTime();
  for (const phase of ['disabled', 'abort', 'close']) {
    const api = setup(phase !== 'disabled');
    const controller = new AbortController();
    const pending = api.read(controller.signal);
    clock.tick(200);
    if (phase === 'abort') controller.abort(new Error('stop'));
    if (phase === 'close') await api.close();
    clock.tick(50);
    await clock.runMicrotasks();
    assertEquals(api.loads.length, 0);
    if (phase === 'disabled') assert(!api.lookups[0].aborted);
    clock.tick(250);
    const error = await pending;
    if (phase === 'abort') assertStrictEquals(error, controller.signal.reason);
    if (phase === 'close') assert(error instanceof DOMException);
    if (phase === 'disabled') {
      assert(error instanceof ReadCacheUnavailable && error.reason === 'deadline');
    }
    api.finish();
    assertEquals(api.events, []);
    await api.close();
  }
});
