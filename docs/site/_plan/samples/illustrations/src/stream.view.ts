/** Draws the state of `stream.model.ts`. It decides nothing; it only shows. */
import { type Frame, Pen, Spring, still, svg, type View } from './engine.ts';
import { count, SLIP } from './plan.ts';
import { line, long, part, type Pt, shape } from './shape.ts';
import { due, GOODS, type Live } from './stream.model.ts';
import type { Fact } from './types.ts';

const SHOP = shape(88, 64, 14), HEAD = shape(44, 24), MARK = [40, 6, 6] as const;
/** The page is wide on a phone and has a fixed width next to the shop. */
const PAGES = new Map<number, Pt[]>();
const pageShape = (w: number) => PAGES.get(w) ?? PAGES.set(w, shape(w, 126, 0, 14)).get(w)!;
/** While the page only waits for its next try, the clock runs this many times faster. */
const SKIP = 8;

export const streamView = ({ stage, chart, cast, over, down }: Frame): View<Live> => {
  const floor = new Pen(svg('g', stage)), wire = new Pen(svg('g', stage));
  const [tapeG, tagG, pageG, headG, fly, pressG] = [...'123456'].map(() => svg('g', stage));
  const mine = new Pen(chart), tag = new Pen(tagG);
  cast.fly = fly;
  let face: Pen | undefined, tried = 0;
  const open = new Spring(0, 24, .7, 40),
    span = new Spring(0, 12, 1, 9),
    top = new Spring(0, 12, 1, 9);

  function plan(W: number) {
    const wide = W > 599, ty = wide ? 50 : 154, pw = wide ? 300 : W - 14, px = wide ? W - 306 : 9;
    return {
      wide,
      ty,
      /** The shop: three things to sell. */
      shop: (i: number): Pt => wide ? [9 + i * 100, 246] : [9 + i * (W - 106) / 2, 32],
      pw,
      px,
      py: wide ? 218 : 320,
      /** Where the line turns. */
      rail: ty + 128,
      mid: px + pw / 2,
    };
  }

  function draw(s: Live, W: number, warp: number): void {
    const L = plan(W), now = s.t, { ty, px, py, pw, mid, rail } = L, N = s.stream.length;

    // ---- the stream: the newest is on the right, the start of a long one becomes a deck
    const x0 = 24, cap = (W - x0 - 64) / 61 | 0, full = cap - 2;
    const thin = 2 * 61 / Math.max(1, N - 1 - full);
    const at = (pos: number) => {
      const j = N - pos;
      return N <= cap + 1
        ? x0 + (pos - 1) * 61
        : x0 + cap * 61 - Math.min(j, full) * 61 - Math.max(0, j - full) * thin;
    };
    const clear = (pos: number) => N <= cap + 1 || N - pos <= full || thin > 32;

    floor.begin();
    floor.well(0, ty, W - 4, 72);
    floor.text('lb', 0, ty - 24, 'Stream  ' + N);
    floor.text('lb', 0, L.shop(0)[1] - 16, 'Shop');
    s.stream.forEach((c) => {
      const o = cast.all.get('e' + c.pos);
      if (clear(c.pos) && (!o || !o.air)) floor.text('ct mid', at(c.pos) + 26, ty - 6, c.pos);
    });
    if (warp > 1.5) {
      const x = L.wide ? px : 0, y = py - 12;
      floor.text('ff', x + 20, y, 'Fast forward');
      floor.path('fi', `M${x} ${y - 10}l5 5l-5 5M${x + 7} ${y - 10}l5 5l-5 5`);
    }
    floor.end();

    const flying = s.flights.map((f) => f.pos);
    for (const c of s.stream) {
      const read = c.pos <= s.page.pos, [sx, sy] = L.shop(c.i);
      cast.put(tapeG, 'e' + c.pos, {
        x: at(c.pos),
        y: ty + 9,
        p: SLIP,
        n: clear(c.pos) ? c.v : '',
        s: clear(c.pos) ? GOODS[c.i] : '',
        at: [8, 43],
        sat: [8, 20],
        d: read ? .5 : 4,
        c: 'ev ' + (read ? 'read' : 'wait'),
        z: over('event') ? 5 : 0,
        ...(c.from ? { from: [sx + 18, sy + 6] as Pt } : {}),
        exit: 'none',
      });
    }

    tag.begin();
    if (N > cap + 1 && thin <= 32) count(tag, N - 1 - full, at(1), at(N - full), ty + 24);
    tag.end();

    // ---- the position of the page, and the line that joins it to the page
    const hx = s.page.pos ? at(s.page.pos) + 26 : x0 + 2;
    const head = cast.put(headG, 'head', {
      x: hx - 22,
      y: ty + 82,
      p: HEAD,
      n: s.page.pos || '–',
      at: [s.page.pos > 9 ? 13.5 : s.page.pos ? 18 : 17.5, 17],
      h: 4,
      c: 'head' + (s.on ? '' : ' off'),
      z: over('head') ? 5 : 0,
    });
    const last = s.log.findLast((f) => f.k === 'try');
    open.to = s.line ? 0 : 1;
    if (last && last.t !== tried && !s.line) open.kick(-16); // it tries, and falls back
    tried = last?.t ?? 0;
    if (still()) open.jump(open.to);
    wire.begin();
    const a = Math.round(head.x.v) + 22, gap = Math.max(0, open.v) * 18;
    const turn = Math.min(10, Math.abs(mid - a) / 2) * Math.sign(mid - a), hb = ty + 108;
    const path: Pt[] = [[a, hb], [a, rail - Math.abs(turn)], [a + turn, rail], [mid - turn, rail], [
      mid,
      rail + Math.abs(turn),
    ], [mid, py + 2]];
    const tone = s.on ? '' : ' off',
      shift = (p: readonly Pt[]) => p.map(([x, y]) => [x - 4, y + 4] as Pt);
    // It is cut in the middle, which is the long run below the stream, and both ends at 45 degrees.
    const ropes = gap < .5
      ? [path]
      : [path, path.toReversed()].map((p) => part(p, long(p) / 2 - gap));
    const ends = gap < .5 ? [] : ropes.map((p) => {
      const [[x, y], [u, v]] = p.slice(-2), d = Math.hypot(u - x, v - y) || 1;
      const i = (u - x) / d, j = (v - y) / d;
      return [[u + j * 4, v + i * 4], [u - j * 4, v - i * 4], [
        u - j * 4 + i * 8,
        v - i * 4 + j * 8,
      ]] as Pt[];
    });
    for (const [c, move] of [['s', shift], ['f', (p: readonly Pt[]) => p]] as const) {
      ropes.forEach((p) => wire.path('r' + c + tone, line(move(p), true)));
      ends.forEach((p) => wire.path((c === 's' ? 're sd' : 're') + tone, line(move(p))));
    }
    wire.end();

    // ---- the page
    const m = cast.put(pageG, 'page', {
      x: px,
      y: py,
      p: pageShape(pw),
      h: 8,
      c: 'page',
      z: over('page') ? 5 : 0,
    });
    face ??= new Pen(svg('g', m.g));
    face.begin();
    const busy = s.page.pos < N && s.behind, ready = s.page.pos > 0;
    face.text('pn', 16, 106, 'Stock page');
    face.text(
      'ps' + (s.on ? busy ? ' go' : '' : ' no'),
      pw - 16,
      106,
      s.on
        ? !ready ? 'Loading' : busy ? 'Catching up' : 'Live'
        : `Offline, retry in ${Math.ceil((s.retryAt - now) / 1000)} s`,
    );
    const cw = (pw - 32 - 16) / 3, cell = (i: number) => 16 + i * (cw + 8);
    GOODS.forEach((g, i) => {
      const v = s.page.seen[i], x = cell(i);
      const f = s.log.findLast((f) => f.k === 'shown' && f.i === i);
      face!.well(x, 16, cw, 64);
      if (f && now - f.t < 380 && ready) {
        face!.poly('hit', [x + 1, 17], [x + cw - 1, 17], [x + cw - 1, 79], [x + 1, 79]);
      }
      face!.text('pg', x + 10, 39, g);
      face!.text('pv' + (s.on ? '' : ' old'), x + 10, 67, v ?? '–');
    });
    face.end();

    // ---- copies on their way: along the line first, and then into the page
    // What was on its way when the line was cut breaks in two, beside the line and above the page.
    if (!s.line) {
      let k = 0;
      cast.all.forEach((o, id) => {
        if (id[0] !== 'f' || o.gone) return;
        const to: Pt = [a < mid ? mid + 26 + k * 14 : mid - 78 - k * 14, ty + 96];
        o.look = { ...o.look, exit: 'cut', to };
        k++;
      });
    }
    for (const pos of flying) {
      const c = s.stream[pos - 1], id = 'f' + pos + '-' + s.loads, was = cast.all.get(id);
      const turn = L.wide ? rail - 34 : py - 34;
      const first = !still() && (was ? was.y.v < turn - 12 : true);
      // It stops on the rim of its cell, over the edge of the page. The words stay free.
      cast.put(fly, id, {
        x: first ? mid - 26 : px + cell(c.i) + cw / 2 - 26,
        y: first ? turn : py - 36,
        p: SLIP,
        n: c.v,
        s: GOODS[c.i],
        at: [8, 43],
        sat: [8, 20],
        c: 'ev run',
        z: over('copy') ? 5 : 0,
        from: [at(pos), ty + 9],
        exit: 'none',
      });
    }

    // ---- what the reader can press
    GOODS.forEach((g, i) => {
      const k = 's' + i, [x, y] = L.shop(i);
      cast.put(pressG, k, {
        x,
        y,
        p: SHOP,
        n: s.shop[i],
        s: g,
        at: [12, 51],
        sat: [12.5, 24],
        c: 'press',
        h: 6,
        d: down(k) ? 0 : over(k) || over('shop') ? 9 : 6,
      });
    });
  }

  // ---------------------------------------------------------------- the reader's run

  function drawRun(s: Live, W: number, dt: number): boolean {
    const now = s.t, x0 = 40, w = W - x0 - 62, H = 164, N = s.stream.length;
    span.to = Math.max(w / .03, now);
    top.to = Math.max(9, N + 1);
    if (!s.log.length || still()) span.jump(span.to), top.jump(top.to);
    const moving = [span, top, open].map((q) => q.step(dt)).includes(true);
    const X = (t: number) => x0 + t / Math.max(span.v, now) * w,
      Y = (n: number) => H - n / top.v * (H - 8);
    mine.begin();
    let off = -1;
    const band = (a: number, b: number) => {
      mine.poly('cd', [X(a), 2], [X(b), 2], [X(b), H], [X(a), H]);
      if (X(b) - X(a) > 46) mine.text('ct mid', (X(a) + X(b)) / 2, H - 6, 'offline');
    };
    for (const f of s.log) {
      if (f.k === 'cut') off = f.t;
      if (f.k === 'back') band(off, f.t), off = -1;
    }
    if (off >= 0) band(off, now);
    const unit = [2, 5, 10, 20, 50, 100].find((u) => u / top.v * H > 30) ?? 200;
    for (let n = 0; n <= top.v; n += unit) {
      if (n) mine.poly('cg', [x0, Y(n)], [x0 + w, Y(n)]);
      mine.text('cn', 6, Y(n) + 5, n);
    }
    mine.poly('ca', [x0, H], [x0 + w, H]);
    const step = [5, 10, 20, 30, 60, 120].find((u) => u * 1000 / span.v * w > 52) ?? 300;
    for (let t = 0; t * 1000 <= Math.max(span.v, now); t += step) {
      mine.poly('ca', [X(t * 1000), H], [X(t * 1000), H + 5]);
      mine.text(t ? 'ct mid' : 'ct', X(t * 1000), H + 20, t || '0 s');
    }
    // Two stairs: where the stream ends, and how far the page has read. Between them is the gap.
    const stairs = (get: (f: Fact) => number | undefined) => {
      const p: Pt[] = [[X(0), Y(3)]];
      for (const f of s.log) {
        const v = get(f);
        if (v === undefined) continue;
        p.push([X(f.t), p.at(-1)![1]], [X(f.t), Y(v)]);
      }
      // Before the first sale there is a short piece, so that both lines can be seen.
      p.push([Math.max(X(now), x0 + 12), p.at(-1)![1]]);
      return p;
    };
    const end = stairs((f) => f.k === 'sold' ? f.at : undefined);
    const read = stairs((f) => ['shown', 'reload'].includes(f.k) ? f.pos : undefined);
    mine.path('cf2', line([...end, ...read.toReversed()]));
    // Where both are equal they lie side by side.
    mine.path('c1', line(end.map(([x, y]) => [x, y - 1]), true));
    mine.path('c2', line(read.map(([x, y]) => [x, y + 1]), true));
    // Each label takes the space between two grid lines that is nearest to the end of its stair.
    const [ex, ey] = end.at(-1)!, at = (y: number) => Math.round((H - y) / (H - 8) * top.v) / unit;
    const up = Math.floor(at(ey)), low = Math.max(0, Math.ceil(at(read.at(-1)![1])) - 1);
    // Two labels in the same space stand above each other.
    const label = (c: string, k: number, t: string, d: number) =>
      mine.text(c, ex + 9, Y((k + .5) * unit) + 4.5 + (up === low ? d : 0), t);
    label('ct', up, 'stream', -7);
    label('ct pag', low, 'page', 7);
    mine.end();
    return moving;
  }

  return {
    draw,
    chart: drawRun,
    rate(s) {
      if (!s.on) {
        // After a few tries the clock stands still until the reader does something.
        if (!s.line) return s.tries > 4 ? 0 : 1;
        return s.retryAt - s.t > 1_300 ? SKIP : 1;
      }
      return due(s) || s.t - (s.log.at(-1)?.t ?? -1e9) < 600 ? 1 : 0;
    },
    goals(s) {
      const has = (k: string, f: (f: Fact) => boolean = () => true) =>
        s.log.some((g) => g.k === k && f(g));
      const sold = s.log.filter((f) => f.k === 'sold').length;
      const seen = s.log.filter((f) => f.k === 'shown').length;
      const back = s.log.findIndex((f) => f.k === 'back' && f.missed > 2);
      const load = s.log.findIndex((f) => f.k === 'reload');
      const level = (i: number) => i >= 0 && s.log.slice(i).some((f) => f.k === 'level');
      return [
        [sold > 2, seen > 2],
        [has('cut'), has('sold', (f) => f.end - f.pos > 2)],
        [back >= 0, level(back)],
        [load >= 0, level(load)],
      ];
    },
    counts: (s) => [s.stream.length, s.page.pos, s.gap, s.loads],
    controls: (s) => ({
      ...Object.fromEntries(GOODS.map((g, i) => ['s' + i, { t: `Sell ${g}. ${s.shop[i]} left` }])),
      line: { t: s.line ? 'Cut connection' : 'Restore connection', on: !s.line },
      reload: { t: 'Reload page', off: !s.line },
    }),
    say(f) {
      switch (f.k) {
        case 'sold':
          return `{event} Update ${f.at} published: ${GOODS[f.i]} ${f.v}.`;
        case 'shown':
          return f.pos === f.end
            ? `{page} Page applied ${GOODS[f.i]} ${f.v} and committed offset ${f.pos} {head}.`
            : '';
        case 'cut':
          return f.lost
            ? `{lost} Connection lost with ${
              f.lost > 1 ? f.lost + ' updates' : 'an update'
            } in transit. The last committed offset {head} is ${f.pos}.`
            : `{cut} Connection lost. The last committed offset {head} is ${f.pos}.`;
        case 'try':
          return `{cut} Reconnect failed. Next retry in ${f.ms / 1000} seconds.`;
        case 'whole':
          return '{page} Connection restored. The client reconnects on its next retry.';
        case 'back':
          return f.missed
            ? `{head} Connected. The client resumes after offset ${f.pos} with ${f.missed} missed ${
              f.missed > 1 ? 'updates' : 'update'
            }.`
            : `{head} Connected. The client resumes after offset ${f.pos} with no missed updates.`;
        case 'level':
          return '{page} Page is up to date with the shop {shop}.';
        case 'reload':
          return '{page} Page reloaded. It reads the stream from the beginning.';
      }
      return '';
    },
    status(s) {
      // While the page catches up, the line under the drawing follows every commit.
      const f = s.log.at(-1), n = s.stream.length - s.page.pos;
      return f?.k === 'shown' && s.behind && s.on
        ? `{page} Page applied ${
          GOODS[f.i]
        } ${f.v} and committed offset ${f.pos}. Updates left: ${n}.`
        : '';
    },
  };
};
