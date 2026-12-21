/** Draws the state of `jobs.model.ts`. It decides nothing; it only shows. */
import { type Frame, type Look, Pen, Spring, still, svg, type View } from './engine.ts';
import { due, type Jobs, LONG, RULES } from './jobs.model.ts';
import { bar, count, MACHINE, plan, PRESS, SLIP, slots } from './plan.ts';
import { type Pt, shape } from './shape.ts';
import type { Fact } from './types.ts';

const ENV = shape(52, 38), GATE = shape(108, 20), FLAP = 'M1 1L26 16L51 1';
const TICK = 'M26 36l6 6l12-13', CROSS = 'M28 28l14 14M42 28l-14 14';
/** The job gave up: the cross is in a box. */
const DEAD = 'M26 26h18v18h-18zM31.5 31.5l7 7M38.5 31.5l-7 7';
const TURN = 'M44 29v7h-7M44 36l-4-5h-9v11h11', KEY = 'M30 25h6v6h-6zM36 28h9M42 28v3';
/** While nothing else happens, a hold or a long job runs this many times faster. */
const SKIP = 16;
/** A skipped email stays this long on the stage, and the sentence about it on screen. */
const SKIPPED = 3_000;

/** How fast the clock runs. */
export function rate(s: Jobs): number {
  const e = due(s), r = s.run, past = s.t - (s.log.at(-1)?.t ?? -1e9);
  const lone = s.queue.some((q) => q.held && q.n !== r?.n && q.until + RULES.graceMs > s.t);
  // After the last fact the clock runs on for a moment, so that every movement on the stage ends.
  if (!e) {
    const m = s.mails.at(-1);
    return lone || past < 1_000 || (m?.same && s.t - m.t < SKIPPED + 200) ? 1 : 0;
  }
  const quiet = r ? r.phase === 'work' && r.endAt - r.from > LONG : lone;
  // It slows down before a hold ends, so that the last moment and the grace can be seen.
  return quiet && past > 900 && e[0] - s.t > (r ? 800 : 1_300) ? SKIP : 1;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return (s / 60 | 0) + ':' + ('' + s % 60).padStart(2, '0');
};

const skip = (f: Fact) =>
  `{key} Invitation ${f.n}: the key was already used, so the mail service skips the email.`;

