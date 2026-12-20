import { assertEquals } from '@std/assert';
import { closestRow, rowOf } from '../../src/model/reading.ts';
import { BAR, days, LINE, mark, model } from './fixtures.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Steps of different widths: 0 to 8, 8 to 9, and 12 to 45. Nothing lies between 9 and 12. */
const STEPS = [[0, 8], [8, 9], [12, 45]].map(([day, end]) => ({ day, end, invitations: 1 }));
const steps = () => model(STEPS, [BAR], { xTo: 'end' });

Deno.test('a place on the axis finds its row, and a linked chart the nearest moment', () => {
  const rows = days('2026-05-12', [1, 2, 3]);
  const chart = model(rows);
  assertEquals(closestRow(chart, chart.at[1] + 0.1), 1);
  assertEquals(rowOf(chart, String(rows[1].day.getTime() + HOUR)), 1);
  assertEquals(rowOf(chart, 'Basel'), -1);
  assertEquals(rowOf(chart, undefined), -1);
  const names = model([{ day: 'Bern', invitations: 1 }], [LINE]);
  assertEquals(rowOf(names, '1778544000000'), -1);
  assertEquals(closestRow(model([]), 0), -1);
});

Deno.test('the bar that contains the pointer wins, whatever bar has the nearest middle', () => {
  const chart = steps();
  const read = (place: number) => closestRow(chart, chart.toX(place));
  // 6.6 is closer to 8.5 than to 4, and it lies in the bar from 0 to 8.
  assertEquals([0, 6.6, 7.9].map(read), [0, 0, 0]);
  assertEquals([8, 8.9].map(read), [1, 1]);
  assertEquals([12, 13, 44].map(read), [2, 2, 2]);
  // Between two bars, the nearest middle counts.
  assertEquals([9.5, 11.9].map(read), [1, 1]);
});

Deno.test('a linked chart marks the bar that contains the moment', () => {
  assertEquals(['0', '6.6', '8.2', '13'].map((key) => rowOf(steps(), key)), [0, 0, 1, 2]);
  const weeks = [0, 1, 2].map((week) => ({
    day: new Date(Date.parse('2026-05-04') + week * 7 * DAY),
    invitations: week,
  }));
  const friday = String(Date.parse('2026-05-15'));
  assertEquals(rowOf(model(weeks, [BAR]), friday), 1);
  // A line has a point at the start of each week, and the next one is closer.
  assertEquals(rowOf(model(weeks, [LINE]), friday), 2);
});

Deno.test('a day among grouped rows contains its evening', () => {
  const rows = days('2026-05-12', [1, 2, 3, 4]);
  const groups = mark('groups', { by: (row: { invitations: number }) => `${row.invitations > 2}` });
  const evening = String(rows[1].day.getTime() + 20 * HOUR);
  assertEquals(rowOf(model(rows, [BAR, groups]), evening), 1);
});
