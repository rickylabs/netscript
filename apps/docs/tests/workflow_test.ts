import { deepStrictEqual as same, ok, strictEqual as is } from 'node:assert/strict';
import {
  advance,
  DAY,
  type Flow,
  free,
  LIMIT,
  owes,
  play,
  send,
  start,
  STOCK,
} from '../client/drawings/workflow.model.ts';

const act = (s: Flow, k: string, v?: number) => send(s, { k, v });
/** Give the process time to handle everything that is stored. */
const settle = (s: Flow) => advance(s, s.t + 60_000);
const order = (s: Flow, n: number) => s.orders.find((o) => o.n === n)!;
const kinds = (s: Flow) => s.log.map((f) => f.k);

Deno.test('an order reserves one box and saves a deadline 15 minutes away', () => {
  const s = settle(act(act(start(), 'clock', 3), 'order'));
  same(order(s, 42), { n: 42, status: 'waiting', due: 3 + LIMIT, money: '' });
  is(s.stock, STOCK - 1);
  same(s.timers, [{ n: 42, due: 18 }]);
});

Deno.test('waiting costs nothing: nothing happens until a message arrives', () => {
  const s = settle(act(start(), 'order'));
  is(advance(s, s.t + 1e9).log.length, s.log.length);
});

Deno.test('a payment in time ships the box, and the deadline still fires and does nothing', () => {
  let s = settle(act(settle(act(start(), 'order')), 'pay'));
  is(order(s, 42).status, 'shipped');
  same(s.timers.length, 1, 'the deadline is not removed');
  s = settle(act(s, 'clock', 20));
  same(kinds(s).slice(-2), ['fired', 'ignored']);
  is(order(s, 42).status, 'shipped');
  is(s.stock, STOCK - 1);
});

Deno.test('without a payment the deadline puts the box back, at the minute it was due', () => {
  const s = settle(act(settle(act(start(), 'order')), 'clock', 40));
  is(order(s, 42).status, 'cancelled');
  is(s.stock, STOCK);
  is(s.log.at(-1)!.k, 'released');
  is(s.log.at(-1)!.c, LIMIT);
});

Deno.test('a deadline never fires early', () => {
  const s = settle(act(settle(act(start(), 'order')), 'clock', LIMIT - 1));
  is(order(s, 42).status, 'waiting');
});

Deno.test('a crash forgets neither the order nor the deadline', () => {
  let s = act(settle(act(start(), 'order')), 'process');
  const saved = [s.orders, s.timers];
  s = settle(act(s, 'clock', 30));
  same(s.orders, saved[0]);
  is(order(s, 42).status, 'waiting', 'nobody is there to handle the deadline');
  is(s.log.at(-1)!.k, 'missed');
  s = settle(act(s, 'process'));
  is(order(s, 42).status, 'cancelled');
  is(s.log.at(-1)!.c, 30, 'it is handled late, when the process is back');
  is(s.log.at(-1)!.over, 15);
});

Deno.test('a payment that was stored while the process was down is handled before the deadline', () => {
  let s = act(settle(act(start(), 'order')), 'process');
  s = act(act(act(s, 'clock', 20), 'pay'), 'clock', 30);
  is(s.inbox.length, 1);
  s = settle(act(s, 'process'));
  is(order(s, 42).status, 'shipped');
  is(s.log.findLast((f) => f.k === 'shipped')!.after, true);
  is(s.log.at(-1)!.k, 'ignored');
});

Deno.test('a message that was interrupted is handled again, once', () => {
  let s = act(start(), 'order');
  s = advance(s, 700);
  ok(s.busy);
  s = act(s, 'process');
  is(s.orders.length, 0, 'half a message changes nothing');
  s = settle(act(s, 'process'));
  is(s.orders.length, 1);
  is(s.stock, STOCK - 1);
});

Deno.test('a late payment does not bring the order back, and without a refund the money stays', () => {
  let s = settle(act(settle(act(start(), 'order')), 'clock', 20));
  s = settle(act(s, 'pay'));
  same(order(s, 42), { n: 42, status: 'cancelled', due: 15, money: 'late' });
  is(s.stock, STOCK);
});

Deno.test('with a refund a late payment goes back', () => {
  let s = settle(act(settle(act(act(start(), 'refund'), 'order')), 'clock', 20));
  s = settle(act(s, 'pay'));
  is(order(s, 42).money, 'back');
  is(order(s, 42).status, 'cancelled');
});

Deno.test('time only goes forward, and the day ends', () => {
  let s = act(start(), 'clock', 30);
  s = act(s, 'clock', 10);
  is(s.clock, 30);
  for (let i = 0; i < 20; i++) s = act(s, 'later');
  is(s.clock, DAY);
});

Deno.test('a payment is for the oldest order that waits, then for the last cancelled one', () => {
  let s = settle(act(act(start(), 'order'), 'order'));
  is(owes(s)!.n, 42);
  s = act(s, 'pay');
  is(owes(s)!.n, 43);
  s = settle(act(settle(s), 'clock', 20));
  is(owes(s)!.n, 43);
  is(order(s, 43).status, 'cancelled');
  is(owes(act(s, 'pay')), undefined);
});

Deno.test('the same actions give the same run', () => {
  const acts: [number, { k: string; v?: number }][] = [
    [0, { k: 'order' }],
    [900, { k: 'order' }],
    [
      2_000,
      { k: 'pay' },
    ],
    [2_300, { k: 'process' }],
    [2_400, { k: 'clock', v: 33 }],
    [5_000, { k: 'process' }],
  ];
  same(play(acts, 60_000), play(acts, 60_000));
});

Deno.test('in 300 random runs every box and every payment is accounted for', () => {
  for (let seed = 1; seed <= 300; seed++) {
    let s = start(), x = seed * 7919;
    const roll = (n: number) => (x = (x * 48271) % 2147483647) % n;
    for (let i = 0; i < 60; i++) {
      const k = ['order', 'order', 'pay', 'pay', 'clock', 'process', 'refund'][roll(7)];
      s = act(advance(s, s.t + roll(1_500)), k, s.clock + roll(6));
      const count = (st: string) => s.orders.filter((o) => o.status === st).length;
      is(s.stock + count('waiting') + count('shipped'), STOCK);
      ok(s.stock >= 0 && free(s) >= 0);
      for (const o of s.orders) {
        if (o.status === 'shipped') is(o.money, 'kept');
        if (o.status === 'waiting') is(o.money, '');
        is(
          s.log.filter((f) => f.n === o.n && ['shipped', 'released'].includes(f.k)).length <= 1,
          true,
        );
      }
    }
    if (!s.up) s = act(s, 'process');
    s = settle(act(settle(s), 'clock', DAY));
    for (const o of s.orders) {
      if (o.due <= DAY) ok(o.status !== 'waiting', 'nothing waits for ever');
    }
  }
});
