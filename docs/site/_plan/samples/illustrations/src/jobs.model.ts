/**
 * Run a job, as a pure state machine: the reader's actions and a clock go in, the next state comes
 * out. No DOM, no real time, no randomness that is not in the seed. The rule next to each constant
 * is proven by the file named in README.md.
 */
import type { Act, Fact } from './types.ts';

export const RULES = {
  /** Retries after the first try. */
  maxRetries: 3,
  /** The job asks for growing waits. Without that every wait is `delayMs`. */
  delayMs: 1_000,
  /** How long the queue holds a job for a worker before it offers it again. */
  holdMs: 60_000,
  /** A running worker renews its hold this often. */
  renewMs: 20_000,
  /** Extra time before a lost hold is taken back. */
  graceMs: 1_000,
  /** After this many deliveries the queue gives up on the job. */
  maxDeliveries: 5,
} as const;

/** Times of this example job only. They are not rules. */
const PICK = 520, BOOT = 450, PACK = 1_300, SAVE = 1_250, NEXT = 420;
/** A long job packs for longer than the hold, so it only ends well because the hold is renewed. */
export const LONG = 68_600;

export interface Slip {
  readonly n: number;
  readonly held: boolean;
  /** The hold ends here. */
  readonly until: number;
  /** It cannot be taken before this. */
  readonly from: number;
  readonly deliveries: number;
}
export interface Run {
  readonly id: number;
  readonly n: number;
  readonly try: number;
  readonly phase: 'work' | 'wait';
  readonly from: number;
  readonly mailAt: number;
  readonly endAt: number;
  readonly renewAt: number;
  /** The email step of this run has been passed. */
  readonly mailed: boolean;
}
export interface Mail {
  readonly id: number;
  readonly n: number;
  readonly key: boolean;
  /** The mail service had seen the key and sent nothing. */
  readonly same: boolean;
  readonly t: number;
}
export interface Jobs {
  readonly t: number;
  readonly rng: number;
  readonly next: number;
  readonly queue: readonly Slip[];
  readonly run: Run | null;
  readonly ran: number;
  readonly up: boolean;
  /** The worker takes nothing before this. */
  readonly idle: number;
  readonly mailUp: boolean;
  readonly key: boolean;
  /** Jobs take longer than the hold. */
  readonly long: boolean;
  readonly mails: readonly Mail[];
  readonly done: readonly { n: number; id: number }[];
  readonly dead: readonly { n: number; id: number }[];
  readonly log: readonly Fact[];
}

export const start = (seed: number): Jobs => ({
  t: 0,
  rng: seed,
  next: 42,
  queue: [],
  run: null,
  ran: 0,
  up: true,
  idle: 0,
  mailUp: true,
  key: false,
  long: false,
  mails: [],
  done: [],
  dead: [],
  log: [],
});

export const wait = (retry: number): number => RULES.delayMs * 2 ** (retry - 1);

const note = (s: Jobs, k: string, x: Partial<Fact> = {}): Jobs => ({
  ...s,
  log: [...s.log, { t: s.t, k, ...x } as Fact],
});

