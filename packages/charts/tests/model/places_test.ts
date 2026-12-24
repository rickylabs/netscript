import { assert, assertAlmostEquals, assertEquals } from '@std/assert';
import { calendarOf, firstWeekday, MOST_DAYS } from '../../src/model/days.ts';
import { between, rangeOf, totalOf } from '../../src/model/figure-rows.ts';
import { levelPlaces, namePlaces, spreadOut } from '../../src/model/label-places.ts';
import { flowPlaces } from '../../src/model/links.ts';
import { readMatrix, tintOf } from '../../src/model/matrix.ts';
import { spanPlaces } from '../../src/model/spans.ts';

Deno.test('the first day of the week agrees with the language data of the runtime', () => {
  for (const region of ['US', 'GB', 'CH', 'EG', 'MV', 'JP', 'BR', 'PT', 'AE', 'AU', 'IN', 'IL']) {
    const locale = new Intl.Locale(`en-${region}`) as Intl.Locale & {
      getWeekInfo(): { firstDay: number };
    };
    assertEquals(firstWeekday(`en-${region}`), locale.getWeekInfo().firstDay % 7, region);
  }
});

Deno.test('a calendar fills its gaps and has an end', () => {
  const day = (month: number, date: number) => new Date(Date.UTC(2026, month, date));
  const { days, invalid, replaced } = calendarOf(
    [day(5, 3), day(5, 1), 'June', new Date(NaN), day(5, 3)],
    'UTC',
  );
  assertEquals(days.map(({ row }) => row), [1, undefined, 4]);
  assertEquals([invalid, replaced], [2, 1]);
  const long = calendarOf([day(0, 1), new Date(Date.UTC(2036, 0, 1))], 'UTC');
  assertEquals(long.days.length, MOST_DAYS);
  assertEquals(long.days.at(-1)?.row, 1);
  assert(long.earlier > 3000);
  assertEquals(calendarOf([], 'UTC').days, []);
  // The day of a clock change has 23 hours in Zurich, and no day is missing or twice.
  const march = Array.from({ length: 4 }, (_, i) => new Date(Date.UTC(2026, 2, 27 + i, 23)));
  assertEquals(calendarOf(march, 'Europe/Zurich').days.map(({ row }) => row), [0, 1, 2, 3]);
});

Deno.test('rows between two days stand on one scale, and its labels count from today', () => {
  const day = (month: number, date: number) => new Date(Date.UTC(2026, month, date));
  const places = (options: { now?: Date; from?: Date; room?: () => number } = {}) =>
    spanPlaces([day(5, 1), day(5, 11)], [day(5, 11), day(6, 1)], {
      timeZone: 'UTC',
      room: () => 0.2,
      ...options,
    });
  const { spans, ticks, today, days } = places({ now: day(5, 16) });
  assertEquals(days, 30);
  assertEquals(spans.map((span) => span && [span.from, span.to, span.late]), [
    [0, 1 / 3, true],
    [1 / 3, 1, false],
  ]);
  assertEquals(today, { day: +day(5, 16), at: 0.5 });
  assertEquals(ticks.map(({ day }) => new Date(day).getUTCDate()), [2, 9, 16, 23, 30]);
  // A wider label needs a longer step.
  assertEquals(places({ now: day(5, 16), room: () => 0.3 }).ticks.length, 3);
  // An earlier start than the one of the scale stands at the edge.
  const cut = places({ now: day(5, 16), from: day(5, 6) });
  assertEquals([cut.days, cut.spans[0]?.from, cut.spans[0]?.to], [25, 0, 0.2]);
  // Without today, nothing is late, and the labels count from the first day.
  const done = places();
  assertEquals([done.today, done.ticks[0].at, done.spans[0]?.late], [undefined, 0, false]);
  assertEquals(places({ now: new Date(NaN) }), done);
});

Deno.test('rows without two days in order have no place on the scale', () => {
  const day = (date: number) => new Date(Date.UTC(2026, 5, date));
  const options = { timeZone: 'UTC', room: () => 0.2 };
  const { spans, invalid, reversed } = spanPlaces(
    [day(1), day(9), 'June', day(4)],
    [day(3), day(2), day(5), null],
    options,
  );
  assertEquals(spans.map((span) => !!span), [true, false, false, false]);
  assertEquals([invalid, reversed], [2, 1]);
  const none = spanPlaces([null], [null], { ...options, now: day(2) });
  assertEquals([none.spans, none.ticks], [[undefined], []]);
  // One day alone has a length, and a very long time has few labels.
  assertEquals(spanPlaces([day(1)], [day(1)], options).days, 1);
  const long = spanPlaces([new Date(-8.64e15)], [new Date(8.64e15)], options);
  assert(long.ticks.length > 1 && long.ticks.length < 7);
});

