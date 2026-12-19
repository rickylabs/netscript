/** Draws the state of `workflow.model.ts`. It decides nothing; it only shows. */
import { type Frame, Pen, Spring, still, svg, type View } from './engine.ts';
import { bar, count, MACHINE, plan, PRESS, SLIP, slots } from './plan.ts';
import { line, long, part, type Pt, shape } from './shape.ts';
import type { Fact } from './types.ts';
import { DAY, type Flow, free, owes, STOCK } from './workflow.model.ts';

const PAY = shape(64, 64, 19, 19, 19, 19), COIN = shape(34, 34, 10, 10, 10, 10);
const BOX = shape(30, 30), TAPE = 'M11 1v8h8v-8', HAND = shape(56, 32);
const FLAG: Pt[] = [[0, 0], [40, 0], [29, 11], [40, 22], [0, 22]];
const CARD = { wide: shape(92, 60, 0, 10), tall: shape(76, 60, 0, 10) };

export const hm = (m: number): string =>
  12 + (m / 60 | 0) + ':' + ('' + (m % 60 | 0)).padStart(2, '0');
/** A refunded coin stays this long next to its word. */
const REFUND = 2_200;

/** The time line has the same place under the stage as in the reader's own run. */
const X0 = 40, span = (W: number) => W - X0 - 44;

