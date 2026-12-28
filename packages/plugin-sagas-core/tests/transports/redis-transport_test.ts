import { assert, assertEquals } from '@std/assert';
import { deadline } from '@std/async';
import {
  buildDefaultRedisClientOptions,
  type RedisConnectionOptions,
  type RedisStreamClient,
} from '../../src/transports/redis-transport-commands.ts';
import {
  buildDefaultListClientOptions,
  type ListTransportClient,
} from '../../src/transports/list-transport-commands.ts';
import { createNetScriptRedisTransport } from '../../src/transports/redis-transport.ts';
import { createGarnetListTransport } from '../../src/transports/list-transport.ts';
import { Redis } from 'ioredis';

Deno.test('saga default Redis and LIST client options pin legacy replyMapping, clientInfoTag, blockingTimeout, ACL, and TLS', () => {
  const connection: RedisConnectionOptions = {
    host: 'redis.internal',
    port: 6380,
    username: 'saga-worker',
    password: 'secret',
    db: 2,
    protocol: 2,
    tls: {
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----',
      servername: 'redis.internal',
    },
  };

  const streamOpts = buildDefaultRedisClientOptions(connection, 5_000);
  assertEquals(streamOpts.replyMapping, 'legacy');
  assertEquals(streamOpts.clientInfoTag, 'netscript-sagas-streams');
  assertEquals(streamOpts.blockingTimeout, 7_000);
  assertEquals(streamOpts.username, 'saga-worker');
  assertEquals(streamOpts.protocol, 2);
  assertEquals(streamOpts.tls, {
    rejectUnauthorized: true,
    ca: '-----BEGIN CERTIFICATE-----',
    servername: 'redis.internal',
  });

  const listOpts = buildDefaultListClientOptions(connection, 100);
  assertEquals(listOpts.replyMapping, 'legacy');
  assertEquals(listOpts.clientInfoTag, 'netscript-sagas-list');
  assertEquals(listOpts.blockingTimeout, 2_100);
  assertEquals(listOpts.username, 'saga-worker');
  assertEquals(listOpts.protocol, 2);
  assertEquals(listOpts.maxRetriesPerRequest, null);
  assertEquals(listOpts.enableReadyCheck, false);
  assertEquals(listOpts.tls, {
    rejectUnauthorized: true,
    ca: '-----BEGIN CERTIFICATE-----',
    servername: 'redis.internal',
  });
});

Deno.test('NetScriptRedisTransport.stop() bounds half-open blocking reads and hanging quit()', async () => {
  let disconnectCalls = 0;
  const readStalled = Promise.withResolvers<void>();
  let releaseRead!: () => void;
  const makeClient = (): RedisStreamClient => ({
    duplicate: () => makeClient(),
    quit: () => new Promise(() => {}),
    disconnect: () => {
      disconnectCalls++;
      releaseRead?.();
    },
    xadd: () => Promise.resolve('1-0'),
    xack: () => Promise.resolve(1),
    xgroup: () => Promise.resolve('OK'),
    xreadgroup: () =>
      new Promise((resolve) => {
        releaseRead = () => resolve(null);
        readStalled.resolve();
      }),
    xpending: () => Promise.resolve([]),
    xclaim: () => Promise.resolve([]),
    zadd: () => Promise.resolve(1),
    zrangebyscore: () => Promise.resolve([]),
    zrem: () => Promise.resolve(1),
  });

  const transport = createNetScriptRedisTransport({
    connection: { host: '127.0.0.1', port: 6379 },
    createRedis: () => makeClient(),
    blockTimeoutMs: 50,
    delayedPollIntervalMs: 0,
    pendingClaimIntervalMs: 0,
  });
  await transport.subscribe('orders', () => Promise.resolve());
  await transport.start();
  await deadline(readStalled.promise, 1_000);

  await deadline(transport.stop(), 6_000);
  assert(disconnectCalls >= 2, 'stop() must disconnect stalled subscriber and primary clients');
  assertEquals(transport.isRunning(), false);
});

