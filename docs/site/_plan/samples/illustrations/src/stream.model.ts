/**
 * Replay after a lost connection, as a pure state machine. The shop writes every change to a
 * stream. The page holds a position in that stream and asks for what comes after it.
 */
import type { Act, Fact } from './types.ts';

export const RULES = {
  /** The page waits this long before it tries again, then twice as long each time. */
  firstWaitMs: 1_000,
  /** But never longer than this. */
  maxWaitMs: 30_000,
} as const;
/** Times of this drawing only. At most three changes are on their way at the same time. */
const STORE = 420, TRAVEL = 660, SPACING = 230, LOAD = 520;

export const GOODS = ['Tea', 'Rice', 'Salt'] as const;
const FIRST = [12, 8, 15];

export interface Change {
  readonly pos: number;
  /** Which product. */
  readonly i: number;
  /** Its new count. It is the result, not a step, so showing it twice does no harm. */
  readonly v: number;
  /** It can be sent from here on. */
  readonly from: number;
}
export interface Live {
  readonly t: number;
  readonly shop: readonly number[];
  readonly stream: readonly Change[];
  /** What the page shows, and the position of the last change it has shown. */
  readonly page: { readonly pos: number; readonly seen: readonly (number | null)[] };
  /** Changes on their way to the page. */
  readonly flights: readonly { readonly pos: number; readonly at: number }[];
  readonly sendAt: number;
  /** Is the line whole? */
  readonly line: boolean;
  /** Is the page connected? It only finds out that the line is whole when it tries. */
  readonly on: boolean;
  readonly tries: number;
  readonly retryAt: number;
  readonly loads: number;
  /** The most changes the page has been behind. */
  readonly gap: number;
  readonly behind: boolean;
  readonly log: readonly Fact[];
}

export const start = (): Live => ({
  t: 0,
  shop: FIRST,
  stream: FIRST.map((v, i) => ({ pos: i + 1, i, v, from: 0 })),
  page: { pos: 3, seen: FIRST },
  flights: [],
  sendAt: 0,
  line: true,
  on: true,
  tries: 0,
  retryAt: 0,
  loads: 0,
  gap: 0,
  behind: false,
  log: [],
});

export const wait = (tries: number): number =>
  Math.min(RULES.maxWaitMs, RULES.firstWaitMs * 2 ** tries);
const note = (s: Live, k: string, x: Partial<Fact> = {}): Live => ({
  ...s,
  log: [...s.log, { t: s.t, k, pos: s.page.pos, end: s.stream.length, ...x } as Fact],
});

export function send(s: Live, a: Act): Live {
  if (a.k[0] === 's') {
    const i = +a.k[1], left = s.shop[i], v = left > 1 ? left - 1 : 20, pos = s.stream.length + 1;
    const stream = [...s.stream, { pos, i, v, from: s.t + STORE }];
    s = { ...s, stream, shop: s.shop.map((x, j) => j === i ? v : x) };
    return note({ ...s, gap: s.on ? s.gap : Math.max(s.gap, pos - s.page.pos) }, 'sold', {
      i,
      v,
      at: pos,
    });
  }
  if (a.k === 'line') {
    if (!s.line) return note({ ...s, line: true }, 'whole', { ms: s.retryAt - s.t });
    // What was on its way is gone. The position has not moved, so it will be sent again.
    const lost = s.flights.length;
    const gap = Math.max(s.gap, s.stream.length - s.page.pos);
    return note(
      {
        ...s,
        line: false,
        on: false,
        flights: [],
        tries: 0,
        retryAt: s.t + wait(0),
        behind: true,
        gap,
      },
      'cut',
      { lost },
    );
  }
  if (a.k === 'reload' && s.line) {
    const page = { pos: 0, seen: GOODS.map(() => null) };
    return note({
      ...s,
      page,
      flights: [],
      on: true,
      tries: 0,
      sendAt: s.t + LOAD,
      loads: s.loads + 1,
      behind: true,
    }, 'reload');
  }
  return s;
}

export function due(s: Live): [number, (s: Live) => Live] | null {
  if (!s.on) return [s.retryAt, retry];
  const last = s.flights.at(-1)?.pos ?? s.page.pos, next = s.stream[last];
  const arrive = s.flights.length ? s.flights[0].at : Infinity;
  const leave = next ? Math.max(next.from, s.sendAt) : Infinity;
  if (arrive === Infinity && leave === Infinity) return null;
  return arrive <= leave ? [arrive, show] : [leave, (s) => ({
    ...s,
    flights: [...s.flights, { pos: next.pos, at: s.t + TRAVEL }],
    sendAt: s.t + SPACING,
  })];
}
export function advance(s: Live, t: number): Live {
  for (let e = due(s); e && e[0] <= t; e = due(s)) s = e[1]({ ...s, t: Math.max(s.t, e[0]) });
  return t > s.t ? { ...s, t } : s;
}

function retry(s: Live): Live {
  if (!s.line) {
    const tries = s.tries + 1, ms = wait(tries);
    return note({ ...s, tries, retryAt: s.t + ms }, 'try', { ms });
  }
  return note({ ...s, on: true, sendAt: s.t + SPACING }, 'back', {
    missed: s.stream.length - s.page.pos,
  });
}
/** A change is shown and the position moves with it, together. */
function show(s: Live): Live {
  const [{ pos }, ...flights] = s.flights, { i, v } = s.stream[pos - 1];
  const page = { pos, seen: s.page.seen.map((x, j) => j === i ? v : x) };
  s = note({ ...s, page, flights, tries: 0 }, 'shown', { i, v });
  return s.behind && pos === s.stream.length ? note({ ...s, behind: false }, 'level') : s;
}

/** Replay a run from the reader's actions. */
export function play(acts: readonly [number, string][], until: number): Live {
  let s = start();
  for (const [t, k] of acts) s = send(advance(s, t), { k });
  return advance(s, until);
}
