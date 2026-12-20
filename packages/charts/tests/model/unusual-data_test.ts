import { assert, assertAlmostEquals, assertEquals, assertThrows } from '@std/assert';
import { findProblems, problemText } from '../../src/model/problems.ts';
import { columnsOf, linesOf, pointAt, stackSum } from '../../src/model/point.ts';
import { ENGLISH } from '../../src/domain/messages.ts';
import type { ModelMark } from '../../src/model/series.ts';
import { BAR, days, LINE, mark, model, rowsOf } from './fixtures.ts';

/** What a developer reads about the rows. */
const problemsOf = (
  rows: readonly object[],
  marks: readonly ModelMark[] = [LINE],
  scale?: 'log',
) => findProblems({ data: rowsOf(rows), x: 'day', scale }, marks, rows.length).map(problemText);

Deno.test('rows in another order are sorted, and the data of the app stays as it is', () => {
  const rows = days('2026-05-12', [1, 2, 3]).reverse();
  const before = [...rows];
  const chart = model(rows);
  assertEquals(chart.series[0].values, [1, 2, 3]);
  assertEquals(rows, before);
  assertEquals(problemsOf(rows), []);
});

Deno.test('of two rows with the same position, the later one applies with a warning', () => {
  const [first, second] = days('2026-05-12', [1, 2]);
  const rows = [first, second, { ...first, invitations: 9 }];
  const chart = model(rows);
  assertEquals(chart.series[0].values, [9, 2]);
  assertEquals(problemsOf(rows), [
    'Positions that repeat in "day": 1. Only the last row of each one shows. Add these rows up ' +
    'before you pass them.',
  ]);
});

Deno.test('names keep the order of the app', () => {
  const chart = model(['Bern', 'Basel', 'Aarau'].map((day, invitations) => ({ day, invitations })));
  assertEquals(chart.keys, ['Bern', 'Basel', 'Aarau']);
});

Deno.test('a row without a position is left out with a warning', () => {
  const rows = [
    ...days('2026-05-12', [1, 2]),
    { day: null, invitations: 3 },
    { day: new Date(NaN), invitations: 4 },
  ];
  const chart = model(rows);
  assertEquals(chart.series[0].values, [1, 2]);
  assertEquals(problemsOf(rows), [
    'Rows without a position in "day": 2. The chart leaves them out. Give each row a value in ' +
    'this column.',
  ]);
});

Deno.test('one row stands in the middle and has a label', async (t) => {
  for (const [name, marks] of [['line', [LINE]], ['bar', [BAR]]] as const) {
    await t.step(name, () => {
      const chart = model(days('2026-05-12', [5]), marks);
      const [from, to] = chart.x;
      assertAlmostEquals((chart.at[0] - from) / (to - from), 0.5);
      assertEquals(chart.xTicks.map(({ text }) => text), ['Tue, May 12']);
    });
  }
});

Deno.test('values that are all zero stand on an axis from 0 to 1', () => {
  const chart = model(days('2026-05-12', [0, 0, 0]));
  assertEquals(chart.empty, false);
  assertEquals([chart.yTicks.at(0)?.text, chart.yTicks.at(-1)?.text], ['0', '1']);
  assertEquals(chart.series[0].high, [0, 0, 0]);
});

Deno.test('a chart without a value or without a row is empty', () => {
  assert(model([]).empty);
  assert(model(days('2026-05-12', [null, undefined, null])).empty);
  assertEquals(model([]).shown, [0, -1]);
  assertEquals(problemsOf([]), []);
});

Deno.test('a value that is not a number is a gap with a warning', () => {
  const rows = days('2026-05-12', [1, NaN, Infinity, 'many', '', '4.50', null]);
  const chart = model(rows);
  assertEquals(chart.series[0].values, [1, null, null, null, null, 4.5, null]);
  assertEquals(chart.series[0].high.map((value) => value === null), [
    false,
    true,
    true,
    true,
    true,
    false,
    true,
  ]);
  assertEquals(problemsOf(rows), [
    'Values that are not numbers in "invitations": 4. They show as gaps. Use null for a missing ' +
    'value.',
  ]);
});

