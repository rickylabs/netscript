import type { Mark } from './types.ts';

export interface Point {
  x: number;
  y: number;
}

const n = (value: number): number => Math.round(value * 10) / 10;
const at = (p: Point): string => `${n(p.x)} ${n(p.y)}`;

/** Half of the thickness of a strand. */
const HALF = 1.25;
const TURN = 22;
/** Free space between the tip of an arrow and what it points at. */
export const GAP = 5;

/** A point `along` the direction and `side` to its left. */
type Local = (along: number, side: number) => Point;

function local(from: Point, to: Point): Local {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const [dx, dy] = [(to.x - from.x) / length, (to.y - from.y) / length];
  return (along, side) => ({
    x: from.x + dx * along - dy * side,
    y: from.y + dy * along + dx * side,
  });
}

/** The root of a strand: as wide as `half` on the shape it leaves, then as thin as the strand. */
function root(
  from: Point,
  to: Point,
  half: number,
  length: number,
  inside: number,
  sag = 0,
): string {
  const p = local(from, to);
  const side = (s: number) => [
    p(length * .14 - sag * .4, s * half * .42),
    p(length * .4, s * HALF),
    p(length, s * HALF),
  ];
  const [a, b, c] = side(1);
  const [d, e, f] = side(-1);
  return `M${at(p(-inside - sag, half))}L${at(p(-sag, half))}C${at(a)} ${at(b)} ${at(c)}L${at(f)}C${
    at(e)
  } ${at(d)} ${at(p(-sag, -half))}L${at(p(-inside - sag, -half))}Z`;
}

/** An arrowhead whose back flows into the strand. The tip is at `to`. */
function head(from: Point, to: Point): string {
  const p = local(to, from);
  return `M${at(p(0, 0))}L${at(p(11, 6.5))}Q${at(p(10, 2.2))} ${at(p(15, HALF))}L${
    at(p(15, -HALF))
  }Q${at(p(10, -2.2))} ${at(p(11, -6.5))}Z`;
}

/** Straighten a step of a few pixels: it looks like a mistake. */
export function straighten(points: readonly Point[]): Point[] {
  const path = points.map((p) => ({ ...p }));
  for (let i = path.length - 2; i >= 0; i--) {
    if (Math.abs(path[i].x - path[i + 1].x) < 4) path[i].x = path[i + 1].x;
    if (Math.abs(path[i].y - path[i + 1].y) < 4) path[i].y = path[i + 1].y;
  }
  // A short step between two parallel parts goes, unless it would move an end of the strand.
  for (let i = 1; i + 2 < path.length; i++) {
    const [a, b, c, d] = [path[i - 1], path[i], path[i + 1], path[i + 2]];
    const upright = a.x === b.x && c.x === d.x && b.y === c.y;
    const level = a.y === b.y && c.y === d.y && b.x === c.x;
    const along = upright ? 'x' : 'y';
    if (!(upright || level) || Math.abs(b[along] - c[along]) > 18) continue;
    if (i > 1) a[along] = b[along] = c[along];
    else if (i + 3 < path.length) d[along] = c[along] = b[along];
  }
  return path.filter((p, i) => {
    const [a, b] = [path[i - 1], path[i + 1]];
    if (!a || !b) return true;
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
}

/** The middle line of a strand with round turns. */
function line(path: readonly Point[]): string {
  let d = `M${at(path[0])}`;
  for (let i = 1; i < path.length; i++) {
    const [a, b, c] = [path[i - 1], path[i], path[i + 1]];
    if (!c) return d + `L${at(b)}`;
    const [before, after] = [Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - b.x, c.y - b.y)];
    const turn = Math.min(TURN, before / (i === 1 ? 1 : 2), after / (path[i + 2] ? 2 : 1));
    d += `L${at(local(b, a)(turn, 0))}Q${at(b)} ${at(local(b, c)(turn, 0))}`;
  }
  return d;
}

export interface StrandOptions {
  arrow?: boolean;
  dotted?: boolean;
  /** Half of the width of the root. Without one, the strand only touches what it leaves. */
  root?: number;
  /** Half of the width of the other end when there is no arrow. */
  end?: number;
  /** How far the root reaches into a body of its own colour, so that no gap shows. */
  inside?: number;
  /** How far the outline falls back at the edge of the root. */
  sag?: number;
  /** Dots start a little away: beside a word, which has no outline, or beside a joint. */
  apart?: boolean;
}

/** A strand along a right-angled route. It grows out of its start. */
export function strand(points: readonly Point[], options: StrandOptions = {}): Mark[] {
  const {
    arrow = false,
    dotted = false,
    root: wide = 0,
    end = 0,
    inside = 0,
    sag = 0,
    apart = false,
  } = options;
  const path = straighten(points);
  const marks: Mark[] = [];
  const first = Math.hypot(path[1].x - path[0].x, path[1].y - path[0].y);
  const foot = Math.min(wide * 2, first * .6);
  if (!dotted && wide) {
    marks.push({ t: 'path', c: 'end', d: root(path[0], path[1], wide, foot, inside, sag) });
  }
  const [last, before] = [path.at(-1)!, path.at(-2)!];
  if (arrow) {
    marks.push({ t: 'path', c: 'end', d: head(before, last) });
    path[path.length - 1] = local(last, before)(dotted ? 18 : 12, 0);
  } else if (!dotted && end) {
    marks.push({ t: 'path', c: 'end', d: root(last, before, end, end * 2, 0) });
  }
  if (dotted) path[0] = local(path[0], path[1])(apart ? 7 : 1.4 - sag, 0);
  marks.unshift({ t: 'path', c: dotted ? 'dots' : 'line', d: line(path) });
  return marks;
}
