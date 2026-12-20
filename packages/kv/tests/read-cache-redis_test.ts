import { assert, assertEquals, assertNotEquals, assertRejects } from '@std/assert';
import { deadline, delay } from '@std/async';
import { stub } from '@std/testing/mock';
import { RedisKvAdapter } from '@netscript/kv/redis';
import { createReadCache, evictCacheKeys, type ReadCacheEvent } from '@netscript/kv/singleflight';

const url = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');
const limits = { ttlMs: 1000, loadMs: 2000 };
const signal = new AbortController().signal;

Deno.test({
  name:
    'Redis fill: independent readers share one non-sliding marker and one-second absolute expiry',
  ignore: !url,
  async fn() {
    const namespace = crypto.randomUUID();
    await using first = new RedisKvAdapter({ url, namespace });
    await using second = new RedisKvAdapter({ url, namespace });
    const key = ['list', 'page:1'];
    const opened = await first.openFill(key, limits, signal);
    assert(!opened.hit);
    assert(/^[0-9a-f]{32}$/.test(opened.generation));
    await delay(400);
    const longer = { ttlMs: 30_000, loadMs: 30_000 };
    assertEquals(await second.openFill(key, longer, signal), opened);
    {
      using _skew = stub(Date, 'now', () => 0);
      assert(await second.fill(key, opened.generation, { value: 7n }, signal));
    }
    assert(!await first.fill(key, opened.generation, 8, signal));
    assertEquals(await first.openFill(key, limits, signal), { hit: true, value: { value: 7n } });
    assert(!await first.get(key), 'cache registers are isolated from ordinary KV');
    const different = await first.openFill(['list:page', '1'], limits, signal);
    assert(!different.hit);
    await delay(700);
    const expired = await second.openFill(key, limits, signal);
    assert(!expired.hit);
    assertNotEquals(expired.generation, opened.generation);
    assert(!await first.fill(key, opened.generation, 9, signal));
  },
});

Deno.test({
  name:
    'Redis fill: crashed leaders do not block a peer, and reused markers expire at the earlier deadline',
  ignore: !url,
  async fn() {
    const namespace = crypto.randomUUID();
    await using a = new RedisKvAdapter({ url, namespace });
    await using b = new RedisKvAdapter({ url, namespace });
    for (const short of [{ ttlMs: 220, loadMs: 5000 }, { ttlMs: 5000, loadMs: 220 }]) {
      const key = [crypto.randomUUID()];
      const opened = await a.openFill(key, short, signal);
      assert(!opened.hit);
      await delay(90);
      assertEquals(await b.openFill(key, limits, signal), opened);
      await delay(155);
      assert(!await a.fill(key, opened.generation, 'late', signal));
      const fresh = await b.openFill(key, limits, signal);
      assert(!fresh.hit);
      assertNotEquals(fresh.generation, opened.generation);
      assert(await b.fill(key, fresh.generation, 'fresh', signal));
    }
    await a.evict(['missing'], signal);
    await assertRejects(
      () => a.openFill(['invalid'], { ...limits, ttlMs: Infinity }, signal),
      RangeError,
    );
    await assertRejects(() => a.evict(['missing'], AbortSignal.abort()), DOMException);
  },
});

Deno.test({
  name:
    'Redis read cache: paused stale fill crosses two evictions without repopulating either replica',
  ignore: !url,
  async fn() {
    const namespace = crypto.randomUUID();
    await using a = new RedisKvAdapter({ url, namespace });
    await using b = new RedisKvAdapter({ url, namespace });
    const options = { namespace: 'notes-v1', ttlMs: 30_000 };
    const reader = createReadCache<string>(a, options);
    const writer = createReadCache<string>(b, options);
    const key = reader.key('tenant', '1');
    const same = writer.key('tenant', String(Number('01')));
    const other = writer.key('other', '1');
    const started = Promise.withResolvers<void>();
    const paused = Promise.withResolvers<string>();
    const pending = reader.read(key, () => {
      started.resolve();
      return paused.promise;
    });
    try {
      await deadline(started.promise, 1000);
      await writer.read(other, () => Promise.resolve('private'));
      assertEquals(await evictCacheKeys([same, same]), 'evicted');
      assertEquals(await reader.read(key, () => Promise.resolve('edit')), {
        hit: false,
        value: 'edit',
      });
      assertEquals(await writer.read(same, () => Promise.resolve('unexpected')), {
        hit: true,
        value: 'edit',
      });
      assertEquals(await writer.evict([same]), 'evicted');
      paused.resolve('original');
      assertEquals(await pending, { hit: false, value: 'original' });
      assertEquals(await reader.read(key, () => Promise.resolve(null)), {
        hit: false,
        value: null,
      });
      assertEquals(await writer.read(same, () => Promise.resolve('new')), {
        hit: false,
        value: 'new',
      });
      assertEquals(await reader.read(key, () => Promise.resolve(null)), {
        hit: true,
        value: 'new',
      });
      assertEquals(await reader.read(reader.key('other', '1'), () => Promise.resolve(null)), {
        hit: true,
        value: 'private',
      });
    } finally {
      paused.resolve('original');
      await reader.close();
      await writer.close();
    }
  },
});

