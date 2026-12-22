import { assert, assertEquals, assertRejects } from '@std/assert';
import type { RedisConnectionManager } from '../adapters/redis/connection.ts';
import { RedisFills } from '../adapters/redis/fill.ts';
import { openReservation } from '../adapters/redis/fixed-window.ts';

Deno.test('RedisFills uses EVALSHA first, falls back to EVAL only on NOSCRIPT, and never replays transport errors', async () => {
  const seen: string[] = [];
  const loaded = new Set<string>();
  let failNextWithTransportError = false;

  const fakeClient = {
    status: 'ready',
    stream: { destroy: () => {} },
    evalsha(sha: string, _numkeys: number, _id: unknown, token: string): Promise<unknown> {
      seen.push('evalsha');
      if (failNextWithTransportError) {
        failNextWithTransportError = false;
        return Promise.reject(new Error('Connection is closed.'));
      }
      if (!loaded.has(sha)) {
        return Promise.reject(new Error('NOSCRIPT No matching script. Please use EVAL.'));
      }
      return Promise.resolve(`m${token}:1000:2000`);
    },
    async eval(script: string, _numkeys: number, _id: unknown, token: string): Promise<unknown> {
      seen.push('eval');
      const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(script));
      loaded.add(new Uint8Array(digest).toHex());
      return `m${token}:1000:2000`;
    },
    del(): Promise<number> {
      seen.push('del');
      return Promise.resolve(1);
    },
  };

  const connection = {
    ensureClient: () => Promise.resolve(fakeClient),
  } as never as RedisConnectionManager;

  const fills = new RedisFills(connection, 'evalsha-test');
  const signal = new AbortController().signal;

  // First call misses script cache -> EVALSHA -> NOSCRIPT -> EVAL.
  const first = await fills.openFill(['k1'], { loadMs: 1000, ttlMs: 5000 }, signal);
  assert(!first.hit);
  assertEquals(seen, ['evalsha', 'eval']);

  // Second call hits cached script via EVALSHA only (no script body sent).
  const second = await fills.openFill(['k2'], { loadMs: 1000, ttlMs: 5000 }, signal);
  assert(!second.hit);
  assertEquals(seen, ['evalsha', 'eval', 'evalsha']);

  // Transport errors must NOT fall back to EVAL.
  failNextWithTransportError = true;
  await assertRejects(
    () => fills.openFill(['k3'], { loadMs: 1000, ttlMs: 5000 }, signal),
    Error,
    'Connection is closed.',
  );
  assertEquals(seen, ['evalsha', 'eval', 'evalsha', 'evalsha']);
});

Deno.test('openReservation probes Lua+expiry once, selects PEXPIRETIME vs PTTL, and rejects disabled Lua', async () => {
  for (const [probeReply, expectedCommand] of [[1, 'PEXPIRETIME'], [0, 'PTTL']] as const) {
    let probeCalls = 0;
    let selectedScript = '';
    const fakeClient = {
      call(command: string): Promise<unknown> {
        assertEquals(command, 'EVAL');
        probeCalls += 1;
        return Promise.resolve(probeReply);
      },
      eval(script: string, _numkeys: number, _key: string, _limit: number, windowMs: number) {
        selectedScript = script;
        const now = 1_700_000_000_000;
        const reset = (Math.floor(now / windowMs) + 1) * windowMs;
        return Promise.resolve([1, now, reset]);
      },
    };
    const connection = {
      ensureClient: () => Promise.resolve(fakeClient),
    } as never as RedisConnectionManager;

    const reserve = await openReservation(connection, 'quota-mode', 1000);
    assertEquals(probeCalls, 1);
    const decision = await reserve(['tenant', 'a'], 5, 60_000);
    assertEquals(decision.allowed, true);
    assertEquals(selectedScript.includes(expectedCommand), true);
  }

  // Stores with Lua disabled (e.g. Garnet without --lua) must fail honestly at open time.
  const disabledLuaClient = {
    call(): Promise<unknown> {
      return Promise.reject(new Error('ERR This instance has Lua scripting support disabled'));
    },
  };
  await assertRejects(
    () =>
      openReservation(
        {
          ensureClient: () => Promise.resolve(disabledLuaClient),
        } as never as RedisConnectionManager,
        'quota-nolua',
        1000,
      ),
    Error,
    'Lua scripting support disabled',
  );
});
