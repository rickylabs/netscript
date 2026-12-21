import { assertEquals, assertFalse, assertRejects, assertThrows } from '@std/assert';
import { CacheOutcomes, CacheTiers } from '@netscript/telemetry/attributes';
import type { CacheKey, CacheStore } from '../ports/cache-store.ts';
import { CacheQuery } from './cache-query.ts';
import {
  buildDbCachePrefix,
  buildDbCacheQueryKey,
  compareWatermarks,
  createDbCacheCoordinator,
  createMemoryDbCacheGenerationStore,
  createRedisDbCacheGenerationStore,
  type DbCacheGenerationStore,
  defineDbCacheRegistry,
  encodeMonotonicWatermark,
  type PendingInvalidationRecord,
  type PendingInvalidationStorePort,
  type RedisEvalClient,
} from './db-invalidation.ts';

/**
 * Self-contained RESP2 TCP client over `Deno.connect` so `@netscript/sdk` executes live
 * Garnet/Redis Lua `EVAL` scripts without taking a static or dev dependency on `ioredis`.
 */
class Resp2TcpClient implements RedisEvalClient {
  readonly #conn: Deno.TcpConn;
  readonly #encoder = new TextEncoder();
  readonly #decoder = new TextDecoder();
  #buf = new Uint8Array(0);
  #queue: Promise<void> = Promise.resolve();

  private constructor(conn: Deno.TcpConn) {
    this.#conn = conn;
  }

  static async connect(rawUrl: string): Promise<Resp2TcpClient> {
    const parsed = new URL(rawUrl);
    const hostname = parsed.hostname || '127.0.0.1';
    const port = parsed.port ? Number.parseInt(parsed.port, 10) : 6379;
    const conn = await Deno.connect({ hostname, port });
    const client = new Resp2TcpClient(conn);
    if (parsed.password) {
      if (parsed.username) {
        await client.command(
          'AUTH',
          decodeURIComponent(parsed.username),
          decodeURIComponent(parsed.password),
        );
      } else {
        await client.command('AUTH', decodeURIComponent(parsed.password));
      }
    }
    return client;
  }

  close(): void {
    try {
      this.#conn.close();
    } catch {
      // Already closed.
    }
  }

  private async writeAll(bytes: Uint8Array): Promise<void> {
    let offset = 0;
    while (offset < bytes.length) {
      const written = await this.#conn.write(bytes.subarray(offset));
      if (written === 0) throw new Error('RESP2 connection closed while writing.');
      offset += written;
    }
  }

