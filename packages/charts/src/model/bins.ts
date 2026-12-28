/**
 * One step of a distribution: how many values lie between two numbers.
 *
 * @example
 * ```ts
 * import type { Bin } from '@netscript/charts/spread';
 *
 * const step: Bin = { from: 10, to: 20, count: 4 };
 * ```
 */
export interface Bin {
  /** The lower end. It belongs to the step. */
  readonly from: number;
  /** The upper end. `Infinity` when the last step has no end. */
  readonly to: number;
  /** The number of values. */
  readonly count: number;
}

/** More steps than this do not fit into any chart. */
const MOST_STEPS = 1000;

/**
 * Count values in equal steps from zero.
 *
 * @example
 * ```ts
 * import { bin } from '@netscript/charts/spread';
 *
 * const days = bin([1, 2, 2, 3, 12, 40], 5, 20);
 * // 0 to 5: 4, 5 to 10: 0, 10 to 15: 1, 15 to 20: 0, 20 or more: 1
 * ```
 *
 * @param values The values. A value that is not a finite number of zero or more is left out.
 * @param step The width of one step.
 * @param max Counts every value from here on in one last step without an end. The step before it is
 * narrower when `max` is not a multiple of `step`. Without `max`, or with `NaN`, the last step of
 * this kind follows after 1,000 steps, so one very large value cannot fill the memory.
 * @returns The steps in order.
 */
export function bin(values: readonly number[], step: number, max: number = Infinity): Bin[] {
  if (!(step > 0 && step < Infinity)) {
    throw new RangeError(
      `A step of bin() cannot be ${step} wide. Pass a finite number greater than 0.`,
    );
  }
  const usable = values.filter((value) => Number.isFinite(value) && value >= 0);
  const end = Math.min(Number.isNaN(max) ? Infinity : Math.max(max, 0), MOST_STEPS * step);
  const top = usable.reduce((high, value) => Math.max(high, value), 0);
  // 0.3 / 0.1 is 2.9999999999999996. The small part puts 0.3 into the step that starts there.
  const stepOf = (value: number) => Math.floor(value / step + 1e-9);
  const edge = (index: number) => Math.min(Number((index * step).toPrecision(12)), end);
  const closed = Math.min(stepOf(top) + 1, Math.ceil(end / step - 1e-9));
  const counts = new Array<number>(closed + (top >= end ? 1 : 0)).fill(0);
  for (const value of usable) counts[value >= end ? closed : stepOf(value)]++;
  return counts.map((count, i) => ({
    from: edge(i),
    to: i < closed ? edge(i + 1) : Infinity,
    count,
  }));
}

/** How many values all steps have. */
export const total = (bins: readonly Bin[]): number =>
  bins.reduce((sum, { count }) => sum + count, 0);

/** The value below which a part of the counted values lies, read inside its step. */
export function quantile(bins: readonly Bin[], part: number): number {
  let left = part * total(bins);
  for (const { from, to, count } of bins) {
    if (count && left <= count) {
      // A step without an end has no width, so its start is the only known value.
      return to === Infinity ? from : from + (left / count) * (to - from);
    }
    left -= count;
  }
  return bins.at(-1)?.from ?? 0;
}
