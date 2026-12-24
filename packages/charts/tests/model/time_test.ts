import { assert, assertAlmostEquals, assertEquals } from '@std/assert';
import { timeTexts } from '../../src/model/axes/texts.ts';
import { startOf, timeTicks } from '../../src/model/axes/time-ticks.ts';
import { BAR, days, model } from './fixtures.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ZURICH = 'Europe/Zurich';

/** The wall clock of a zone, such as `2026-03-29 00:00`. */
function wall(moment: number, timeZone: string): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' })
    .format(moment);
}

const ticksOf = (from: string, to: string, timeZone: string, rows?: number) =>
  timeTicks(Date.parse(from), Date.parse(to), timeZone, rows);
const walls = (from: string, to: string, timeZone: string, rows?: number) =>
  ticksOf(from, to, timeZone, rows).map(({ moment }) => wall(moment, timeZone));

Deno.test('daily ticks stay at midnight when the clock goes forward', () => {
  assertEquals(walls('2026-03-27T23:00Z', '2026-03-31T22:00Z', ZURICH, DAY), [
    '2026-03-28 00:00',
    '2026-03-29 00:00',
    '2026-03-30 00:00',
    '2026-03-31 00:00',
    '2026-04-01 00:00',
  ]);
});

Deno.test('daily ticks stay at midnight when the clock goes back', () => {
  assertEquals(walls('2026-10-23T22:00Z', '2026-10-26T23:00Z', ZURICH, DAY), [
    '2026-10-24 00:00',
    '2026-10-25 00:00',
    '2026-10-26 00:00',
    '2026-10-27 00:00',
  ]);
});

Deno.test('a day without midnight starts at its first moment', () => {
  // In Havana, the clock goes from midnight to one on this day.
  assertEquals(walls('2026-03-07T05:00Z', '2026-03-10T04:00Z', 'America/Havana', DAY), [
    '2026-03-07 00:00',
    '2026-03-08 01:00',
    '2026-03-09 00:00',
    '2026-03-10 00:00',
  ]);
  const noon = Date.parse('2026-03-08T16:00Z');
  assertEquals(wall(startOf(noon, DAY, 'America/Havana'), 'America/Havana'), '2026-03-08 01:00');
});

Deno.test('ticks leave out the hour that the clock skips', () => {
  const [from, to] = ['2026-03-28T23:00Z', '2026-03-29T03:00Z'];
  const clocks = (rows?: number) => walls(from, to, ZURICH, rows).map((text) => text.slice(11));
  assertEquals(clocks(HOUR), ['00:00', '01:00', '03:00', '04:00', '05:00']);
  assertEquals(clocks(), [
    '00:00',
    '00:30',
    '01:00',
    '01:30',
    '03:00',
    '03:30',
    '04:00',
    '04:30',
    '05:00',
  ]);
});

Deno.test('ticks always move forward through the hour that comes twice', () => {
  const ticks = ticksOf('2026-10-24T22:00Z', '2026-10-25T06:00Z', ZURICH);
  ticks.forEach(({ moment }, i) => assert(!i || moment > ticks[i - 1].moment));
});

Deno.test('days with 23 and 25 hours have bars of their own length', () => {
  for (
    const [start, hours] of [['2026-03-28T23:00Z', 23], ['2026-10-24T22:00Z', 25]] as const
  ) {
    const first = Date.parse(start);
    const rows = [first - DAY, first, first + hours * HOUR].map((day) => ({
      day: new Date(day),
      invitations: 1,
    }));
    const chart = model(rows, [BAR], { timeZone: ZURICH });
    const width = (row: number) => (chart.to[row] - chart.from[row]) * chart.units.width / HOUR;
    assertAlmostEquals(width(1), hours, 1e-6);
    assertAlmostEquals(width(0), 24, 1e-6);
    // The last day ends at the next midnight of the zone.
    assertAlmostEquals(width(2), 24, 1e-6);
  }
});

Deno.test('the last bar ends at midnight when its own day has a clock change', () => {
  const rows = days('2026-03-27T23:00Z', [1, 1]);
  const chart = model(rows, [BAR], { timeZone: ZURICH });
  assertAlmostEquals((chart.to[1] - chart.from[1]) * chart.units.width / HOUR, 23, 1e-6);
});

