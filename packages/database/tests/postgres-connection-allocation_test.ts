import { assert, assertEquals, assertThrows } from '@std/assert';
import {
  allocateConnections,
  type Allocation,
  type ConnectionPlan,
} from '@netscript/database/adapters/postgres';
import { buildPostgresPoolConfig } from '../src/adapters/postgres-driver-factory.ts';

Deno.test('listener and relay slots come out of one shared budget before splitting web pools', () => {
  const plan = { total: 32, web: 4, relays: 1, relayTotal: 2, reserve: 1 };
  const limits: Allocation = allocateConnections(plan);
  plan.total = 100;
  assertEquals(limits.web, [8, 7, 7, 7]);
  assertEquals(limits.relays, [2]);
  assert(Object.isFrozen(limits) && Object.isFrozen(limits.web) && Object.isFrozen(limits.relays));
  assertThrows(() => {
    // @ts-expect-error The checked lookup is immutable to typed and untyped callers.
    limits.limitFor = () => 100;
  }, TypeError);
  const { limitFor } = limits;
  assertThrows(() => {
    // @ts-expect-error A consumer cannot overwrite a frozen web limit.
    limits.web[0] = 99;
  }, TypeError);
  assertEquals(limitFor.call({ web: [99] }, 'web', 0), 8);
  for (const [role, slots] of [['web', limits.web], ['relay', limits.relays]] as const) {
    slots.forEach((expected, index) => {
      const config = buildPostgresPoolConfig('postgresql://localhost/app', {
        poolSize: limitFor(role, index),
      });
      assertEquals(config.max, expected);
    });
  }
});

Deno.test('single-owner, relay-only and mixed plans use deterministic role defaults', () => {
  assertEquals(allocateConnections({ total: 1, web: 1, relays: 0, relayTotal: 0 }).web, [1]);
  assertEquals(
    allocateConnections({ total: 3, reserve: 1, web: 0, relays: 1, relayTotal: 2 }).relays,
    [2],
  );
  const single = allocateConnections({ total: 12, web: 1, relays: 0 });
  assertEquals(single.web, [12]);
  assertEquals(single.relays, []);
  assertThrows(() => single.limitFor('relay', 0), RangeError);
  const standalone = allocateConnections({ total: 10, web: 0, relays: 3, reserve: 2 });
  assertEquals(standalone.web, []);
  assertEquals(standalone.relays, [3, 3, 2]);
  const mixed = allocateConnections({ total: 9, web: 2, relays: 2 });
  assertEquals(mixed.web, [4, 3]);
  assertEquals(mixed.relays, [1, 1]);
});

Deno.test('every feasible two-role split preserves the total and favors lower indices', () => {
  for (let web = 1; web <= 5; web++) {
    for (let relays = 1; relays <= 5; relays++) {
      for (let relayTotal = relays; relayTotal <= 31 - web; relayTotal++) {
        const limits = allocateConnections({ total: 32, reserve: 1, web, relays, relayTotal });
        for (
          const [slots, count, budget] of [
            [limits.web, web, 31 - relayTotal],
            [limits.relays, relays, relayTotal],
          ] as const
        ) {
          assertEquals(slots.length, count);
          assertEquals(slots.reduce((a, b) => a + b, 0), budget);
          assert(slots.every((n, i) => n > 0 && (i === 0 || slots[i - 1] >= n)));
          assert(slots[0] - slots[count - 1] <= 1);
        }
      }
    }
  }
});

Deno.test('bounds are checked before allocating arrays or falling through to driver defaults', () => {
  // @ts-expect-error A malformed plan can reach the public API from JavaScript.
  assertThrows(() => allocateConnections(null), RangeError);
  assertThrows(
    () => allocateConnections({ total: 10, web: 2, relays: 0, relayTotal: 9 }),
    RangeError,
    'absent role',
  );
  const max = Number.MAX_SAFE_INTEGER;
  const plan = { total: 32, web: 4, relays: 2, relayTotal: 4, reserve: 1 };
  for (const field of Object.keys(plan)) {
    for (const bad of [-1, 1.5, NaN, Infinity, max + 1, null, '2']) {
      assertThrows(() => allocateConnections({ ...plan, [field]: bad }), RangeError);
    }
  }
  const invalid: ConnectionPlan[] = [
    { total: 1, web: 0, relays: 0 },
    { total: 0, web: 1, relays: 0 },
    { total: 4, web: 1, relays: 3, reserve: 1 },
    { total: 32, web: 1, relays: 0, relayTotal: 1 },
    { total: 32, web: 0, relays: 2, relayTotal: 3 },
    { ...plan, reserve: 33 },
    { ...plan, relayTotal: 1 },
    { ...plan, relayTotal: 28 },
    { ...plan, reserve: max, relayTotal: max },
    { total: max, web: max, relays: 1 },
    { total: 2048, web: 1024, relays: 1 },
    { total: 2048, web: 0, relays: 1025 },
  ];
  for (const request of invalid) assertThrows(() => allocateConnections(request), RangeError);
  const limits = allocateConnections({ total: max, web: 1023, relays: 1 });
  assertEquals(limits.web.reduce((a, b) => a + b, 0), max - 1);
  for (const index of [-1, 0.5, NaN, Infinity, 1023, max]) {
    assertThrows(() => limits.limitFor('web', index), RangeError);
  }
  // @ts-expect-error JavaScript callers can supply an unknown role.
  assertThrows(() => limits.limitFor('worker', 0), RangeError);
});
