import { valueTicks } from './axes/value-ticks.ts';

/** One of the two scales of a scatter plot. A part of 0 is its start, and a part of 1 its end. */
export interface CrossScale {
  readonly ticks: readonly number[];
  /** The part of the scale where a value lies. */
  at(value: number): number;
  /** The value that lies at a part of the scale. */
  valueAt(part: number): number;
}

/** More labels than this do not fit under a narrow plot. */
const MOST_TICKS = 6;
/** Room beside the first and the last value of a logarithmic scale. */
const ROOM = 1.6;

/** The steps inside a logarithmic range, with as many of them in each power of ten as fit. */
function logSteps(logFrom: number, logTo: number): number[] {
  const first = Math.max(-308, Math.floor(logFrom / Math.LN10));
  const last = Math.min(308, Math.ceil(logTo / Math.LN10));
  const powers = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
  const inside = (parts: readonly number[]) =>
    powers.flatMap((power) => parts.map((part) => Number((part * 10 ** power).toPrecision(3))))
      .filter((value) => {
        if (!Number.isFinite(value) || value <= 0) return false;
        const logged = Math.log(value);
        return logged >= logFrom - 1e-12 && logged <= logTo + 1e-12;
      });
  for (const parts of [[1, 2, 5], [1, 3], [1]]) {
    const steps = inside(parts);
    if (steps.length <= MOST_TICKS) return steps;
  }
  const steps = inside([1]);
  const every = Math.ceil(steps.length / MOST_TICKS);
  return steps.filter((_, i) => i % every === 0);
}

/** A scale around the values. A linear one starts at zero unless the values are far from it. */
export function crossScale(values: readonly number[], log: boolean): CrossScale {
  const low = values.length ? Math.min(...values) : 1;
  const high = values.length ? Math.max(...values) : 1;
  if (log) {
    const pad = Math.log(ROOM);
    // Keep the padded log domain inside finite positive doubles so valueAt(0) and valueAt(1) stay finite.
    const logFrom = Math.max(Math.log(Number.MIN_VALUE), Math.log(low) - pad);
    const logTo = Math.min(Math.log(Number.MAX_VALUE), Math.log(high) + pad);
    const span = logTo - logFrom;
    return {
      ticks: logSteps(logFrom, logTo),
      at: (value) => span ? (Math.log(value) - logFrom) / span : 0.5,
      valueAt: (part) => Math.min(Number.MAX_VALUE, Math.exp(logFrom + part * span)),
    };
  }
  const near = (a: number, b: number) => a > 0 && (a < b / 2 || a === b);
  const ticks = valueTicks(near(low, high) ? 0 : low, near(-high, -low) ? 0 : high);
  const [from] = ticks;
  const half = ticks[ticks.length - 1] / 2 - from / 2;
  return {
    ticks,
    at: (value) => half ? (value / 2 - from / 2) / half : 0.5,
    valueAt: (part) => 2 * (from / 2 + part * half),
  };
}

/** The sides of a point where its name can stand, the best one first. */
export const SIDES = ['end', 'start', 'top', 'bottom'] as const;
export type Side = typeof SIDES[number];

/** A name beside a point, or nothing where it has no room. */
export type Beside = Side | undefined;

/**
 * A box on the plot: a place as parts of the plot, the distance of its middle from there in pixels,
 * and half of its size.
 */
