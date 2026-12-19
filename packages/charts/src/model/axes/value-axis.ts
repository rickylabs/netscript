import { type LooseRow, readColumn, readNumber } from '../../domain/rows.ts';
import type { Series } from '../series.ts';
import { logTicks, valueTicks } from './value-ticks.ts';

/** What the value axis depends on besides its series. */
export interface ValueAxisOptions {
  readonly scale: 'linear' | 'log';
  /** Whether the axis contains zero. */
  readonly zero: boolean;
  /** Values that the axis contains, such as a goal. */
  readonly contains: readonly (number | undefined)[];
}

/** The ticks that close around every value in the visible rows. */
export function valueAxis(
  rows: readonly LooseRow[],
  series: readonly Series[],
  [first, last]: readonly [number, number],
  { scale, zero, contains }: ValueAxisOptions,
): number[] {
  const log = scale === 'log';
  let low = Infinity;
  let high = -Infinity;
  const see = (value: number | null | undefined) => {
    if (value == null || !Number.isFinite(value) || log && value <= 0) return;
    low = Math.min(low, value);
    high = Math.max(high, value);
  };
  for (const { props, off, stacked, high: upper, low: lower } of series) {
    if (off && !stacked) continue;
    for (let i = first; i <= last; i++) {
      see(upper[i]);
      if (zero) see(lower[i]);
      if (props.before) see(readNumber(readColumn(rows[i], props.before.y)));
    }
  }
  contains.forEach(see);
  if (low > high) return log ? logTicks(1, 10) : valueTicks(0, 1);
  return log ? logTicks(low, high) : valueTicks(zero ? Math.min(0, low) : low, high);
}
