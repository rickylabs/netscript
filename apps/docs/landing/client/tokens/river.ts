/**
 * The way of the values: a stream from each source, one body, and a stream to each file. This is a
 * function from the state of the figure to the source of an SVG, so the server draws the first one.
 */
import { clamp, smooth } from '../motion.ts';
import { disc, footOf, type Outline, outline, type Point, swell } from '../shapes.ts';

/** The sizes of the page around the drawing. The stylesheet has the same ones. */
export const RIVER = {
  wide: { from: 132, to: 316, row: 78, gap: 24 },
  narrow: { names: 48, body: 176, list: 284, row: 64, dot: 14, edge: 6 },
} as const;

/** The round body, how far a stream goes into it, and the hollow where they meet. */
const BODY = { r: 45, inside: 12, foot: 26, fan: 1.9 } as const;
const STREAM = { quiet: .75, own: 3.2, out: 2 } as const;
const STOP = { quiet: 3, own: 6.5, end: 5, foot: 10 } as const;
/** What runs along a stream after a choice. */
const DROP = { r: 7, foot: 9 } as const;
/** The parts of the way: in, through the body, and out. */
const IN = .42;
const OUT = .52;

export interface RiverState {
  readonly width: number;
  readonly narrow: boolean;
  readonly targets: number;
  /** How much each source is the current one, from 0 to 1. */
  readonly weights: readonly number[];
  /** Where the drop is on its way, from 0 to 1. */
  readonly way?: number;
}

/** A way through four points, and the distance of each step from its start. */
interface Course {
  readonly points: readonly (readonly [x: number, y: number, dx: number, dy: number])[];
  readonly at: readonly number[];
  readonly length: number;
}

export function drawRiver(
  { width, narrow, targets, weights, way = 0 }: RiverState,
): { height: number; body: string } {
  const { sources, ends, middle, half, height } = narrow
    ? layNarrow(width, weights.length, targets)
    : layWide(width, weights.length, targets);
  const drop = way > 0 && way < 1 ? way : undefined;
  const full = drop === undefined ? 0 : Math.max(0, 1 - Math.abs(drop - (IN + OUT) / 2) / .12);

  const quiet = sources.map((course) =>
    stream(course, STREAM.quiet, { stops: [[0, STOP.quiet]], name: 'river__quiet' })
  );
  const own = weights.map((weight, index) =>
    weight < .02 ? '' : stream(sources[index], STREAM.own * weight, {
      stops: [[0, STOP.own * weight]],
      drop: drop !== undefined && weight > .5 ? drop / IN : undefined,
      size: weight,
      into: 'end',
      flat: narrow,
    })
  );
  const out = ends.map(({ course, stops }) =>
    stream(course, STREAM.out, {
      stops: stops.map((at) => [at, STOP.end]),
      drop: drop === undefined ? undefined : (drop - OUT) / (1 - OUT),
      into: 'start',
    })
  );
  const r = BODY.r + 3 * smooth(full);
  const body = `<rect x="${(middle[0] - half).toFixed(1)}" y="${(middle[1] - r).toFixed(1)}" ` +
    `width="${(2 * half).toFixed(1)}" height="${(2 * r).toFixed(1)}" rx="${r.toFixed(1)}"/>`;
  return { height, body: [...quiet, ...own, ...out, body].join('') };
}

interface Layout {
  readonly sources: readonly Course[];
  /** The streams that leave the body, and where the files are along them. */
  readonly ends: readonly { readonly course: Course; readonly stops: readonly number[] }[];
  readonly middle: Point;
  /** Half of the length of the body. */
  readonly half: number;
  readonly height: number;
}

function layWide(width: number, count: number, targets: number): Layout {
  const { from, to, row, gap } = RIVER.wide;
  const height = Math.max(count, targets) * row;
  const [left, right] = [from + gap, width - to - gap];
  const middle: Point = [(left + right) / 2, height / 2];
  const half = clamp((right - left) * .27, 168, 214);

  // Each end of the body is half of a circle, and the streams leave it like rays.
  const way = (index: number, of: number, side: 1 | -1): [Point, Point, Point, Point] => {
    const angle = of > 1 ? (index / (of - 1) - .5) * BODY.fan : 0;
    const [dx, dy] = [side * Math.cos(angle), Math.sin(angle)];
    const x = middle[0] + side * (half - BODY.r) + dx * (BODY.r - BODY.inside);
    const y = middle[1] + dy * (BODY.r - BODY.inside);
    const far = Math.abs((side < 0 ? left : right) - x);
    const name: Point = [side < 0 ? left : right, (index + .5) * height / of];
    return [
      [x, y],
      [x + dx * far * .44, y + dy * far * .44],
      [name[0] - side * far * .5, name[1]],
      name,
    ];
  };
  return {
    middle,
    half,
    height,
    sources: Array.from({ length: count }, (_, index) => {
      const [body, a, b, name] = way(index, count, -1);
      return course(name, b, a, body);
    }),
    ends: Array.from({ length: targets }, (_, index) => {
      const out = course(...way(index, targets, 1));
      return { course: out, stops: [out.length] };
    }),
  };
}

