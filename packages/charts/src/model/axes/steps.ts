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
  let step = Infinity;
  for (let i = 1; i < values.length; i++) step = Math.min(step, values[i] - values[i - 1]);
  if (Number.isFinite(step)) return step;
  if (kind !== 'time' || !values.length) return 1;
  return startOf(values[0], DAY, timeZone) === values[0] ? DAY : HOUR;
}

/**
 * Place the rows on the axis.
 *
 * @param band Whether a row covers a part of the axis, like a bar, or stands at one point.
 * @param members The group of each row, or nothing without groups.
 */
export function axisSteps(
  source: ChartRows,
  timeZone: string,
  band: boolean,
  members?: readonly string[],
): AxisSteps {
  const { kind, values } = source;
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
    if (whole.every((start, i) => !i || start > whole[i - 1])) starts = whole;
  }
  const ends = starts.map((start, i) => {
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
