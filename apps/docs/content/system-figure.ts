/**
 * The system view of the documentation hub: eight bodies, one for each group of packages, and an
 * arm for each package that ends in a bead beside its name.
 *
 * Every function returns numbers or an SVG path and knows nothing about the page. The server draws
 * the figure with them and the island draws the arms of the chosen package. The outlines follow the
 * landing page: an arm grows out of its own body, and it stands on another body with a hollow foot.
 */
import { type Body, curve, footOf, type Line, type Point } from '../landing/client/shapes.ts';

export const FIGURE_WIDTH = 848;
/** A name is a press area of the whole row: 24 px, without a gap to the next one. */
export const ROW = 24;
const GROUP_GAP = 9;
const EDGE = 8;
/** Between the ink of an arm and the pale body on which it stands. */
const AIR = 2.2;
const FOOT = 7;

type Side = -1 | 1;

/** Where the names and the bodies stand. For no package do two of its trunks cross. */
const COLUMNS: readonly (readonly [side: Side, x: number, groups: readonly string[]])[] = [
  [-1, 202, ['Background', 'Web', 'AI', 'Messages']],
  [1, 646, ['Services', 'Data', 'Operations', 'Identity']],
];
const CENTERS: Readonly<Record<string, Point>> = {
  Services: [482, 68],
  Background: [356, 140],
  Data: [532, 233],
  Web: [318, 353],
  Operations: [538, 422],
  AI: [314, 482],
  Messages: [360, 607],
  Identity: [492, 599],
};
/** How far the middle of a trunk stands beside the straight line, seen from the first name. */
const BENDS: Readonly<Record<string, number>> = {
  'Services|Web': -.03,
  'Operations|Services': -.19,
  'Data|Identity': .16,
  'Identity|Services': -.11,
  'Messages|Web': .16,
  'Background|Messages': -.06,
  'AI|Services': .04,
};
/** The packages with the most connections stand first, so a search shows them in a low window. */
const FIRST: Readonly<Record<string, readonly string[]>> = {
  Data: [
    'database',
    'kv',
    'database-drizzle',
    'database-drizzle-postgres',
    'database-drizzle-mysql',
  ],
  Operations: ['telemetry', 'cli', 'logger', 'aspire', 'devtools-core', 'runtime-config'],
};

export interface FigureGroup {
  readonly name: string;
  readonly packages: readonly string[];
}

/** The place of a package: its bead and which arm of its body it is. */
export interface Place {
  readonly x: number;
  readonly y: number;
  readonly side: Side;
  readonly group: string;
  readonly index: number;
  readonly count: number;
}

export interface SystemFigure {
  readonly height: number;
  /** The packages of each group from top to bottom, in the order of the two columns. */
  readonly columns: readonly (readonly string[])[];
  readonly places: ReadonlyMap<string, Place>;
  readonly bodies: ReadonlyMap<string, Body>;
}

/** The packages of a group in the order of the figure. */
export function inFigureOrder({ name, packages }: FigureGroup): readonly string[] {
  const first = FIRST[name] ?? [];
  const place = (id: string) => first.includes(id) ? first.indexOf(id) : first.length;
  return packages.toSorted((a, b) => place(a) - place(b));
}

/** Lay out the bodies, the beads and the names. A group without a place stops the build. */
export function layOutSystem(groups: readonly FigureGroup[]): SystemFigure {
  const known = new Map(groups.map((group) => [group.name, group]));
  const places = new Map<string, Place>();
  const bodies = new Map<string, Body>();
  let height = 0;
  const columns = COLUMNS.map(([side, x, names]) => {
    let y = EDGE;
    const column = names.flatMap((name) => {
      const group = known.get(name);
      if (!group) {
        throw new Error(`The system view has a place for ${name}, which has no packages.`);
      }
      known.delete(name);
      const [cx, cy] = CENTERS[name];
      bodies.set(name, { x: cx, y: cy, r: 15 * Math.sqrt(group.packages.length) });
      const ids = inFigureOrder(group);
      for (const [index, id] of ids.entries()) {
        places.set(id, { x, y: y + ROW / 2, side, group: name, index, count: ids.length });
        y += ROW;
      }
      y += GROUP_GAP;
      return ids;
    });
    height = Math.max(height, y - GROUP_GAP + EDGE);
    return column;
  });
  if (known.size) {
    throw new Error(`The system view has no place for the group ${[...known.keys()].join(', ')}.`);
  }
  return { height, columns, places, bodies };
}