Deno.test('a day of a row starts in the time zone of the chart', () => {
  const moment = new Date('2026-04-30T22:30:00Z');
  const start = (timeZone: string) =>
    spanPlaces([moment], [moment], { timeZone, room: () => 0.2 }).spans[0]?.start;
  assertEquals(start('Europe/Zurich'), Date.UTC(2026, 4, 1));
  assertEquals(start('UTC'), Date.UTC(2026, 3, 30));
});

Deno.test('a place between two numbers is finite for every finite number', () => {
  assertEquals(between(5, 0, 10), 0.5);
  assertEquals(between(0, -1.7e308, 1.7e308), 0.5);
  assertEquals(between(1, 1, 1), 0);
  assertEquals(between(20, 0, 10), 1);
  assertEquals(rangeOf([null, NaN, 3, -2]), [-2, 3]);
  assertEquals(rangeOf([]), [0, 0]);
  assertEquals(totalOf([null, null]), null);
  assertEquals(totalOf([null, 0]), 0);
});

Deno.test('names along an edge leave out the ones without room', () => {
  const names = Array.from({ length: 24 }, (_, i) => `${i}:00`);
  const places = names.map((_, i) => (i + 0.5) / 24);
  const labels = namePlaces(names, places, 3);
  assert(labels.every(({ text }) => parseInt(text) % 3 === 0));
  assert(labels.filter(({ minor }) => !minor).length < labels.length);
  assertEquals(namePlaces(['A'], [0.5]), [{ text: 'A', at: 0.5, minor: false }]);
  assertEquals(namePlaces(names, places, NaN).length > 0, true);
  assertEquals(levelPlaces(['0', '1', '100'], [0, 0.01, 1]).map(({ text }) => text), ['0', '100']);
});

Deno.test('labels move apart, keep their order and stay inside', () => {
  const moved = spreadOut([0.5, 0.5, 0.98, 1], 0.1);
  const sorted = [...moved].sort((a, b) => a - b);
  sorted.forEach((place, i) => i && assert(place - sorted[i - 1] > 0.0999));
  assert(Math.max(...moved) <= 1);
  assertEquals(spreadOut([0.2, 0.8], 0.1), [0.2, 0.8]);
});

Deno.test('a matrix keeps the order of its names', () => {
  const data = [['b', 'y', 1], ['b', 'x', 2], ['a', 'y', 2]]
    .map(([row, column, value]) => ({ row: String(row), column: String(column), value }));
  const matrix = readMatrix(data, { row: 'row', column: 'column', value: 'value' }, false);
  assertEquals(matrix.rows, ['b', 'a']);
  assertEquals(matrix.columns.map(({ name }) => name), ['y', 'x']);
  assertEquals(matrix.values, [[1, 2], [2, null]]);
  // Two places with the highest value are no peak.
  assertEquals(matrix.peak, undefined);
  assertEquals([0, 50, 100].map((value) => tintOf(value, 0, 100)), [1, 4, 7]);
});

Deno.test('the bands of a flow fill their names and stay inside', () => {
  const links = [
    { from: 'a', to: 'b', value: 60 },
    { from: 'a', to: 'c', value: 40 },
    { from: 'b', to: 'd', value: 60 },
    { from: 'c', to: 'd', value: 1 },
  ];
  const { nodes, bands, levels } = flowPlaces(links);
  assertEquals(levels, 3);
  for (const node of nodes) {
    assert(node.y >= -1e-9 && node.y + node.height <= 1 + 1e-9, node.name);
    for (const side of ['from', 'to'] as const) {
      const height = bands.filter((band) => band[side] === node)
        .reduce((sum, band) => sum + band.height, 0);
      assert(height <= node.height + 1e-9, node.name);
    }
  }
  const [first, second] = bands;
  assertAlmostEquals(first.height / second.height, 1.5);
  // Many names need a higher drawing, and each one still has room for its text.
  const many = Array.from(
    { length: 30 },
    (_, i) => ({ from: 'a', to: `${i}`, value: i ? 1 : 1e6 }),
  );
  const { nodes: all, tall } = flowPlaces(many);
  assertEquals(tall, 90);
  const ends = all.filter(({ level }) => level === 1).map(({ y, height }) => y + height / 2);
  ends.forEach((middle, i) => i && assert((middle - ends[i - 1]) * tall >= 2.9));
});
