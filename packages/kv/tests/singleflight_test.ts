import { assertEquals, assertRejects } from '@std/assert';
import { createSingleflight, DEFAULT_SINGLEFLIGHT_MAX_CACHED_ENTRIES } from '../singleflight.ts';

Deno.test('singleflight coalesces N concurrent misses onto one loader invocation and separates distinct keys', async () => {
  const sf = createSingleflight();
  let loadsA = 0;
  let loadsB = 0;
  let releaseA!: () => void;
  const gateA = new Promise<void>((resolve) => {
    releaseA = resolve;
  });

  const pendingA = Array.from({ length: 20 }, () =>
    sf.execute('key:a', async () => {
      loadsA += 1;
      await gateA;
      return { key: 'a', count: loadsA };
    }));
  const pendingB = sf.execute('key:b', () => {
    loadsB += 1;
    return Promise.resolve({ key: 'b' });
  });

  assertEquals(sf.inFlightCount, 2);
  const resB = await pendingB;
  assertEquals(resB, { value: { key: 'b' }, shared: false, stale: false });
  assertEquals(loadsB, 1);

  releaseA();
  const resultsA = await Promise.all(pendingA);
  assertEquals(loadsA, 1);
  assertEquals(sf.inFlightCount, 0);
  assertEquals(resultsA.filter((r) => !r.shared).length, 1);
  assertEquals(resultsA.filter((r) => r.shared).length, 19);
  for (const res of resultsA) {
    assertEquals(res.value, { key: 'a', count: 1 });
    assertEquals(res.stale, false);
  }
});

Deno.test('singleflight isolates rejections, clears in-flight state, and lets subsequent callers recover', async () => {
  const sf = createSingleflight();
  let attempts = 0;
  let releaseFail!: () => void;
  const failGate = new Promise<void>((resolve) => {
    releaseFail = resolve;
  });

  const failingCallers = [
    sf.do('boom', async () => {
      attempts += 1;
      await failGate;
      throw new Error('upstream down');
    }),
    sf.do('boom', () => Promise.resolve('should-not-run')),
  ];

  releaseFail();
  for (const promise of failingCallers) {
    await assertRejects(() => promise, Error, 'upstream down');
  }
  assertEquals(attempts, 1);
  assertEquals(sf.inFlightCount, 0);

  const recovered = await sf.do('boom', () => {
    attempts += 1;
    return Promise.resolve('recovered');
  });
  assertEquals(recovered, 'recovered');
  assertEquals(attempts, 2);
});

Deno.test('singleflight supports soft-TTL, coalesced stale-while-revalidate, background error safety, and LRU bounds', async () => {
  assertEquals(DEFAULT_SINGLEFLIGHT_MAX_CACHED_ENTRIES, 4096);
  let nowMs = 1_000;
  let generation = 0;
  const backgroundErrors: unknown[] = [];
  let releaseRefresh!: () => void;

  const sf = createSingleflight({
    softTtlMs: 100,
    staleWhileRevalidateMs: 500,
    maxCachedEntries: 2,
    now: () => nowMs,
    onBackgroundError: (_key, err) => backgroundErrors.push(err),
  });

  const first = await sf.execute('hot', () => {
    generation += 1;
    return Promise.resolve(`v${generation}`);
  });
  assertEquals(first, { value: 'v1', shared: false, stale: false });

  nowMs = 1_050;
  const freshHit = await sf.execute('hot', () => Promise.resolve('unused'));
  assertEquals(freshHit, { value: 'v1', shared: false, stale: false });

  nowMs = 1_200;
  const refreshGate = new Promise<void>((resolve) => {
    releaseRefresh = resolve;
  });
  const swrLoader = async () => {
    generation += 1;
    await refreshGate;
    return `v${generation}`;
  };

  const stale1 = await sf.execute('hot', swrLoader);
  const stale2 = await sf.execute('hot', swrLoader);
  assertEquals(stale1, { value: 'v1', shared: false, stale: true });
  assertEquals(stale2, { value: 'v1', shared: false, stale: true });
  assertEquals(sf.inFlightCount, 1);

  releaseRefresh();
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(sf.inFlightCount, 0);
  const refreshed = await sf.execute('hot', () => Promise.resolve('unused'));
  assertEquals(refreshed, { value: 'v2', shared: false, stale: false });

  nowMs = 1_450;
  const failedSwr = await sf.execute('hot', () => Promise.reject(new Error('bg fail')));
  assertEquals(failedSwr.stale, true);
  await Promise.resolve();
  assertEquals(backgroundErrors.length, 1);

  nowMs = 5_000;
  await sf.do('a', () => Promise.resolve(1), { softTtlMs: 10_000 });
  await sf.do('b', () => Promise.resolve(2), { softTtlMs: 10_000 });
  assertEquals(sf.cachedCount, 2);

  sf.forget('a');
  assertEquals(sf.cachedCount, 1);
  sf.clear();
  assertEquals(sf.cachedCount, 0);
});

