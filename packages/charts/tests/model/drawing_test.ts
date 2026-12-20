import { assert, assertAlmostEquals, assertEquals, assertThrows } from '@std/assert';
import type { GroupsProps } from '../../src/domain/marks.ts';
import type { LooseRow } from '../../src/domain/rows.ts';
import { bin, quantile } from '../../src/model/bins.ts';
import { readGroups } from '../../src/model/groups.ts';
import type { ModelOptions } from '../../src/model/chart-model.ts';
import { linePath, LONG_SERIES, reduceSeries } from '../../src/model/path.ts';
import { endsStack } from '../../src/model/reading.ts';
import { curvesAt, placeOf, redirect, REST, SETTLED, still } from '../../src/model/spring.ts';
import { points } from '../../src/axis/marks/shape.tsx';
import { BAR, days, mark, model } from './fixtures.ts';

const count = (text: string, part: string) => text.split(part).length - 1;

Deno.test('a line breaks at a gap, and a value between two gaps stays visible', () => {
  const path = linePath([0, 1, 2, 3, 4], [1, 2, null, 3, null], { curve: 'straight' });
  assertEquals(count(path, 'M'), 2);
  assert(path.endsWith('h.01'));
});

Deno.test('the values without a neighbour are found in a line of any form', () => {
  const values = [1, null, 2, 3, null, 4, null];
  for (const curve of ['smooth', 'straight', 'step'] as const) {
    const path = linePath([0, 1, 2, 3, 4, 5, 6], values, { curve });
    assertEquals(points(path), 'M0 -1000h.01M5000 -4000h.01', curve);
  }
  assertEquals(points(linePath([0, 1], [1, 2], { curve: 'smooth' })), '');
  assertEquals(points(linePath([0, 1], [null, null], { curve: 'smooth' })), '');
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

Deno.test('a long series keeps every gap that separates two values', () => {
  const values = Array.from({ length: 6000 }, (): number | null => 10);
  // Four gaps in one section, around its lowest and its highest value.
  for (const gap of [1, 4, 5, 8]) values[gap] = null;
  [values[2], values[3]] = [5, 100];
  const kept = reduceSeries(values);
  const before = new Set(kept);
  kept.forEach((index, i) => {
    const previous = kept[i - 1];
    if (!i || values[index] === null || values[previous] === null) return;
    assertEquals(values.slice(previous, index).includes(null), false, `${previous} to ${index}`);
  });
  assert([2, 3].every((index) => before.has(index)));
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
  // A limit that an app could not compute is no limit.
  assertEquals(bin([1, 2], 1, NaN), bin([1, 2], 1));
});

Deno.test('a value at the edge of a step belongs to the step that starts there', () => {
  assertEquals(bin([0, 0.3], 0.1, 0.3), [
    { from: 0, to: 0.1, count: 1 },
    { from: 0.1, to: 0.2, count: 0 },
    { from: 0.2, to: 0.3, count: 0 },
    { from: 0.3, to: Infinity, count: 1 },
  ]);
  assertEquals(bin([0.3], 0.1).at(-1), { from: 0.3, to: 0.4, count: 1 });
  assertEquals(bin([1, 2, 3], 1, 0), [{ from: 0, to: Infinity, count: 3 }]);
  assertEquals(bin([1, 5, 6], 4, 6), [
    { from: 0, to: 4, count: 1 },
    { from: 4, to: 6, count: 1 },
    { from: 6, to: Infinity, count: 1 },
  ]);
});

Deno.test('one very large value does not make more than 1,000 steps', () => {
  const steps = bin([1, 2, 1e12], 1);
  assertEquals(steps.length, 1001);
  assertEquals(steps.at(-1), { from: 1000, to: Infinity, count: 1 });
});

Deno.test('a step without a width is an error that names it', () => {
  for (const step of [0, -2, NaN, Infinity]) {
    assertThrows(
      () => bin([1], step),
      RangeError,
      `A step of bin() cannot be ${step} wide. Pass a finite number greater than 0.`,
    );
  }
});

Deno.test('the middle of the values is read inside its step', () => {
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

Deno.test('only the outer end of each stack is round, above and below zero', () => {
  const rows = [{ day: 'Mon', a: 10, b: 20, c: 5 }, { day: 'Tue', a: -10, b: -30, c: -5 }];
  const bar = (y: string) => mark('bar', { y, label: y });
  const chart = model(rows, [mark('stack', {}, [bar('a'), bar('b')]), bar('c')]);
  const ends = [0, 1].map((row) =>
    chart.series.filter((series) => endsStack(chart, series, row)).map(({ key }) => key)
  );
  assertEquals(ends, [['b', 'c'], ['b', 'c']]);
});

Deno.test('groups have a gap between them and the sum of their rows', () => {
  const rows = days('2026-05-12', [1, 2, 3, 4]).map((row, i) => ({ ...row, week: i < 2 ? 1 : 2 }));
  const groups = {
    by: (row: LooseRow) => `Week ${row.week}`,
    total: 'invitations',
  } satisfies GroupsProps<LooseRow>;
  const chart = model(rows, [BAR, mark('groups', groups)]);
  assertEquals(
    readGroups(chart, groups).map(({ label, total, rows }) => [label, total, rows]),
    [
      ['Week 1', 3, [0, 1]],
      ['Week 2', 7, [2, 3]],
    ],
  );
  assert(chart.from[2] - chart.to[1] > 0);
  assertEquals(chart.xTicks, []);
});

Deno.test('a group has the name, the place and the sum of its rows in view', () => {
  const rows = days('2026-05-12', [1, null, 3, null, 5]).map((row, i) => ({
    ...row,
    week: i >> 1,
  }));
  const groups = {
    by: (row: LooseRow) => `Week ${row.week}`,
    label: (part: readonly LooseRow[]) => `${part.length} days`,
    total: 'invitations',
  } satisfies GroupsProps<LooseRow>;
  const read = (view?: ModelOptions['view']) =>
    readGroups(model(rows, [BAR, mark('groups', groups)], { view }), groups)
      .map(({ label, total, rows }) => [label, total, rows]);
  assertEquals(read(), [['2 days', 1, [0, 1]], ['2 days', 3, [2, 3]], ['1 days', 5, [4]]]);
  // The row with the value of the first week is out of view, so nothing is left to add up.
  assertEquals(read([rows[1].day, rows[2].day]), [['1 days', null, [1]], ['1 days', 3, [2]]]);
  assertEquals(read([rows[3].day, rows[3].day]), [['1 days', null, [3]]]);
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