function layNarrow(width: number, count: number, targets: number): Layout {
  const { names, body, list, row, dot, edge } = RIVER.narrow;
  const middle: Point = [width / 2, body];
  const half = width / 2;
  const top = names + STOP.own;
  const sources = Array.from({ length: count }, (_, index) => {
    const x = (index + .5) * width / count;
    const to: Point = [middle[0] + (x - middle[0]) * .87, body - BODY.r + BODY.inside];
    const high = to[1] - top;
    return course([x, top], [x, top + high * .3], [to[0], to[1] - high * .7], to);
  });
  // The way out runs down along the list, and each file is a place on it.
  const last = list + (targets - 1) * row + dot;
  const angle = Math.PI * .64;
  const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
  const deep = BODY.r - BODY.inside;
  const from: Point = [BODY.r + dx * deep, body + dy * deep];
  const turn: Point = [edge, list - 6];
  const { points, at, length } = course(
    from,
    [from[0] + dx * 32, from[1] + dy * 32],
    [edge, turn[1] - 24],
    turn,
  );
  const steps = 90;
  const rest = (last - turn[1]) / steps;
  const way: Course = {
    points: [
      ...points,
      ...Array.from({ length: steps }, (_, i) => [edge, turn[1] + rest * (i + 1), 0, 1] as const),
    ],
    at: [...at, ...Array.from({ length: steps }, (_, i) => length + rest * (i + 1))],
    length: length + last - turn[1],
  };
  return {
    middle,
    half,
    height: list + targets * row,
    sources,
    ends: [{
      course: way,
      stops: Array.from({ length: targets }, (_, index) => way.length - index * row),
    }],
  };
}

function course(a: Point, b: Point, c: Point, d: Point): Course {
  const steps = 120;
  const points: [number, number, number, number][] = [];
  const at: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const place = (axis: 0 | 1) =>
      u ** 3 * a[axis] + 3 * u * u * t * b[axis] + 3 * u * t * t * c[axis] + t ** 3 * d[axis];
    const turn = (axis: 0 | 1) =>
      u * u * (b[axis] - a[axis]) + 2 * u * t * (c[axis] - b[axis]) + t * t * (d[axis] - c[axis]);
    const [x, y, dx, dy] = [place(0), place(1), turn(0), turn(1)];
    const long = Math.hypot(dx, dy) || 1;
    const before = points.at(-1);
    at.push(before ? at.at(-1)! + Math.hypot(x - before[0], y - before[1]) : 0);
    points.push([x, y, dx / long, dy / long]);
  }
  return { points, at, length: at.at(-1)! };
}

interface StreamOptions {
  /** Bodies on it: the distance from its start, and the radius. */
  readonly stops: readonly (readonly [at: number, r: number])[];
  /** Where the drop is, from 0 to 1. */
  readonly drop?: number;
  readonly size?: number;
  /** The end that opens into the large body. */
  readonly into?: 'start' | 'end';
  /** It meets the body on its long side. */
  readonly flat?: boolean;
  readonly name?: string;
}

function stream(
  { points, at, length }: Course,
  half: number,
  { stops, drop, size = 1, into, flat, name = '' }: StreamOptions,
): string {
  const runs = drop !== undefined && drop > 0 && drop < 1;
  // The drop comes out of the body and melts into the next one.
  const r = runs ? half + (DROP.r - half) * size * Math.min(1, 6 * drop!, 6 * (1 - drop!)) : half;
  const wide = at.map((distance) =>
    Math.max(
      half,
      into
        ? mouth(into === 'start' ? distance : length - distance, half, BODY.foot * size, flat)
        : 0,
      ...stops.map(([place, radius]) => swell(distance - place, radius, half, STOP.foot)),
      runs ? swell(distance - drop! * length, r, half, DROP.foot) : 0,
    )
  );
  const over: Outline = points.map(([x, y, dx, dy], i) => [x - dy * wide[i], y + dx * wide[i]]);
  const under: Outline = points.map(([x, y, dx, dy], i) => [x + dy * wide[i], y - dx * wide[i]]);
  // A body at an end is a whole one.
  const caps = stops.filter(([place]) => place < 1 || place > length - 1).map(([place, radius]) => {
    const [x, y] = points.at(place < 1 ? 0 : -1)!;
    return disc({ x, y, r: radius }, name);
  });
  return `<path class="${name}" d="${outline([...over, ...under.reverse()])}"/>${caps.join('')}`;
}

/** Half of the thickness where a stream opens into the body, at a distance from its end in there. */
function mouth(distance: number, half: number, foot: number, flat = false): number {
  if (flat) {
    const round = foot * .6;
    const free = clamp(distance - BODY.inside, 0, round);
    return half + round - Math.sqrt(round ** 2 - (round - free) ** 2);
  }
  // Inside of the round end the stream stays as wide as where it meets it.
  const meets = footOf(BODY.r, half, foot) * BODY.r / (BODY.r + foot);
  return swell(Math.max(meets, distance + BODY.r - BODY.inside), BODY.r, half, foot);
}
