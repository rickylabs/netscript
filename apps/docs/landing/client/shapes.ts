/**
 * The shapes of the landing page: bodies, the arms between them, and strands that swell.
 *
 * Every function returns an SVG path and knows nothing about the page, so a test can check it.
 */

export type Point = readonly [x: number, y: number];

/** A round body. `phi` is how wide the root of an arm is on it, as an angle from the arm. */
export interface Body {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly phi?: number;
}

/** How wide the root of an arm is: the same on both sides, or one angle for each side. */
export type Root = number | readonly [number, number];

/** A place on the middle line of an arm with its direction. `t` runs from 0 to 1. */
export type Line = (t: number) => readonly [x: number, y: number, dx: number, dy: number];

export type Outline = (readonly number[])[];

/** The middle line between two bodies and its length. `bend` moves its middle to one side. */
export function curve(a: Body, b: Body, bend = 0): [line: Line, length: number] {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const cx = (a.x + b.x) / 2 - dy * bend;
  const cy = (a.y + b.y) / 2 + dx * bend;
  const line: Line = (t) => {
    const u = 1 - t;
    const tx = u * (cx - a.x) + t * (b.x - cx);
    const ty = u * (cy - a.y) + t * (b.y - cy);
    const length = Math.hypot(tx, ty) || 1;
    return [
      u * u * a.x + 2 * u * t * cx + t * t * b.x,
      u * u * a.y + 2 * u * t * cy + t * t * b.y,
      tx / length,
      ty / length,
    ];
  };
  return [line, Math.hypot(dx, dy) || 1];
}

/** Add the points of a cubic curve without its start. */
function addCubic(out: Outline, p: Point, q: Point, r: Point, s: Point, steps: number): void {
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    out.push([
      a * p[0] + b * q[0] + c * r[0] + d * s[0],
      a * p[1] + b * q[1] + c * r[1] + d * s[1],
    ]);
  }
}

/**
 * One side of the root of an arm. It leaves the body on its tangent and ends along the arm, at the
 * distance `reach` from the middle of the body, where the arm is `half` wide on each side.
 */
export function root(
  body: Body,
  line: Line,
  length: number,
  reach: number,
  half: number,
  phi: number,
  side: 1 | -1,
): Outline {
  const [ex, ey] = line(Math.min(1, body.r / length));
  const angle = Math.atan2(ey - body.y, ex - body.x) + side * phi;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const from: Point = [body.x + body.r * cos, body.y + body.r * sin];
  const [x, y, dx, dy] = line(reach / length);
  const to: Point = [x - dy * half * side, y + dx * half * side];
  const pull = Math.hypot(to[0] - from[0], to[1] - from[1]) / 2;
  const out: Outline = [[body.x, body.y], from];
  addCubic(
    out,
    from,
    [from[0] + side * sin * pull, from[1] - side * cos * pull],
    [to[0] - dx * pull, to[1] - dy * pull],
    to,
    10,
  );
  return out;
}

/** A closed outline as a path. */
export function outline(points: Outline): string {
  return 'M' + points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L') + 'Z';
}

export interface BridgeOptions {
  readonly bend?: number;
  readonly phi?: Root;
  /** How far a root goes along the arm, in radii of its body. */
  readonly near?: number;
}

/** An arm between two bodies, with a root on each of them. */
export function bridge(
  a: Body,
  b: Body,
  half: number,
  { bend = 0, phi = .62, near = 2 }: BridgeOptions = {},
): string {
  const [left, right] = typeof phi === 'number' ? [phi, phi] : phi;
  const far = b.phi ?? (typeof phi === 'number' ? phi : .62);
  const [line, length] = curve(a, b, bend);
  const back: Line = (t) => {
    const [x, y, dx, dy] = line(1 - t);
    return [x, y, -dx, -dy];
  };
  const free = (length - a.r - b.r) / 2;
  const fromA = Math.min(a.r * near, a.r + free);
  const fromB = Math.min(b.r * near, b.r + free);
  const over: Outline = [];
  const under: Outline = [];
  if (bend) {
    for (let i = 1; i < 14; i++) {
      const [x, y, dx, dy] = line((fromA + (length - fromA - fromB) * i / 14) / length);
      over.push([x - dy * half, y + dx * half]);
      under.unshift([x + dy * half, y - dx * half]);
    }
  }
  return outline([
    ...root(a, line, length, fromA, half, left, 1),
    ...over,
    ...root(b, back, length, fromB, half, far, -1).reverse(),
    ...root(b, back, length, fromB, half, far, 1),
    ...under,
    ...root(a, line, length, fromA, half, right, -1).reverse(),
  ]);
}

/** An arm to another process: a root on the body that calls, and a small end before the other. */
export function reach(a: Body, b: Body, half: number, phi: Root = .52, bend = 0): string {
  const [left, right] = typeof phi === 'number' ? [phi, phi] : phi;
  const [line, length] = curve(a, b, bend);
  let end = length - b.r;
  if (bend) {
    const inside = () => {
      const [x, y] = line(end / length);
      return Math.hypot(x - b.x, y - b.y) < b.r;
    };
    for (end = length; end > 0 && inside();) end--;
  }
  const start = Math.min(a.r * 1.9, a.r + (end - a.r) * .62);
  const over = root(a, line, length, start, half, left, 1);
  const under = root(a, line, length, start, half, right, -1);
  for (let i = 1; i <= 12; i++) {
    const at = start + (end - start) * i / 12;
    const [x, y, dx, dy] = line(at / length);
    const t = Math.max(0, 1 - (end - at) / 14);
    const wide = half + 3.4 * t * t * (3 - 2 * t);
    over.push([x - dy * wide, y + dx * wide]);
    under.push([x + dy * wide, y - dx * wide]);
  }
  return outline([...over, ...under.reverse()]);
}