/** Writes a path with numbers of one decimal, each from the last point that it has written. */
class Pen {
  #x = 0;
  #y = 0;
  path = '';

  #add(command: string, points: readonly Point[], before = ''): this {
    const [x, y] = [this.#x, this.#y];
    const numbers = points.map((point) => {
      this.#x = Math.round(point[0] * 10) / 10;
      this.#y = Math.round(point[1] * 10) / 10;
      return `${short(this.#x - x)} ${short(this.#y - y)}`;
    });
    this.path += command + before + numbers.join(' ');
    return this;
  }
  move = (to: Point): this => this.#add('m', [to]);
  line = (to: Point): this => this.#add('l', [to]);
  curve = (a: Point, b: Point, to: Point): this => this.#add('c', [a, b, to]);
  arc = (r: number, isLarge: boolean, sweep: boolean, to: Point): this =>
    this.#add('a', [to], `${short(r)} ${short(r)} 0 ${Number(isLarge)} ${Number(sweep)} `);
  close(): string {
    return this.path + 'z';
  }
}

const short = (n: number) => String(Math.round(n * 10) / 10).replace(/^(-?)0\./, '$1.');

/** The point beside a line at the distance `half`: above it for 1 and below it for -1. */
const beside = (line: Line, t: number, half: number, side: Side): Point => {
  const [x, y, dx, dy] = line(t);
  return [x - dy * half * side, y + dx * half * side];
};

/** Follow one side of an arm through `stops` with cubic curves that keep its slope. */
function follow(pen: Pen, at: (t: number) => Point, stops: readonly number[]): void {
  const slope = (t: number, sign: number): Point => {
    const step = 1e-3 * sign;
    const [a, b] = [at(t), at(t + step)];
    return [(b[0] - a[0]) / step, (b[1] - a[1]) / step];
  };
  for (const [i, to] of stops.entries()) {
    if (!i) continue;
    const from = stops[i - 1];
    const third = (to - from) / 3;
    const [p, q] = [at(from), at(to)];
    // The slope is read towards the inside of the piece, because it can jump at a stop.
    const [u, v] = [slope(from, Math.sign(third)), slope(to, -Math.sign(third))];
    pen.curve(
      [p[0] + u[0] * third, p[1] + u[1] * third],
      [q[0] - v[0] * third, q[1] - v[1] * third],
      q,
    );
  }
}

/** One side of the root of an arm: it leaves the body on its tangent and ends along the arm. */
function rootOf(
  body: Body,
  line: Line,
  length: number,
  reach: number,
  half: number,
  phi: number,
  side: Side,
): readonly [from: Point, a: Point, b: Point, to: Point] {
  const [ex, ey] = line(Math.min(1, body.r / length));
  const angle = Math.atan2(ey - body.y, ex - body.x) + side * phi;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const from: Point = [body.x + body.r * cos, body.y + body.r * sin];
  const [, , dx, dy] = line(reach / length);
  const to = beside(line, reach / length, half, side);
  const pull = Math.hypot(to[0] - from[0], to[1] - from[1]) / 2;
  return [
    from,
    [from[0] + side * sin * pull, from[1] - side * cos * pull],
    [to[0] - dx * pull, to[1] - dy * pull],
    to,
  ];
}

/** The two sides of a hollow foot. The edge between them follows the body. */
function footOn(body: Body, line: Line, length: number, reach: number, half: number, phi: number) {
  const [left, right] = ([1, -1] as const)
    .map((side) => rootOf(body, line, length, reach, half, phi, side));
  const turn = (left[0][0] - body.x) * (right[0][1] - body.y) -
    (left[0][1] - body.y) * (right[0][0] - body.x);
  return { left, right, r: body.r, isClockwise: turn > 0 };
}

