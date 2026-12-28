/**
 * Four processes, and what they share. A skin around them is one machine. It divides when the
 * target gives every process its own. This is a function from the state of the figure to the source
 * of an SVG, so the server draws the first one.
 */
import { type Machine, PROCESSES } from '../../data/deploy.ts';
import { type Body, disc, type Point, reach, type Root, swell } from '../shapes.ts';

/** A neck that is thinner than this has broken. */
const THIN = 1.2;
/** Sizes on a wide and on a narrow field. */
const WIDE = {
  space: 20,
  skin: 15,
  top: 30,
  database: 52,
  cache: 42,
  toCache: 30,
  toDatabase: 36,
  aside: .3,
  arm: 3.6,
  ring: 5,
  around: 12,
  label: 16,
} as const;
const NARROW = {
  space: 8,
  skin: 5,
  top: 24,
  database: 40,
  cache: 27,
  toCache: 26,
  toDatabase: 32,
  aside: .34,
  arm: 2.6,
  ring: 3.5,
  around: 7,
  label: 13,
} as const;
const LARGEST = 62;
const LINE = 18;

export interface MachineState {
  readonly width: number;
  readonly machines: readonly Machine[];
  /** How far apart the neighbours are, from 0 to 1. */
  readonly apart?: readonly number[];
  /** The machines that were there before, and how much of the change is done. */
  readonly before?: readonly Machine[];
  readonly change?: number;
}

export function drawMachines(
  { width, machines, apart = gapsOf(machines), before = [], change = 1 }: MachineState,
): { height: number; body: string } {
  const isNarrow = width < 520;
  const size = isNarrow ? NARROW : WIDE;

  // The processes stand in columns, and a gap between two machines moves the next ones.
  const gaps = apart.map((share) => share * size.space);
  const column = (width - sum(gaps)) / PROCESSES.length;
  const left = PROCESSES.map((_, index) => index * column + sum(gaps.slice(0, index)));
  const r = Math.min((width - 3 * size.space) / 8 - size.skin, LARGEST);
  const skinR = r + size.skin;
  const y = size.top + skinR;
  const bodies = left.map((x): Body => ({ x: x + column / 2, y, r }));
  const [web, service, jobs, worker] = bodies;
  const cache: Body = {
    x: (jobs.x + worker.x) / 2,
    y: y + skinR + size.toCache + size.cache,
    r: size.cache,
  };
  const database: Body = {
    x: cache.x - column * size.aside,
    y: cache.y + size.cache + size.toDatabase + size.database,
    r: size.database,
  };

  const arm = (from: Body, to: Body, phi?: Root, bend?: number) =>
    `<path class="own" d="${reach(from, to, size.arm, phi, bend)}"/>`;
  const ring = (body: Body, name: string) => disc({ ...body, r: body.r + size.ring }, name);
  const toDatabase = (from: Body) =>
    arm(
      from,
      database,
      .5,
      bendAround(from, database, cache, size.ring + size.arm + size.around),
    );
  const labels = (machines: readonly Machine[], opacity: number) =>
    opacity > .01
      ? machines.map(([name, first, last]) =>
        `<text class="kind" style="opacity:${opacity.toFixed(2)}" x="${
          ((left[first] + left[last] + column) / 2).toFixed(1)
        }" y="${size.label}">${name}</text>`
      ).join('')
      : '';
  const body = [
    `<path class="machine" d="${
      skin(bodies, skinR, apart.map((share) => skinR * (1 - share) ** 2))
    }"/>`,
    labels(before, 1 - change * 2.5),
    labels(machines, change * 2.5 - 1.5),
    arm(web, service),
    ring(service, 'ring'),
    arm(service, jobs),
    ring(jobs, 'ring'),
    arm(service, database),
    toDatabase(jobs),
    toDatabase(worker),
    arm(jobs, cache),
    arm(worker, cache),
    ring(database, 'ring ring--out'),
    ring(cache, 'ring ring--out'),
    disc(database, 'infra'),
    disc(cache, 'infra'),
    ...bodies.map((body) => disc(body, 'own')),
    ...bodies.map((body, index) => writeName(body, PROCESSES[index], 'in', isNarrow)),
    writeName(database, 'PostgreSQL', 'on', isNarrow),
    writeName(cache, 'Redis', 'on', isNarrow),
  ].join('');
  return { height: +(database.y + database.r).toFixed(1), body };
}

