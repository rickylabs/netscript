/**
 * The figure of the System Explorer: a body with one branch for each package beside it. The shapes
 * follow the rules of the landing page, and every function returns an SVG path.
 */
import { footOf, type Outline, swell } from '../landing/client/shapes.ts';

const format = (n: number) => String(Math.round(n * 10) / 10);

/** Close an outline from its upper and its lower side. */
function close(upper: Outline, lower: Outline): string {
  return 'M' + [...upper, ...lower.reverse()].map((point) => point.map(format).join(' '))
    .join('L') +
    'Z';
}

/** Numbers from 0 to 1 in even steps, with both ends. */
const steps = (count: number) => Array.from({ length: count + 1 }, (_, i) => i / count);

const BEAD = 5;
const BEAD_FOOT = 9;
/** The end of a branch bends into its bead, so it has more points there. */
const BRANCH_STEPS = [
  ...steps(28).map((t) => t * .95),
  ...steps(10).slice(1).map((t) => .95 + t * .05),
];

/** A branch leaves the trunk level, bends once and ends in its bead. It gets thinner on its way. */
export function branch(x0: number, y0: number, x1: number, y1: number): string {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const upper: Outline = [];
  const lower: Outline = [];
  for (const t of BRANCH_STEPS) {
    const u = 1 - t;
    const bend = 3 * u * u * t * .52 + 3 * u * t * t * .48 + t ** 3;
    const x = x0 + dx * bend;
    const y = y0 + dy * (3 * u * t * t + t ** 3);
    const slopeX = dx * (1.56 * u * u - .24 * u * t + 1.56 * t * t);
    const slopeY = dy * 6 * u * t;
    const length = Math.hypot(slopeX, slopeY) || 1;
    const thin = .85 + .75 * Math.max(0, 1 - t / .6) ** 1.5;
    const half = swell(Math.max(Math.hypot(x1 - x, y1 - y), BEAD * .6), BEAD, thin, BEAD_FOOT);
    const [nx, ny] = [-slopeY / length * half, slopeX / length * half];
    upper.push([x + nx, y + ny]);
    lower.push([x - nx, y - ny]);
  }
  return close(upper, lower);
}

/** Between two branches where they leave the trunk. */
const ROOT = 2.5;
const FOOT = 46;

/** Half of the thickness of a trunk with this many branches. */
export const halfOf = (count: number): number =>
  count && Math.max(1.6, (count - 1) * ROOT / 2 + 1.6);

/** One figure: where the body stands, how long its arms are and how far apart the names. */
export interface Plan {
  readonly center: number;
  readonly arm: number;
  /** How many packages stand on the left and on the right. */
  readonly counts: readonly [number, number];
}

/** The place of a package beside the body. */
export interface Place {
  readonly x: number;
  readonly y: number;
  readonly path: string;
}

export interface Figure {
  readonly height: number;
  readonly middle: number;
  /** The radius of the body. */
  readonly radius: number;
  readonly body: string;
  readonly sides: readonly [readonly Place[], readonly Place[]];
}

/** Lay out the body, the trunk on each side and the branches. */
export function layOut({ center, arm, counts }: Plan): Figure {
  const most = Math.max(...counts, 1);
  const row = Math.min(38, Math.max(24, 536 / most));
  const radius = Math.max(22, halfOf(most) + 9);
  const middle = 44 + most * row / 2;
  // The trunk frays, so its branches leave one after another.
  const fray = (count: number) => Math.min(arm * .4, Math.max(0, count - 1) * 6);
  const reach = (count: number) => count ? footOf(radius, halfOf(count), FOOT) : radius;
  const side = (count: number, sign: number): Place[] =>
    Array.from({ length: count }, (_, i) => {
      const place = i - (count - 1) / 2;
      const out = count < 2 ? 0 : fray(count) * (1 - Math.abs(2 * i / (count - 1) - 1) ** 1.15);
      const [x, y] = [center + sign * arm, middle + place * row];
      const root = center + sign * (reach(count) + out - 6);
      return { x, y, path: branch(root, middle + place * ROOT, x, y) };
    });
  const outline = ([1, -1] as const).map((sign) => {
    const count = counts[sign > 0 ? 1 : 0];
    const end = reach(count);
    const half = (distance: number) =>
      count
        ? swell(distance, radius, halfOf(count), FOOT)
        : Math.sqrt(Math.max(0, radius ** 2 - distance ** 2));
    const near = steps(28).map((t) => end * Math.sin(t * Math.PI / 2));
    const points: Outline = near.map((distance) => [center + sign * distance, half(distance)]);
    if (count > 1) {
      for (const t of steps(12).slice(1)) {
        const distance = end + fray(count) * (1 - (1 - t) ** 1.15);
        points.push([center + sign * distance, Math.max(.8, halfOf(count) * (1 - t))]);
      }
    }
    return points;
  });
  const whole = [...outline[1].reverse(), ...outline[0].slice(1)];
  return {
    height: Math.max(middle * 2 - 24, 200),
    middle,
    radius,
    body: close(
      whole.map(([x, half]) => [x, middle - half]),
      whole.map(([x, half]) => [x, middle + half]),
    ),
    sides: [side(counts[0], -1), side(counts[1], 1)],
  };
}

/** An upright strand from a body through a bead at each of `stops`. */
export function strand(x: number, radius: number, stops: readonly number[]): string {
  const beads = [{ y: radius, r: radius, foot: 16 }, ...stops.map((y) => ({ y, r: 6, foot: 5 }))];
  const right: Outline = [];
  for (const [index, { y, r, foot }] of beads.entries()) {
    const reach = footOf(r, 1, foot);
    for (const sign of [-1, 1]) {
      // The two ends of the strand are round, every other side grows into it.
      const isEnd = index === (sign < 0 ? 0 : beads.length - 1);
      const distances = steps(12).map((t) => (isEnd ? r : reach) * Math.sin(t * Math.PI / 2));
      for (const distance of sign < 0 ? distances.reverse() : distances.slice(1)) {
        const half = isEnd ? Math.sqrt(r * r - distance ** 2) : swell(distance, r, 1, foot);
        right.push([x + half, y + sign * distance]);
      }
    }
  }
  return close(right, right.map(([edge, y]) => [2 * x - edge, y]));
}