Deno.test('zero and negative values have no place on a logarithmic scale', () => {
  const rows = [1, 0, -5, 100];
  const chart = model(days('2026-05-12', rows), [LINE], { scale: 'log' });
  assertEquals(chart.series[0].high.map((value) => value === null), [false, true, true, false]);
  assertEquals(chart.series[0].values, rows);
  const without = model(days('2026-05-12', [1, 100]), [LINE], { scale: 'log' });
  assertEquals(chart.yTicks, without.yTicks);
  assertEquals(chart.yTicks.map(({ text }) => text), ['1', '10', '100']);
});

Deno.test('a chart without any value above zero is empty on a logarithmic scale', () => {
  const rows = days('2026-05-12', [0, -5]);
  assertEquals(model(rows, [LINE], { scale: 'log' }).empty, true);
  assertEquals(model(rows, [LINE]).empty, false);
});

Deno.test('a stack has a linear scale, with a warning', () => {
  const rows = days('2026-05-12', [100, 0]).map((row) => ({ ...row, members: 3 }));
  const stack = mark('stack', {}, [BAR, mark('bar', { y: 'members', label: 'Members' })]);
  const chart = model(rows, [stack], { scale: 'log' });
  assertEquals(chart.yTicks, model(rows, [stack]).yTicks);
  for (const { high } of chart.series) assert(high.every(Number.isFinite));
  assertEquals(problemsOf(rows, [stack], 'log'), [
    'A stack cannot have a logarithmic scale, because its parts add up. The chart uses a linear ' +
    "one. Leave out scale='log', or draw lines in place of the stack.",
  ]);
  assertEquals(problemsOf(rows, [stack]), []);
  assertEquals(problemsOf(rows.slice(0, 1), [LINE], 'log'), []);
});

Deno.test('a stack without any value at a row has no sum', () => {
  const rows = days('2026-05-12', [null, 2]).map((row, i) => ({ ...row, members: i || null }));
  const stack = mark('stack', {}, [BAR, mark('bar', { y: 'members', label: 'Members' })]);
  const { series } = model(rows, [stack]);
  assertEquals([0, 1].map((row) => stackSum(series, row)), [null, 3]);
});

Deno.test('a chart of dots with a value below zero has a warning that names its column', () => {
  const rows = days('2026-05-12', [3, -1, 'many', -2, null]);
  const dots = mark('bar', { ...BAR.props, units: 1 });
  const text = (count: number) =>
    `Values below zero in "invitations": ${count}. Dots only show amounts, so the chart draws bars. ` +
    'Leave out units for this series.';
  assertEquals(problemsOf(rows, [dots])[0], text(2));
  assertEquals(problemsOf(rows.slice(0, 1), [dots]), []);
  assertEquals(problemsOf(rows.slice(0, 2), [BAR]), []);
});

Deno.test('a narrow chart keeps a line for each value that does not fit beside another', () => {
  const lines = (values: readonly unknown[], label: string, more: readonly ModelMark[] = []) => {
    const chart = model(days('2026-05-12', values), [
      mark('line', { ...LINE.props, label }),
      ...more,
    ]);
    return linesOf(chart, columnsOf(chart, chart.series, ENGLISH), ENGLISH);
  };
  const guests = mark('line', { y: 'guests', label: 'Guests' });
  // The positions, and the value. Two short values share a line.
  assertEquals(lines([1, 2], 'Sent'), 2);
  assertEquals(lines([1, 2], 'Sent', [guests]), 2);
  assertEquals(lines([1, 2], 'Sent by the members of Acme', [guests]), 3);
  // The change of a long number goes below it.
  assertEquals(lines([1, 1e15], 'Sent'), 3);
  assertEquals(lines([], 'Sent'), 2);
});

