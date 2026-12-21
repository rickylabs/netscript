import { deepStrictEqual as same, ok, strictEqual as is } from 'node:assert/strict';
import {
  advance,
  due,
  type Jobs,
  play,
  RULES,
  send,
  start,
  wait,
} from '../client/drawings/jobs.model.ts';

const kinds = (s: Jobs, n?: number) =>
  s.log.filter((f) => n === undefined || f.n === n).map((f) => f.k);
const sent = (s: Jobs, n: number) => s.mails.filter((m) => m.n === n && !m.same).length;
/** Let the clock run until `k` is the newest fact. */
function until(s: Jobs, k: string, from = s.log.length): Jobs {
  for (let i = 0; i < 400; i++) {
    const e = due(s);
    if (!e) break;
    s = advance(s, e[0]);
    if (s.log.slice(from).some((f) => f.k === k)) return s;
  }
  throw new Error('never happened: ' + k);
}
const act = (s: Jobs, k: string) => send(s, { k });

Deno.test('an order is stored before anything else happens to it', () => {
  const s = act(start(1), 'order');
  same(kinds(s), ['stored']);
  is(s.queue.length, 1);
  is(s.run, null);
});

Deno.test('one worker runs one order at a time, oldest first', () => {
  let s = act(act(act(start(1), 'order'), 'order'), 'order');
  s = until(s, 'run');
  is(s.run!.n, 42);
  same(s.queue.map((q) => [q.n, q.held]), [[42, true], [43, false], [44, false]]);
  s = advance(s, 60_000);
  same(s.done.map((d) => d.n), [42, 43, 44]);
  same(s.log.filter((f) => f.k === 'run').map((f) => f.n), [42, 43, 44]);
});

Deno.test('the stored copy stays until the job has finished', () => {
  let s = until(act(start(1), 'order'), 'mail');
  is(s.queue.length, 1);
  s = until(s, 'done');
  is(s.queue.length, 0);
});

Deno.test('a failed try is retried by the same worker after 1, 2 and 4 seconds', () => {
  let s = act(act(start(1), 'mail'), 'order');
  s = act(s, 'order');
  s = until(s, 'dead');
  same(s.log.filter((f) => f.k === 'fail').map((f) => f.ms), [1_000, 2_000, 4_000]);
  same([1, 2, 3].map(wait), [1_000, 2_000, 4_000]);
  is(s.log.filter((f) => f.k === 'run' && f.n === 42).length, RULES.maxRetries + 1);
  ok(!s.log.some((f) => f.k === 'run' && f.n === 43), 'the next order waits while 42 is retried');
  same(s.dead.map((d) => d.n), [42]);
  ok(!s.queue.some((q) => q.n === 42), 'it left the queue when it was kept as failed');
  is(until(s, 'run').run!.n, 43);
});

Deno.test('a crash before the email loses nothing and sends one email', () => {
  let s = until(act(start(1), 'order'), 'run');
  s = act(advance(s, s.t + 300), 'worker');
  is(s.run, null);
  is(s.queue.length, 1);
  s = until(act(s, 'worker'), 'done');
  is(sent(s, 42), 1);
});

Deno.test('a crash after the email runs the order twice and sends two', () => {
  let s = act(until(act(start(1), 'order'), 'mail'), 'worker');
  s = until(act(s, 'worker'), 'done');
  is(sent(s, 42), 2);
  is(s.log.filter((f) => f.k === 'run').length, 2);
  is(s.log.findLast((f) => f.k === 'run')!.try, 1, 'the job starts again from the beginning');
});

Deno.test('with a key the second run sends nothing', () => {
  let s = act(until(act(act(start(1), 'key'), 'order'), 'mail'), 'worker');
  s = until(act(s, 'worker'), 'done');
  is(sent(s, 42), 1);
  ok(kinds(s).includes('same'));
});

Deno.test('a key only helps if the first email had it too', () => {
  let s = act(until(act(start(1), 'order'), 'mail'), 'worker');
  s = until(act(act(s, 'key'), 'worker'), 'done');
  is(sent(s, 42), 2);
});

