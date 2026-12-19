/**
 * The ground plan that the first two stages share. One channel runs from the left, under a machine,
 * to a place at its end; a chute leads from the machine down to a tray. On a phone the channel
 * turns back on itself, so that nothing has to shrink.
 */
import type { Pen } from './engine.ts';
import { type Pt, shape } from './shape.ts';

export const SLIP = shape(52, 52, 12), PRESS = shape(64, 64, 14);
export const MACHINE = shape(194, 100, 0, 14);

/** `a` and `b` are where the channel starts, wide and on a phone; `l` is where the tray starts. */
export function plan(W: number, a: number, b: number, l: number) {
  const wide = W > 599, wx = wide ? W - 298 : W - 198, wy = wide ? 28 : 146;
  const c = wx + 18, e = c + 64, my = wide ? 188 : 310, r = wide ? W - 112 : W - 102;
  const ch: Pt[] = wide ? [[a, 42], [W - 4, 42], [W - 4, 114], [a, 114]] : [
    [b, 28],
    [W - 6, 28],
    [W - 6, 232],
    [4, 232],
    [4, 160],
    [W - 78, 160],
    [W - 78, 100],
    [b, 100],
  ];
  l = wide ? l : 4;
  return {
    wide,
    /** Where the reader presses. */
    press: [9, wide ? 46 : 32] as Pt,
    ch,
    /** Front and back of the line, and its top. */
    front: wide ? wx - 76 : W - 70,
    back: (wide ? a : b) + 12,
    qy: wide ? 51 : 37,
    /** The machine. */
    wx,
    wy,
    /** The end of the channel. */
    end: (wide ? [W - 72, 51] : [16, 169]) as Pt,
    tray: [[l, my], [c, my], [c, wy + 80], [e, wy + 80], [e, my], [r, my], [r, my + 72], [
      l,
      my + 72,
    ]] as Pt[],
    l,
    r,
    /** The chute. */
    c,
    my,
    /** The well to the right of the tray. */
    fx: r + (wide ? 30 : 18),
    labels: wide ? [a, 30, W - 82, 30] : [b, 16, 4, 148],
  };
}

/** The line in front of the machine: the front stays readable, the tail of a long one is a deck. */
export function slots(L: ReturnType<typeof plan>, N: number) {
  const room = (L.front - L.back) / 61, full = N - 1 <= room ? N : Math.max(1, (room | 0) - 2);
  const thin = (room - full) * 61 / Math.max(1, N - 1 - full);
  return {
    at: (i: number): Pt => [L.front - Math.min(i, full) * 61 - Math.max(0, i - full) * thin, L.qy],
    /** Is there room to read this one? */
    clear: (i: number) => i <= full || thin > 32,
    full,
    /** How many lie in the deck without a number of their own. */
    more: thin > 32 ? 0 : N - 1 - full,
  };
}

/** The number of items in a deck, on a small plate between its two ends. */
export function count(p: Pen, n: number, a: number, b: number, y: number): void {
  if (n < 2) return;
  const x = (a + b) / 2, w = n > 9 ? 17 : 13;
  p.poly('tg', [x - w, y], [x + w - 6, y], [x + w, y + 6], [x + w, y + 22], [x - w, y + 22]);
  p.text('cn mid', x, y + 16, '+' + n);
}

/** A bar with 45 degree ends on the face of a machine. */
export const bar = (p: Pen, c: string, a: number, b: number) =>
  b - a > 1 && p.poly(c, [a, 74], [a + 5, 69], [b, 69], [b - 5, 74]);