export const jobsView = ({ stage, chart, cast, over, down }: Frame): View<Jobs> => {
  const floor = new Pen(svg('g', stage));
  const [queueG, tagG, gateG, mailG, workG, pileG, runG, fly, sparkG, pressG] = [...'1234567890']
    .map(() => svg('g', stage));
  const mine = new Pen(chart), tag = new Pen(tagG), spark = new Pen(sparkG);
  cast.fly = fly;
  let face: Pen | undefined, seen = 0;
  const fill = new Spring(0, 60, 1, 60), row = new Spring(42), span = new Spring(0, 12, 1, 9);
  let parts = [{ t: 0, c: 0, k: 1 }];

  function draw(s: Jobs, W: number, warp: number): void {
    const now = s.t, L = plan(W, 100, 94, 100), r = s.run, { wx, wy, my, l, fx } = L;
    const lift = (k: string) => over(k) ? 5 : 0;

    // ---- the floor
    floor.begin();
    floor.pit(L.ch);
    floor.pit(L.tray);
    floor.well(fx, my, 78, 72);
    const real = s.mails.filter((m) => !m.same), [ax, ay, bx, by] = L.labels;
    const label = (x: number, y: number, t: string, n: number, c = 'lb') =>
      floor.text(c, x, y, n ? t + '  ' + n : t);
    label(ax, ay, 'Queue', s.queue.length);
    W > 599
      ? label(W - 4, by, 'Completed', s.done.length, 'lb end')
      : label(bx, by, 'Completed', s.done.length);
    label(l, my + 93, 'Emails sent', real.length);
    label(W - 4, my + 93, 'Dead letters', s.dead.length, 'lb end');
    if (warp > 1.5) {
      const x = L.back - 12, y = L.qy + 84;
      floor.text('ff', x + 20, y, 'Fast forward');
      floor.path('fi', `M${x} ${y - 10}l5 5l-5 5M${x + 7} ${y - 10}l5 5l-5 5`);
    }
    floor.end();

    // ---- the queue: the oldest is next to the worker; the tail of a long line becomes a deck
    const N = s.queue.length, line = slots(L, N), renewed = s.log.findLast((f) => f.k === 'renew');
    // Right after a renewal the new time is shown for a moment.
    const fresh = !!r && renewed?.n === r.n && now - renewed.t < 900;
    for (let i = N - 1; i >= 0; i--) {
      const q = s.queue[i], [x, y] = line.at(i);
      const own = r?.n === q.n, left = q.until - now;
      cast.put(queueG, 'q' + q.n, {
        x,
        y,
        p: SLIP,
        n: line.clear(i) ? q.n : '',
        c: q.held ? 'held' + (own ? '' : left > 0 ? ' alone' : ' alone word') : 'wait',
        s: !q.held
          ? ''
          : own && left > 45_000 && !fresh
          ? 'leased'
          : left <= 0 && left > -RULES.graceMs
          ? 'grace'
          : clock(left),
        d: q.held ? .5 : 4,
        z: lift(q.held ? 'held' : 'order'),
        from: [L.press[0] + 73, L.press[1] + 6],
        exit: 'none',
      });
    }
    tag.begin();
    count(tag, line.more, line.at(N - 1)[0], line.at(line.full)[0], L.qy + 15);
    tag.end();

    // A renewal: the worker sends word to the stored message, and its hold starts again.
    spark.begin();
    if (fresh) {
      const q = still() ? 1 : Math.min(1, (now - renewed.t) / 320);
      const [x, y] = line.at(s.queue.findIndex((q) => q.n === r.n));
      if (q < 1) {
        const [a, b] = L.wide ? [wx + 12, wy + 46] : [wx + 60, wy + 8];
        const u = a + (x + (L.wide ? 52 : 20) - a) * q, v = b + (y + (L.wide ? 23 : 52) - b) * q;
        spark.poly('cb now', [u, v + 7], [u + 7, v], [u + 18, v], [u + 11, v + 7]);
      } else spark.poly('fi', ...SLIP.map(([u, v]) => [x + u - 3.5, y + v + 3.5] as Pt));
    }
    spark.end();

    // ---- the worker
    const m = cast.put(workG, 'worker', {
      x: wx,
      y: wy,
      p: MACHINE,
      h: 8,
      d: s.up ? 8 : 1,
      c: s.up ? 'worker' : 'worker off',
      z: lift('worker'),
    });
    face ??= new Pen(svg('g', m.g));
    face.begin();
    face.well(14, 14, 72, 72);
    face.text('wn', 100, 31, 'Worker');
    const wait = r ? Math.ceil((r.endAt - now) / 1000) : 0;
    face.text(
      'ws' + (r?.phase === 'wait' ? ' am' : ''),
      100,
      50,
      !s.up
        ? 'Stopped'
        : !r
        ? 'Idle'
        : r.phase === 'wait'
        ? `Retry in ${wait} s`
        : r.mailed
        ? 'Saving result'
        : `Attempt ${r.try}/${RULES.maxRetries + 1}`,
    );
    if (r) {
      // Where this try has got to. The envelope marks the moment the email leaves.
      if (r.phase === 'wait') {
        bar(face, 'pt', 100, 174);
        bar(face, 'pa', 100, 100 + 74 * (r.endAt - now) / (r.endAt - r.from));
      } else {
        const a = Math.min(1, (now - r.from) / (r.mailAt - r.from));
        const b = Math.max(0, (now - r.mailAt) / (r.endAt - r.mailAt));
        bar(face, 'pt', 100, 125);
        bar(face, 'pf', 100, 100 + 25 * a);
        bar(face, 'pt', 144, 174);
        bar(face, 'pf', 144, 144 + 30 * b);
        const e = r.mailed ? 'pe on' : 'pe';
        face.poly(e, [128, 66], [142, 66], [142, 77], [128, 77]);
        face.path(e + ' fl', 'M128.5 66.5L135 72L141.5 66.5');
      }
    }
    face.end();

    // ---- piles
    const pile = (g: Element, list: typeof s.done, c: string, i: string, at: Pt) =>
      list.slice(-3).forEach((d, k) =>
        cast.put(g, d.id ? 'w' + d.id : 'q' + d.n, {
          x: at[0] + k * 5.5,
          y: at[1] - k * 5.5,
          p: SLIP,
          n: d.n,
          c,
          i,
          exit: 'none',
          z: lift(c),
          ...(c === 'done' ? { fill: 1 } : {}),
        })
      );
    pile(pileG, s.done, 'done', TICK, L.end);
    pile(pileG, s.dead, 'dead', DEAD, [fx + 12, my + 9]);

    // ---- the working copy
    if (r) {
      const p = r.phase === 'work' ? (now - r.from) / (r.endAt - r.from) : 0;
      const failed = r.phase === 'wait' && now - r.from < 500;
      fill.to = p;
      if (still() || (p < .02 && r.try < 2)) fill.jump(p);
      const i = s.queue.findIndex((q) => q.n === r.n);
      const c = r.phase === 'work' ? 'run' : failed ? 'fail' : 'again';
      const look: Look = {
        x: wx + 25,
        y: wy + 23,
        p: SLIP,
        n: r.n,
        c,
        i: c === 'run' ? '' : failed ? CROSS : TURN,
        fill: fill.v,
        z: lift('run') || lift(c),
        from: line.at(i),
        exit: 'cut',
      };
      const o = cast.put(runG, 'w' + r.id, look);
      if (failed && seen !== r.from) {
        seen = r.from;
        o.x.kick(420);
      }
    }

    // ---- the emails: down the chute, then along the tray
    const cols = [...new Set(real.map((m) => m.n))], C = cols.length;
    const step = Math.min(64, (L.r - l - 88) / Math.max(1, C - 1)), hole: Pt = [wx + 24, wy + 34];
    const times: Record<number, number> = {}, total: Record<number, number> = {};
    for (const m of real) total[m.n] = (total[m.n] ?? 0) + 1;
    const firstCol = Math.max(0, C - 40);
    for (const e of s.mails) {
      const k = cols.indexOf(e.n), again = times[e.n] ?? 0, id = 'm' + e.id;
      if (!e.same) times[e.n] = again + 1;
      if (e.same ? now - e.t > SKIPPED : k < firstCol || again > 2) continue;
      const level = e.same ? 0 : again, was = cast.all.get(id);
      const falling = !!(was ? was.y.v < my - 2 : now - e.t < 600) && !still();
      cast.put(mailG, id, {
        // A skipped one stops over the email that was sent before.
        x: falling ? L.c + 7 : l + 15 + k * step + (e.same ? 9 : level * 5),
        y: my + (e.same ? 3 : 22 - level * 9),
        p: ENV,
        n: level + 1 < total[e.n] && !falling && now - real.findLast((m) => m.n === e.n)!.t > 900
          ? ''
          : e.n,
        at: [e.same ? 5 : 7, 32],
        sat: [e.same ? 25.5 : 31, 32],
        s: e.same ? 'skip' : level ? '×' + (level + 1) : '',
        i: FLAP + (e.key && !level && !e.same ? KEY : ''),
        h: 3,
        d: e.same ? .5 : 3,
        c: level ? 'mail bad' : e.same ? 'mail same' : 'mail',
        z: over('mail') || (level && over('twice')) || (e.key && over('key')) ? 5 : 0,
        from: hole,
      });
    }
    // A gate closes the chute when mail is off; the email runs into it.
    const gate = wy + 100 + (W > 599 ? 20 : 25),
      last = s.log.findLast((f) => f.k === 'fail' || f.k === 'dead');
    if (last && now - last.t < 700) {
      cast.put(mailG, `x${last.t}`, {
        x: L.c + 7,
        y: gate - 43,
        p: ENV,
        n: last.n,
        at: [7, 32],
        i: FLAP,
        h: 3,
        c: 'mail bad',
        from: [L.c + 7, wy + 58],
        low: true,
      });
    }
    cast.put(gateG, 'gate', {
      x: !s.mailUp ? L.c - 4 : W > 599 ? L.c + 72 : L.c - 118,
      y: gate,
      p: GATE,
      h: 4,
      n: s.mailUp ? 'Mail server on' : 'Mail server off',
      at: [6, 14.5],
      c: s.mailUp ? 'gate' : 'gate bad',
    });

    // ---- the order to press
    const b = over('order');
    cast.put(pressG, 'press', {
      x: L.press[0],
      y: L.press[1],
      p: PRESS,
      n: s.next,
      s: 'Invite',
      at: [9, 29],
      sat: [8.5, 52],
      c: 'press',
      h: 6,
      d: down('order') ? 0 : b ? 9 : 6,
    });
  }

  // ---------------------------------------------------------------- the reader's run

  /** A hold runs out much faster than everything else, so its time is squeezed in the drawing. */
  const at = (t: number) => {
    const p = parts.findLast((p) => p.t <= t)!;
    return p.c + (t - p.t) / p.k;
  };

  function drawRun(s: Jobs, W: number, dt: number): boolean {
    const now = s.t, R = 8, H = 24, x0 = 40, w = W - x0 - 26, k = rate(s) > 1 ? SKIP : 1;
    if (!s.log.length) parts = [{ t: 0, c: 0, k: 1 }];
    const p = parts.at(-1)!;
    if (p.k !== k) parts.push({ t: now, c: at(now), k });
    const total = Math.max(w / .05, at(now));
    if (total < span.to || !span.v) span.jump(total);
    span.to = total;
    if (still()) span.jump(total);
    const moving = [span, fill, row].map((q) => q.step(dt)).includes(true);
    const X = (t: number) => x0 + at(t) / Math.max(span.v, at(now)) * w;
    // With many orders the drawing follows the one that is running.
    row.to = Math.max(42, Math.min((s.run?.n ?? s.queue[0]?.n ?? s.next) - 2, s.next - R));
    if (s.log.length < 2 || still()) row.jump(row.to);
    const first = row.v, floorY = R * H + 14;
    mine.begin();

    // The time when no worker ran, and the time that was skipped.
    let off = -1;
    const band = (a: number, b: number) => {
      mine.poly('cd', [X(a), 2], [X(b), 2], [X(b), floorY], [X(a), floorY]);
      if (X(b) - X(a) > 80) mine.text('ct mid', (X(a) + X(b)) / 2, floorY - 4, 'worker down');
    };
    for (const f of s.log) {
      if (f.k === 'crash') off = f.t;
      if (f.k === 'up') band(off, f.t), off = -1;
    }
    if (off >= 0) band(off, now);
    for (let i = 0; i < R; i++) mine.poly('cg', [x0, i * H + 15], [x0 + w, i * H + 15]);
    mine.poly('ca', [x0, floorY], [x0 + w, floorY]);
    const unit = [5, 10, 20, 60].find((u) => u * 1000 / span.v * w > 52) ?? 120;
    let free = x0 - 1;
    for (let t = 0; t <= now && s.log.length; t += unit * 1000) {
      const x = X(t), q = parts.findLast((p) => p.t <= t)!;
      if (x < free || q.k > 1) continue;
      free = x + 44;
      mine.poly('ca', [x, floorY], [x, floorY + 5]);
      mine.text(t ? 'ct mid' : 'ct', x, floorY + 20, t ? t / 1000 : '0 s');
    }
    parts.forEach((p, i) => {
      if (p.k === 1) return;
      const a = p.c, b = parts[i + 1]?.c ?? at(now), x = x0 + (a + b) / 2 / span.v * w;
      mine.path('cs', `M${x - 5} ${floorY + 5}l7-10M${x} ${floorY + 5}l7-10`);
      const sec = ((parts[i + 1]?.t ?? now) - p.t) / 1000 | 0;
      if (sec > 3) mine.text('ct mid', x, floorY + 20, '+' + sec + ' s');
    });

    for (let n = Math.ceil(first - .2); n < Math.min(s.next, first + R - .8); n++) {
      const y = (n - first) * H + 15, log = s.log.filter((f) => f.n === n);
      mine.text('cn', 6, y + 5, n);
      const line = (c: string, a: number, b: number) => mine.poly(c, [X(a), y], [X(b), y]);
      const marks: Fact[] = [];
      log.forEach((f, i) => {
        if (['mail', 'same', 'fail', 'dead', 'done', 'giveup'].includes(f.k)) marks.push(f);
        // Each stretch runs from one fact to the next one that ends it.
        const end = log.slice(i + 1).find((g) => !['mail', 'same', 'renew'].includes(g.k));
        const a = f.t, b = end?.t ?? now;
        if (f.k === 'stored' || f.k === 'back') line('cw', a, b);
        if (f.k === 'fail') mine.poly('cr', [X(a) + 15, y], [Math.max(X(a) + 15, X(b)), y]);
        if (f.k === 'crash') line('ch', a, b);
        if (f.k === 'run') {
          const A = X(a), B = Math.max(A + 8, X(b));
          mine.poly(
            end ? end.k === 'crash' ? 'cb cx' : 'cb' : 'cb now',
            [A, y + 6],
            [A + 5, y - 6],
            [
              B,
              y - 6,
            ],
            [B - 5, y + 6],
          );
        }
      });
      for (const f of marks) {
        const x = X(f.t);
        if (f.k === 'mail' || f.k === 'same') {
          const c = f.k === 'same' ? 'ce same' : f.times > 1 ? 'ce bad' : 'ce';
          mine.poly(c, [x - 7, y - 5], [x + 7, y - 5], [x + 7, y + 5], [x - 7, y + 5]);
          mine.path(c + ' fl', `M${x - 6.5} ${y - 4.5}L${x} ${y + .5}L${x + 6.5} ${y - 4.5}`);
        } else if (f.k === 'done') mine.path('ck', `M${x + 5} ${y}l4 4l8-9`);
        else {
          const u = x + 8, d = f.k === 'fail' ? 4 : 2.5;
          if (d < 4) {
            mine.poly('cf bx', [u - 6, y - 6], [u + 6, y - 6], [u + 6, y + 6], [u - 6, y + 6]);
          }
          mine.path(
            d < 4 ? 'cf bx' : 'cf',
            `M${u - d} ${y - d}l${2 * d} ${2 * d}M${u + d} ${y - d}l${-2 * d} ${2 * d}`,
          );
        }
      }
    }
    if (!s.log.length) mine.text('ct mid', x0 + w / 2, 104, 'No jobs yet');
    mine.end();
    return moving;
  }

  return {
    draw,
    chart: drawRun,
    rate,
    goals(s) {
      const has = (k: string, f: (f: Fact) => boolean = () => true) =>
        s.log.some((g) => g.k === k && f(g));
      const failed = s.log.filter((f) => f.k === 'fail').map((f) => f.n);
      const keyed = s.log.filter((f) => f.k === 'same').map((f) => f.n);
      return [
        [
          s.next > 44,
          s.log.some((f) =>
            f.k === 'run' && f.try === 1 &&
            s.log.some((g) => g.k === 'stored' && g.n === f.n && f.t - g.t > 1_200)
          ) || (!!s.run && s.queue.length > 1),
        ],
        [failed.length > 0, has('done', (f) => failed.includes(f.n))],
        [has('crash', (f) => f.mailed), has('mail', (f) => f.times > 1)],
        [has('keyon'), has('done', (f) => keyed.includes(f.n))],
      ];
    },
    counts(s) {
      const real = s.mails.filter((m) => !m.same).map((m) => m.n);
      return [
        s.next - 42,
        s.log.filter((f) => f.k === 'run').length,
        real.length,
        real.length - new Set(real).size,
      ];
    },
    controls: (s) => ({
      order: { t: `Send invitation ${s.next}` },
      mail: { t: s.mailUp ? 'Stop mail' : 'Start mail', on: !s.mailUp },
      worker: { t: s.up ? 'Crash worker' : 'Start worker', on: !s.up },
      long: { t: s.long ? 'Short job' : 'Long job', on: s.long },
      key: { t: s.key ? 'Remove key' : 'Add key', on: s.key },
    }),
    say(f, s) {
      const n = `Invitation ${f.n}`;
      switch (f.k) {
        case 'stored':
          return `{order} ${n} stored. Its email job is in the queue.`;
        case 'run':
          return f.try > 1
            ? `{run} ${n}: attempt ${f.try} of 4.`
            : `{run} Worker started invitation ${f.n}. The message {held} is leased.`;
        case 'mail':
          return f.times > 1
            ? `{twice} Duplicate email sent for invitation ${f.n}.`
            : `{mail} Email sent for invitation ${f.n}.`;
        case 'same':
          return skip(f);
        case 'fail':
          return `{fail} ${n}: attempt failed. Retry in ${f.ms / 1000} ${
            f.ms > 1000 ? 'seconds' : 'second'
          }.`;
        case 'dead':
          return `{dead} ${n} failed four times and moved to the dead letter queue.`;
        case 'giveup':
          return `{dead} ${n} reached five deliveries and moved to the dead letter queue.`;
        case 'done':
          return `{done} ${n} completed. The queue removed the message.`;
        case 'crash':
          return f.n
            ? `{lost} Worker crashed while running invitation ${f.n}. The message {held} is still in the queue.`
            : '{worker} Worker crashed. No job was running.';
        case 'up':
          return s.queue.some((q) => q.held)
            ? '{worker} Worker started. The leased message {held} returns when its visibility timeout expires.'
            : '{worker} Worker started.';
        case 'back':
          return `{order} Visibility timeout expired. ${n} is back in the queue.`;
        case 'renew':
          return `{held} ${n} is still running. The worker renewed the lease for 60 seconds.`;
        case 'longon':
          return '{run} Jobs now take 70 seconds. The visibility timeout is 60 seconds.';
        case 'longoff':
          return '{run} Jobs are short again.';
        case 'mailoff':
          return '{fail} Mail server stopped.';
        case 'mailon':
          return '{mail} Mail server started.';
        case 'keyon':
          return '{key} Idempotency key added to the email request.';
        case 'keyoff':
          return '{mail} Idempotency key removed.';
      }
      return '';
    },
    status(s) {
      const f = s.log.at(-1), g = s.log.findLast((f) => f.k === 'same');
      if (g && s.t - g.t < SKIPPED && ['same', 'done', 'run'].includes(f!.k)) return skip(g);
      const q = s.queue.find((q) => q.held && q.n !== s.run?.n && q.until <= s.t);
      if (!q || f!.t > q.until) return '';
      return s.up
        ? '{held} Visibility timeout expired. The message returns after 1 second of grace.'
        : '{held} Visibility timeout expired. A running worker returns the message to the queue.';
    },
  };
};
