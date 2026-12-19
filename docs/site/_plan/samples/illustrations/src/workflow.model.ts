/**
 * Undo and time out, as a pure state machine. Two clocks run in here. `clock` is the time of day in
 * minutes after 12:00; it only moves when the reader moves it. `t` is the time of the drawing in
 * milliseconds; it is only used to let one message be handled after the other.
 */
import type { Act, Fact } from './types.ts';

/** This example's own choice: an order has 15 minutes to pay. */
export const LIMIT = 15;
export const STOCK = 5, DAY = 120;
const TRAVEL = 430, HANDLE = 620, GAP = 240;
/** A timer takes longer, so that the look at the saved state can be followed. */
const CHECK = 1_300;

export interface Msg {
  readonly id: number;
  readonly k: 'placed' | 'paid' | 'overdue';
  readonly n: number;
  /** Time of day when it was stored. */
  readonly at: number;
  readonly from: number;
}
/** What is saved for one order. */
export interface Order {
  readonly n: number;
  readonly status: 'waiting' | 'shipped' | 'cancelled';
  readonly due: number;
  readonly money: '' | 'kept' | 'late' | 'back';
}
export interface Flow {
  readonly t: number;
  readonly clock: number;
  readonly next: number;
  readonly ids: number;
  readonly stock: number;
  readonly up: boolean;
  /** Time of day of the last start. */
  readonly since: number;
  /** Late payments are sent back. */
  readonly refund: boolean;
  readonly orders: readonly Order[];
  /** Stored messages, in the order in which they are handled. */
  readonly inbox: readonly Msg[];
  readonly busy: { readonly msg: Msg; readonly from: number; readonly endAt: number } | null;
  readonly idle: number;
  /** Stored deadlines. */
  readonly timers: readonly {
    readonly n: number;
    readonly due: number;
    readonly missed?: boolean;
  }[];
  readonly log: readonly Fact[];
}

export const start = (): Flow => ({
  t: 0,
  clock: 0,
  next: 42,
  ids: 0,
  stock: STOCK,
  up: true,
  since: 0,
  refund: false,
  orders: [],
  inbox: [],
  busy: null,
  idle: 0,
  timers: [],
  log: [],
});

const note = (s: Flow, k: string, c: number, x: Partial<Fact> = {}): Flow => ({
  ...s,
  log: [...s.log, { t: s.t, k, c, ...x } as Fact],
});
const store = (s: Flow, k: Msg['k'], n: number, at: number): Flow => ({
  ...s,
  ids: s.ids + 1,
  inbox: [...s.inbox, { id: s.ids, k, n, at, from: s.t + TRAVEL }],
});
const flying = (s: Flow, k: Msg['k']) =>
  [...s.inbox, ...(s.busy ? [s.busy.msg] : [])].filter((m) => m.k === k).map((m) => m.n);

/** Boxes that nobody has asked for yet. */
export const free = (s: Flow): number => s.stock - flying(s, 'placed').length;

/** The order the next payment is for: the oldest one that waits, or else the last cancelled one. */
export function owes(s: Flow): Order | undefined {
  const sent = flying(s, 'paid'), open = s.orders.filter((o) => !o.money && !sent.includes(o.n));
  return open.find((o) => o.status === 'waiting') ??
    open.findLast((o) => o.status === 'cancelled');
}

