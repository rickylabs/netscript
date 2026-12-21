import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { createORPCErrorConstructorMap } from '@orpc/contract';
import { z } from 'zod';
import { ORPCError, os } from '@orpc/server';
import { type KvStore, MemoryKvAdapter } from '@netscript/kv';
import {
  createService,
  type Principal,
  type ServiceBuilder,
  type ServiceRouter,
} from '@netscript/service';
import {
  createKvRateLimitStore,
  type RateLimitStore,
  type Reservation,
  type VariableOptions,
  type VariableWindowStore,
  type WindowKv,
} from '@netscript/service/rate-limit';
import { prepareProcedureRateLimitStage } from '../src/rate-limit/middleware/procedure-rate-limit.ts';

// RFC 0023 consumer probes against published entrypoints.
function consumer(
  kv: WindowKv,
  unsupported: KvStore,
  legacy: RateLimitStore,
  builder: ServiceBuilder<ServiceRouter>,
) {
  const store = createKvRateLimitStore(kv, { prefix: ['q'], variable: true });
  builder.withProcedureRateLimit({
    store,
    windowMs: 60_000,
    anonymous: 'deny',
    limit: ({ principal }) => principal.subject === 'a' ? 20 : 100,
  }).withRPC();
  builder.withProcedureRateLimit({
    store: createKvRateLimitStore(kv, { prefix: ['q'], maxAttempts: 8, policy: { kind: 'gcra' } }),
    limit: 1,
    windowMs: 60_000,
    now: Date.now,
  });
  // @ts-expect-error No implicit anonymous quota.
  builder.withProcedureRateLimit({ store, limit: () => 1, windowMs: 60_000 });
  const options = { store, limit: () => 1, windowMs: 60_000, anonymous: 'deny' } as const;
  // @ts-expect-error A legacy store cannot distinguish contention from exhaustion.
  builder.withProcedureRateLimit({ ...options, store: legacy });
  // @ts-expect-error Only synchronous limits.
  builder.withProcedureRateLimit({ ...options, limit: () => Promise.resolve(1) });
  // @ts-expect-error Store owns the clock.
  builder.withProcedureRateLimit({ ...options, now: Date.now });
  // @ts-expect-error Variable GCRA is unsupported.
  createKvRateLimitStore(kv, { prefix: ['x'], variable: true, policy: { kind: 'gcra' } });
  // @ts-expect-error No store-clock capability.
  createKvRateLimitStore(unsupported, { prefix: ['x'], variable: true });
  // @ts-expect-error No caller-supplied window end.
  kv.reserveFixedWindow(['quota'], 100, 60_000, 120_000);
}
void consumer;

const principal: Principal = {
  subject: 'a',
  claims: {},
  scheme: 'bearer',
  roles: [],
  scopes: [],
};
const invocation = {
  principal,
  procedurePath: ['read'],
  errors: createORPCErrorConstructorMap({ SERVICE_UNAVAILABLE: {}, RATE_LIMITED: {} }),
};
const stamp = { observedAt: 58_999, resetAt: 60_000 };
function prepare(reserve: VariableWindowStore['reserve'], options: Partial<VariableOptions> = {}) {
  return prepareProcedureRateLimitStage({
    windowMs: 60_000,
    anonymous: 'deny',
    limit: () => 10,
    store: { supportsVariableFixedWindow: true, reserve },
    ...options,
  });
}
const allow = () => Promise.resolve({ ...stamp, allowed: true } as const);

Deno.test('variable options reject unsupported clocks, bounds, stores and policies at registration', async () => {
  await using kv = new MemoryKvAdapter();
  const opts = { variable: true, prefix: ['q'] } as const;
  // @ts-expect-error An ordinary KV adapter also fails closed at runtime.
  assertThrows(() => createKvRateLimitStore(kv, opts), TypeError);
  const capable = Object.assign(kv, { reserveFixedWindow: allow });
  for (const extra of [{ policy: { kind: 'gcra' } }, { maxAttempts: 2 }, { prefix: [''] }]) {
    assertThrows(() =>
      Reflect.apply(createKvRateLimitStore, null, [capable, { ...opts, ...extra }])
    );
  }
  const store = createKvRateLimitStore(capable, { ...opts, maxAttempts: undefined });
  prepareProcedureRateLimitStage({
    store,
    anonymous: 1,
    limit: () => 2,
    windowMs: 1,
    now: undefined,
  });
  for (
    const extra of [
      { limit: 10 },
      { anonymous: undefined },
      { anonymous: 0 },
      { anonymous: 1.5 },
      { now: Date.now },
      { windowMs: NaN },
      { windowMs: 0 },
      { windowMs: 2 ** 53 },
      { store: {} },
      { store: { supportsVariableFixedWindow: true } },
      { ipv6Prefix: 129 },
    ]
  ) {
    const builder = createService({}, { name: 'quota' });
    assertThrows(() =>
      Reflect.apply(builder.withProcedureRateLimit, builder, [
        { store, anonymous: 1, limit: () => 2, windowMs: 1, ...extra },
      ])
    );
  }
});

