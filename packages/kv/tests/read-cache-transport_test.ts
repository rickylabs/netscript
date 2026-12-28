import { assert, assertEquals, assertRejects } from '@std/assert';
import { deadline, delay } from '@std/async';
import { RedisKvAdapter } from '@netscript/kv/redis';
import { createReadCache } from '@netscript/kv/singleflight';

const url = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');
const ignore = !url || new URL(url).hostname !== '127.0.0.1';
const limits = { loadMs: 2000, ttlMs: 30_000 };
const signal = new AbortController().signal;

Deno.test({
  name:
    'Redis fill: ordinary keys in the former register namespace cannot observe or replace a marker',
  ignore: !url,
  async fn() {
    const namespace = 'netscript-fill-v1';
    await using kv = new RedisKvAdapter({ url, namespace });
    const id = crypto.randomUUID();
    const key = [JSON.stringify([namespace, 'string:' + id])];
    try {
      await kv.set(key, 'ordinary');
      const opened = await kv.openFill([id], limits, signal);
      assert(!opened.hit);
      assert(await kv.fill([id], opened.generation, 'private', signal));
      assertEquals((await kv.get(key))?.value, 'ordinary');
      await kv.evict([id], signal);
      assertEquals((await kv.get(key))?.value, 'ordinary');
    } finally {
      await kv.delete(key);
    }
  },
});

function closeSocket(socket: Deno.TcpConn) {
  try {
    socket.close();
  } catch (error) {
    assert(error instanceof Deno.errors.BadResource);
  }
}

// Forward the real handshake. On one selected command either swallow all
// subsequent requests on that socket, or disconnect after Redis has replied.
function proxy() {
  assert(url);
  const endpoint = new URL(url);
  const hostname = '127.0.0.1';
  const port = Number(endpoint.port || 6379);
  const listener = Deno.listen({ hostname, port: 0 });
  endpoint.port = String(listener.addr.port);
  const sockets = new Set<Deno.TcpConn>();
  const pipes: Promise<void>[] = [];
  const fault = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  type Fault = 'stall' | 'drop' | 'hold';
  let next: Fault | undefined;
  let commands = 0;
  let connections = 0;
  async function forward(socket: Deno.TcpConn) {
    sockets.add(socket);
    connections++;
    const remote = await Deno.connect({ hostname, port });
    sockets.add(remote);
    let mode: typeof next;
    let tail = '';
    const requests = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        const text = tail + new TextDecoder().decode(chunk);
        // Match across chunk boundaries, excluding the previously counted prefix.
        const count = Array.from(text.matchAll(/\r\n\$(?:3\r\ndel|4\r\neval|7\r\nevalsha)\r\n/gi))
          .filter((m) => m.index + m[0].length > tail.length).length;
        tail = text.slice(-20);
        commands += count;
        if (count && next) {
          mode = next;
          next = undefined;
          if (mode === 'stall') fault.resolve();
        }
        if (mode !== 'stall') out.enqueue(chunk);
      },
    });
    const responses = new TransformStream<Uint8Array, Uint8Array>({
      async transform(chunk, out) {
        if (mode === 'hold') {
          fault.resolve();
          await resume.promise;
        }
        if (mode === 'drop') {
          fault.resolve();
          closeSocket(socket);
        } else out.enqueue(chunk);
      },
    });
    await Promise.allSettled([
      socket.readable.pipeThrough(requests).pipeTo(remote.writable),
      remote.readable.pipeThrough(responses).pipeTo(socket.writable),
    ]);
  }
  const accepted = (async () => {
    for await (const socket of listener) pipes.push(forward(socket));
  })();
  return {
    url: endpoint.href,
    arm(mode: Fault) {
      next = mode;
    },
    fault: fault.promise,
    resume: resume.resolve,
    get commands() {
      return commands;
    },
    get connections() {
      return connections;
    },
    async close() {
      resume.resolve();
      listener.close();
      await accepted;
      for (const socket of sockets) closeSocket(socket);
      await Promise.all(pipes);
    },
  };
}

