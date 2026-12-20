import { deepStrictEqual as same, ok, strictEqual as is } from 'node:assert/strict';
import {
  advance,
  type Live,
  play,
  RULES,
  send,
  start,
  wait,
} from '../client/drawings/stream.model.ts';

const act = (s: Live, k: string) => send(s, { k });
const after = (s: Live, ms: number) => advance(s, s.t + ms);
const shown = (s: Live) => s.log.filter((f) => f.k === 'shown').map((f) => f.pos);

Deno.test('a change is written to the stream first and then reaches the page', () => {
  let s = act(start(), 's0');
  is(s.stream.at(-1)!.v, 11);
  is(s.page.seen[0], 12, 'the page does not know yet');
  s = after(s, 5_000);
  same(s.page, { pos: 4, seen: [11, 8, 15] });
});

Deno.test('position and numbers move together', () => {
  let s = act(act(start(), 's0'), 's1');
  for (let i = 0; i < 400; i++) {
    s = after(s, 10);
    const want = [12, 8, 15];
    s.stream.slice(0, s.page.pos).forEach((c) => want[c.i] = c.v);
    same(s.page.seen, want);
  }
  is(s.page.pos, 5);
});

Deno.test('while the line is cut, the page and its position stand still and the stream grows', () => {
  let s = act(start(), 'line');
  for (const k of ['s0', 's1', 's0']) s = after(act(s, k), 300);
  same(s.page, { pos: 3, seen: [12, 8, 15] });
  is(s.stream.length, 6);
});

Deno.test('it tries again after 1, 2, 4, 8 and 16 seconds, and then every 30', () => {
  same([0, 1, 2, 3, 4, 5, 6].map(wait), [1e3, 2e3, 4e3, 8e3, 16e3, 30e3, 30e3]);
  const s = after(act(start(), 'line'), 100_000),
    t = s.log.filter((f) => f.k === 'try').map((f) => f.t);
  same(t, [1e3, 3e3, 7e3, 15e3, 31e3, 61e3, 91e3]);
  is(RULES.maxWaitMs, 30_000);
});

Deno.test('a page only finds out that the line is whole when it tries', () => {
  let s = act(after(act(start(), 'line'), 3_100), 'line');
  is(s.line, true);
  is(s.on, false);
  s = advance(s, 6_999);
  is(s.on, false);
  is(advance(s, 7_000).on, true);
});

Deno.test('after a reconnect the missed changes arrive once each, in order', () => {
  let s = act(start(), 'line');
  for (const k of ['s0', 's1', 's0', 's2']) s = after(act(s, k), 200);
  s = after(act(s, 'line'), 10_000);
  same(shown(s), [4, 5, 6, 7]);
  same(s.page.seen, s.shop);
  is(s.log.at(-1)!.k, 'level');
});

Deno.test('a change that was on its way when the line broke is sent again', () => {
  let s = after(act(start(), 's0'), 700);
  is(s.flights.length, 1);
  s = act(s, 'line');
  is(s.log.at(-1)!.lost, 1);
  is(s.page.pos, 3);
  s = after(act(s, 'line'), 5_000);
  same(shown(s), [4]);
  same(s.page.seen, s.shop);
});

Deno.test('a reload forgets the position, reads from the beginning and ends with the same numbers', () => {
  let s = start();
  for (const k of ['s0', 's1', 's0', 's2']) s = after(act(s, k), 2_000);
  const before = s.page;
  s = act(s, 'reload');
  same(s.page, { pos: 0, seen: [null, null, null] });
  s = after(s, 20_000);
  same(shown(s).slice(-7), [1, 2, 3, 4, 5, 6, 7]);
  same(s.page, before);
});

Deno.test('the first successful change resets the waiting time', () => {
  let s = after(act(start(), 'line'), 8_000);
  ok(s.tries > 1);
  s = after(act(act(s, 's0'), 'line'), 40_000);
  s = act(s, 'line');
  is(s.retryAt - s.t, 1_000);
});

Deno.test('the same actions give the same run', () => {
  const acts: [number, string][] = [[0, 's0'], [500, 'line'], [900, 's1'], [4_000, 'line'], [
    9_000,
    'reload',
  ]];
  same(play(acts, 30_000), play(acts, 30_000));
});

Deno.test('in 300 random runs the page always ends with the numbers of the shop', () => {
  for (let seed = 1; seed <= 300; seed++) {
    let s = start(), x = seed * 7919;
    const roll = (n: number) => (x = (x * 48271) % 2147483647) % n;
    for (let i = 0; i < 50; i++) {
      s = act(after(s, roll(900)), ['s0', 's1', 's2', 's0', 'line', 'reload'][roll(6)]);
      ok(s.page.pos <= s.stream.length);
      // Between two loads the position never goes back, and no change is shown twice.
      const last = s.log.findLastIndex((f) => f.k === 'reload'),
        seen = shown({ ...s, log: s.log.slice(last + 1) });
      same(seen, seen.map((_, j) => (last < 0 ? 4 : 1) + j));
    }
    if (!s.line) s = act(s, 'line');
    s = after(s, 60_000);
    same(s.page.seen, s.shop);
  }
});
