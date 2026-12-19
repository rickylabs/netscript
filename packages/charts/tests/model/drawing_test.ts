import { assert, assertAlmostEquals, assertEquals, assertThrows } from '@std/assert';
import { bin, quantile } from '../../src/model/bins.ts';
import { linePath, LONG_SERIES, reduceSeries } from '../../src/model/path.ts';
import { closestRow, rowOf } from '../../src/model/reading.ts';
import { curvesAt, placeOf, redirect, REST, SETTLED, still } from '../../src/model/spring.ts';
import { BAR, days, LINE, mark, model } from './fixtures.ts';

const count = (text: string, part: string) => text.split(part).length - 1;

Deno.test('a line breaks at a gap, and a value between two gaps stays visible', () => {
  const path = linePath([0, 1, 2, 3, 4], [1, 2, null, 3, null], { curve: 'straight' });
  assertEquals(count(path, 'M'), 2);
  assert(path.endsWith('h.01'));
});

Deno.test('an area closes every part at its base', () => {
  const path = linePath([0, 1, 2, 3], [1, null, 3, 4], { curve: 'straight', base: 0 });
  assertEquals(count(path, 'Z'), 2);
});

Deno.test('a smooth line never leaves the range of its points', () => {
  const v = [0, 10, 10, 2, 9];
  const path = linePath([0, 1, 2, 3, 4], v, { curve: 'smooth' });
  const numbers = path.match(/-?[\d.]+ -?[\d.]+/g)!.map((pair) => Number(pair.split(' ')[1]));
  for (const y of numbers) assert(y <= 0 && y >= -10_000, String(y));
});

Deno.test('a step changes halfway between two points', () => {
  assertEquals(linePath([0, 1], [1, 2], { curve: 'step' }), 'M0 -1000H500V-2000H1000');
});

Deno.test('a long series keeps its ends, its gaps and its highest and lowest value', () => {
  const values = Array.from({ length: 50_000 }, (_, i): number | null => Math.sin(i / 300));
  values[31_234] = 99;
  values[40_000] = -99;
  values[12_345] = null;
  const kept = reduceSeries(values);
  assert(kept.length <= LONG_SERIES + 600 && kept.length > 600);
  for (const index of [0, 12_345, 31_234, 40_000, 49_999]) assert(kept.includes(index));
  kept.forEach((index, i) => assert(!i || index > kept[i - 1]));
});

Deno.test('a series of 1,200 rows is drawn from all of them', () => {
  assertEquals(reduceSeries(Array.from({ length: LONG_SERIES }, () => 1)).length, LONG_SERIES);
});

Deno.test('steps count every value once', () => {
  assertEquals(bin([1, 2, 2, 3, 12, 40], 5, 20), [
    { from: 0, to: 5, count: 4 },
    { from: 5, to: 10, count: 0 },
    { from: 10, to: 15, count: 1 },
    { from: 15, to: 20, count: 0 },
    { from: 20, to: Infinity, count: 1 },
  ]);
  assertEquals(bin([5], 5).map(({ count }) => count), [0, 1]);
  assertEquals(bin([NaN, -1, Infinity], 5), [{ from: 0, to: 5, count: 0 }]);
  assertEquals(bin([], 5), [{ from: 0, to: 5, count: 0 }]);
});

Deno.test('one very large value does not make more than 1,000 steps', () => {
  const steps = bin([1, 2, 1e12], 1);
  assertEquals(steps.length, 1001);
  assertEquals(steps.at(-1), { from: 1000, to: Infinity, count: 1 });
});

Deno.test('a step without a width is an error that names it', () => {
  for (const step of [0, -2, NaN]) {
    assertThrows(
      () => bin([1], step),
      RangeError,
      `A step of bin() cannot be ${step} wide. Pass a number greater than 0.`,
    );
  }
});

Deno.test('the middle of the values is read inside of its step', () => {
  const steps = bin([1, 2, 3, 4], 2);
  assertAlmostEquals(quantile(steps, 0.5), 3, 1);
  assertEquals(quantile([], 0.5), 0);
  assertEquals(quantile(bin([50, 60], 5, 10), 0.5), 10);
});

Deno.test('stacked bars stand on each other, and negative ones hang below zero', () => {
  const rows = days('2026-05-12', [2, -1]).map((row) => ({ ...row, members: 3 }));
  const stack = mark('stack', {}, [BAR, mark('bar', { y: 'members', label: 'Members' })]);
  const [first, second] = model(rows, [stack]).series;
  const height = model(rows, [stack]).units.height;
  assertEquals([first.low[0], second.low[0]], [0, first.high[0] ?? 0]);
  assertAlmostEquals((second.high[0] ?? 0) * height, 5);
  assertAlmostEquals((first.high[1] ?? 0) * height, -1);
  assertEquals(second.low[1], 0);
});

Deno.test('groups have a gap between them and the sum of their rows', () => {
  const rows = days('2026-05-12', [1, 2, 3, 4]).map((row, i) => ({ ...row, week: i < 2 ? 1 : 2 }));
  const groups = mark('groups', {
    by: (row: { week: number }) => `Week ${row.week}`,
    total: 'invitations',
  });
  const chart = model(rows, [BAR, groups]);
  assertEquals(chart.groups.map(({ label, total }) => [label, total]), [['Week 1', 3], [
    'Week 2',
    7,
  ]]);
  assert(chart.from[2] - chart.to[1] > 0);
  assertEquals(chart.xTicks, []);
});

Deno.test('a place on the axis finds its row, and a linked chart the nearest moment', () => {
  const rows = days('2026-05-12', [1, 2, 3]);
  const chart = model(rows);
  assertEquals(closestRow(chart, chart.at[1] + 0.1), 1);
  assertEquals(rowOf(chart, String(rows[1].day.getTime() + 3_600_000)), 1);
  assertEquals(rowOf(chart, 'Basel'), -1);
  assertEquals(rowOf(chart, undefined), -1);
  const names = model([{ day: 'Bern', invitations: 1 }], [LINE]);
  assertEquals(rowOf(names, '1778544000000'), -1);
  assertEquals(closestRow(model([]), 0), -1);
});

Deno.test('a movement arrives, and a new goal keeps the place and the speed', () => {
  const track = still(0);
  redirect(track, 100, REST);
  assertEquals(placeOf(track, curvesAt(0)), 0);
  assertAlmostEquals(placeOf(track, curvesAt(SETTLED)), 100, 0.1);
  const at = curvesAt(0.1);
  const before = placeOf(track, at);
  redirect(track, 20, at);
  assertAlmostEquals(placeOf(track, curvesAt(0)), before, 1e-9);
  // The mark still moves up for a moment before it turns.
  assert(placeOf(track, curvesAt(0.005)) > before);
});
