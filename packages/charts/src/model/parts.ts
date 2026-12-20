import { sumOf } from './figure-rows.ts';

/** A rectangle as parts of the box around it. */
export interface Tile {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** A circle, and the box around all of them, in the same unit. */
export interface Circle {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/** The places of the shares that have an area, the largest one first. */
function largestFirst(shares: readonly number[]): number[] {
  return shares.map((_, i) => i).filter((i) => shares[i] > 0)
    .sort((a, b) => shares[b] - shares[a]);
}

/**
 * Rectangles with the area of each share, as close to squares as they get. A share of zero has
 * none.
 *
 * @param ratio The width of the whole box divided by its height.
 */
export function tilesOf(shares: readonly number[], ratio: number): (Tile | undefined)[] {
  const tiles: (Tile | undefined)[] = shares.map(() => undefined);
  let x = 0;
  let y = 0;
  let width = ratio;
  let height = 1;
  let row: number[] = [];
  const area = (i: number) => shares[i] * ratio;
  const areaOf = (members: readonly number[]) => sumOf(members.map(area));
  /** How far the least square member of a row is from a square. */
  const worst = (members: readonly number[]) => {
    const depth = areaOf(members) / Math.min(width, height);
    return Math.max(...members.map((i) => Math.max(area(i) / depth ** 2, depth ** 2 / area(i))));
  };
  const place = () => {
    const tall = width >= height;
    const depth = areaOf(row) / (tall ? height : width);
    let at = tall ? y : x;
    for (const i of row) {
      const length = area(i) / depth;
      tiles[i] = tall
        ? { x: x / ratio, y: at, w: depth / ratio, h: length }
        : { x: at / ratio, y, w: length / ratio, h: depth };
      at += length;
    }
    if (tall) {
      x += depth;
      width -= depth;
    } else {
      y += depth;
      height -= depth;
    }
    row = [];
  };
  for (const i of largestFirst(shares)) {
    if (row.length && worst([...row, i]) > worst(row)) place();
    row.push(i);
  }
  if (row.length) place();
  return tiles;
}

/** The space between two circles. */
const SPACE = 0.03;

/**
 * Circles with the area of each share. Each next one touches two others, as near to the largest one
 * as it fits. A share of zero has none.
 */
export function circlesOf(
  shares: readonly number[],
): {
  readonly circles: readonly (Circle | undefined)[];
  readonly width: number;
  readonly height: number;
} {
  const placed: Circle[] = [];
  const order = largestFirst(shares);
  const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  for (const i of order) {
    const r = Math.sqrt(shares[i]);
    const [first] = placed;
    let best: Circle = { x: 0, y: 0, r };
    let cost = Infinity;
    if (placed.length === 1) {
      const away = first.r + r + SPACE;
      best = { x: away * 0.81, y: away * -0.58, r };
    }
    for (const [n, a] of placed.entries()) {
      for (const b of placed.slice(0, n)) {
        const toA = a.r + r + SPACE;
        const toB = b.r + r + SPACE;
        const apart = distance(a, b);
        if (apart > toA + toB) continue;
        const along = (toA ** 2 - toB ** 2 + apart ** 2) / (2 * apart);
        const beside = Math.sqrt(Math.max(0, toA ** 2 - along ** 2));
        const ux = (b.x - a.x) / apart;
        const uy = (b.y - a.y) / apart;
        for (const side of [1, -1]) {
          const x = a.x + ux * along - side * uy * beside;
          const y = a.y + uy * along + side * ux * beside;
          if (placed.some((other) => distance(other, { x, y }) < other.r + r + SPACE - 0.005)) {
            continue;
          }
          // The place to the right of the largest circle makes the whole wider than high.
          const far = distance({ x, y }, { x: first.r * 0.9, y: 0 });
          if (far < cost) [best, cost] = [{ x, y, r }, far];
        }
      }
    }
    placed.push(best);
  }
  const edge = (side: (circle: Circle) => number) => placed.map(side);
  const left = Math.min(0, ...edge(({ x, r }) => x - r));
  const top = Math.min(0, ...edge(({ y, r }) => y - r));
  const circles: (Circle | undefined)[] = shares.map(() => undefined);
  order.forEach((i, n) => {
    const { x, y, r } = placed[n];
    circles[i] = { x: x - left, y: y - top, r };
  });
  return {
    circles,
    width: Math.max(0, ...edge(({ x, r }) => x + r)) - left,
    height: Math.max(0, ...edge(({ y, r }) => y + r)) - top,
  };
}

/**
 * Divide a number of cells. The sum is exact, and every share above zero has a cell as long as there
 * are enough of them.
 */
export function cellsOf(shares: readonly number[], cells: number): number[] {
  const exact = shares.map((share) => share * cells);
  const order = largestFirst(shares);
  const floor = order.length <= cells ? 1 : 0;
  const counts = exact.map((count) => count > 0 ? Math.max(floor, Math.round(count)) : 0);
  // One cell at a time goes to or comes from the share that it changes least.
  for (let left = order.length ? cells - sumOf(counts) : 0; left; left -= Math.sign(left)) {
    const step = Math.sign(left);
    const free = order.filter((i) => step > 0 || counts[i] > floor);
    if (!free.length) break;
    const off = (i: number) => (exact[i] - counts[i]) * step;
    counts[free.reduce((best, i) => off(i) > off(best) ? i : best)] += step;
  }
  return counts;
}