interface Box {
  readonly u: number;
  readonly v: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The plot is between these numbers of pixels wide and high. */
export interface Extent {
  readonly width: readonly [least: number, most: number];
  readonly height: readonly [least: number, most: number];
}

type Range = readonly [least: number, most: number];

/** Whether two boxes can touch on one axis, at any size of the plot in the range. */
function near(parts: number, pixels: number, reach: number, [least, most]: Range): boolean {
  const [a, b] = [parts * least + pixels, parts * most + pixels];
  return Math.min(a, b) < reach && Math.max(a, b) > -reach;
}

const touch = (a: Box, b: Box, { width, height }: Extent) =>
  near(a.u - b.u, a.x - b.x, a.w + b.w, width) && near(a.v - b.v, a.y - b.y, a.h + b.h, height);

/** Whether a box stays on the plot at both ends of a range, and so also between them. */
const inside = (part: number, pixels: number, half: number, range: Range) =>
  range.every((size) => {
    const middle = part * size + pixels;
    return middle - half >= 0 && middle + half <= size;
  });

/** The widest name in pixels. The stylesheet shortens a longer one. */
const WIDEST = 168;
const LINE = 8;

/** A width that no font of a theme passes. Signs of Chinese, Japanese and Korean are square. */
export function textWidth(text: string): number {
  const signs = [...text];
  return Math.min(
    signs.reduce((sum, sign) => sum + (sign.codePointAt(0)! > 0x2e7f ? 14 : 7.6), 0),
    WIDEST,
  );
}

export interface CrossPoint {
  readonly u: number;
  readonly v: number;
  readonly name: string;
  /** Names with a focus get their place first. */
  readonly focus: boolean;
}

export interface CrossLabels {
  readonly names: readonly Beside[];
  /** Where the text of each line ends, as a part of the width. */
  readonly lines: readonly (number | undefined)[];
}

/** With more points than this, only the ones with a focus can have a name. */
const MOST_NAMES = 150;
const MOST_FOCUS = 40;

/**
 * Find a free place for the name of each point and the text of each line. A place is free when it
 * touches no point and no other text at any width in the range. The browser then measures nothing.
 *
 * @param dot Half of the size of a point in pixels.
 * @param lines The text of each line, and its height at a part of the width.
 */
export function crossLabels(
  points: readonly CrossPoint[],
  dot: number,
  lines: readonly { readonly label: string; at(part: number): number }[],
  extent: Extent,
): CrossLabels {
  const taken: Box[] = points.map(({ u, v }) => ({ u, v, x: 0, y: 0, w: dot + 1, h: dot + 1 }));
  const free = (box: Box) =>
    inside(box.u, box.x, box.w, extent.width) && inside(box.v, box.y, box.h, extent.height) &&
    !taken.some((other) => touch(box, other, extent));
  // A text stands above its line, as near to the end of the line as it finds room.
  const endsOf = () =>
    lines.map(({ label, at }) => {
      const w = textWidth(label) / 2;
      for (let part = 0.98; part > 0.2; part -= 0.02) {
        const v = at(part);
        if (!Number.isFinite(v)) continue;
        const box = { u: part, v, x: -w - 4, y: LINE + 1, w, h: LINE };
        if (!free(box)) continue;
        taken.push(box);
        return part;
      }
      return undefined;
    });
  const names: Beside[] = points.map(() => undefined);
  const order = points.map((_, i) => i);
  const focused = order.filter((i) => points[i].focus).slice(0, MOST_FOCUS);
  const rest = points.length > MOST_NAMES ? [] : order.filter((i) => !points[i].focus);
  const place = (i: number) => {
    const { u, v, name } = points[i];
    const w = textWidth(name) / 2;
    if (!w) return;
    const beside = dot + 4 + w;
    const above = dot + 2 + LINE;
    const boxes: Readonly<Record<Side, Box>> = {
      end: { u, v, x: beside, y: 0, w, h: LINE },
      start: { u, v, x: -beside, y: 0, w, h: LINE },
      top: { u, v, x: 0, y: above, w, h: LINE },
      bottom: { u, v, x: 0, y: -above, w, h: LINE },
    };
    const side = SIDES.find((side) => free(boxes[side]));
    if (!side) return;
    taken.push(boxes[side]);
    names[i] = side;
  };
  focused.forEach(place);
  const ends = endsOf();
  rest.forEach(place);
  return { names, lines: ends };
}

/** The point that is closest to a place on the plot, or -1 when none is within reach. */
export function closestPoint(
  points: readonly Pick<CrossPoint, 'u' | 'v'>[],
  place: { readonly u: number; readonly v: number },
  size: { readonly width: number; readonly height: number },
  reach: number,
): number {
  let closest = -1;
  let least = reach;
  points.forEach(({ u, v }, i) => {
    const distance = Math.hypot((u - place.u) * size.width, (v - place.v) * size.height);
    if (distance < least) [closest, least] = [i, distance];
  });
  return closest;
}