// Disconnect once, then hold the next handshake. Redis retains the old value and
// an independent reader can prove repair, without stopping or mutating the server.
Deno.test({
  name:
    'Redis read cache: a five-second disconnect bounds inline work and repairs before the 30s TTL',
  ignore: !url || new URL(url).hostname !== '127.0.0.1',
  async fn() {
    assert(url);
    const upstream = new URL(url);
    const hostname = '127.0.0.1';
    const listener = Deno.listen({ hostname, port: 0 });
    const endpoint = new URL(url);
    endpoint.port = String(listener.addr.port);
    const resume = Promise.withResolvers<void>();
    const pipes: Promise<void>[] = [];
    const sockets = new Set<Deno.TcpConn>();
    let connections = 0;
    let commands = '';
    const accepted = (async () => {
      for await (const socket of listener) {
        if (++connections === 1) {
          socket.close();
          continue;
        }
        sockets.add(socket);
        pipes.push((async () => {
          await resume.promise;
          const remote = await Deno.connect({ hostname, port: Number(upstream.port || 6379) });
          sockets.add(remote);
          const requests = new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
              commands += new TextDecoder().decode(chunk);
              controller.enqueue(chunk);
            },
          });
          await Promise.allSettled([
            socket.readable.pipeThrough(requests).pipeTo(remote.writable),
            remote.readable.pipeTo(socket.writable),
          ]);
        })());
      }
    })();
    const namespace = crypto.randomUUID();
    await using direct = new RedisKvAdapter({ url, namespace });
    const isolated = new RedisKvAdapter({ url: endpoint.href, namespace });
    const options = { namespace: 'detail-v1', ttlMs: 30_000 };
    const reader = createReadCache<string>(direct, options);
    const repaired = Promise.withResolvers<void>();
    const events: ReadCacheEvent[] = [];
    const writer = createReadCache<string>(isolated, {
      ...options,
      onEvent(event) {
        events.push(event);
        if (event === 'repaired') repaired.resolve();
      },
    });
    const key = reader.key('tenant', '1');
    const target = writer.key('tenant', '1');
    try {
      await reader.read(key, () => Promise.resolve('before'));
      const start = performance.now();
      const outcome = writer.evict([target]);
      const shared = isolated.openFill(['unrelated'], limits, signal);
      shared.catch(() => {});
      assertEquals(await deadline(outcome, 350), 'queued');
      const elapsed = performance.now() - start;
      assert(elapsed >= 90 && elapsed < 300, `inline elapsed ${elapsed} ms`);
      await delay(Math.ceil(5000 - elapsed));
      assertEquals(await reader.read(key, () => Promise.resolve('after')), {
        hit: true,
        value: 'before',
      });
      assert(events.includes('queued') && !events.includes('repaired'));
      const detached = events.filter((event) => event === 'evictionError').length;
      assert(detached >= 3, 'the disconnect must leave several detached waiters');
      resume.resolve();
      assertEquals((await deadline(shared, 3000)).hit, false);
      await deadline(repaired.promise, 4000);
      const recovered = performance.now() - start;
      assert(recovered < options.ttlMs);
      assertEquals(await reader.read(key, () => Promise.resolve('after')), {
        hit: false,
        value: 'after',
      });
      assertEquals(connections, 2, 'one dropped connection and one shared reconnect');
      // A live attempt whose reply misses its deadline retries the idempotent delete.
      // Only attempts that failed after the reconnect may add one.
      const late = events.filter((event) => event === 'evictionError').length - detached;
      const deletes = commands.match(/\r\n\$3\r\ndel\r\n/gi)?.length ?? 0;
      assert(
        deletes >= 1 && deletes <= 1 + late,
        `detached waiters cannot dispatch: ${deletes} deletes, ${late} late, ${detached} detached`,
      );
      assertEquals(events.filter((event) => event === 'repaired').length, 1);
      console.log({ inlineMs: elapsed, repairMs: recovered, connections, events });
    } finally {
      resume.resolve();
      await writer.close();
      await reader.close();
      await isolated.close();
      listener.close();
      await accepted;
      for (const socket of sockets) {
        try {
          socket.close();
        } catch (error) {
          assert(error instanceof Deno.errors.BadResource);
        }
      }
      await Promise.all(pipes);
    }
  },
});