/** A small seeded generator, so that a run can be repeated exactly. */
function dice(s: Jobs): [number, Jobs] {
  const a = (s.rng + 0x6D2B79F5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return [((t ^ (t >>> 14)) >>> 0) / 2 ** 32, { ...s, rng: a }];
}

export function send(s: Jobs, a: Act): Jobs {
  if (a.k === 'order') {
    const n = s.next;
    const slip = { n, held: false, until: 0, from: s.t + PICK, deliveries: 0 };
    return note({ ...s, next: n + 1, queue: [...s.queue, slip] }, 'stored', { n });
  }
  if (a.k === 'worker') {
    if (!s.up) return note({ ...s, up: true, idle: s.t + BOOT }, 'up');
    const r = s.run;
    // What the worker held in memory is gone. What the queue holds is not touched.
    return note({ ...s, up: false, run: null }, 'crash', r ? { n: r.n, mailed: r.mailed } : {});
  }
  if (a.k === 'mail') return note({ ...s, mailUp: !s.mailUp }, s.mailUp ? 'mailoff' : 'mailon');
  if (a.k === 'key') return note({ ...s, key: !s.key }, s.key ? 'keyoff' : 'keyon');
  if (a.k === 'long') {
    const long = !s.long, r = s.run, mailAt = s.t + (long ? LONG : PACK);
    // The running job changes too, unless its email has left.
    const run = r?.phase === 'work' && !r.mailed ? { ...r, mailAt, endAt: mailAt + SAVE } : r;
    return note({ ...s, long, run }, long ? 'longon' : 'longoff');
  }
  return s;
}

/** The next thing that happens by itself, and when. */
export function due(s: Jobs): [number, (s: Jobs) => Jobs] | null {
  if (!s.up) return null;
  const all: [number, (s: Jobs) => Jobs][] = [];
  const r = s.run;
  if (r) {
    if (r.phase === 'wait') all.push([r.endAt, retry]);
    else all.push(r.mailed ? [r.endAt, finish] : [r.mailAt, mail]);
    all.push([r.renewAt, renew]);
  }
  for (const q of s.queue) {
    if (q.held && q.n !== r?.n) {
      all.push([Math.max(q.until + RULES.graceMs, s.idle), (s) => giveBack(s, q.n)]);
    }
  }
  const first = s.queue.find((q) => !q.held);
  if (!r && first) all.push([Math.max(first.from, s.idle), take]);
  return all.reduce<typeof all[0] | null>((m, e) => !m || e[0] < m[0] ? e : m, null);
}

export function advance(s: Jobs, t: number): Jobs {
  for (let e = due(s); e && e[0] <= t; e = due(s)) s = e[1]({ ...s, t: Math.max(s.t, e[0]) });
  return t > s.t ? { ...s, t } : s;
}

const slip = (s: Jobs, n: number, f: (q: Slip) => Slip | null): Jobs => ({
  ...s,
  queue: s.queue.flatMap((q) => q.n === n ? f(q) ?? [] : q),
});

function attempt(s: Jobs, r: Pick<Run, 'id' | 'n' | 'try' | 'renewAt'>): Jobs {
  const [x, d] = dice(s), mailAt = s.t + (s.long ? LONG : PACK) + Math.round(x * 240);
  return {
    ...d,
    run: { ...r, phase: 'work', from: s.t, mailAt, endAt: mailAt + SAVE, mailed: false },
  };
}
function take(s: Jobs): Jobs {
  const q = s.queue.find((q) => !q.held)!;
  const held = slip(s, q.n, (q) => ({
    ...q,
    held: true,
    until: s.t + RULES.holdMs,
    deliveries: q.deliveries + 1,
  }));
  const id = s.ran + 1;
  return note(
    attempt({ ...held, ran: id }, { id, n: q.n, try: 1, renewAt: s.t + RULES.renewMs }),
    'run',
    { n: q.n, try: 1, id },
  );
}
function renew(s: Jobs): Jobs {
  const r = s.run!;
  const held = slip(s, r.n, (q) => ({ ...q, until: s.t + RULES.holdMs }));
  return note({ ...held, run: { ...r, renewAt: s.t + RULES.renewMs } }, 'renew', { n: r.n });
}
function mail(s: Jobs): Jobs {
  const r = s.run!, n = r.n;
  if (!s.mailUp) {
    if (r.try > RULES.maxRetries) {
      // Kept with the failed jobs before the queue lets go of it.
      const d = { ...slip(s, n, () => null), run: null, dead: [...s.dead, { n, id: r.id }] };
      return note({ ...d, idle: s.t + NEXT }, 'dead', { n, try: r.try, id: r.id });
    }
    const ms = wait(r.try);
    // The worker keeps the job while it waits. It does not go back to the line.
    return note(
      { ...s, run: { ...r, phase: 'wait', from: s.t, endAt: s.t + ms } },
      'fail',
      { n, try: r.try, ms, id: r.id },
    );
  }
  const same = s.key && s.mails.some((m) => m.n === n && m.key && !m.same);
  const id = s.mails.length + 1, m = { id, n, key: s.key, same, t: s.t };
  const times = s.mails.filter((m) => m.n === n && !m.same).length + 1;
  return note(
    { ...s, mails: [...s.mails, m], run: { ...r, mailed: true } },
    same ? 'same' : 'mail',
    { n, times, id: r.id },
  );
}
function retry(s: Jobs): Jobs {
  const r = s.run!;
  return note(attempt(s, { ...r, try: r.try + 1 }), 'run', { n: r.n, try: r.try + 1, id: r.id });
}
function finish(s: Jobs): Jobs {
  const { n, id } = s.run!;
  return note(
    { ...slip(s, n, () => null), run: null, done: [...s.done, { n, id }], idle: s.t + NEXT },
    'done',
    { n, id },
  );
}
function giveBack(s: Jobs, n: number): Jobs {
  const q = s.queue.find((q) => q.n === n)!, rest = s.queue.filter((x) => x !== q);
  if (q.deliveries >= RULES.maxDeliveries) {
    return note({ ...s, queue: rest, dead: [...s.dead, { n, id: s.ran }] }, 'giveup', { n });
  }
  return note(
    { ...s, queue: [...rest, { ...q, held: false, until: 0, from: s.t + PICK }] },
    'back',
    { n },
  );
}

/** Replay a run from its seed and the reader's actions. */
export function play(seed: number, acts: readonly [number, string][], until: number): Jobs {
  let s = start(seed);
  for (const [t, k] of acts) s = send(advance(s, t), { k });
  return advance(s, until);
}