export function send(s: Flow, a: Act): Flow {
  if (a.k === 'order') {
    if (free(s) < 1) return s;
    return note(store({ ...s, next: s.next + 1 }, 'placed', s.next, s.clock), 'placed', s.clock, {
      n: s.next,
    });
  }
  if (a.k === 'pay') {
    const o = owes(s);
    return o ? note(store(s, 'paid', o.n, s.clock), 'paid', s.clock, { n: o.n }) : s;
  }
  if (a.k === 'clock' || a.k === 'later') {
    // Time only goes forward.
    const to = Math.min(
      DAY,
      Math.max(s.clock, a.k === 'later' ? s.clock + LIMIT : Math.trunc(a.v ?? 0)),
    );
    return to === s.clock ? s : fire({ ...s, clock: to });
  }
  if (a.k === 'process') {
    if (!s.up) {
      return fire(note({ ...s, up: true, since: s.clock, idle: s.t + 450 }, 'up', s.clock));
    }
    // A message that was not finished changed nothing, so it is handled again.
    const inbox = s.busy ? [s.busy.msg, ...s.inbox] : s.inbox;
    return note({ ...s, up: false, busy: null, inbox }, 'crash', s.clock, {
      open: s.orders.filter((o) => o.status === 'waiting').length,
    });
  }
  if (a.k === 'refund') {
    return note({ ...s, refund: !s.refund }, s.refund ? 'refundoff' : 'refundon', s.clock);
  }
  return s;
}

/** Deadlines that are due become messages at the end of the line, if a process is there to look. */
function fire(s: Flow): Flow {
  const due = s.timers.filter((d) => d.due <= s.clock).toSorted((a, b) => a.due - b.due);
  for (const d of due) {
    if (s.up) {
      const at = Math.max(d.due, s.since), timers = s.timers.filter((x) => x.n !== d.n);
      s = note(store({ ...s, timers }, 'overdue', d.n, at), 'fired', at, { n: d.n, due: d.due });
    } else if (!d.missed) {
      const timers = s.timers.map((x) => x.n === d.n ? { ...x, missed: true } : x);
      s = note({ ...s, timers }, 'missed', d.due, { n: d.n });
    }
  }
  return s;
}

/** The next thing that happens by itself, and when. */
export function due(s: Flow): [number, (s: Flow) => Flow] | null {
  if (!s.up) return null;
  if (s.busy) return [s.busy.endAt, finish];
  return s.inbox.length ? [Math.max(s.inbox[0].from, s.idle), take] : null;
}
export function advance(s: Flow, t: number): Flow {
  for (let e = due(s); e && e[0] <= t; e = due(s)) s = e[1]({ ...s, t: Math.max(s.t, e[0]) });
  return t > s.t ? { ...s, t } : s;
}
function take(s: Flow): Flow {
  const [msg, ...inbox] = s.inbox;
  const endAt = s.t + (msg.k === 'overdue' ? CHECK : HANDLE);
  return { ...s, inbox, busy: { msg, from: s.t, endAt } };
}

/** The workflow itself. Everything it changes is saved in one go. */
function finish(s: Flow): Flow {
  const { k, n, at } = s.busy!.msg, c = Math.max(at, s.since), o = s.orders.find((o) => o.n === n);
  s = { ...s, busy: null, idle: s.t + GAP };
  const save = (x: Partial<Order>) => s.orders.map((o) => o.n === n ? { ...o, ...x } : o);
  if (k === 'placed') {
    const due = c + LIMIT, order: Order = { n, status: 'waiting', due, money: '' };
    s = {
      ...s,
      orders: [...s.orders, order],
      stock: s.stock - 1,
      timers: [...s.timers, { n, due }],
    };
    return fire(note(s, 'reserved', c, { n, due }));
  }
  if (k === 'paid') {
    if (o!.status === 'waiting') {
      return note({ ...s, orders: save({ status: 'shipped', money: 'kept' }) }, 'shipped', c, {
        n,
        after: c > o!.due,
      });
    }
    return s.refund
      ? note({ ...s, orders: save({ money: 'back' }) }, 'refunded', c, { n })
      : note({ ...s, orders: save({ money: 'late' }) }, 'late', c, { n });
  }
  // The deadline has to look at what is saved: the order may have been paid.
  if (o!.status !== 'waiting') return note(s, 'ignored', c, { n });
  return note({ ...s, orders: save({ status: 'cancelled' }), stock: s.stock + 1 }, 'released', c, {
    n,
    over: c - o!.due,
  });
}

/** Replay a run from the reader's actions. */
export function play(acts: readonly [number, Act][], until: number): Flow {
  let s = start();
  for (const [t, a] of acts) s = send(advance(s, t), a);
  return advance(s, until);
}