Deno.test('only confirmed quota exhaustion produces a retry, including fractional seconds', async () => {
  for (
    const decision of [
      null,
      undefined,
      {},
      { ...stamp, allowed: false },
      { ...stamp, allowed: 1 },
      { ...stamp, allowed: true, reason: 'quota' },
      { ...stamp, allowed: false, reason: 'other' },
      ...['capacity', 'contention'].map((reason) => ({ ...stamp, allowed: false, reason })),
      ...[
        { observedAt: -1 },
        { observedAt: NaN },
        { observedAt: 1.5 },
        { resetAt: 0 },
        { observedAt: 60_000 },
        { resetAt: 60_001 },
        { resetAt: 2 ** 53 },
      ].map((extra) => ({
        ...stamp,
        ...extra,
        allowed: false,
        reason: 'quota',
      })),
    ]
  ) {
    const resHeaders = new Headers();
    const stage = prepare(() => Promise.resolve(decision as Reservation));
    const error = await assertRejects(
      () => stage.enforce({ ...invocation, resHeaders }),
      ORPCError,
    );
    assertEquals(error.code, 'SERVICE_UNAVAILABLE');
    assertEquals(error.defined, true);
    assertEquals(error.message, 'Quota service unavailable');
    assertEquals(resHeaders.get('retry-after'), null);
  }
  for (const [observedAt, expected] of [[58_999, 2], [59_999, 1]]) {
    const resHeaders = new Headers();
    const stage = prepare(() =>
      Promise.resolve({ ...stamp, observedAt, allowed: false, reason: 'quota' })
    );
    const error = await assertRejects(
      () => stage.enforce({ ...invocation, resHeaders }),
      ORPCError,
    );
    assertEquals(error.code, 'RATE_LIMITED');
    assertEquals(error.data, { limit: 10, retryAfter: expected });
    assertEquals(resHeaders.get('retry-after'), String(expected));
  }
});

Deno.test('invalid limits and UTF-8 identities are redacted before store IO', async () => {
  let calls = 0;
  const reserve = () => {
    calls++;
    return allow();
  };
  for (
    const limit of [
      () => NaN,
      () => 0,
      () => -2,
      () => Infinity,
      () => 1.5,
      () => 2 ** 53,
      () => {
        throw new Error('secret');
      },
      () => Promise.reject(new Error('secret')),
    ]
  ) {
    const stage = prepare(reserve, { limit: limit as () => number });
    const error = await assertRejects(() => stage.enforce(invocation), ORPCError);
    assertEquals(error.code, 'INTERNAL_SERVER_ERROR');
    assert(!error.message.includes('secret'));
  }
  for (const bad of ['', '\ud800', 'é'.repeat(129), null, 42]) {
    for (const p of [{ ...principal, subject: bad }, { ...principal, claims: { tenantId: bad } }]) {
      const error = await assertRejects(
        () => prepare(reserve).enforce({ ...invocation, principal: p as Principal }),
        ORPCError,
      );
      assertEquals(error.code, 'INTERNAL_SERVER_ERROR');
    }
    const error = await assertRejects(
      () => prepare(reserve, { key: () => bad as string }).enforce(invocation),
      ORPCError,
    );
    assertEquals(error.code, 'INTERNAL_SERVER_ERROR');
  }
  assertEquals(calls, 0);
  await prepare(reserve, { key: () => 'é'.repeat(128) }).enforce(invocation);
  assertEquals(calls, 1);
});

Deno.test('tenant, subject and address boundaries survive custom partitions and delimiter collisions', async () => {
  const seen: string[] = [];
  const stage = prepare(({ key }) => {
    seen.push(key);
    return allow();
  }, {
    key: () => Promise.resolve('common:a|b'),
    anonymous: 1,
  });
  for (
    const [tenantId, subject] of [
      ['a', 'b:c'],
      ['a:b', 'c'],
      ['other', 'c'],
      ['a:b', 'x'],
      ['global', 'c'],
      [undefined, 'c'],
    ] as const
  ) {
    await stage.enforce({
      ...invocation,
      principal: { ...principal, claims: { tenantId }, subject },
    });
  }
  for (const clientAddress of ['unknown', undefined, '::ffff:192.0.2.1']) {
    await stage.enforce({ ...invocation, principal: undefined, clientAddress });
  }
  assertEquals(new Set(seen).size, 9);
  await stage.enforce({ ...invocation, principal: undefined, clientAddress: '192.0.2.1' });
  assertEquals(seen[8], seen[9]);
});

