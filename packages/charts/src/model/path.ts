import type { Curve } from '../domain/questions.ts';

/** Round to a number of decimal places, so the HTML holds no digits that nobody sees. */
export function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** What a line needs besides its points. */
export interface PathOptions {
  readonly curve: Curve;
  /** Closes the line at this value, so it can be filled. */
  readonly base?: number;
  /** Decimal places of an axis unit. */
  readonly digits?: number;
}

/**
 * A line through the points, broken where a value is missing. One axis unit has the length 1000.
 *
 * The curve never rises above or falls below its points. It keeps that property at any width,
 * because each tangent scales with its axis.
 */
export function linePath(
  u: readonly number[],
  v: readonly (number | null)[],
  { curve, base, digits = 4 }: PathOptions,
): string {
  const unit = (value: number) => round(value * 1000, Math.max(0, digits - 2));
  const floor = base === undefined ? undefined : unit(-base);
  let path = '';
  for (let start = 0; start < v.length; start++) {
    if (v[start] == null) continue;
    let end = start;
    while (end + 1 < v.length && v[end + 1] != null) end++;
    const x = u.slice(start, end + 1).map((value) => value * 1000);
    const y = v.slice(start, end + 1).map((value) => -(value ?? 0) * 1000);
    const at = (index: number) => `${unit(x[index] / 1000)} ${unit(y[index] / 1000)}`;
    if (x.length === 1 && floor === undefined) {
      // A point without neighbours is a line of almost no length with round ends.
      path += `M${at(0)}h.01`;
    } else {
      path += floor === undefined
        ? `M${at(0)}`
        : `M${unit(x[0] / 1000)} ${floor}V${unit(y[0] / 1000)}`;
      if (curve === 'smooth') path += smoothPath(x, y, unit);
      else {
        for (let i = 1; i < x.length; i++) {
          path += curve === 'straight'
            ? `L${at(i)}`
            : `H${unit((x[i] + x[i - 1]) / 2000)}V${unit(y[i] / 1000)}H${unit(x[i] / 1000)}`;
        }
      }
      if (floor !== undefined) path += `V${floor}Z`;
    }
    start = end;
  }
  return path;
}

/** A monotone cubic curve after Fritsch and Carlson. */
function smoothPath(
  x: readonly number[],
  y: readonly number[],
  unit: (value: number) => number,
): string {
  const slopes = x.slice(1).map((value, i) => (y[i + 1] - y[i]) / (value - x[i]));
  const tangents = x.map((_, i) => {
    const before = slopes[i - 1] ?? slopes[i] ?? 0;
    const after = slopes[i] ?? before;
    // Flat at a peak, and never steeper than three times the gentler side.
    return before * after <= 0 ? 0 : Math.sign(before) *
      Math.min(
        Math.abs(before + after) / 2,
        3 * Math.min(Math.abs(before), Math.abs(after)),
      );
  });
  const text = (value: number) => unit(value / 1000);
  let path = '';
  for (let i = 0; i < x.length - 1; i++) {
    const third = (x[i + 1] - x[i]) / 3;
    path += `C${text(x[i] + third)} ${text(y[i] + tangents[i] * third)} ${text(x[i + 1] - third)} ${
      text(y[i + 1] - tangents[i + 1] * third)
    } ${text(x[i + 1])} ${text(y[i + 1])}`;
  }
  return path;
}

/** A series with more rows than this is reduced. */
export const LONG_SERIES = 1200;

/**
 * Choose the rows that a long line is drawn from: the lowest and the highest value of each of 600
 * sections, so no peak gets lost. A gap stays a gap.
 */
export function reduceSeries(
  v: readonly (number | null)[],
  sections: number = LONG_SERIES / 2,
): number[] {
  if (v.length <= sections * 2) return v.map((_, i) => i);
  const keep = new Set([0, v.length - 1]);
  const size = v.length / sections;
  for (let section = 0; section < sections; section++) {
    const from = Math.floor(section * size);
    const to = Math.min(v.length, Math.floor((section + 1) * size));
    let low = -1;
    let high = -1;
    let gap = -1;
    for (let i = from; i < to; i++) {
      const value = v[i];
      if (value == null) {
        gap = i;
        continue;
      }
      if (low < 0 || value < v[low]!) low = i;
      if (high < 0 || value > v[high]!) high = i;
    }
    for (const index of [low, high, gap]) if (index >= 0) keep.add(index);
  }
  return [...keep].sort((a, b) => a - b);
}