  private async ensureBytes(minLen: number): Promise<void> {
    while (this.#buf.length < minLen) {
      const chunk = new Uint8Array(4096);
      const n = await this.#conn.read(chunk);
      if (n === null) throw new Error('RESP2 connection closed unexpectedly.');
      const next = new Uint8Array(this.#buf.length + n);
      next.set(this.#buf, 0);
      next.set(chunk.subarray(0, n), this.#buf.length);
      this.#buf = next;
    }
  }

  private async readLine(): Promise<string> {
    while (true) {
      for (let i = 0; i + 1 < this.#buf.length; i++) {
        if (this.#buf[i] === 13 && this.#buf[i + 1] === 10) {
          const line = this.#decoder.decode(this.#buf.subarray(0, i));
          this.#buf = this.#buf.subarray(i + 2);
          return line;
        }
      }
      await this.ensureBytes(this.#buf.length + 1);
    }
  }

  private async readReply(): Promise<unknown> {
    const header = await this.readLine();
    const prefix = header[0];
    const body = header.slice(1);
    if (prefix === '+') return body;
    if (prefix === '-') throw new Error(`RESP2 server error: ${body}`);
    if (prefix === ':') return Number.parseInt(body, 10);
    if (prefix === '$') {
      const len = Number.parseInt(body, 10);
      if (len < 0) return null;
      await this.ensureBytes(len + 2);
      const str = this.#decoder.decode(this.#buf.subarray(0, len));
      this.#buf = this.#buf.subarray(len + 2);
      return str;
    }
    if (prefix === '*') {
      const count = Number.parseInt(body, 10);
      if (count < 0) return null;
      const items: unknown[] = [];
      for (let i = 0; i < count; i++) {
        items.push(await this.readReply());
      }
      return items;
    }
    throw new Error(`Unsupported RESP2 reply prefix '${prefix ?? ''}'.`);
  }

  command(...args: (string | number)[]): Promise<unknown> {
    const run = async (): Promise<unknown> => {
      const parts: Uint8Array[] = [this.#encoder.encode(`*${args.length}\r\n`)];
      for (const arg of args) {
        const bytes = this.#encoder.encode(String(arg));
        parts.push(
          this.#encoder.encode(`$${bytes.length}\r\n`),
          bytes,
          this.#encoder.encode('\r\n'),
        );
      }
      const total = parts.reduce((acc, p) => acc + p.length, 0);
      const payload = new Uint8Array(total);
      let offset = 0;
      for (const part of parts) {
        payload.set(part, offset);
        offset += part.length;
      }
      await this.writeAll(payload);
      return await this.readReply();
    };
    const next = this.#queue.then(run, run);
    this.#queue = next.then(() => undefined, () => undefined);
    return next;
  }

  eval(script: string, numKeys: number, ...keysAndArgs: (string | number)[]): Promise<unknown> {
    return this.command('EVAL', script, numKeys, ...keysAndArgs);
  }

  async get(key: string): Promise<string | null> {
    const value = await this.command('GET', key);
    return value === null ? null : String(value);
  }

  async mget(...keys: string[]): Promise<readonly (string | null)[]> {
    const reply = await this.command('MGET', ...keys);
    if (!Array.isArray(reply)) throw new Error('Unexpected MGET reply');
    return reply.map((item) => (item === null ? null : String(item)));
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.command('DEL', ...keys);
  }
}

/** Real isolated Deno KV-backed CacheStore for testing CacheQuery L2 integration. */
async function createIsolatedDenoKvCacheStore(path: string): Promise<CacheStore> {
  const kv = await Deno.openKv(path);
  const descriptor = { system: 'deno-kv', tier: CacheTiers.DURABLE } as const;
  return {
    descriptor,
    async get<T>(key: CacheKey) {
      const entry = await kv.get<T>(key);
      const value = entry.value ?? null;
      return {
        value,
        report: {
          lookups: [{
            ...descriptor,
            lookupIndex: 0,
            outcome: value === null ? CacheOutcomes.MISS : CacheOutcomes.HIT,
          }],
          promotions: [],
          topologyComplete: true,
        },
      };
    },
    async set(key: CacheKey, value: unknown, options?: { expireIn?: number }) {
      await kv.set(key, value, options?.expireIn ? { expireIn: options.expireIn } : undefined);
      return {
        writes: [{ ...descriptor, writeThrough: false }],
        promotions: [],
        topologyComplete: true,
      };
    },
    async delete(key: CacheKey) {
      await kv.delete(key);
      return {
        invalidations: [{ ...descriptor }],
        topologyComplete: true,
      };
    },
    async *list(options: { prefix: CacheKey }) {
      for await (const entry of kv.list({ prefix: options.prefix })) {
        yield { key: entry.key };
      }
    },
    close(): Promise<void> {
      kv.close();
      return Promise.resolve();
    },
  };
}

/** Real Deno KV-backed durable pending-invalidation store surviving restarts. */
function createDenoKvPendingStore(kv: Deno.Kv): PendingInvalidationStorePort {
  const PREFIX = ['db_cache_pending'] as const;
  return {
    async enqueue(record: PendingInvalidationRecord): Promise<void> {
      await kv.set([...PREFIX, record.id], record);
    },
    async list(): Promise<readonly PendingInvalidationRecord[]> {
      const items: PendingInvalidationRecord[] = [];
      for await (const entry of kv.list<PendingInvalidationRecord>({ prefix: [...PREFIX] })) {
        items.push(entry.value);
      }
      return items.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    },
    async acknowledge(id: string): Promise<void> {
      await kv.delete([...PREFIX, id]);
    },
  };
}

Deno.test('encodeMonotonicWatermark and compareWatermarks preserve exact unsigned 64-bit PG LSN precision', () => {
  assertEquals(encodeMonotonicWatermark('0/16B3748'), '00000000016b3748');
  assertEquals(encodeMonotonicWatermark('00100000/00000001'), '0010000000000001');
  assertEquals(encodeMonotonicWatermark('00100000/00000002'), '0010000000000002');
  assertEquals(encodeMonotonicWatermark('FFFFFFFF/FFFFFFFE'), 'fffffffffffffffe');
  assertEquals(encodeMonotonicWatermark('FFFFFFFF/FFFFFFFF'), 'ffffffffffffffff');
  // Beyond IEEE-754 53-bit double precision (2^53 = 0x00200000_00000000):
  assertEquals(compareWatermarks('00200000/00000001', '00200000/00000002'), -1);
  assertEquals(compareWatermarks('00200000/00000002', '00200000/00000002'), 0);
  assertEquals(compareWatermarks('FFFFFFFF/FFFFFFFF', 'FFFFFFFF/FFFFFFFE'), 1);

  assertThrows(() => encodeMonotonicWatermark('not-an-lsn'), TypeError);
  assertThrows(() => encodeMonotonicWatermark(-1), RangeError);
  assertThrows(() => encodeMonotonicWatermark(1n << 64n), RangeError);
});

Deno.test('buildDbCachePrefix and buildDbCacheQueryKey enforce tenant scoping fail-closed', () => {
  const tenantPrefix = buildDbCachePrefix({
    target: 'main',
    space: 'orders',
    entity: 'orders',
    scope: 'tenant',
    tenantId: 'tenant_a',
  });
  assertEquals(tenantPrefix, 'db:main:orders:orders:tenant:tenant_a');
  assertEquals(
    buildDbCacheQueryKey({ prefix: tenantPrefix, generation: 2, queryKey: ['open'] }),
    ['db:main:orders:orders:tenant:tenant_a', 'g:2', 'open'],
  );

  assertEquals(
    buildDbCachePrefix({ target: 'main', space: 'catalog', entity: 'products', scope: 'public' }),
    'db:main:catalog:products:public',
  );
  assertEquals(
    buildDbCachePrefix({
      target: 'main',
      space: 'analytics',
      entity: 'daily_totals',
      scope: 'cross-tenant',
    }),
    'db:main:analytics:daily_totals:cross-tenant',
  );

  assertThrows(
    () =>
      buildDbCachePrefix({
        target: 'main',
        space: 'orders',
        entity: 'orders',
        scope: 'tenant',
      }),
    TypeError,
  );
  assertThrows(
    () =>
      buildDbCachePrefix({
        target: 'main',
        space: 'catalog',
        entity: 'products',
        scope: 'public',
        tenantId: 'tenant_a',
      }),
    TypeError,
  );
});

Deno.test('in-flight load generation fence prevents stale L1/L2 population and preserves singleflight metadata', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'ns-sdk-cache-fence-' });
  const kvStore = await createIsolatedDenoKvCacheStore(`${dir}/l2.sqlite`);
  const cacheQuery = new CacheQuery(kvStore);
  try {
    let clockMs = 1_000;
    const registry = defineDbCacheRegistry([
      {
        target: 'main',
        space: 'orders',
        entity: 'orders',
        scope: 'tenant',
        softTtlMs: 1_000,
        staleWhileRevalidateMs: 5_000,
      },
      {
        target: 'main',
        space: 'orders',
        entity: 'orders_summary',
        scope: 'tenant',
        dependsOn: [{ space: 'orders', entity: 'orders' }],
      },
      {
        target: 'main',
        space: 'billing',
        entity: 'invoices',
        scope: 'tenant',
      },
    ]);
    const generationStore = createMemoryDbCacheGenerationStore();
    const coordinator = createDbCacheCoordinator({
      registry,
      generationStore,
      cacheQuery,
      now: () => clockMs,
    });

    // 1. In-flight load racing with a committed invalidation does NOT populate L1 or L2 caches.
    let releaseFirstLoad!: () => void;
    const firstLoadGate = new Promise<void>((resolve) => {
      releaseFirstLoad = resolve;
    });
    let firstLoadStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      firstLoadStarted = resolve;
    });
    let currentDbValue = 'v1';

    const inFlightRead = coordinator.readWithMetadata({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_1',
      queryKey: ['list'],
      loader: async () => {
        const snapshot = currentDbValue;
        firstLoadStarted();
        await firstLoadGate;
        return snapshot;
      },
    });

    await startedPromise;
    currentDbValue = 'v2';
    const commitRes = await coordinator.applyCommit({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_1',
      watermark: '0/100',
    });
    assertFalse(commitRes.queued);
    // Both orders and dependent orders_summary advanced to g:1; billing untouched at g:0.
    assertEquals(commitRes.results.length, 2);
    assertEquals(commitRes.results[0]?.advanced, true);
    assertEquals(commitRes.results[0]?.generation, 1);
    assertEquals(commitRes.results[1]?.advanced, true);
    assertEquals(
      await generationStore.getGeneration(
        buildDbCachePrefix({
          target: 'main',
          space: 'billing',
          entity: 'invoices',
          scope: 'tenant',
          tenantId: 't_1',
        }),
      ),
      0,
    );

    releaseFirstLoad();
    const raced = await inFlightRead;
    assertEquals(raced.value, 'v1');
    assertEquals(raced.fenceTripped, true);

    // Verify neither g:0 nor g:1 was poisoned in L2 CacheQuery.
    const prefix = buildDbCachePrefix({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      scope: 'tenant',
      tenantId: 't_1',
    });
    assertEquals(
      await cacheQuery.getCachedData(
        buildDbCacheQueryKey({ prefix, generation: 0, queryKey: ['list'] }),
      ),
      null,
    );
    assertEquals(
      await cacheQuery.getCachedData(
        buildDbCacheQueryKey({ prefix, generation: 1, queryKey: ['list'] }),
      ),
      null,
    );

    // 2. Duplicate and older watermarks are idempotent no-ops.
    const dup = await coordinator.applyCommit({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_1',
      watermark: '0/100',
    });
    assertEquals(dup.results.every((r) => r.advanced === false && r.generation === 1), true);
    const older = await coordinator.applyCommit({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_1',
      watermark: '0/90',
    });
    assertEquals(older.results.every((r) => r.advanced === false && r.generation === 1), true);

    // 3. Concurrent misses coalesce via singleflight (`shared` metadata) & populate g:1 cleanly.
    let loaderCalls = 0;
    let releaseCoalesce!: () => void;
    const coalesceGate = new Promise<void>((resolve) => {
      releaseCoalesce = resolve;
    });
    const concurrent = Array.from({ length: 5 }, () =>
      coordinator.readWithMetadata({
        target: 'main',
        space: 'orders',
        entity: 'orders',
        tenantId: 't_1',
        queryKey: ['list'],
        loader: async () => {
          loaderCalls += 1;
          await coalesceGate;
          return currentDbValue;
        },
      }));
    await new Promise((r) => setTimeout(r, 10));
    releaseCoalesce();
    const settled = await Promise.all(concurrent);
    assertEquals(loaderCalls, 1);
    assertEquals(settled.every((r) => r.value === 'v2' && r.generation === 1), true);
    assertEquals(settled.filter((r) => r.shared).length, 4);
    assertEquals(settled.filter((r) => !r.shared).length, 1);

    // 4. Fresh hit -> SWR stale hit (`stale: true`) -> missed local notification safety.
    const freshHit = await coordinator.readWithMetadata({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_1',
      queryKey: ['list'],
      loader: () => Promise.resolve('should-not-run'),
    });
    assertEquals(freshHit.value, 'v2');
    assertEquals(freshHit.stale, false);
    assertEquals(freshHit.source, 'cache');

    clockMs += 1_500; // Inside SWR window (1000..6000 ms).
    const swrHit = await coordinator.readWithMetadata({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_1',
      queryKey: ['list'],
      loader: () => Promise.resolve('v2-refreshed'),
    });
    assertEquals(swrHit.value, 'v2');
    assertEquals(swrHit.stale, true);

    // Second replica advances generation without sending any local notification to `coordinator`.
    const replicaB = createDbCacheCoordinator({
      registry,
      generationStore,
      cacheQuery,
      now: () => clockMs,
    });
    currentDbValue = 'v3';
    await replicaB.applyCommit({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_1',
      watermark: '0/200',
    });

    // `coordinator` never received any local pub/sub message yet reads g:2 immediately -> v3!
    const afterMissedNotif = await coordinator.readWithMetadata({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_1',
      queryKey: ['list'],
      loader: () => Promise.resolve(currentDbValue),
    });
    assertEquals(afterMissedNotif.value, 'v3');
    assertEquals(afterMissedNotif.generation, 2);
    assertEquals(afterMissedNotif.stale, false);
  } finally {
    await cacheQuery.close();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('generation-store outage bypasses cache to live loader and replays Deno.openKv pending invalidations across restart', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'ns-sdk-cache-outage-' });
  const kvPath = `${dir}/pending.sqlite`;
  const backing = createMemoryDbCacheGenerationStore();
  let outage = false;

  const flakeyStore: DbCacheGenerationStore = {
    getGeneration(prefix) {
      if (outage) return Promise.reject(new Error('redis outage'));
      return backing.getGeneration(prefix);
    },
    getWatermark(prefix) {
      if (outage) return Promise.reject(new Error('redis outage'));
      return backing.getWatermark(prefix);
    },
    advance(prefix, watermark) {
      if (outage) return Promise.reject(new Error('redis outage'));
      return backing.advance(prefix, watermark);
    },
  };

  const registry = defineDbCacheRegistry([
    { target: 'main', space: 'orders', entity: 'orders', scope: 'tenant', softTtlMs: 60_000 },
  ]);

  let kv1: Deno.Kv | undefined;
  let kv2: Deno.Kv | undefined;
  try {
    kv1 = await Deno.openKv(kvPath);
    const pending1 = createDenoKvPendingStore(kv1);
    const coord1 = createDbCacheCoordinator({
      registry,
      generationStore: flakeyStore,
      pendingStore: pending1,
    });

    // Warm g:0 with 'v1'.
    let liveValue = 'v1';
    const warm = await coord1.readWithMetadata({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_9',
      queryKey: ['summary'],
      loader: () => Promise.resolve(liveValue),
    });
    assertEquals(warm.value, 'v1');
    assertEquals(warm.generation, 0);

    // Outage starts: reads bypass cache to live loader (never serving stale 'v1').
    outage = true;
    liveValue = 'v2-live';
    const duringOutage = await coord1.readWithMetadata({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_9',
      queryKey: ['summary'],
      loader: () => Promise.resolve(liveValue),
    });
    assertEquals(duringOutage.source, 'bypass');
    assertEquals(duringOutage.generation, null);
    assertEquals(duringOutage.value, 'v2-live');

    // Commit during outage durably enqueues into Deno KV.
    const queued = await coord1.applyCommit({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_9',
      watermark: '0/500',
    });
    assertEquals(queued.queued, true);
    assertEquals((await pending1.list()).length, 1);

    // Simulate process restart by closing Deno.Kv and reopening a brand-new instance.
    kv1.close();
    kv1 = undefined;

    kv2 = await Deno.openKv(kvPath);
    const pending2 = createDenoKvPendingStore(kv2);
    assertEquals((await pending2.list()).length, 1);

    // Store recovers -> coordinator flushes persisted pending invalidations cleanly.
    outage = false;
    const coord2 = createDbCacheCoordinator({
      registry,
      generationStore: flakeyStore,
      pendingStore: pending2,
    });
    const flushed = await coord2.flushPending();
    assertEquals(flushed, { flushed: 1, remaining: 0 });
    assertEquals((await pending2.list()).length, 0);

    const prefix = buildDbCachePrefix({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      scope: 'tenant',
      tenantId: 't_9',
    });
    assertEquals(await backing.getGeneration(prefix), 1);
    assertEquals(await backing.getWatermark(prefix), encodeMonotonicWatermark('0/500'));

    const postRecovery = await coord2.readWithMetadata({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      tenantId: 't_9',
      queryKey: ['summary'],
      loader: () => Promise.resolve(liveValue),
    });
    assertEquals(postRecovery.generation, 1);
    assertEquals(postRecovery.value, 'v2-live');

    // Without pendingStore, commit during outage fails closed so WAL cannot ack.
    outage = true;
    const noPendingCoord = createDbCacheCoordinator({
      registry,
      generationStore: flakeyStore,
    });
    await assertRejects(
      () =>
        noPendingCoord.applyCommit({
          target: 'main',
          space: 'orders',
          entity: 'orders',
          tenantId: 't_9',
          watermark: '0/600',
        }),
      Error,
      'redis outage',
    );
  } finally {
    kv1?.close();
    kv2?.close();
    await Deno.remove(dir, { recursive: true });
  }
});

