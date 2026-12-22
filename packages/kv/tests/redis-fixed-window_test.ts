import { assert, assertEquals, assertNotEquals, assertRejects } from '@std/assert';
import { stub } from '@std/testing/mock';
import { RedisConnectionManager } from '../adapters/redis/connection.ts';
import { Redis } from 'ioredis';
import { RedisKvAdapter } from '@netscript/kv/redis';
import { fixedWindowKey } from '../adapters/redis/fixed-window.ts';

const url = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');
// Avoid crossing an epoch boundary while inspecting a sequence of writes.
const windowMs = Date.now() % 3_600_000 < 3_540_000 ? 3_600_000 : 3_600_001;
const key = ['a:b', 'c'];

async function supportsPexpiretime(inspect: Redis): Promise<boolean> {
  try {
    await inspect.call('PEXPIRETIME', '__netscript_probe_pexpiretime__');
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes('unknown')) {
      return false;
    }
    throw error;
  }
}

async function assertKeyExpiry(
  inspect: Redis,
  physical: string,
  expectedResetAt: number,
  hasPexpiretime: boolean,
): Promise<void> {
  if (hasPexpiretime) {
    assertEquals(await inspect.call('PEXPIRETIME', physical), expectedResetAt);
    return;
  }
  const [beforeSec, beforeUsec] = await inspect.call('TIME') as [string, string];
  const pttl = await inspect.call('PTTL', physical) as number;
  const [afterSec, afterUsec] = await inspect.call('TIME') as [string, string];
  const before = Number(beforeSec) * 1000 + Math.floor(Number(beforeUsec) / 1000);
  const after = Number(afterSec) * 1000 + Math.floor(Number(afterUsec) / 1000);
  assert(
    pttl <= expectedResetAt - before && pttl >= expectedResetAt - after,
    `Expected PTTL ${pttl} within [${expectedResetAt - after}, ${expectedResetAt - before}]`,
  );
}

Deno.test('Redis quotas reject unbounded or invalid command timers before connecting', async () => {
  for (const commandTimeout of [0, -1, 0.1, Infinity, 2 ** 31, '1000']) {
    await assertRejects(
      () =>
        RedisKvAdapter.openFixedWindow({ options: { commandTimeout: commandTimeout as number } }),
      RangeError,
      'commandTimeout',
    );
  }
});

Deno.test({
  name: 'Redis checks exact expiry, preserves usage through limit changes and isolates typed keys',
  ignore: !url,
  async fn() {
    assert(url);
    const namespace = crypto.randomUUID();
    await using kv = await RedisKvAdapter.openFixedWindow({ url, namespace });
    const inspect = new Redis(url);
    try {
      const hasPexpiretime = await supportsPexpiretime(inspect);
      const physical = fixedWindowKey(namespace, key, windowMs);
      const first = await kv.reserveFixedWindow(key, 2, windowMs);
      assert(first.allowed);
      const { resetAt, observedAt } = first;
      assertEquals(resetAt, (Math.floor(observedAt / windowMs) + 1) * windowMs);
      await assertKeyExpiry(inspect, physical, resetAt, hasPexpiretime);
      for (
        const [limit, allowed, count] of [
          [2, true, 2],
          [1, false, 2],
          [3, true, 3],
          [3, false, 3],
        ] as const
      ) {
        const decision = await kv.reserveFixedWindow(key, limit, windowMs);
        assertEquals(decision.allowed, allowed);
        if (!decision.allowed) assertEquals(decision.reason, 'quota');
        assertEquals(await inspect.get(physical), String(count));
        await assertKeyExpiry(inspect, physical, resetAt, hasPexpiretime);
      }
      for (const other of [['a', 'b:c'], ['a:b:c'], ['1'], [1], [1n], [new Uint8Array([1])]]) {
        assert((await kv.reserveFixedWindow(other, 1, windowMs)).allowed);
      }
      assert((await kv.reserveFixedWindow(key, 1, windowMs + 1)).allowed);
      assertNotEquals(
        fixedWindowKey('a:b', ['c'], windowMs),
        fixedWindowKey('a', ['b:c'], windowMs),
      );
      assertEquals(await kv.get(key), null);
      const max = Number.MAX_SAFE_INTEGER;
      await inspect.set(physical, String(max - 1), 'PXAT', resetAt);
      assert((await kv.reserveFixedWindow(key, max, windowMs)).allowed);
      assertEquals(await inspect.get(physical), String(max));
      assert(!(await kv.reserveFixedWindow(key, max, windowMs)).allowed);
      await assertKeyExpiry(inspect, physical, resetAt, hasPexpiretime);
    } finally {
      await inspect.quit();
    }
  },
});