/** The end of an arm: it comes in level, swells into a bead and goes back on its other side. */
function bead(pen: Pen, x: number, y: number, r: number, half: number, side: Side): void {
  const end = footOf(r, half, FOOT);
  const out = end * r / (r + FOOT);
  const high = Math.sqrt(r * r - out * out);
  // The arm runs to the right for 1, and its first side is then the lower one.
  pen.arc(FOOT, false, true, [x - side * out, y + side * high])
    .arc(r, true, false, [x - side * out, y - side * high])
    .arc(FOOT, false, true, [x - side * end, y - side * half]);
}

/** The middle line of the arm of a package, and how far on it the bead begins. */
function armOf(figure: SystemFigure, id: string, from: number, r: number, half: number) {
  const { x, y, side, group, index, count } = figure.places.get(id)!;
  const body = figure.bodies.get(group)!;
  const spread = Math.min(1.15, .19 * (count - 1));
  const angle = count > 1 ? (index / (count - 1) - .5) * 2 * spread : 0;
  const [cos, sin] = [side * Math.cos(angle), Math.sin(angle)];
  const [x0, y0] = [body.x + cos * from, body.y + sin * from];
  const wide = Math.abs(x - x0);
  const a: Point = [x0 + cos * wide * .42, y0 + sin * wide * .42 + (y - y0) * .12];
  const b: Point = [x - side * wide * .56, y];
  const line: Line = (t) => {
    const u = 1 - t;
    const at = (i: 0 | 1, p: number, q: number) =>
      u * u * u * p + 3 * u * u * t * a[i] + 3 * u * t * t * b[i] + t * t * t * q;
    const slope = (i: 0 | 1, p: number, q: number) =>
      u * u * (a[i] - p) + 2 * u * t * (b[i] - a[i]) + t * t * (q - b[i]);
    const [dx, dy] = [slope(0, x0, x), slope(1, y0, y)];
    const length = Math.hypot(dx, dy) || 1;
    return [at(0, x0, x), at(1, y0, y), dx / length, dy / length];
  };
  const end = x - side * footOf(r, half, FOOT);
  let [low, high] = [0, 1];
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if ((line(middle)[0] - end) * side < 0) low = middle;
    else high = middle;
  }
  return { body, line, last: low, cos, sin, x, y, side };
}

/** Where the root of an arm has reached the thickness of the arm. */
const ROOT_END = .32;

/** The arm of a package in the colour of its own body. It grows out of the body without a seam. */
export function armPath(figure: SystemFigure, id: string, isInk: boolean): string {
  const [half, r] = isInk ? [.95, 5.8] : [.6, 3.4];
  const { group } = figure.places.get(id)!;
  const { line, last, x, y, side } = armOf(figure, id, figure.bodies.get(group)!.r - 4, r, half);
  const thick = (t: number) => half + 3.6 * Math.max(0, 1 - t / ROOT_END) ** 2;
  const pen = new Pen().move(beside(line, 0, thick(0), 1));
  const stops = [0, ROOT_END / 2, ROOT_END, (ROOT_END + last) / 2, last];
  follow(pen, (t) => beside(line, t, thick(t), 1), stops);
  bead(pen, x, y, r, half, side);
  follow(pen, (t) => beside(line, t, thick(t), -1), stops.toReversed());
  return pen.close();
}

/** The arm of a connected package in ink. It stands on its pale body with a hollow foot. */
export function standingArmPath(figure: SystemFigure, id: string): string {
  const [half, r] = [.95, 5.8];
  const { group } = figure.places.get(id)!;
  const own = figure.bodies.get(group)!;
  const body = { ...own, r: own.r + AIR };
  const from = body.r + 11;
  const { line, last, cos, sin, x, y, side } = armOf(figure, id, from, r, half);
  const ray: Line = (t) => [body.x + cos * t * from, body.y + sin * t * from, cos, sin];
  const foot = footOn(body, ray, from, from, half, 6.4 / body.r);
  const pen = new Pen().move(foot.left[0]).curve(foot.left[1], foot.left[2], foot.left[3]);
  const stops = [0, last / 3, last * 2 / 3, last];
  follow(pen, (t) => beside(line, t, half, 1), stops);
  bead(pen, x, y, r, half, side);
  follow(pen, (t) => beside(line, t, half, -1), stops.toReversed());
  pen.curve(foot.right[2], foot.right[1], foot.right[0]);
  return pen.arc(foot.r, false, !foot.isClockwise, foot.left[0]).close();
}

