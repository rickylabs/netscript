import { readAmount } from '../../domain/rows.ts';
import type { ChartRows } from '../rows.ts';
import { countsDays, startOf } from './time-ticks.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Room between two groups of rows, as a part of one row. */
const GROUP_GAP = 0.8;

/** Where each row starts and ends on the axis, before the axis gets its units. */
export interface AxisSteps {
  /** Rows follow each other in equal steps, because names and groups have no distance. */
  readonly listed: boolean;
  readonly starts: readonly number[];
  readonly ends: readonly number[];
  /** The smallest distance between two rows. */
  readonly step: number;
}

/** A single row has no distance to another one, so its unit decides. */
function smallestStep(source: ChartRows, timeZone: string): number {
  const { kind, values } = source;
  const step = values.reduce(
    (least, value, i) => i ? Math.min(least, value - values[i - 1]) : least,
    Infinity,
  );
  if (step < Infinity) return step;
  if (kind !== 'time' || !values.length) return 1;
  return startOf(values[0], DAY, timeZone) === values[0] ? DAY : HOUR;
}

/** What the place of a row depends on besides its position. */
export interface StepOptions {
  readonly timeZone: string;
  /** Whether a row covers a part of the axis, like a bar, or stands at one point. */
  readonly band: boolean;
  /** The group of each row, or nothing without groups. */
  readonly members?: readonly string[];
  /** The column with the end of each row. */
  readonly to?: string;
}

/** Place the rows on the axis. */
export function axisSteps(
  source: ChartRows,
  { timeZone, band, members, to }: StepOptions,
): AxisSteps {
  const { kind, rows, values } = source;
  const step = smallestStep(source, timeZone);
  if (kind === 'name' || members) {
    let gaps = 0;
    const starts = values.map((_, i) => {
      if (members && i && members[i] !== members[i - 1]) gaps += GROUP_GAP;
      return i + gaps;
    });
    return { listed: true, starts, ends: starts.map((start) => start + 1), step };
  }
  let starts = values;
  if (band && kind === 'time') {
    // A bar covers its whole day or hour, whatever moment of it the row names.
    const whole = values.map((value) => startOf(value, step, timeZone));
    if (new Set(whole).size === whole.length) starts = whole;
  }
  const ends = starts.map((start, i) => {
    const own = to === undefined ? null : readAmount(rows[i], to);
    if (own !== null && own > start) return own;
    const next = starts[i + 1];
    // Days with a clock change and months differ in length. A longer distance is a gap.
    if (next - start < step * 1.6) return next;
    // The last day can have 23 or 25 hours.
    return kind === 'time' && band && countsDays(step) && step < 2 * DAY
      ? startOf(start + step + 2 * HOUR, DAY, timeZone)
      : start + step;
  });
  return { listed: false, starts, ends, step };
}
