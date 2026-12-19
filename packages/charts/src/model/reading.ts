import type { ChartModel, Series } from './chart-model.ts';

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

/** The part of the visible axis at which a place lies, from 0 at the start to 1 at the end. */
export function partOf({ x: [from, to] }: ChartModel, place: number): number {
  return (place - from) / (to - from);
}

/** The top of the marks at a row. */
export function topOf({ lead }: ChartModel, row: number): number {
  const tops = lead.flatMap(({ high }) => high[row] ?? []);
  return tops.length ? Math.max(...tops) : 0;
}

/** Whether a bar of a stack is the one at its end, which has the round corners. */
export function endsStack(
  { series }: ChartModel,
  { stacked, high }: Series,
  row: number,
): boolean {
  const own = high[row] ?? 0;
  return !stacked || !series.some((other) => other.stacked && (other.high[row] ?? 0) > own);
}

/** Whether the marks at the start of the plot reach higher above a value than the ones at its end. */
export function startIsHigher(
  { shown: [first, last], lead }: ChartModel,
  value: number,
): boolean {
  const values = lead[0]?.values ?? [];
  const part = Math.max(1, Math.round((last - first + 1) * 0.28));
  const above = (row: number) => Math.max(0, (values[row] ?? 0) - value);
  let difference = 0;
  for (let i = 0; i < part; i++) difference += above(first + i) - above(last - i);
  return difference > 0;
}

/** The largest number of a list. A list can be too long for the arguments of `Math.max`. */
export function highest(values: readonly (number | null)[], least: number = 0): number {
  return values.reduce<number>((high, value) => Math.max(high, value ?? high), least);
}