/** The middle line of the trunk between two groups. It is the same line from both ends. */
export function trunkLine(figure: SystemFigure, from: string, to: string): [Line, number] {
  const isTurned = from > to;
  const bend = BENDS[isTurned ? `${to}|${from}` : `${from}|${to}`] ?? 0;
  return curve(figure.bodies.get(from)!, figure.bodies.get(to)!, isTurned ? -bend : bend);
}

/** Half of the thickness of a trunk with so many connections. */
export const trunkHalf = (count: number): number => 1 + Math.sqrt(count) * .6;

/**
 * The trunk from the body of the chosen package to another body. It is as thick as the number of
 * connections of the package that run in it.
 */
export function trunkPath(figure: SystemFigure, from: string, to: string, count: number): string {
  const half = trunkHalf(count);
  const phi = .18 + Math.sqrt(count) * .07;
  const [own, other] = [figure.bodies.get(from)!, figure.bodies.get(to)!];
  const [a, b] = [{ ...own, r: own.r - 1 }, { ...other, r: other.r + AIR }];
  const [line, length] = trunkLine(figure, from, to);
  const back: Line = (t) => {
    const [x, y, dx, dy] = line(1 - t);
    return [x, y, -dx, -dy];
  };
  const free = (length - a.r - b.r) / 2;
  const near = Math.min(a.r * 1.6, a.r + free);
  const far = Math.min(b.r + 11 + half * 2, b.r + free);
  const [left, right] = ([1, -1] as const)
    .map((side) => rootOf(a, line, length, near, half, phi, side));
  const foot = footOn(b, back, length, far, half, (half + 6) / b.r);
  const [first, last] = [near / length, 1 - far / length];
  const stops = [first, (first + last) / 2, last];
  const pen = new Pen().move([a.x, a.y]).line(left[0]).curve(left[1], left[2], left[3]);
  follow(pen, (t) => beside(line, t, half, 1), stops);
  // Seen from the other body the sides are swapped.
  pen.curve(foot.right[2], foot.right[1], foot.right[0]);
  pen.arc(foot.r, false, !foot.isClockwise, foot.left[0]);
  pen.curve(foot.left[1], foot.left[2], foot.left[3]);
  follow(pen, (t) => beside(line, t, half, -1), stops.toReversed());
  return pen.curve(right[2], right[1], right[0]).close();
}

/**
 * A bead of an upright strand. With `above` and `below` it grows out of the line that comes from
 * the bead before it and runs to the next one.
 */
export function beadPath(
  x: number,
  y: number,
  r: number,
  { above, below, half = .9 }: { above: boolean; below: boolean; half?: number },
): string {
  const end = footOf(r, half, FOOT);
  const out = end * r / (r + FOOT);
  const high = Math.sqrt(r * r - out * out);
  const pen = new Pen();
  if (above) pen.move([x + half, y - end]).arc(FOOT, false, false, [x + high, y - out]);
  else pen.move([x, y - r]).arc(r, false, true, [x + r, y]);
  if (below) {
    pen.arc(r, false, true, [x + high, y + out]).arc(FOOT, false, false, [x + half, y + end])
      .line([x - half, y + end]).arc(FOOT, false, false, [x - high, y + out]);
  } else pen.arc(r, false, true, [x, y + r]);
  if (above) {
    pen.arc(r, false, true, [x - high, y - out]).arc(FOOT, false, false, [x - half, y - end]);
  } else pen.arc(r, false, true, [x - r, y]).arc(r, false, true, [x, y - r]);
  return pen.close();
}