Deno.test('GarnetListTransport.stop() bounds half-open blocking reads and hanging quit()', async () => {
  let disconnectCalls = 0;
  const readStalled = Promise.withResolvers<void>();
  let releaseRead!: () => void;
  const makeClient = (): ListTransportClient => ({
    duplicate: () => makeClient(),
    quit: () => new Promise(() => {}),
    disconnect: () => {
      disconnectCalls++;
      releaseRead?.();
    },
    ping: () => Promise.resolve('PONG'),
    rpush: () => Promise.resolve(1),
    lpush: () => Promise.resolve(1),
    lrem: () => Promise.resolve(1),
    lrange: () => Promise.resolve([]),
    llen: () => Promise.resolve(0),
    hset: () => Promise.resolve(1),
    hgetall: () => Promise.resolve({}),
    hincrby: () => Promise.resolve(1),
    expire: () => Promise.resolve(1),
    del: () => Promise.resolve(1),
    zadd: () => Promise.resolve(1),
    zrangebyscore: () => Promise.resolve([]),
    zrem: () => Promise.resolve(1),
    blmove: () =>
      new Promise((resolve) => {
        releaseRead = () => resolve(null);
        readStalled.resolve();
      }),
    brpoplpush: () => Promise.resolve(null),
  });

  const transport = createGarnetListTransport({
    connection: { host: '127.0.0.1', port: 6379 },
    createRedis: () => makeClient(),
    blockTimeoutMs: 50,
    delayedPollIntervalMs: 0,
    orphanClaimIntervalMs: 0,
  });
  await transport.subscribe('orders', () => Promise.resolve());
  await transport.start();
  await deadline(readStalled.promise, 1_000);

  await deadline(transport.stop(), 6_000);
  assert(disconnectCalls >= 2, 'stop() must disconnect stalled blocking and primary clients');
  assertEquals(transport.isRunning(), false);
});

const liveUrl = Deno.env.get('NETSCRIPT_TEST_GARNET_URL') ??
  Deno.env.get('NETSCRIPT_TEST_REDIS_URL');

function parseConnection(url: string): RedisConnectionOptions {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: Number(parsed.port || '6379'),
    username: parsed.username || undefined,
    password: parsed.password || undefined,
  };
}

Deno.test({
  name: 'GarnetListTransport live round-trip delivers and acknowledges messages over ioredis 6',
  ignore: !liveUrl,
  async fn() {
    assert(liveUrl);
    const keyPrefix = `saga-list-test:${crypto.randomUUID()}:`;
    const transport = createGarnetListTransport({
      connection: parseConnection(liveUrl),
      keyPrefix,
      blockTimeoutMs: 100,
      delayedPollIntervalMs: 0,
      orphanClaimIntervalMs: 0,
    });
    const received = Promise.withResolvers<unknown>();
    try {
      await transport.subscribe('orders', async (envelope, ack) => {
        await ack.ack();
        received.resolve(envelope.message);
      });
      await transport.start();
      await transport.publish('orders', { type: 'OrderPlaced', payload: { id: 'o-1' } });
      assertEquals(await deadline(received.promise, 5_000), {
        type: 'OrderPlaced',
        payload: { id: 'o-1' },
      });
    } finally {
      await transport.stop();
      const admin = new Redis(liveUrl);
      try {
        const keys = await admin.keys(`${keyPrefix}*`);
        if (keys.length) await admin.del(...keys);
      } finally {
        admin.disconnect();
      }
    }
  },
});

const redisUrl = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');

Deno.test({
  name: 'NetScriptRedisTransport live round-trip delivers XREADGROUP messages over ioredis 6 RESP3',
  ignore: !redisUrl,
  async fn() {
    assert(redisUrl);
    const admin = new Redis(redisUrl);
    const probeKey = `saga-stream-probe:${crypto.randomUUID()}`;
    let supportsStreams = false;
    try {
      await admin.xgroup('CREATE', probeKey, 'g', '0', 'MKSTREAM');
      supportsStreams = true;
    } catch {
      supportsStreams = false;
    } finally {
      await admin.del(probeKey).catch(() => {});
      admin.disconnect();
    }
    if (!supportsStreams) return;

    const keyPrefix = `saga-stream-test:${crypto.randomUUID()}:`;
    const transport = createNetScriptRedisTransport({
      connection: parseConnection(redisUrl),
      keyPrefix,
      blockTimeoutMs: 100,
      delayedPollIntervalMs: 0,
      pendingClaimIntervalMs: 0,
    });
    const received = Promise.withResolvers<unknown>();
    try {
      await transport.subscribe('orders', async (envelope, ack) => {
        await ack.ack();
        received.resolve(envelope.message);
      });
      await transport.start();
      await transport.publish('orders', { type: 'OrderShipped', payload: { id: 'o-2' } });
      assertEquals(await deadline(received.promise, 5_000), {
        type: 'OrderShipped',
        payload: { id: 'o-2' },
      });
    } finally {
      await transport.stop();
      const cleanup = new Redis(redisUrl);
      try {
        const keys = await cleanup.keys(`${keyPrefix}*`);
        if (keys.length) await cleanup.del(...keys);
      } finally {
        cleanup.disconnect();
      }
    }
  },
});
