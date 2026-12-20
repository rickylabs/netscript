import type { AxisRange, ChartModel, Series } from './chart-model.ts';
import { stackOf } from './series.ts';

/** The index of the number that is nearest to another one, or -1 without numbers. */
function nearest(values: readonly number[], goal: number, first: number, last: number): number {
  let best = last < first ? -1 : first;
  for (let i = first; i <= last; i++) {
    if (Math.abs(values[i] - goal) < Math.abs(values[best] - goal)) best = i;
  }
  return best;
}

/** The visible row that is nearest to a place on the axis, or -1 without rows. */
export function closestRow({ at, shown: [first, last] }: ChartModel, place: number): number {
  return nearest(at, place, first, last);
}

/**
 * Find the row of a key. Linked charts have other rows, so the nearest moment or number counts.
 *
 * @returns The row, or -1 when the chart has none.
 */
export function rowOf({ keys, kind }: ChartModel, key: string | undefined): number {
  if (key === undefined) return -1;
  const exact = keys.indexOf(key);
  if (exact >= 0 || kind === 'name' || Number.isNaN(Number(key))) return exact;
  return nearest(keys.map(Number), Number(key), 0, keys.length - 1);
}

/** Where the plot shows a value of a series. A mirrored shape starts in the middle. */
export function placeOf([, end]: AxisRange, { props }: Series, value: number): number {
  return props.mirror ? (end + value) / 2 : value;
}

/** The upper edge of a series at a row. Below its base, a filled shape hangs from it. */
export function edgeOf(y: AxisRange, series: Series, row: number): number | null {
  const value = series.high[row];
  if (value === null) return null;
  const from = series.kind === 'line'
    ? value
    : series.kind === 'bar'
    ? series.low[row]
    : series.base;
  return placeOf(y, series, Math.max(value, from));
}

/** The place of the value that a reader looks at: the end of a stack, or the first series. */
export function topOf({ lead, y }: ChartModel, row: number): number {
  return highest(
    lead.map((series) => {
      const value = series.high[row];
      return value === null ? null : placeOf(y, series, value);
    }),
    y[0],
  );
}

/** The upper edge of the first series or of its stack at a row. */
export function crestOf({ lead, y }: ChartModel, row: number): number {
  return highest(lead.map((series) => edgeOf(y, series, row)), y[0]);
}

/** The row that a chart marks before anyone points at it, or -1 without rows. */
export function restingRow(model: ChartModel, rest: 'peak' | 'last'): number {
  if (rest === 'peak') return model.shown[1] < 0 ? -1 : model.peak;
  let [first, row] = model.shown;
  while (row > first && model.lead.every(({ values }) => values[row] === null)) row--;
  return row;
}

/** Whether a row lies in the part of the axis that shows. */
export function inView({ at, x: [from, to] }: ChartModel, row: number): boolean {
  return row >= 0 && at[row] >= from && at[row] <= to;
}

/** Whether a bar is the last one of its stack on its side of zero. It has the round corners. */
export function endsStack({ series }: ChartModel, own: Series, row: number): boolean {
  const beyond = (low: number, high: number | null) => {
    const height = high ?? low;
    return own.low[row] > (own.high[row] ?? 0) ? -height : height;
  };
  const end = beyond(own.low[row], own.high[row]);
  return !stackOf(series, own).some(({ low, high }) => beyond(low[row], high[row]) > end);
}

/** The largest number of a list. A list can be too long for the arguments of `Math.max`. */
export function highest(values: readonly (number | null)[], least: number = 0): number {
  // A comparison leaves out NaN, which `Math.max` would keep.
  return values.reduce<number>(
    (high, value) => value !== null && value > high ? value : high,
    least,
  );
}

/** The scale of a small drawing beside the chart. It contains zero and all values. */
export function extentOf(values: readonly (number | null)[]): { low: number; size: number } {
  const low = -highest(values.map((value) => -(value ?? 0)));
  return { low, size: highest(values) - low || 1 };
}
