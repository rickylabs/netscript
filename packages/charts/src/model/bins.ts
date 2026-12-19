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
 * @param max Counts every value from here on in one last step without an end. Without it, the last
 * step of this kind follows after 1,000 steps, so one very large value cannot fill the memory.
 * @returns The steps in order.
 */
export function bin(values: readonly number[], step: number, max: number = Infinity): Bin[] {
  if (!(step > 0)) {
    throw new RangeError(`A step of bin() cannot be ${step} wide. Pass a number greater than 0.`);
  }
  const usable = values.filter((value) => Number.isFinite(value) && value >= 0);
  const top = usable.reduce((high, value) => Math.max(high, value), 0);
  // The small part puts a value that equals the last end into a step of its own.
  const end = Math.min(max, MOST_STEPS * step);
  const steps = Math.max(1, Math.ceil(Math.min(end, top + 1e-9) / step));
  const counts = new Array<number>(steps + (top >= end ? 1 : 0)).fill(0);
  for (const value of usable) counts[Math.min(counts.length - 1, Math.floor(value / step))]++;
  return counts.map((count, i) => ({
    from: i * step,
    to: i < steps ? (i + 1) * step : Infinity,
    count,
  }));
}

/** The value below which a part of the counted values lies, read inside of its step. */
export function quantile(bins: readonly Bin[], part: number): number {
  let left = part * bins.reduce((sum, { count }) => sum + count, 0);
  for (const { from, to, count } of bins) {
    if (count && left <= count) {
      // A step without an end has no width, so its start is the only known value.
      return to === Infinity ? from : from + (left / count) * (to - from);
    }
    left -= count;
  }
  return bins.at(-1)?.from ?? 0;
}
