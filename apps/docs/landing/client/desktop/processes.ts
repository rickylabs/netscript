/**
 * The memory of a window as bodies. One body is one process, and the area of all of them is the
 * memory. They divide as the processes start.
 */
import type { WindowKind } from '../../data/desktop.ts';
import { type Body, bridge, disc } from '../shapes.ts';

/** Radius of the body with `UNIT` MB. */
const RADIUS = 37;
const UNIT = 282;
const MIDDLE = 60;
/** The arms are gone when the bodies are this far apart, from 0 to 1. */
const APART = .84;

/** How far the outer bodies go, in radii, and the angles in which they go. */
function pattern(processes: number): { far: number; angles: readonly number[] } {
  if (processes === 1) return { far: 0, angles: [] };
  if (processes === 3) return { far: 2.35, angles: [-.62, .62] };
  const around = processes - 1;
  return {
    far: 2.62,
    angles: Array.from({ length: around }, (_, i) => -Math.PI / 2 + i * Math.PI * 2 / around),
  };
}

/** The source of the figure. `time` runs from 0, where all processes are one body, to 1. */
export function processes(
  { processes: count, memory }: Pick<WindowKind, 'processes' | 'memory'>,
  time: number,
): string {
  const { far, angles } = pattern(count);
  const r = RADIUS * Math.sqrt(memory / UNIT / count);
  const way = far * r * time;
  const size = Math.sqrt(r * r * (1 + angles.length * (1 - time)));
  // A ring needs room on its left side.
  const x = angles.length > 2 ? Math.max(size, r + way * .975) : size;
  const first: Body = { x, y: MIDDLE, r: size };
  const others = angles.map((angle): Body => ({
    x: x + Math.cos(angle) * way,
    y: MIDDLE + Math.sin(angle) * way,
    r,
  }));
  const left = 1 - time / APART;
  const joined = left > 0 && way > size + r + 1;
  const arms = joined
    ? others.map((body) => bridge(first, body, r * .3 * left + .3, { phi: .55 * left + .04 }))
    : [];
  return `<path d="${arms.join('')}"/>` + [first, ...others].map((body) => disc(body)).join('');
}