/** 1 between two machines, and 0 between two processes of the same one. */
export function gapsOf(machines: readonly Machine[]): number[] {
  return PROCESSES.slice(1).map((_, index) =>
    machines.some(([, first, last]) => first <= index && last > index) ? 0 : 1
  );
}

/** The arms to the database go around the cache. */
function bendAround(from: Body, to: Body, around: Body, space: number): number {
  const share = (around.y - from.y) / (to.y - from.y);
  const side = from.x < around.x ? -1 : 1;
  const distance = (from.x + (to.x - from.x) * share - around.x) * side;
  const missing = Math.max(0, around.r + space - distance);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return -side * missing / (2 * share * (1 - share) * length);
}

/** One or two lines in the middle of a body. */
function writeName({ x, y }: Body, name: string, className: string, isNarrow: boolean): string {
  const lines = isNarrow ? name.split(' ') : [name];
  const long = isNarrow && name.length > 9 && lines.length === 1;
  return lines.map((line, index) =>
    `<text class="${className}${long ? ' long' : ''}" x="${x.toFixed(1)}" y="${
      (y + 5.5 + (index - (lines.length - 1) / 2) * LINE).toFixed(1)
    }">${line}</text>`
  ).join('');
}

/**
 * The outline of the machines around the processes, which stand in a row. `necks` has half of the
 * height between each body and the next one. Where a neck is too thin, a new machine begins.
 */
export function skin(bodies: readonly Body[], r: number, necks: readonly number[]): string {
  const groups: { bodies: Body[]; necks: number[] }[] = [{ bodies: [bodies[0]], necks: [] }];
  for (const [index, neck] of necks.entries()) {
    if (neck > THIN) {
      groups.at(-1)!.bodies.push(bodies[index + 1]);
      groups.at(-1)!.necks.push(neck);
    } else groups.push({ bodies: [bodies[index + 1]], necks: [] });
  }
  return groups.map((group) => skinOf(group.bodies, r, group.necks)).join('');
}

function skinOf(bodies: readonly Body[], r: number, necks: readonly number[]): string {
  const [{ x: first, y }] = bodies;
  const places = [first - r, bodies.at(-1)!.x + r];
  for (const [index, { x }] of bodies.entries()) {
    for (let i = 0; i <= 28; i++) places.push(x - r * Math.cos(Math.PI * i / 28));
    const before = bodies[index - 1];
    if (!before) continue;
    for (let i = 1; i < 14; i++) places.push(before.x + (x - before.x) * i / 14);
  }
  const thickness = (x: number) => {
    const next = bodies.findIndex((body) => body.x >= x);
    const near = next < 0 ? [bodies.length - 1] : next === 0 ? [0] : [next - 1, next];
    return Math.max(...near.map((index) => {
      const distance = x - bodies[index].x;
      const neck = necks[distance < 0 ? index - 1 : index] ?? 0;
      return neck > 0
        ? swell(distance, r, neck, 34 * Math.min(1, neck / 9))
        : Math.sqrt(Math.max(0, r * r - distance * distance));
    }));
  };
  const line = places.sort((a, b) => a - b).map((x): Point => [x, thickness(x)]);
  const side = (points: readonly Point[], sign: number) =>
    points.map(([x, t]) => `${x.toFixed(1)} ${(y + sign * t).toFixed(1)}`).join('L');
  return `M${side(line, -1)}L${side(line.toReversed(), 1)}Z`;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
