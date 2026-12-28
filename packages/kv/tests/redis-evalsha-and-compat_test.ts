import { assert, assertEquals, assertRejects } from '@std/assert';
import { type RedisFillClient, RedisFills } from '../adapters/redis/fill.ts';
import { openReservation, type RedisQuotaClient } from '../adapters/redis/fixed-window.ts';

Deno.test('RedisFills uses EVALSHA first, falls back to EVAL only on NOSCRIPT, respects abort, and never replays transport errors', async () => {
  const seen: string[] = [];
  const loaded = new Set<string>();
  let failNextWithTransportError = false;
  let onEvalSha: (() => void) | undefined;

  const fakeClient: RedisFillClient = {
    status: 'ready',
    stream: { destroy: () => {} },
    evalsha(sha: string, _numkeys: number, ...args): Promise<unknown> {
      const token = String(args[1]);
      seen.push('evalsha');
      onEvalSha?.();
      if (failNextWithTransportError) {
        failNextWithTransportError = false;
        return Promise.reject(new Error('Connection is closed.'));
      }
      if (!loaded.has(sha)) {
        return Promise.reject(new Error('NOSCRIPT No matching script. Please use EVAL.'));
      }
      return Promise.resolve(`m${token}:1000:2000`);
    },
    async eval(script: string, _numkeys: number, ...args): Promise<unknown> {
      const token = String(args[1]);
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

  const fills = new RedisFills({ ensureClient: () => Promise.resolve(fakeClient) }, 'evalsha-test');
  const signal = new AbortController().signal;

  // Caller aborting while EVALSHA is in flight must not dispatch fallback EVAL on NOSCRIPT.
  const aborting = new AbortController();
  onEvalSha = () => aborting.abort(new DOMException('caller aborted', 'AbortError'));
  await assertRejects(
    () => fills.openFill(['k0'], { loadMs: 1000, ttlMs: 5000 }, aborting.signal),
    DOMException,
    'caller aborted',
  );
  onEvalSha = undefined;
  assertEquals(seen, ['evalsha']);

  // First un-aborted call misses script cache -> EVALSHA -> NOSCRIPT -> EVAL.
  const first = await fills.openFill(['k1'], { loadMs: 1000, ttlMs: 5000 }, signal);
  assert(!first.hit);
  assertEquals(seen, ['evalsha', 'evalsha', 'eval']);

  // Second call hits cached script via EVALSHA only (no script body sent).
  const second = await fills.openFill(['k2'], { loadMs: 1000, ttlMs: 5000 }, signal);
  assert(!second.hit);
  assertEquals(seen, ['evalsha', 'evalsha', 'eval', 'evalsha']);

  // Transport errors must NOT fall back to EVAL.
  failNextWithTransportError = true;
  await assertRejects(
    () => fills.openFill(['k3'], { loadMs: 1000, ttlMs: 5000 }, signal),
    Error,
    'Connection is closed.',
  );
  assertEquals(seen, ['evalsha', 'evalsha', 'eval', 'evalsha', 'evalsha']);
});

Deno.test('openReservation probes Lua+PXAT+expiry once, selects PEXPIRETIME vs bracketed PTTL, and rejects Redis 6.0 / ACL / disabled Lua', async () => {
  for (const [probeReply, expectedCommand] of [[1, 'PEXPIRETIME'], [0, 'PTTL']] as const) {
    let probeCalls = 0;
    let probeScript = '';
    let selectedScript = '';
    const fakeClient: RedisQuotaClient = {
      call(command: string, ...args): Promise<unknown> {
        assertEquals(command, 'EVAL');
        probeCalls += 1;
        probeScript = String(args[0]);
        return Promise.resolve(probeReply);
      },
      eval(script: string, _numkeys: number, ...args) {
        selectedScript = script;
        const windowMs = Number(args[2]);
        const now = 1_700_000_000_000;
        const reset = (Math.floor(now / windowMs) + 1) * windowMs;
        return Promise.resolve([1, now, reset]);
      },
    };

    const reserve = await openReservation(
      { ensureClient: () => Promise.resolve(fakeClient) },
      'quota-mode',
      1000,
    );
    assertEquals(probeCalls, 1);
    assertEquals(probeScript.includes("'XX', 'PXAT', 1"), true);
    assertEquals(probeScript.includes("'unknown'"), true);
    const decision = await reserve(['tenant', 'a'], 5, 60_000);
    assertEquals(decision.allowed, true);
    assertEquals(selectedScript.includes(expectedCommand), true);
  }

  // Disabled Lua (Garnet without --lua), Redis 6.0 (missing PXAT), and ACL-denied PEXPIRETIME fail at open.
  for (
    const message of [
      'ERR This instance has Lua scripting support disabled',
      'ERR syntax error',
      "NOPERM this user has no permissions to run the 'pexpiretime' command",
    ]
  ) {
    const failingClient: RedisQuotaClient = {
      call(): Promise<unknown> {
        return Promise.reject(new Error(message));
      },
      eval(): Promise<unknown> {
        return Promise.reject(new Error('unexpected eval'));
      },
    };
    await assertRejects(
      () =>
        openReservation({ ensureClient: () => Promise.resolve(failingClient) }, 'quota-fail', 1000),
      Error,
      message,
    );
  }
});
