import type { Mark, TextStyle } from './types.ts';

const n = (value: number): number => Math.round(value * 10) / 10;

export const text = (
  x: number,
  y: number,
  s: string,
  size: number,
  style: TextStyle = {},
): Mark => ({
  t: 'text',
  x: n(x),
  y: n(y),
  s,
  size,
  ...style,
});

export const line = (d: string, c: string, w = 1.5, dash?: string): Mark => ({
  t: 'line',
  d,
  c,
  w,
  dash,
});

/** A white surface with two solid sides, cut at 45 degrees like the logo. */
export function plate(x: number, y: number, w: number, h: number, strong = false): Mark[] {
  const d = 4;
  const [left, bottom] = strong ? ['sL', 'sB'] : ['qL', 'qB'];
  return [
    {
      t: 'fill',
      c: left,
      d: `M${n(x - 1)} ${n(y)}V${n(y + h)}L${n(x - 1 - d)} ${n(y + h + d)}V${n(y + d)}Z`,
    },
    {
      t: 'fill',
      c: bottom,
      d: `M${n(x)} ${n(y + h + 1)}H${n(x + w)}L${n(x + w - d)} ${n(y + h + 1 + d)}H${n(x - d)}Z`,
    },
    {
      t: 'rect',
      x: n(x + 0.5),
      y: n(y + 0.5),
      w: n(w - 1),
      h: n(h - 1),
      fill: 'plate',
      stroke: strong ? 'ink' : 'control',
    },
  ];
}

/** A recess. It holds data that waits: a queue, a table, a file. */
export function well(x: number, y: number, w: number, h: number): Mark[] {
  const d = 3;
  return [
    { t: 'rect', x: n(x), y: n(y), w: n(w), h: n(h), fill: 'well' },
    {
      t: 'fill',
      c: 'wallT',
      d: `M${n(x)} ${n(y)}H${n(x + w)}L${n(x + w - d)} ${n(y + d)}H${n(x)}Z`,
    },
    {
      t: 'fill',
      c: 'wallR',
      d: `M${n(x + w)} ${n(y)}V${n(y + h)}H${n(x + w - d)}V${n(y + d)}Z`,
    },
    line(`M${n(x)} ${n(y + h - 0.5)}H${n(x + w)}M${n(x + 0.5)} ${n(y)}V${n(y + h)}`, 'edge', 1),
  ];
}

/** A question. Both ends are cut at 45 degrees, which takes less room than a diamond. */
export function choice(x: number, y: number, w: number, h: number): Mark[] {
  const c = h / 2;
  const d = `M${n(x + c)} ${n(y)}H${n(x + w - c)}L${n(x + w)} ${n(y + c)}L${n(x + w - c)} ${
    n(y + h)
  }H${n(x + c)}L${n(x)} ${n(y + c)}Z`;
  return [{ t: 'fill', d, c: 'canvas' }, line(d, 'ink', 1.5)];
}

type Point = { x: number; y: number };

/** A right-angled route with its corners cut at 45 degrees, and an arrowhead at the end. */
export function route(
  points: Point[],
  o: { dotted?: boolean; arrow?: boolean; c?: string } = {},
): Mark[] {
  const color = o.c ?? 'muted';
  const path = points.map((p) => ({ ...p }));
  // A step of one or two pixels looks like a mistake, so it is straightened.
  for (let i = path.length - 2; i >= 0; i--) {
    if (Math.abs(path[i].x - path[i + 1].x) < 3) path[i].x = path[i + 1].x;
    if (Math.abs(path[i].y - path[i + 1].y) < 3) path[i].y = path[i + 1].y;
  }
  const last = path[path.length - 1];
  const before = path[path.length - 2];
  const dx = Math.sign(Math.round(last.x - before.x));
  const dy = Math.sign(Math.round(last.y - before.y));
  const marks: Mark[] = [];
  if (o.arrow) {
    const [ax, ay] = [last.x - dx * 8, last.y - dy * 8];
    marks.push({
      t: 'fill',
      c: color,
      d: `M${n(last.x)} ${n(last.y)}L${n(ax + dy * 4.5)} ${n(ay + dx * 4.5)}L${n(ax - dy * 4.5)} ${
        n(ay - dx * 4.5)
      }Z`,
    });
    last.x = ax;
    last.y = ay;
  }
  let d = `M${n(path[0].x)} ${n(path[0].y)}`;
  for (let i = 1; i < path.length; i++) {
    const [a, b, c] = [path[i - 1], path[i], path[i + 1]];
    if (!c) {
      d += `L${n(b.x)} ${n(b.y)}`;
      break;
    }
    const [inLength, outLength] = [
      Math.hypot(b.x - a.x, b.y - a.y),
      Math.hypot(c.x - b.x, c.y - b.y),
    ];
    const cut = Math.min(7, inLength / 2, outLength / 2);
    if (cut < 0.5) continue;
    d += `L${n(b.x - (b.x - a.x) / inLength * cut)} ${n(b.y - (b.y - a.y) / inLength * cut)}L${
      n(b.x + (c.x - b.x) / outLength * cut)
    } ${n(b.y + (c.y - b.y) / outLength * cut)}`;
  }
  marks.unshift(line(d, color, 1.5, o.dotted ? '1.5 3.5' : undefined));
  return marks;
}