Deno.test('local variable quotas normalize blank and padded addresses before custom keys', async () => {
  const keys: string[] = [];
  const addresses: (string | undefined)[] = [];
  const stage = prepare(({ key }) => {
    keys.push(key);
    return allow();
  }, {
    anonymous: 1,
    key: ({ clientAddress }) => {
      addresses.push(clientAddress);
      return 'local';
    },
  });
  for (const clientAddress of [undefined, '', '  ', ' 192.0.2.1 ', '192.0.2.1']) {
    await stage.enforce({ ...invocation, principal: undefined, clientAddress });
  }
  assertEquals(addresses, [undefined, undefined, undefined, '192.0.2.1', '192.0.2.1']);
  assertEquals(new Set(keys).size, 2);
  assertEquals(keys[0], keys[2]);
  assertEquals(keys[3], keys[4]);
});

Deno.test('delayed reservations from skewed callers select the new store minute exactly once', async () => {
  const network = Promise.withResolvers<void>();
  let now = 59_999;
  let used = 0;
  const stage = prepare(async (request) => {
    assert(!('now' in request));
    await network.promise;
    const observedAt = now;
    const resetAt = observedAt - observedAt % request.windowMs + request.windowMs;
    return ++used === 1
      ? { observedAt, resetAt, allowed: true }
      : { observedAt, resetAt, allowed: false, reason: 'quota' };
  }, { limit: () => 1 });
  const calls = [59_999, 61_000].map((callerTime) =>
    stage.enforce({ ...invocation, principal: { ...principal, claims: { callerTime } } })
  );
  now = 60_000;
  network.resolve();
  const results = await Promise.allSettled(calls);
  assertEquals(used, 2);
  assertEquals(results[0].status, 'fulfilled');
  const second = results[1];
  assert(second.status === 'rejected' && second.reason instanceof ORPCError);
  assertEquals(second.reason.code, 'RATE_LIMITED');
  assertEquals(second.reason.data.retryAfter, 60);
});

Deno.test('cancellation survives a lost reply without a second reservation', async () => {
  const controller = new AbortController();
  const { signal } = controller;
  let attempts = 0;
  const stage = prepare((request) => {
    attempts++;
    assertEquals(request.signal, signal);
    controller.abort(new Error('caller cancelled'));
    return Promise.reject(new Error('lost reply'));
  });
  for (let i = 0; i < 2; i++) {
    const error = await assertRejects(() => stage.enforce({ ...invocation, signal }));
    assertEquals(error, signal.reason);
  }
  assertEquals(attempts, 1);
});

Deno.test('maximal UTF-8 tuple fields retain their boundaries through the KV adapter', async () => {
  const observed: Deno.KvKey[] = [];
  await using kv = Object.assign(new MemoryKvAdapter(), {
    reserveFixedWindow(key: Deno.KvKey) {
      observed.push(key);
      return allow();
    },
  });
  const store = createKvRateLimitStore(kv, { variable: true, prefix: ['x'] });
  const stage = prepare(allow, { store, key: () => 'é'.repeat(128) });
  for (const last of ['x', 'y']) {
    const subject = 'a'.repeat(255) + last;
    await stage.enforce({
      ...invocation,
      principal: {
        ...principal,
        subject,
        claims: { tenantId: '🍎'.repeat(64) },
      },
    });
  }
  for (const key of observed) {
    assertEquals(key[0], 'x');
    const chunks = key.slice(1, -1);
    assertEquals(key.at(-1), chunks.length);
    assert(chunks.every((part) => part instanceof Uint8Array && part.length <= 256));
  }
  assert(JSON.stringify(observed[0]) !== JSON.stringify(observed[1]));
});

Deno.test('production quotas preserve only declared outage messages through the HTTP codec', async () => {
  const previous = Deno.env.get('DENO_ENV');
  Deno.env.set('DENO_ENV', 'production');
  try {
    const router = {
      declared: os.errors({ SERVICE_UNAVAILABLE: { data: z.object({ reason: z.string() }) } })
        .handler(() => true),
      undeclared: os.handler(() => true),
    };
    const app = createService(router, { name: 'quota' }).withProcedureRateLimit({
      windowMs: 60_000,
      anonymous: 10,
      limit: () => 10,
      store: {
        supportsVariableFixedWindow: true,
        reserve: () => Promise.reject(new Error('private storage detail')),
      },
    }).withRPC().build();
    for (const path of ['declared', 'undeclared']) {
      const response = await app.request('/api/' + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      const body = await response.json();
      assertEquals(response.status, 503);
      assertEquals(
        body.message,
        path === 'declared' ? 'Quota service unavailable' : 'Internal server error',
      );
      assertEquals(JSON.stringify(body).includes('private storage detail'), false);
    }
  } finally {
    if (previous === undefined) Deno.env.delete('DENO_ENV');
    else Deno.env.set('DENO_ENV', previous);
  }
});