Deno.test('the warning names the columns under the axis and of the totals too', () => {
  const rows = days('2026-05-12', [1, 2]).map((row) => ({ ...row, declined: 'many', sent: 'few' }));
  const marks = [
    BAR,
    mark('strip', { y: 'declined', label: 'Declined' }),
    mark('groups', { by: () => 'May', total: 'sent' }),
  ];
  const text = (column: string) =>
    `Values that are not numbers in "${column}": 2. They show as gaps. Use null for a missing value.`;
  assertEquals(problemsOf(rows, marks), [text('declined'), text('sent')]);
});

Deno.test('many bars have a warning that names their number and a better form', () => {
  const rows = days('2026-05-12', Array.from({ length: 400 }, (_, i) => i));
  const text = (count: number) =>
    `The chart shows ${count} rows as bars. From 150 rows on, a line is easier to read. Draw a ` +
    'line or an area, add the rows up to weeks or months, or show fewer rows with view.';
  assertEquals(problemsOf(rows, [BAR]), [text(400)]);
  assertEquals(problemsOf(rows.slice(0, 150), [BAR]), [text(150)]);
  assertEquals(problemsOf(rows.slice(0, 149), [BAR]), []);
  assertEquals(problemsOf(rows, [LINE]), []);
});

Deno.test('both hours that a clock change repeats have their own place and name', () => {
  // In Zurich, the hour from two to three comes twice on this day.
  const rows = ['00:00', '01:00', '02:00'].map((time, i) => ({
    day: new Date(`2026-10-25T${time}:00Z`),
    invitations: i,
  }));
  const chart = model(rows, [BAR], { timeZone: 'Europe/Zurich' });
  assertEquals(chart.keys.length, 3);
  assertAlmostEquals(chart.at[1] - chart.at[0], chart.at[2] - chart.at[1]);
  assertEquals(rows.map((_, i) => chart.label(i)), [
    'Sun, Oct 25, 02:00',
    'Sun, Oct 25, 02:00',
    'Sun, Oct 25, 03:00',
  ]);
});

Deno.test('an unknown time zone is an error of Intl', () => {
  assertThrows(
    () => model(days('2026-05-12', [1, 2]), [LINE], { timeZone: 'Europe/Atlantis' }),
    RangeError,
    'Europe/Atlantis',
  );
});

Deno.test('text with digits keeps all of them', () => {
  const rows = days('2026-05-12', ['12.345678901234567891', '7.10']);
  const chart = model(rows);
  const point = pointAt(chart, ENGLISH, 'en', 0, -1);
  assertEquals(point.rows[0].text, '12.345678901234567891');
  assertEquals(pointAt(chart, ENGLISH, 'en', 1, -1).rows[0].text, '7.10');
});

Deno.test('steps of different width stand where they start and end', () => {
  const rows = [[0, 4], [4, 24], [24, 25]].map(([day, end]) => ({ day, end, invitations: 1 }));
  const chart = model(rows, [BAR], { xTo: 'end' });
  const widths = rows.map((_, i) => (chart.to[i] - chart.from[i]) * chart.units.width);
  widths.forEach((width, i) => assertAlmostEquals(width, [4, 20, 1][i]));
  assertAlmostEquals(chart.at[1] * chart.units.width, 14);
});

Deno.test('very large equal values still close their axis', () => {
  for (const values of [[1e17, 1e17], [1e17, 1e17 + 16], [-1e17, -1e17], [1e300, 1e300]]) {
    const chart = model(days('2026-05-12', values), [LINE], { zero: false });
    assert(chart.yTicks.length >= 2, String(values));
    const [low, high] = chart.y;
    for (const value of chart.series[0].high) assert(value! >= low && value! <= high);
  }
});

Deno.test('two layers of one column have keys that differ', () => {
  const chart = model(days('2026-05-12', [1, 2]), [mark('area', LINE.props), LINE]);
  assertEquals(chart.series.map(({ key }) => key), ['invitations', 'invitations 2']);
});
