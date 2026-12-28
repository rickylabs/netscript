import type { Point } from './strand.ts';

/** The room that something takes, as its four sides. */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** An outline does not go in or out for less than this. */
const STEP = 72;
const LOW = 56;
const ROUND = 30;

interface Band {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * The skin of a group: one outline that follows everything in it. Where the group has nothing at a
 * side, the skin goes in.
 */
export function skin(areas: readonly Area[]): string {
  const bands = inBands(areas);
  for (let again = true; again;) {
    again = false;
    for (const side of ['left', 'right'] as const) {
      const outer = side === 'left' ? Math.min : Math.max;
      bands.forEach((band, i) => {
        for (const next of [bands[i - 1], bands[i + 1]]) {
          if (!next || next[side] === band[side]) continue;
          const step = Math.abs(next[side] - band[side]);
          const low = Math.min(
            heightOf(bands, i, side),
            heightOf(bands, bands.indexOf(next), side),
          );
          if (step >= STEP && low >= LOW) continue;
          next[side] = band[side] = outer(next[side], band[side]);
          again = true;
        }
      });
    }
  }
  const right = bands.flatMap((b) => [{ x: b.right, y: b.top }, { x: b.right, y: b.bottom }]);
  const left = bands.toReversed().flatMap((
    b,
  ) => [{ x: b.left, y: b.bottom }, { x: b.left, y: b.top }]);
  return rounded(corners([...right, ...left]));
}

/** From top to bottom, how far the areas reach to both sides. */
function inBands(areas: readonly Area[]): Band[] {
  const ys = [...new Set(areas.flatMap((a) => [a.top, a.bottom]))].sort((a, b) => a - b);
  const bands: Band[] = [];
  for (let i = 0; i + 1 < ys.length; i++) {
    const [top, bottom] = [ys[i], ys[i + 1]];
    const here = areas.filter((a) => a.top < bottom && a.bottom > top);
    const last = bands.at(-1);
    if (!here.length) {
      if (last) last.bottom = bottom;
      continue;
    }
    bands.push({
      top,
      bottom,
      left: Math.min(...here.map((a) => a.left)),
      right: Math.max(...here.map((a) => a.right)),
    });
  }
  return bands;
}

/** The height over which a side stays where it is. */
function heightOf(bands: readonly Band[], at: number, side: 'left' | 'right'): number {
  let [first, last] = [at, at];
  while (bands[first - 1]?.[side] === bands[at][side]) first--;
  while (bands[last + 1]?.[side] === bands[at][side]) last++;
  return bands[last].bottom - bands[first].top;
}

/** The points where the outline turns. */
function corners(points: readonly Point[]): Point[] {
  const own = points.filter((p, i) => {
    const before = points.at(i - 1)!;
    return p.x !== before.x || p.y !== before.y;
  });
  return own.filter((p, i) => {
    const [a, b] = [own.at(i - 1)!, own[(i + 1) % own.length]];
    return !(a.x === p.x && p.x === b.x) && !(a.y === p.y && p.y === b.y);
  });
}

const n = (value: number): number => Math.round(value * 10) / 10;

function rounded(points: readonly Point[]): string {
  const parts = points.map((p, i) => {
    const [a, b] = [points.at(i - 1)!, points[(i + 1) % points.length]];
    const far = (q: Point): number => Math.hypot(q.x - p.x, q.y - p.y);
    const r = Math.min(ROUND, far(a) / 2, far(b) / 2);
    const on = (q: Point, by: number): string =>
      `${n(p.x + (q.x - p.x) / far(q) * by)} ${n(p.y + (q.y - p.y) / far(q) * by)}`;
    return `${i ? 'L' : 'M'}${on(a, r)}C${on(a, r * .45)} ${on(b, r * .45)} ${on(b, r)}`;
  });
  return `${parts.join('')}Z`;
}