for (const operation of ['openFill', 'fill', 'evict'] as const) {
  Deno.test({
    name: `Redis fill: no driver replay of an ambiguous ${operation}`,
    ignore,
    async fn() {
      const wire = proxy();
      const kv = new RedisKvAdapter({
        url: wire.url,
        namespace: crypto.randomUUID(),
        options: {
          lazyConnect: true,
          autoResendUnfulfilledCommands: true as never,
          maxRetriesPerRequest: 3,
          reconnectOnError: () => 2,
        },
      });
      const key = ['target'];
      try {
        const marker = await kv.openFill(key, limits, signal);
        assert(!marker.hit);
        const before = wire.commands;
        wire.arm('drop');
        const command = operation === 'openFill'
          ? kv.openFill(['other'], limits, signal)
          : operation === 'fill'
          ? kv.fill(key, marker.generation, 'fresh', signal)
          : kv.evict(key, signal);
        const result = Promise.allSettled([command]);
        await deadline(wire.fault, 1500);
        const [outcome] = await deadline(result, 2000);
        await delay(200);
        await kv.openFill(['next'], limits, signal);
        assertEquals({ commands: wire.commands - before, result: outcome.status }, {
          commands: 2,
          result: 'rejected',
        });
        assertEquals(wire.connections, 2);
      } finally {
        await kv.close();
        await wire.close();
      }
    },
  });
}

Deno.test({
  name: 'Redis fill: a silent socket after handshake recovers and leaves ordinary KV usable',
  ignore,
  async fn() {
    const wire = proxy();
    const namespace = crypto.randomUUID();
    const kv = new RedisKvAdapter({ url: wire.url, namespace });
    const repaired = Promise.withResolvers<void>();
    const cache = createReadCache(kv, {
      namespace: 'notes-v1',
      ttlMs: 30_000,
      onEvent(event) {
        if (event === 'repaired') repaired.resolve();
      },
    });
    const key = cache.key('tenant');
    try {
      await kv.set(['ordinary'], 123);
      await cache.read(key, () => Promise.resolve('old'));
      wire.arm('stall');
      const attempt = cache.evict([key]);
      await deadline(wire.fault, 1000);
      assertEquals(await deadline(attempt, 400), 'queued');
      assertEquals((await deadline(kv.get(['ordinary']), 500))?.value, 123);
      await deadline(repaired.promise, 4000);
      assertEquals(await cache.read(key, () => Promise.resolve('fresh')), {
        hit: false,
        value: 'fresh',
      });
      assertEquals(
        wire.connections,
        3,
        'one ordinary connection, one failed cache socket and a replacement',
      );
    } finally {
      await cache.close();
      await kv.close();
      await wire.close();
    }
  },
});

Deno.test({
  name: 'Redis fill: cancelling a dispatched waiter leaves a sibling on the same socket',
  ignore,
  async fn() {
    const wire = proxy();
    const kv = new RedisKvAdapter({ url: wire.url, namespace: crypto.randomUUID() });
    const cache = createReadCache(kv, { namespace: 'reads-v1', ttlMs: 5000 });
    const stop = new AbortController();
    try {
      await kv.openFill(['warm'], limits, signal);
      wire.arm('hold');
      const stopped = cache.read(cache.key('a'), () => Promise.resolve(1), { signal: stop.signal });
      await deadline(wire.fault, 1000);
      const other = cache.read(cache.key('b'), () => Promise.resolve(2));
      stop.abort();
      await assertRejects(() => stopped, DOMException);
      wire.resume();
      assertEquals(await other, { value: 2, hit: false });
      assertEquals(wire.connections, 1);
    } finally {
      await cache.close();
      await kv.close();
      await wire.close();
    }
  },
});

Deno.test({
  name: 'Redis fill: adapter close settles a dispatched command on a silent socket',
  ignore,
  async fn() {
    const wire = proxy();
    const kv = new RedisKvAdapter({ url: wire.url, namespace: crypto.randomUUID() });
    try {
      await kv.openFill(['warm'], limits, signal);
      wire.arm('stall');
      const command = Promise.allSettled([kv.evict(['target'], signal)]);
      await deadline(wire.fault, 1000);
      await deadline(kv.close(), 500);
      assertEquals((await deadline(command, 500))[0].status, 'rejected');
      await assertRejects(() => kv.openFill(['closed'], limits, signal));
      assertEquals(wire.connections, 1);
    } finally {
      await wire.close();
      await kv.close();
    }
  },
});