Deno.test({
  name: 'Redis rejects invalid counters and mismatched or missing expiry before writing',
  ignore: !url,
  async fn() {
    assert(url);
    const namespace = crypto.randomUUID();
    await using kv = await RedisKvAdapter.openFixedWindow({ url, namespace });
    const inspect = new Redis(url);
    try {
      const hasPexpiretime = await supportsPexpiretime(inspect);
      const physical = fixedWindowKey(namespace, key, windowMs);
      const reserve = () => kv.reserveFixedWindow(key, 10, windowMs);
      const { resetAt } = await reserve();
      for (const bad of ['', '0', '-1', '2.5', '01', ' 2', '1e1', String(2 ** 53), 'corrupt']) {
        await inspect.set(physical, bad, 'PXAT', resetAt);
        await assertRejects(reserve);
        assertEquals(await inspect.get(physical), bad);
        await assertKeyExpiry(inspect, physical, resetAt, hasPexpiretime);
      }
      await inspect.set(physical, '1', 'PXAT', resetAt + (hasPexpiretime ? 1 : 5));
      await assertRejects(reserve);
      assertEquals(await inspect.get(physical), '1');
      if (!hasPexpiretime) {
        await inspect.set(physical, '1', 'PXAT', resetAt - 5);
        await assertRejects(reserve);
        assertEquals(await inspect.get(physical), '1');
      }
      await inspect.persist(physical);
      await assertRejects(reserve);
      assertEquals(
        await inspect.call(hasPexpiretime ? 'PEXPIRETIME' : 'PTTL', physical),
        -1,
      );
      assertEquals(await inspect.get(physical), '1');
      await inspect.del(physical);
      for (const bad of [-1, NaN, 0, 0.1, 2 ** 53]) {
        await assertRejects(() => kv.reserveFixedWindow(key, bad, windowMs));
        await assertRejects(() => kv.reserveFixedWindow(key, 10, bad));
      }
      for (const part of ['', '\ud800', 'é'.repeat(129), new Uint8Array(257)]) {
        await assertRejects(() => kv.reserveFixedWindow([part], 1, windowMs));
      }
      await assertRejects(() => kv.reserveFixedWindow(key, 10, windowMs, AbortSignal.abort()));
      assertEquals(await inspect.get(physical), null);
    } finally {
      await inspect.quit();
    }
  },
});

Deno.test({
  name: 'Redis opener requires expiry inspection and prevents replay after a lost EVAL reply',
  ignore: !url,
  async fn() {
    assert(url);
    const namespace = crypto.randomUUID();
    {
      using probe = stub(
        Redis.prototype,
        'call',
        () => Promise.reject(new Error('unknown command')),
      );
      await assertRejects(
        () => RedisKvAdapter.openFixedWindow({ url, namespace }),
        Error,
        'unknown command',
      );
      assertEquals(probe.calls.length, 1);
    }
    await using kv = await RedisKvAdapter.openFixedWindow({
      url,
      namespace,
      options: {
        lazyConnect: true,
        commandTimeout: undefined,
        autoResendUnfulfilledCommands: true as never,
        reconnectOnError: () => 2,
      },
    });
    const original = Redis.prototype.eval;
    {
      using lost = stub(Redis.prototype, 'eval', async function (...args) {
        assertEquals(this.options.autoResendUnfulfilledCommands, false);
        assertEquals(this.options.lazyConnect, false);
        assertEquals(this.options.commandTimeout, 1000);
        assertEquals(this.options.maxRetriesPerRequest, 0);
        assert(!this.options.reconnectOnError);
        await original.apply(this, args);
        throw new Error('lost reply');
      });
      await assertRejects(() => kv.reserveFixedWindow(key, 2, windowMs), Error, 'lost reply');
      assertEquals(lost.calls.length, 1);
    }
    assert((await kv.reserveFixedWindow(key, 2, windowMs)).allowed);
    assert(!(await kv.reserveFixedWindow(key, 2, windowMs)).allowed);
  },
});

Deno.test({
  name: 'Redis quota acquisition times out before dispatch and a late client cannot write',
  ignore: !url,
  async fn() {
    assert(url);
    await using kv = await RedisKvAdapter.openFixedWindow({
      url,
      namespace: crypto.randomUUID(),
      options: { commandTimeout: 250 },
    });
    const delayed = Promise.withResolvers<Redis>();
    {
      using acquire = stub(RedisConnectionManager.prototype, 'ensureClient', () => delayed.promise);
      using send = stub(
        Redis.prototype,
        'eval',
        () => Promise.reject(new Error('unexpected write')),
      );
      const failure = await assertRejects(
        () => kv.reserveFixedWindow(key, 1, windowMs),
        DOMException,
      );
      assertEquals(failure.name, 'TimeoutError');
      assertEquals(acquire.calls.length, 1);
      delayed.reject(new Error('late connection failure'));
      await Promise.resolve();
      assertEquals(send.calls.length, 0);
    }
    assert((await kv.reserveFixedWindow(key, 1, windowMs)).allowed);
  },
});

Deno.test({
  name:
    'Redis fixed windows roll over cleanly across consecutive 1 ms windows without spurious denials',
  ignore: !url,
  async fn() {
    assert(url);
    await using kv = await RedisKvAdapter.openFixedWindow({
      url,
      namespace: crypto.randomUUID(),
    });
    const rollKey = ['rollover', '1ms'];
    let lastResetAt = -1;
    let windowsSeen = 0;
    const deadline = Date.now() + 2_000;
    while (windowsSeen < 30 && Date.now() < deadline) {
      const decision = await kv.reserveFixedWindow(rollKey, 1, 1);
      if (decision.resetAt !== lastResetAt) {
        assertEquals(
          decision.allowed,
          true,
          `Expected first reservation in new 1ms window (resetAt=${decision.resetAt}) to be allowed`,
        );
        lastResetAt = decision.resetAt;
        windowsSeen += 1;
      }
    }
    assert(windowsSeen >= 30, `Expected at least 30 distinct 1ms windows, saw ${windowsSeen}`);
  },
});