export function disc({ x, y, r }: Body, className = ''): string {
  return `<circle class="${className}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${
    r.toFixed(1)
  }"/>`;
}

/** Where the hollow foot of a body ends on a strand. `half` is half of the strand. */
export function footOf(r: number, half: number, foot: number): number {
  return r <= half ? 0 : Math.sqrt((r + foot) ** 2 - (half + foot) ** 2);
}

/**
 * How thick a strand is at a distance from a body: the round body, a hollow foot, the strand.
 * The result is half of the thickness.
 */
export function swell(distance: number, r: number, half: number, foot: number): number {
  const end = footOf(r, half, foot);
  const d = Math.abs(distance);
  if (d >= end) return half;
  if (d <= end * r / (r + foot)) return Math.sqrt(r * r - d * d);
  return half + foot - Math.sqrt(Math.max(0, foot * foot - (end - d) ** 2));
}

/** A body on a strand, or a tail that gets thinner from `x` to `tail`. */
export interface Bead {
  readonly x: number;
  readonly r: number;
  readonly foot?: number;
  readonly tail?: number;
}

export interface StrandOptions {
  readonly foot?: number;
  /** Within this distance two bodies melt into each other. */
  readonly melt?: number;
  /** A body stays round where the strand ends in it. */
  readonly whole?: boolean;
}

/** A level strand from `a` to `b` at the height `y`, with bodies on it. */
export function strand(
  beads: readonly Bead[],
  a: number,
  b: number,
  y: number,
  half: number,
  { foot = 7, melt = 5, whole = false }: StrandOptions = {},
): string {
  const places = [a, b];
  for (const { x, r, tail, foot: own = foot } of beads) {
    if (tail !== undefined) {
      for (let i = 0; i <= 24; i++) places.push(tail + (x - tail) * i / 24);
      continue;
    }
    const wide = footOf(r, half, own) + 1;
    for (let i = 0; i <= 30; i++) places.push(x - wide * Math.cos(Math.PI * i / 30));
  }
  const thickness = (x: number) => {
    let thick = half;
    for (const bead of beads) {
      const t = bead.tail === undefined ? 0 : (x - bead.tail) / (bead.x - bead.tail);
      const own = bead.tail === undefined
        ? swell(x - bead.x, bead.r, half, bead.foot ?? foot)
        : t > 0 && t <= 1
        ? half + bead.r * t ** 1.5
        : half;
      const close = Math.max(0, melt - Math.abs(thick - own)) / melt;
      const fill = Math.min(1, (thick - half) / 3) * Math.min(1, (own - half) / 3);
      thick = Math.max(thick, own) + close * close * melt / 4 * fill;
    }
    return thick;
  };
  const inOrder = (from: number, to: number) =>
    places.filter((x) => x >= from && x <= to).sort((m, n) => m - n);

  if (whole) {
    const [from, to] = [a - half, b + half];
    const largest = Math.max(half, ...beads.map(({ r }) => r));
    for (let i = 0; i <= 16; i++) {
      const step = largest * (i / 16) ** 2;
      places.push(from + step, to - step);
    }
    const capped = (x: number) => {
      const thick = thickness(x);
      const edge = Math.max(0, Math.min(x - from, to - x));
      const cap = half + (largest - half) * Math.min(1, (thick - half) / 2);
      return edge < cap ? Math.min(thick, Math.sqrt(2 * cap * edge - edge * edge)) : thick;
    };
    const line = inOrder(from, to).map((x): Point => [x, capped(x)]);
    const side = (points: readonly Point[], sign: number) =>
      points.map(([x, t]) => `${x.toFixed(2)} ${(y + sign * t).toFixed(2)}`).join('L');
    return `M${side(line, -1)}L${side(line.toReversed(), 1)}Z`;
  }

  const line = inOrder(a, b).map((x): Point => [x, thickness(x)]);
  const [first, last] = [line[0][1].toFixed(1), line.at(-1)![1].toFixed(1)];
  const side = (points: readonly Point[], sign: number) =>
    points.map(([x, t]) => `${x.toFixed(1)} ${(y + sign * t).toFixed(1)}`).join('L');
  return `M${side(line, -1)}A${last} ${last} 0 0 1 ${b.toFixed(1)} ${
    (y + line.at(-1)![1]).toFixed(1)
  }L${side(line.toReversed(), 1)}A${first} ${first} 0 0 1 ${a.toFixed(1)} ${
    (y - line[0][1]).toFixed(1)
  }Z`;
}

/**
 * A polygon with round corners. A point can bring its own radius. The path always has the same
 * commands, so one form can turn into another.
 */
export function rounded(points: readonly (readonly number[])[], radius: number): string {
  return points.map((point, index) => {
    const [x, y, own = radius] = point;
    const before = points.at(index - 1)!;
    const after = points[(index + 1) % points.length];
    const toBefore = Math.hypot(before[0] - x, before[1] - y) || 1;
    const toAfter = Math.hypot(after[0] - x, after[1] - y) || 1;
    const r = Math.min(own, toBefore / 2, toAfter / 2);
    const from = [x + (before[0] - x) * r / toBefore, y + (before[1] - y) * r / toBefore];
    const to = [x + (after[0] - x) * r / toAfter, y + (after[1] - y) * r / toAfter];
    const at = (values: readonly number[]) => values.map((value) => value.toFixed(1)).join(' ');
    return `${index ? 'L' : 'M'}${at(from)}Q${at([x, y])} ${at(to)}`;
  }).join('') + 'Z';
}
