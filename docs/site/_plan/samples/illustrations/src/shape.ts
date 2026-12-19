/** The drawing language as plain geometry: flat faces with 45 degree cuts and two solid sides. */
export type Pt = readonly [number, number];

export const r1 = (n: number): number => Math.round(n * 10) / 10;

/** A rectangle with 45 degree cuts: top right, bottom right, bottom left, top left. */
export function shape(w: number, h: number, a = 0, b = 0, c = 0, d = 0): Pt[] {
  const corners: Pt[] = [
    [d, 0],
    [w - a, 0],
    [w, a],
    [w, h - b],
    [w - b, h],
    [c, h],
    [0, h - c],
    [0, d],
  ];
  return corners.filter(([x, y], i, all) => {
    const [u, v] = all[(i + 1) % all.length];
    return x !== u || y !== v;
  });
}

export const line = (p: readonly Pt[], open = false): string =>
  'M' + p.map(([x, y]) => r1(x) + ' ' + r1(y)).join('L') + (open ? '' : 'Z');

/** The length of an open line, and its first `n` px. */
export const long = (p: readonly Pt[]): number =>
  p.reduce((n, [x, y], i) => n + (i ? Math.hypot(x - p[i - 1][0], y - p[i - 1][1]) : 0), 0);
export function part(p: readonly Pt[], n: number): Pt[] {
  const out = [p[0]];
  for (let i = 1; i < p.length; i++) {
    const [x, y] = p[i - 1], [u, v] = p[i], d = Math.hypot(u - x, v - y);
    if (d >= n) return [...out, [x + (u - x) * n / (d || 1), y + (v - y) * n / (d || 1)]];
    out.push(p[i]);
    n -= d;
  }
  return out;
}

/** The left and bottom sides of a shape of thickness `t`, set off by the small gap of the logo. */
export function sides(p: readonly Pt[], t: number, g = 1.5): [string, string] {
  const out: [string, string] = ['', ''], n = p.length;
  if (t < .3) return out;
  const seen = p.map(([x, y], i) => {
    const [u, v] = p[(i + 1) % n];
    return x - u + y - v > .01; // clockwise: these edges look down and left
  });
  p.forEach(([x, y], i) => {
    if (!seen[i]) return;
    const [u, v] = p[(i + 1) % n], q = g * .7 / Math.hypot(u - x, v - y);
    const a = seen[(i + n - 1) % n] ? q : 0, b = seen[(i + 1) % n] ? q : 0;
    const x1 = x + (u - x) * a - g, y1 = y + (v - y) * a + g;
    const x2 = u - (u - x) * b - g, y2 = v - (v - y) * b + g;
    out[Math.abs(u - x) > Math.abs(v - y) ? 1 : 0] += line([[x1, y1], [x2, y2], [x2 - t, y2 + t], [
      x1 - t,
      y1 + t,
    ]]);
  });
  return out;
}