const liveRedisUrl = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');

Deno.test({
  name:
    'createRedisDbCacheGenerationStore executes atomic 64-bit Lua watermark comparison on live Garnet/Redis',
  ignore: !liveRedisUrl,
  async fn() {
    const client = await Resp2TcpClient.connect(liveRedisUrl!);
    const ns = `ns:w4test:${crypto.randomUUID().slice(0, 8)}`;
    const prefixA = buildDbCachePrefix({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      scope: 'tenant',
      tenantId: 't_a',
    });
    const prefixB = buildDbCachePrefix({
      target: 'main',
      space: 'orders',
      entity: 'orders',
      scope: 'tenant',
      tenantId: 't_b',
    });
    try {
      const store = createRedisDbCacheGenerationStore({
        client,
        namespace: ns,
        ttlSeconds: 120,
      });

      assertEquals(await store.getGeneration(prefixA), 0);
      assertEquals(await store.getWatermark(prefixA), null);

      // Advance above 2^53 (proving Lua 5.1 exact string comparison on 64-bit PG LSNs).
      const first = await store.advance(prefixA, '00200000/00000001');
      assertEquals(first, {
        advanced: true,
        generation: 1,
        watermark: '0020000000000001',
      });

      // Duplicate watermark -> idempotent no-op.
      const dup = await store.advance(prefixA, '00200000/00000001');
      assertEquals(dup, {
        advanced: false,
        generation: 1,
        watermark: '0020000000000001',
      });

      // Older watermark -> idempotent no-op.
      const older = await store.advance(prefixA, '001FFFFF/FFFFFFFF');
      assertEquals(older, {
        advanced: false,
        generation: 1,
        watermark: '0020000000000001',
      });

      // Next LSN (+1 above 2^53) -> advances cleanly to g:2!
      const next = await store.advance(prefixA, '00200000/00000002');
      assertEquals(next, {
        advanced: true,
        generation: 2,
        watermark: '0020000000000002',
      });

      // Unrelated tenant prefix B remains completely untouched at g:0.
      assertEquals(await store.getGenerations!([prefixA, prefixB]), [2, 0]);
      assertEquals(await store.getWatermark(prefixB), null);
    } finally {
      await client.del(
        `${ns}:gen:${prefixA}`,
        `${ns}:wm:${prefixA}`,
        `${ns}:gen:${prefixB}`,
        `${ns}:wm:${prefixB}`,
      );
      client.close();
    }
  },
});
