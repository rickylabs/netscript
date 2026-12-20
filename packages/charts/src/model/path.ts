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
  { curve, base }: PathOptions,
): string {
  const floor = base === undefined ? undefined : text(-base * 1000);
  let path = '';
  for (let start = 0; start < v.length; start++) {
    if (v[start] == null) continue;
    let end = start;
    while (end + 1 < v.length && v[end + 1] != null) end++;
    const x = u.slice(start, end + 1).map((value) => value * 1000);
    const y = v.slice(start, end + 1).map((value) => -(value ?? 0) * 1000);
    const at = (index: number) => `${text(x[index])} ${text(y[index])}`;
    if (floor !== undefined) path += `M${text(x[0])} ${floor}V${text(y[0])}`;
    // A point without neighbours is a line of almost no length with round ends.
    else path += `M${at(0)}${x.length === 1 ? 'h.01' : ''}`;
    if (curve === 'smooth') path += smoothPath(x, y);
    else {
      for (let i = 1; i < x.length; i++) {
        path += curve === 'straight'
          ? `L${at(i)}`
          : `H${text((x[i] + x[i - 1]) / 2)}V${text(y[i])}H${text(x[i])}`;
      }
    }
    if (floor !== undefined) path += `V${floor}Z`;
    start = end;
  }
  return path;
}

/** A part of a pixel less makes no difference at any size of a chart. */
const text = (value: number): number => round(value, 2);

/** A monotone cubic curve after Fritsch and Carlson. */
function smoothPath(x: readonly number[], y: readonly number[]): string {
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
  let path = '';
  for (let i = 0; i < x.length - 1; i++) {
    const third = (x[i + 1] - x[i]) / 3;
    const [left, top, right, bottom] = [x[i], y[i], x[i + 1], y[i + 1]];
    path += `C${
      [
        left + third,
        top + tangents[i] * third,
        right - third,
        bottom - tangents[i + 1] * third,
        right,
        bottom,
      ].map(text).join(' ')
    }`;
  }
  return path;
}

/** A series with more rows than this is reduced. */
export const LONG_SERIES = 1200;

/**
 * Choose the rows that a long line is drawn from: the lowest and the highest value of each of 600
 * sections, so no peak gets lost. Between two of them, a gap stays a gap.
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
    const part = v.slice(from, Math.floor((section + 1) * size));
    const known = part.filter((value) => value !== null);
    for (const value of [Math.min(...known), Math.max(...known)]) {
      const index = part.indexOf(value);
      if (index >= 0) keep.add(from + index);
    }
  }
  const rows = [...keep].sort((a, b) => a - b);
  return rows.flatMap((row, i) => {
    const gap = i ? v.indexOf(null, rows[i - 1] + 1) : -1;
    return gap >= 0 && gap < row ? [gap, row] : [row];
  });
}
