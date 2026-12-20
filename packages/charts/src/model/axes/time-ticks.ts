import { levelOf } from './ticks.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30.44 * DAY;

/** What a step counts. Days and months have no fixed length on the clock of a time zone. */
export type TimeUnit = 'time' | 'day' | 'month';

/** A step of a time axis: its length, its unit, and how many months it has. */
type TimeStep = readonly [length: number, unit: TimeUnit, months?: number];

const steps = (unit: TimeUnit, length: number, sizes: readonly number[]): TimeStep[] =>
  sizes.map((size) => [size * length, unit, size]);

const STEPS: readonly TimeStep[] = [
  ...steps('time', SECOND, [5, 10, 15, 30]),
  ...steps('time', MINUTE, [1, 2, 5, 10, 15, 30]),
  ...steps('time', HOUR, [1, 2, 3, 6, 12]),
  ...steps('day', DAY, [1, 2, 7, 14]),
  ...steps('month', MONTH, [1, 2, 3, 6, 12, 24, 60, 120, 240, 600, 1200]),
];
/** The first day of the clock was a Thursday. Weeks that start here start on a Monday. */
const MONDAY = -3 * DAY;

const clocks = new Map<string, Intl.DateTimeFormat>();

function clockOf(timeZone: string): Intl.DateTimeFormat {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    clocks.set(timeZone, clock);
  }
  return clock;
}

/** Milliseconds that the wall clock of a zone is ahead of UTC at a moment. */
function offsetAt(moment: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const { type, value } of clockOf(timeZone).formatToParts(moment)) {
    parts[type] = Number(value);
  }
  const wall = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return wall - Math.floor(moment / SECOND) * SECOND;
}

/**
 * The moment at which the wall clock of a zone shows a time. Some zones skip midnight when their
 * summer starts. The first moment after the change counts then, and not one of the day before.
 */
function momentOf(wall: number, timeZone: string): number {
  const guess = wall - offsetAt(wall, timeZone);
  const moment = wall - offsetAt(guess, timeZone);
  return moment + offsetAt(moment, timeZone) === wall ? moment : Math.max(guess, moment);
}

/** One tick of a time axis. */
export interface TimeTick {
  readonly moment: number;
  readonly unit: TimeUnit;
  /** The distance to the next tick. Months have the length of an average one. */
  readonly step: number;
  /** 0 stays longest when the room runs out. */
  readonly level: number;
  /** A month that starts a year. */
  readonly newYear: boolean;
}

/** Steps from 20 hours count as days, because a day can have 23 hours. */
export const countsDays = (step: number): boolean => step > 20 * HOUR;

/** The start of the day, hour or minute in which a moment lies, on the wall clock of a zone. */
export function startOf(moment: number, step: number, timeZone: string): number {
  const size = countsDays(step) ? DAY : step;
  const offset = offsetAt(moment, timeZone);
  const wall = Math.floor((moment + offset) / size) * size;
  return wall - offsetAt(wall - offset, timeZone);
}

/** An axis has at most one label more than this. */
const MOST = 12;

/**
 * Ticks on the wall clock of a zone. Midnight stays midnight when the clocks change.
 *
 * @param rows The distance between two rows. Monthly rows get no label in the middle of a month.
 */
export function timeTicks(
  low: number,
  high: number,
  timeZone: string,
  rows: number = 0,
): TimeTick[] {
  // A day can have 23 hours and a month 28 days, so a step may be a little longer than the rows.
  const [length, unit, months = 1] =
    STEPS.find(([length]) => length > rows * 0.9 && (high - low) / length <= MOST) ??
      STEPS[STEPS.length - 1];
  const wall = low + offsetAt(low, timeZone);
  const day = new Date(wall);
  // Months have no fixed length. They count from 2000, so steps of many years end on round ones.
  const monthly = unit === 'month';
  let index = Math.floor(
    monthly
      ? ((day.getUTCFullYear() - 2000) * 12 + day.getUTCMonth()) / months
      : (wall - MONDAY) / length,
  );
  const ticks: TimeTick[] = [];
  for (;; index++) {
    const moment = momentOf(
      monthly ? Date.UTC(2000, index * months) : MONDAY + index * length,
      timeZone,
    );
    if (moment > high) {
      // Two rows can be far from each other, with no round moment between them.
      return ticks.length < 2 && rows ? timeTicks(low, high, timeZone) : ticks;
    }
    // The hour that a clock change skips has the moments of the next hour.
    if (moment < low || moment <= (ticks.at(-1)?.moment ?? -Infinity)) continue;
    ticks.push({
      moment,
      unit,
      step: length,
      level: levelOf(index),
      newYear: monthly && index * months % 12 === 0,
    });
  }
}
