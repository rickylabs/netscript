/** The arms and necks of the system on the first screen. */
import { clamp, smooth } from '../motion.ts';
import { type Body, curve, type Line, outline, root } from '../shapes.ts';

export interface Arm {
  readonly path: string;
  readonly line: Line;
  readonly length: number;
}

export interface ArmOptions {
  readonly bend: number;
  /** How much of the arm has grown, from 0 to 1. */
  readonly grown: number;
  /** Half of its thickness. */
  readonly half: number;
  /** Size of the drawing. All distances follow it. */
  readonly unit: number;
}

/**
 * An arm to another process. It leaves its body on the tangent of the circle, gets thin on the way
 * and has a small end. Only the outside has no body.
 */
export function arm(from: Body, to: Body, { bend, grown, half, unit }: ArmOptions): Arm {
  const [line, length] = curve(from, to, bend);
  const { r } = from;
  const full = r ? Math.min(r * 1.95, r + Math.max(4, length - r - to.r) * .6) : 0;
  const end = r + (length - r) * grown;
  const share = r ? clamp((end - r) / (full - r), .02) : 1;
  const rootEnd = r + (full - r) * share;
  // An arm that still grows has a point.
  const thick = (at: number) => grown < 1 ? half * smooth(clamp((end - at) / (26 * unit))) : half;

  const side = (sign: 1 | -1) =>
    r ? [...root(from, line, length, rootEnd, thick(rootEnd), .56 * share, sign)] : [];
  const over = side(1);
  const under = side(-1);
  const stop = length - to.r;
  const steps = Math.max(6, Math.ceil((end - rootEnd) / (5 * unit)));
  for (let i = r ? 1 : 0; i <= steps; i++) {
    const at = rootEnd + (end - rootEnd) * i / steps;
    const [x, y, dx, dy] = line(at / length);
    const near = (stop - at) / (30 * unit);
    const foot = to.r && near < 1 && grown === 1 ? 5.2 * unit * clamp(1 - near) ** 2.6 : 0;
    const wide = thick(at) + foot;
    over.push([x - dy * wide, y + dx * wide]);
    under.push([x + dy * wide, y - dx * wide]);
  }
  return { path: outline([...over, ...under.reverse()]), line, length };
}

/**
 * A neck joins two bodies of one process: a round hollow on each side that touches both circles.
 * It gets thinner while they move apart.
 */
export function neck(a: Body, b: Body, unit: number): string {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const [dx, dy] = [(b.x - a.x) / length, (b.y - a.y) / length];
  const sum = a.r + b.r;
  const free = length - sum;
  const small = Math.min(a.r, b.r);
  // Half of the neck: where the circles cross, or thinner and thinner between them.
  const cross = clamp((length ** 2 + a.r ** 2 - b.r ** 2) / (2 * length), 0, length);
  const high = free < 0 ? Math.sqrt(Math.max(0, a.r ** 2 - cross ** 2)) : 0;
  const half = Math.max(
    3.8 * unit,
    high + (small * .92 - high) * .6 * (1 - clamp(free / (sum * .3))),
  );

  // The middle of the circle with this radius that touches both bodies, seen from `a` along the neck.
  const middle = (radius: number): [along: number, across: number] => {
    const reach = a.r + radius;
    const along = (length ** 2 + reach ** 2 - (b.r + radius) ** 2) / (2 * length);
    return [along, Math.sqrt(Math.max(0, reach ** 2 - along ** 2))];
  };
  let low = Math.max(.5, free / 2);
  let radius = Math.max(small * 1.5, free);
  for (let i = 0; i < 22; i++) {
    const half0 = (low + radius) / 2;
    if (middle(half0)[1] - half0 < half) low = half0;
    else radius = half0;
  }

  const [along, across] = middle(radius);
  const at = (x: number, y: number) =>
    `${(a.x + dx * x - dy * y).toFixed(1)} ${(a.y + dy * x + dx * y).toFixed(1)}`;
  const [shareA, shareB] = [a.r / (a.r + radius), b.r / (b.r + radius)];
  const [ax, ay] = [along * shareA, across * shareA];
  const [bx, by] = [length + (along - length) * shareB, across * shareB];
  const arc = `A${radius.toFixed(1)} ${radius.toFixed(1)} 0 0 1 `;
  return `M${at(ax, ay)}${arc}${at(bx, by)}L${at(bx, -by)}${arc}${at(ax, -ay)}Z`;
}