Deno.test('a day starts in the time zone of the chart', () => {
  const moment = Date.parse('2026-05-12T22:30Z');
  assertEquals(wall(startOf(moment, DAY, 'UTC'), 'UTC'), '2026-05-12 00:00');
  assertEquals(wall(startOf(moment, DAY, ZURICH), ZURICH), '2026-05-13 00:00');
  assertEquals(
    wall(startOf(moment, DAY, 'America/New_York'), 'America/New_York'),
    '2026-05-12 00:00',
  );
  // This zone is five hours and 45 minutes ahead.
  assertEquals(wall(startOf(moment, HOUR, 'Asia/Kathmandu'), 'Asia/Kathmandu'), '2026-05-13 04:00');
});

Deno.test('weekly ticks stand on Mondays, and months at their first day', () => {
  const weeks = ticksOf('2026-05-01T00:00Z', '2026-07-01T00:00Z', 'UTC');
  assert(weeks.length > 4);
  for (const { moment } of weeks) assertEquals(new Date(moment).getUTCDay(), 1);
  const months = ticksOf('2025-06-10T00:00Z', '2026-06-10T00:00Z', 'UTC');
  for (const { moment } of months) assertEquals(new Date(moment).getUTCDate(), 1);
  assertEquals(months.filter(({ newYear }) => newYear).length, 1);
});

Deno.test('an axis has at most 13 ticks from seconds to centuries', () => {
  const start = Date.parse('2026-05-12T00:00Z');
  for (const span of [30_000, 600_000, 5 * HOUR, DAY, 9 * DAY, 80 * DAY, 900 * DAY, 2e5 * DAY]) {
    const { length } = timeTicks(start - span, start, 'UTC');
    assert(length >= 2 && length <= 13, `${span}: ${length}`);
  }
});

Deno.test('ticks are never closer than the rows', () => {
  const start = Date.parse('2026-05-12T00:00Z');
  for (const row of [HOUR, DAY, 7 * DAY, 28 * DAY, 90 * DAY, 365 * DAY]) {
    const ticks = timeTicks(start, start + 5 * row, 'UTC', row);
    ticks.forEach(({ moment }, i) => assert(!i || moment - ticks[i - 1].moment >= row * 0.9));
  }
});

Deno.test('two rows far from each other still have labels between them', () => {
  const rows = ['2026-01-05', '2026-05-20'].map((day) => ({ day: new Date(day), invitations: 1 }));
  assert(model(rows).xTicks.length > 1);
});

Deno.test('monthly rows have the names of their months', () => {
  const rows = [0, 1, 2, 3].map((month) => ({
    day: new Date(Date.UTC(2026, month)),
    invitations: month,
  }));
  const chart = model(rows, [BAR]);
  assertEquals(chart.xTicks.map(({ text }) => text), ['2026', 'Feb', 'Mar', 'Apr']);
  assertEquals(chart.label(1), 'Feb 2026');
});

Deno.test('bars of six days have dates at equal distances', () => {
  const rows = Array.from({ length: 15 }, (_, i) => ({
    day: new Date(Date.UTC(2026, 8, 25) + 6 * i * DAY),
    invitations: i,
  }));
  const places = model(rows, [BAR]).xTicks.map(({ at }) => at);
  assert(places.length > 4);
  for (const [i, place] of places.entries()) {
    if (i > 1) assertAlmostEquals(place - places[i - 1], places[1] - places[0], 1e-9);
  }
});

Deno.test('a tick between two bars keeps its distance to the other ones', () => {
  // Three weeks without their Saturdays and Sundays.
  const rows = days('2026-09-07T00:00Z', Array.from({ length: 19 }, (_, i) => i))
    .filter(({ day }) => day.getUTCDay() % 6 !== 0);
  const places = model(rows, [BAR]).xTicks.map(({ at }) => at);
  assert(places.length > 4);
  for (const [i, place] of places.entries()) {
    if (i > 1) assertAlmostEquals(place - places[i - 1], places[1] - places[0], 1e-9);
  }
});

Deno.test('the day is left out beside a moment of the same day', () => {
  const texts = timeTexts('en', 'UTC', HOUR, DAY);
  const noon = Date.parse('2026-05-12T12:00Z');
  assertEquals(texts.row(noon, noon + HOUR), '12:00');
  assertEquals(texts.row(noon, noon + DAY), 'Tue, May 12, 12:00');
});