Deno.test('the hold has to run out before a lost order comes back, at the end of the line', () => {
  let s = until(act(start(1), 'order'), 'run');
  const taken = s.t;
  s = act(act(act(advance(s, s.t + 200), 'worker'), 'order'), 'order');
  is(due(s), null, 'nothing is taken back while no worker runs');
  s = until(act(s, 'worker'), 'back');
  is(s.t, taken + RULES.holdMs + RULES.graceMs);
  same(s.done.map((d) => d.n), [43, 44], 'the others went first');
  is(until(s, 'done').done.at(-1)!.n, 42);
});

Deno.test('after five deliveries the queue gives up on an order', () => {
  let s = act(start(1), 'order');
  for (let i = 0; i < RULES.maxDeliveries; i++) s = act(act(until(s, 'run'), 'worker'), 'worker');
  s = until(s, 'giveup');
  same(s.dead.map((d) => d.n), [42]);
  is(s.queue.length, 0);
  is(due(s), null);
});

Deno.test('a working worker renews its hold', () => {
  let s = act(act(start(1), 'mail'), 'order');
  s = until(s, 'run');
  const first = s.queue[0].until;
  s = { ...s, run: { ...s.run!, mailAt: 1e6, endAt: 2e6 } }; // a very long job
  s = advance(s, s.t + 150_000);
  ok(s.queue[0].until > first + 100_000);
  ok(!kinds(s).includes('back'));
});

Deno.test('a long job renews its lease every 20 seconds and finishes on its first attempt', () => {
  let s = act(act(start(1), 'long'), 'order');
  s = until(s, 'run');
  const from = s.t;
  s = until(s, 'done');
  same(
    s.log.filter((f) => f.k === 'renew').map((f) => Math.round((f.t - from) / 1000)),
    [20, 40, 60],
  );
  ok(s.t - from > 60_000, 'it runs longer than one lease');
  ok(!kinds(s).includes('back'));
  is(sent(s, 42), 1);
});

Deno.test('a message returns one second after its lease has run out, not before', () => {
  let s = until(act(start(1), 'order'), 'run');
  const { until: end } = s.queue[0];
  s = act(act(s, 'worker'), 'worker'); // it crashes and starts again
  s = advance(s, end + RULES.graceMs - 1);
  ok(!kinds(s).includes('back'));
  s = advance(s, end + RULES.graceMs);
  ok(kinds(s).includes('back'));
});

Deno.test('the same seed and the same actions give the same run', () => {
  const acts: [number, string][] = [
    [0, 'order'],
    [900, 'order'],
    [1_900, 'mail'],
    [4_000, 'mail'],
    [
      9_000,
      'worker',
    ],
    [9_500, 'worker'],
    [9_900, 'order'],
  ];
  same(play(7, acts, 90_000), play(7, acts, 90_000));
});

Deno.test('the size of the clock steps changes nothing', () => {
  const acts: [number, string][] = [[0, 'order'], [40, 'order'], [2_400, 'worker'], [
    2_600,
    'worker',
  ]];
  let a = start(3);
  for (const [t, k] of acts) {
    while (a.t + 7 < t) a = advance(a, a.t + 7);
    a = act(advance(a, t), k);
  }
  while (a.t + 7 < 80_000) a = advance(a, a.t + 7);
  same(advance(a, 80_000), play(3, acts, 80_000));
});

Deno.test('in 300 random runs no order is ever lost', () => {
  for (let seed = 1; seed <= 300; seed++) {
    let s = start(seed), x = seed * 7919;
    const roll = (n: number) => (x = (x * 48271) % 2147483647) % n;
    for (let i = 0; i < 40; i++) {
      s = act(advance(s, s.t + roll(2_500)), ['order', 'order', 'worker', 'mail', 'key'][roll(5)]);
      for (let n = 42; n < s.next; n++) {
        const places = [s.queue, s.done, s.dead].map((l) => l.filter((q) => q.n === n).length);
        is(places[0] + places[1] + places[2], 1, `order ${n} is in exactly one place`);
        if (s.run?.n === n) ok(s.queue.some((q) => q.n === n && q.held));
      }
    }
  }
});