export const workflowView = ({ stage, chart, cast, over, down }: Frame): View<Flow> => {
  const floor = new Pen(svg('g', stage));
  const [cardG, boxG, coinG, lookG, workG, pileG, runG, tagG, clockG, fly, pressG] = [
    ...'12345678901',
  ].map(() => svg('g', stage));
  const mine = new Pen(chart), row = new Spring(42), look = new Pen(lookG), tag = new Pen(tagG);
  /** Orders whose card has reached its place. */
  const placed = new Set<number>();
  cast.fly = fly;
  let face: Pen | undefined;

  /** Which box lies where. The model counts them; here each one keeps its identity. */
  function boxes(log: readonly Fact[]) {
    const stock = Array.from({ length: STOCK }, (_, i) => i), out: number[] = [];
    const on: Record<number, number> = {};
    for (const f of log) {
      if (f.k === 'reserved') on[f.n!] = stock.pop()!;
      if (f.k === 'released') stock.push(on[f.n!]), delete on[f.n!];
      if (f.k === 'shipped') out.push(on[f.n!]), delete on[f.n!];
    }
    return { stock, on, out };
  }

  function draw(s: Flow, W: number): void {
    const L = plan(W, 170, 162, 0), { wx, wy, my, l, fx, c } = L, now = s.t, u = s.busy;
    const lift = (k: string) => over(k) ? 5 : 0;
    const ry = my + 166, X = (m: number) => X0 + m / DAY * span(W);

    // ---- the floor
    floor.begin();
    floor.pit(L.ch);
    floor.pit(L.tray);
    floor.well(fx, my, 78, 72);
    const [ax, ay, bx, by] = L.labels, stock = boxes(s.log);
    const label = (x: number, y: number, t: string, n: number, c = 'lb') =>
      floor.text(c, x, y, n ? t + '  ' + n : t);
    label(ax, ay, 'Messages', s.inbox.length);
    W > 599
      ? label(W - 4, by, 'Shipped', stock.out.length, 'lb end')
      : label(bx, by, 'Shipped', stock.out.length);
    label(l, my + 93, 'Saga state', s.orders.length);
    label(W - 4, my + 93, 'Stock', s.stock, 'lb end');
    // The day, with the time that has passed.
    floor.well(X0 - 36, ry, span(W) + 78, 34);
    floor.poly('past', [X0 - 36, ry + 4], [X(s.clock), ry + 4], [X(s.clock), ry + 34], [
      X0 - 36,
      ry + 34,
    ]);
    for (let m = 0; m <= DAY; m += L.wide ? 15 : 30) {
      floor.poly('ca', [X(m), ry + 37], [X(m), ry + 42]);
      floor.text('ct mid', X(m), ry + 57, hm(m));
    }

    // ---- what is saved: one card for each order
    const size = L.wide ? 100 : 78, room = (L.r - l - 8) / size | 0;
    const rest = s.orders.filter((o) => o.status !== 'waiting');
    const gone = rest.slice(0, Math.max(0, s.orders.length - room));
    const cards = s.orders.filter((o) => !gone.includes(o));
    const pitch = cards.length > room ? (L.r - l - 12 - size) / (cards.length - 1) : size;
    const seat = (n: number): Pt => [l + 10 + cards.findIndex((o) => o.n === n) * pitch, my + 8];
    const p = L.wide ? CARD.wide : CARD.tall, right = L.wide ? 54 : 39;
    const win: Pt = [wx + 52, wy + 52];
    /** Things leave the machine through the chute first, and then go to their place. */
    const chute = (id: string, w: number, to: Pt): Pt => {
      const was = cast.all.get(id);
      return !still() && (was ? was.y.v < my - 4 && was.x.v > c - 40 : true)
        ? [c + 32 - w / 2, my + 8]
        : to;
    };
    for (const o of cards) {
      const id = 'r' + o.n,
        [x, y] = chute(id, L.wide ? 92 : 76, seat(o.n)),
        open = o.status === 'waiting';
      const overdue = open && s.timers.some((d) => d.n === o.n && d.missed);
      cast.put(cardG, id, {
        x,
        y,
        p,
        n: o.n,
        s: open
          ? 'due ' + hm(o.due)
          : o.status === 'shipped'
          ? 'Shipped'
          : o.money === 'late'
          ? 'Paid late'
          : o.money
          ? 'Refunded'
          : 'Cancelled',
        at: [9, 22],
        sat: [9, 51],
        d: .5,
        h: 2,
        c: 'card ' +
          (overdue
            ? 'over'
            : open
            ? 'open'
            : o.status === 'shipped'
            ? 'paid'
            : o.money === 'late'
            ? 'owed'
            : ''),
        z: lift(open ? 'saved' : 'ended') && 3,
        from: [win[0] - 46, win[1] - 30],
      });
    }

    // ---- the boxes
    const box = (b: number, x: number, y: number, g: Element) =>
      cast.put(g, 'b' + b, { x, y, p: BOX, i: TAPE, h: 7, c: 'box', z: lift('box'), exit: 'none' });
    stock.stock.forEach((b, k) => box(b, fx + 12 + k * 8.5, my + 35 - k * 8.5 + 2, boxG));
    if (!s.orders.length) placed.clear();
    for (const o of s.orders) {
      const b = stock.on[o.n], [x, y] = seat(o.n);
      if (b === undefined) continue;
      // First the card, then its box: it stays on the pile until the card lies in its place.
      const card = cast.all.get('r' + o.n), k = stock.stock.length;
      if (still() || (card && Math.hypot(card.x.v - x, card.y.v - y) < 6)) placed.add(o.n);
      if (placed.has(o.n)) box(b, x + right + 2, y + 1, boxG);
      else box(b, fx + 12 + k * 8.5, my + 37 - k * 8.5, boxG);
    }

    // ---- a timer asks for the saved state before anything else happens
    look.begin();
    const asked = u?.msg.k === 'overdue' && cards.find((o) => o.n === u.msg.n);
    if (asked) {
      const [x, y] = seat(asked.n), a = c + 32, e = x + 30, v = my - 10;
      const way: Pt[] = [[a, wy + 100], [a, v - 8], [a - 8, v], [e + 8, v], [e, v + 8], [e, y]];
      const q = still() ? 1 : Math.max(0, Math.min(1, (now - u.from - 260) / 340));
      if (q) look.path('fi', line(part(way, long(way) * q), true));
      if (q === 1) look.poly('fi', ...p.map(([i, j]) => [x + i - 1.5, y + j + 1.5] as Pt));
    }
    look.end();
    stock.out.forEach((b, k) => box(b, L.end[0] + 2 + k * 8.5, L.end[1] + 28 - k * 8.5, pileG));

    // ---- the process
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
    face.text('wn', 100, 31, 'Process');
    face.text(
      'ws',
      100,
      50,
      !s.up ? 'Stopped' : asked ? 'Reads state' : u ? 'Order ' + u.msg.n : 'Idle',
    );
    if (u) {
      bar(face, 'pt', 100, 174);
      bar(face, 'pf', 100, 100 + 74 * (now - u.from) / (u.endAt - u.from));
    }
    face.end();

    // ---- messages: stored in the channel, then one at a time in the window
    const at = slots(L, s.inbox.length), P2: Pt = [L.press[0] + 77, L.press[1]];
    const show = (g: Element, q: { k: string; n: number }, mid: Pt, live: boolean) => {
      const c = live ? 'run' : '', [x, y] = mid;
      if (q.k === 'placed') {
        cast.put(g, 'o' + q.n, {
          x: x - 26,
          y: y - 26,
          p: SLIP,
          n: q.n,
          c: live ? 'run' : 'wait',
          z: lift('order'),
          from: [L.press[0] + 6, L.press[1] + 6],
          exit: 'none',
        });
      } else if (q.k === 'paid') coin(g, q.n, x - 17, y - 17, c || 'coin');
      else flag(g, q.n, x - 20, y - 11, c || 'flag');
    };
    const coin = (g: Element, n: number, x: number, y: number, c: string) =>
      cast.put(g, 'c' + n, {
        x,
        y,
        p: COIN,
        n,
        at: [8.5, 22],
        c: 'small ' + c,
        z: lift(c === 'bad' ? 'late' : 'coin'),
        from: [P2[0] + 15, P2[1] + 15],
        // A refund leaves the stage, everything else goes on to its next place.
        exit: s.orders.some((o) => o.n === n && o.money === 'back') ? undefined : 'none',
      });
    const flag = (g: Element, n: number, x: number, y: number, c: string) =>
      cast.put(g, 'f' + n, {
        x,
        y,
        p: FLAG,
        n,
        at: [8, 16],
        h: 3,
        c: 'small ' + c,
        z: lift(c === 'flag again' ? 'over' : 'flag'),
        from: win,
      });
    s.inbox.toReversed().forEach((q, j) => {
      const [x, y] = at.at(s.inbox.length - 1 - j);
      show(runG, q, [x + 26, y + 26], false);
    });
    tag.begin();
    count(tag, at.more, at.at(s.inbox.length - 1)[0], at.at(at.full)[0], L.qy + 15);
    tag.end();
    if (u) show(runG, u.msg, win, true);
    for (const o of s.orders) {
      const [x, y] = seat(o.n), back = s.log.findLast((f) => f.k === 'refunded' && f.n === o.n);
      if (o.money === 'back' && now - back!.t < REFUND) {
        // It goes back to where the customer pays, and stops above the button.
        coin(fly, o.n, P2[0] + 15, P2[1] - 38, 'coin');
        floor.text('lb end', P2[0] + 4, P2[1] - 17, 'Refund');
      }
      if ((o.money === 'kept' || o.money === 'late') && cards.includes(o)) {
        coin(
          coinG,
          o.n,
          ...chute('c' + o.n, 34, [x + right, y - 2]),
          o.money === 'late' ? 'bad' : 'coin',
        );
      }
    }

    // ---- the clock: every saved deadline hangs over its minute
    let before = -99, level = 0;
    const timers = s.timers.toSorted((a, b) => a.due - b.due);
    const flags = timers.map((d) => {
      const x = X(Math.min(DAY, d.due));
      level = x - before < 46 ? level + 1 : 0;
      before = level ? before : x;
      const y = ry - 34 - (level < 3 ? level * 17 : 24 + level * 5);
      const was = cast.all.get('f' + d.n);
      if (d.due <= DAY && was && !was.air && was.y.v > my + 90) {
        floor.poly('ca', [x - 1, y + 20], [x - 1, ry + 8]);
      }
      return () => flag(clockG, d.n, x + 1, y, d.missed ? 'flag again' : 'flag');
    });
    // The earliest one stands in front.
    flags.toReversed().forEach((f) => f());
    floor.end();
    const held = down('clock'),
      hand = cast.put(clockG, 'hand', {
        x: X(s.clock) - 28,
        y: ry - 2,
        p: HAND,
        n: hm(s.clock),
        at: [9.5, 21],
        h: 4,
        d: over('clock') || held ? 7 : 4,
        c: 'hand',
      });
    if (held) hand.x.jump(hand.x.to);

    // ---- what the reader can press
    const o = owes(s), sold = free(s) < 1;
    const press = (
      id: string,
      [x, y]: Pt,
      p: readonly Pt[],
      k: string,
      n: string | number,
      t: string,
      at: Pt,
      off: boolean,
    ) =>
      cast.put(pressG, id, {
        x,
        y,
        p,
        n,
        s: t,
        at,
        sat: [at[0] - .5, 52],
        c: off ? 'press idle' : 'press',
        h: 6,
        d: off ? 1 : down(k) ? 0 : over(k) ? 9 : 6,
      });
    press(
      'press',
      L.press,
      PRESS,
      'order',
      sold ? '' : s.next,
      sold ? 'Sold out' : 'Order',
      sold ? [4, 29] : [12, 29],
      sold,
    );
    press('pay', P2, PAY, 'pay', o ? o.n : '', 'Pay', [20, 29], !o);
  }

  // ---------------------------------------------------------------- the reader's run

  function drawRun(s: Flow, W: number, dt: number): boolean {
    const R = 6, H = 25, w = span(W), X = (m: number) => X0 + m / DAY * w, floorY = R * H + 14;
    row.to = Math.max(42, s.next - R);
    if (s.log.length < 2 || still()) row.jump(row.to);
    const moving = row.step(dt), first = row.v;
    mine.begin();
    let off = -1;
    const band = (a: number, b: number) => {
      mine.poly('cd', [X(a), 2], [X(b), 2], [X(b), floorY], [X(a), floorY]);
      if (X(b) - X(a) > 86) mine.text('ct mid', (X(a) + X(b)) / 2, floorY - 4, 'process down');
    };
    for (const f of s.log) {
      if (f.k === 'crash') off = f.c;
      if (f.k === 'up') band(off, f.c), off = -1;
    }
    if (off >= 0) band(off, s.clock);
    for (let i = 0; i < R; i++) mine.poly('cg', [X0, i * H + 15], [X0 + w, i * H + 15]);
    mine.poly('ca', [X0, floorY], [X0 + w, floorY]);
    for (let m = 0; m <= DAY; m += W > 599 ? 15 : 30) {
      mine.poly('ca', [X(m), floorY], [X(m), floorY + 5]);
      mine.text('ct mid', X(m), floorY + 20, hm(m));
    }
    for (let n = Math.ceil(first - .2); n < Math.min(s.next, first + R - .8); n++) {
      const y = (n - first) * H + 15, log = s.log.filter((f) => f.n === n);
      const get = (k: string) => log.find((f) => f.k === k);
      const a = get('placed')!.c, res = get('reserved'), end = get('shipped') ?? get('released');
      mine.text('cn', 6, y + 5, n);
      mine.poly('cw', [X(a), y], [X(res?.c ?? s.clock), y]);
      if (res) {
        // While the order waits, a box is set aside. No code is running.
        const A = X(res.c), B = Math.max(A + 8, X(end?.c ?? s.clock));
        mine.poly(end ? 'cv' : 'cv now', [A, y + 6], [A + 5, y - 6], [B, y - 6], [B - 5, y + 6]);
        const q = X(res.due), f = get('ignored') ? ' off' : get('released') ? ' on' : '';
        if (res.due <= DAY) mine.path('cp' + f, `M${q} ${y + 8}v-19h9l-3 3l3 3h-9`);
      }
      const ship = get('shipped'), gone = get('released');
      if (ship) {
        // The mark keeps clear of the timer's flag.
        const q = X(res?.due ?? -99), x = X(ship.c) + 11;
        mine.path('ck', `M${Math.abs(x + 2 - q) < 14 ? q + 13 : x} ${y}l4 4l8-9`);
      }
      if (gone?.over) {
        mine.path(
          'cu',
          `M${X(gone.c) + 18} ${y + 5}v-7h-9M${X(gone.c) + 12} ${y - 5}l-3.5 3.2l3.5 3.2`,
        );
      }
      for (const f of log.filter((f) => f.k === 'paid')) {
        const late = get('late'), back = get('refunded');
        mine.path(
          late ? 'ce bad' : 'ce',
          line(shape(12, 12, 4, 4, 4, 4).map(([i, j]) => [X(f.c) + i - 6, y + j - 6] as Pt)),
        );
        if (back) mine.path('cu', `M${X(f.c) + 20} ${y}h-11M${X(f.c) + 23} ${y - 4}v8`);
      }
    }
    mine.poly('cl', [X(s.clock), 0], [X(s.clock), floorY]);
    if (!s.log.length) mine.text('ct mid', X0 + w / 2, 94, 'No orders yet');
    mine.end();
    return moving;
  }

  return {
    draw,
    chart: drawRun,
    rate: (s) =>
      (s.up && (s.busy || s.inbox.length)) || s.t - (s.log.at(-1)?.t ?? -1e9) < REFUND + 200
        ? 1
        : 0,
    goals(s) {
      const has = (k: string, f: (f: Fact) => boolean = () => true) =>
        s.log.some((g) => g.k === k && f(g));
      return [
        [has('shipped'), has('ignored')],
        [
          has('fired', (f) => !has('paid', (g) => g.n === f.n && g.c <= f.c)),
          has('released', (f) => !f.over),
        ],
        [has('crash', (f) => f.open > 0), has('released', (f) => f.over > 0)],
        [has('late') || has('refunded'), has('refunded')],
      ];
    },
    counts(s) {
      const n = (f: (o: Flow['orders'][0]) => boolean) => s.orders.filter(f).length;
      return [
        s.next - 42,
        n((o) => o.status === 'shipped'),
        n((o) => o.status === 'cancelled'),
        n((o) => o.money === 'late'),
      ];
    },
    controls(s) {
      const o = owes(s);
      return {
        order: { off: free(s) < 1, t: free(s) < 1 ? 'Sold out' : `Place order ${s.next}` },
        pay: { off: !o, t: o ? `Pay for order ${o.n}` : 'Nothing to pay' },
        clock: { v: s.clock, t: hm(s.clock) },
        later: { t: '+15 min', off: s.clock >= DAY },
        process: { t: s.up ? 'Crash process' : 'Start process', on: !s.up },
        refund: { t: s.refund ? 'Remove refund' : 'Add refund', on: s.refund },
      };
    },
    say(f) {
      const n = `Order ${f.n}`;
      switch (f.k) {
        case 'reserved':
          return `{box} ${n}: item reserved, state saved, timer {flag} set for ${hm(f.due)}.`;
        case 'shipped':
          return f.after
            ? `{coin} ${n} paid and shipped. The payment was in the queue before the timer.`
            : `{coin} ${n} paid. The item {box} ships.`;
        case 'ignored':
          return `{flag} Timer fired for order ${f.n}. The order is paid, so the handler does nothing.`;
        case 'released':
          return f.over
            ? `{flag} Timer for order ${f.n} handled ${f.over} min late. Item {box} released, order cancelled.`
            : `{flag} Timer fired for order ${f.n} at ${
              hm(f.c)
            }. Item {box} released, order cancelled.`;
        case 'crash':
          return f.open
            ? '{worker} Process crashed. The orders {saved} and timers {flag} are still in storage.'
            : '{worker} Process crashed. New messages wait in the queue.';
        case 'missed':
          return `{flag} Timer for order ${f.n} is due. No process is running.`;
        case 'up':
          return '{worker} Process started. It reads the saved orders, timers and messages.';
        case 'late':
          return `{late} Late payment for cancelled order ${f.n}. It is not refunded.`;
        case 'refunded':
          return `{coin} Late payment for cancelled order ${f.n} refunded.`;
        case 'refundon':
          return '{coin} Refund step added. The handler refunds late payments.';
        case 'refundoff':
          return '{late} Refund step removed.';
      }
      return '';
    },
  };
};