Deno.test('singleflight forget() prevents stale in-flight cache writes and bounds epoch tracking', async () => {
  const sf = createSingleflight({ softTtlMs: 10_000, maxCachedEntries: 2 });

  // Calling forget() on keys not in flight should be a cheap no-op.
  for (let i = 0; i < 5_000; i += 1) {
    sf.forget(`idle:${i}`);
  }
  assertEquals(sf.cachedCount, 0);
  assertEquals(sf.inFlightCount, 0);

  let releaseStale!: () => void;
  const staleGate = new Promise<void>((resolve) => {
    releaseStale = resolve;
  });
  const stalePromise = sf.do('race-key', async () => {
    await staleGate;
    return 'stale-value';
  });
  sf.forget('race-key');

  const freshValue = await sf.do('race-key', () => Promise.resolve('fresh-value'));
  assertEquals(freshValue, 'fresh-value');
  releaseStale();
  assertEquals(await stalePromise, 'stale-value');

  // The forgotten in-flight execution must not overwrite the newer cached entry.
  assertEquals(
    await sf.do('race-key', () => Promise.resolve('should-hit-fresh')),
    'fresh-value',
  );

  // Evict beyond the LRU forgotten-epoch cap without affecting active flights.
  const pending: Promise<string>[] = [];
  for (let i = 0; i < 150; i += 1) {
    const k = `inflight:${i}`;
    let done!: () => void;
    const g = new Promise<void>((resolve) => {
      done = resolve;
    });
    pending.push(
      sf.do(k, async () => {
        await g;
        return `val:${i}`;
      }),
    );
    sf.forget(k);
    done();
  }
  await Promise.all(pending);
  assertEquals(sf.inFlightCount, 0);
});

Deno.test('singleflight retries after synchronous loader throw and isolates arbitrary forgotten/cleared flights', async () => {
  const sf = createSingleflight({ softTtlMs: 10_000, maxCachedEntries: 2 });

  // WPt_: Synchronous throw before returning a promise must not leave a stuck entry in inFlight.
  let attempts = 0;
  await assertRejects(
    () =>
      sf.do('sync-throw', () => {
        attempts += 1;
        throw new Error('sync boom');
      }),
    Error,
    'sync boom',
  );
  assertEquals(sf.inFlightCount, 0);
  const retried = await sf.do('sync-throw', () => {
    attempts += 1;
    return Promise.resolve('recovered');
  });
  assertEquals(retried, 'recovered');
  assertEquals(attempts, 2);
  assertEquals(sf.cachedCount, 1);
  sf.clear();

  // WPuJ: >64 pending forgotten keys with maxCachedEntries: 2 must never repopulate cache.
  const forgottenReleases: Array<() => void> = [];
  const forgottenPromises: Array<Promise<string>> = [];
  for (let i = 0; i < 80; i += 1) {
    const key = `many-forget:${i}`;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    forgottenReleases.push(release);
    forgottenPromises.push(
      sf.do(key, async () => {
        await gate;
        return `old:${i}`;
      }),
    );
    sf.forget(key);
  }
  for (const release of forgottenReleases) release();
  await Promise.all(forgottenPromises);
  assertEquals(sf.cachedCount, 0);
  assertEquals(sf.inFlightCount, 0);

  // WPuR: pending(1) -> forget(k) -> pending(2) -> clear() must prevent pending(2) from repopulating cache.
  let releaseSecond!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    // resolves right after forget
    queueMicrotask(resolve);
  });
  const secondGate = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });
  const firstPending = sf.do('clear-race', async () => {
    await firstGate;
    return 'v1';
  });
  sf.forget('clear-race');
  const secondPending = sf.do('clear-race', async () => {
    await secondGate;
    return 'v2';
  });
  sf.clear();
  releaseSecond();
  assertEquals(await firstPending, 'v1');
  assertEquals(await secondPending, 'v2');
  assertEquals(sf.cachedCount, 0);
  assertEquals(
    await sf.do('clear-race', () => Promise.resolve('v3')),
    'v3',
  );
});
