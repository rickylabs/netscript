/**
 * The shared stage: springs, solid plates, a drawing pen, and the loop that joins a pure model to a
 * drawing. Nothing in here knows what a job or a payment is.
 */
import { line, type Pt, r1, sides } from './shape.ts';
import type { Act, Fact, Model } from './types.ts';

type El = Element & { $?: Record<string, unknown> };

/** Write an attribute only when it changed. This is what keeps busy frames cheap. */
export function set(e: El, k: string, v: string | number): void {
  const c = (e.$ ??= {});
  if (c[k] === v) return;
  c[k] = v;
  if (k === '#') e.textContent = '' + v;
  else e.setAttribute(k, '' + v);
}
export function svg(tag: string, parent?: Element, cls?: string): El {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (cls) set(e, 'class', cls);
  parent?.append(e);
  return e;
}
export const still = (): boolean => matchMedia('(prefers-reduced-motion:reduce)').matches;

// ---------------------------------------------------------------- motion

/**
 * A value that follows its target. The target is smoothed first and then followed by a spring, so
 * it starts gently, stops gently and can change its mind at any moment without a jump.
 */
export class Spring {
  to: number;
  private m: number;
  private s = 0;
  constructor(public v: number, private w = 25, private zeta = 1, private lag = 17) {
    this.to = this.m = v;
  }
  step(dt: number): boolean {
    for (let left = dt / 1000; left > 1e-6; left -= .004) {
      const h = Math.min(left, .004);
      this.m += (this.to - this.m) * Math.min(1, this.lag * h);
      this.s += ((this.m - this.v) * this.w * this.w - 2 * this.zeta * this.w * this.s) * h;
      this.v += this.s * h;
    }
    if (Math.abs(this.to - this.v) > .04 || Math.abs(this.s) > .6) return true;
    this.jump(this.to);
    return false;
  }
  jump(v: number): void {
    this.v = this.m = this.to = v;
    this.s = 0;
  }
  kick(s: number): void {
    this.s += s;
  }
}

// ---------------------------------------------------------------- solids

/** What a solid should look like right now. */
export interface Look {
  x: number;
  y: number;
  /** Class names: the state. */
  c: string;
  /** Outline. Keep one array per kind, so that it is only measured once. */
  p: readonly Pt[];
  /** Where it appears when it is new. */
  from?: Pt;
  /** Extra height over its resting place. */
  z?: number;
  /** Thickness at rest, and now. `x` and `y` are the face at rest; a thinner body sinks. */
  h?: number;
  d?: number;
  /** Number, second line, and line art. */
  n?: string | number;
  s?: string;
  i?: string;
  /** Share of the face that is filled, from the bottom left. */
  fill?: number;
  /** How it leaves: it fades, is cut in two, or falls off. */
  exit?: 'cut' | 'drop' | 'none';
  /** Where the two halves slide to when it is cut. */
  to?: Pt;
  /** It stays in its own layer while it moves, so it can pass behind something. */
  low?: boolean;
  /** Where the number and the second line sit. */
  at?: Pt;
  sat?: Pt;
}

export class Solid {
  g: El = svg('g');
  x: Spring;
  y: Spring;
  z: Spring = new Spring(0, 26, 1, 30);
  d: Spring;
  o: Spring = new Spring(0, 30, 1, 60);
  look: Look;
  gone = false;
  /** In the air: it is drawn above everything that rests. */
  air = false;
  mark = 0;
  private sh = svg('path', this.g, 'sh');
  private l = svg('path', this.g, 'l');
  private b = svg('path', this.g, 'b');
  private face = svg('path', this.g, 'f');
  private n = svg('text', this.g, 'n');
  private s = svg('text', this.g, 's');
  private i = svg('path', this.g, 'i');
  private ink?: El[];
  constructor(look: Look) {
    const [x, y] = look.from ?? [look.x, look.y];
    this.look = look;
    this.x = new Spring(x);
    this.y = new Spring(y);
    this.d = new Spring(look.d ?? look.h ?? 4, 34, .5, 60);
    if (look.from) this.o.jump(1);
  }
  aim(l: Look): void {
    this.look = l;
    this.gone = false;
    set(this.g, 'data-gone', 0);
    this.x.to = l.x;
    this.y.to = l.y;
    this.o.to = 1;
  }
  /** Returns true while anything is still moving. */
  step(dt: number, snap: boolean): boolean {
    const l = this.look, all = [this.x, this.y, this.z, this.d, this.o], z = l.z ?? 0;
    // It lifts in proportion to the distance left, so it is coming down before it arrives.
    const far = Math.hypot(this.x.to - this.x.v, this.y.to - this.y.v);
    this.z.to = z + (this.gone || snap ? 0 : Math.min(13, Math.max(0, far - 5) * .3));
    this.d.to = l.d ?? l.h ?? 4;
    if (snap) {
      all.forEach((s) => s.jump(s.to));
      this.air = false;
      return false;
    }
    const up = this.z.v > 2.5 + z;
    if (this.air && !up && !this.gone) this.d.kick(-60); // it lands, and the body gives a little
    this.air = up;
    return all.map((s) => s.step(dt)).includes(true);
  }
  paint(id: string): void {
    const l = this.look, z = Math.max(0, this.z.v), d = Math.max(0, this.d.v), t = r1(d);
    const up = z + d - (l.h ?? 4), k = r1(z + d + 1.5), c = this.g.$!;
    set(this.g, 'transform', `translate(${r1(this.x.v + up)} ${r1(this.y.v - up)})`);
    set(this.g, 'class', 'o ' + l.c);
    set(this.g, 'opacity', Math.round(this.o.v * 100) / 100);
    if (c.t !== t || c.p !== l.p) {
      c.t = t;
      c.p = l.p;
      const [a, b] = sides(l.p, t);
      set(this.l, 'd', a || 'M0 0');
      set(this.b, 'd', b || 'M0 0');
      set(this.face, 'd', line(l.p));
      set(this.sh, 'd', line(l.p));
    }
    set(this.sh, 'transform', `translate(${-k} ${k})`);
    set(this.sh, 'opacity', r1(Math.min(1, z / 5)));
    this.write(this.n, this.s, l);
    set(this.i, 'd', l.i ?? 'M0 0');
    if (l.fill === undefined && !this.ink) return;
    if (!this.ink) {
      // A second, inverted face that is uncovered along a 45 degree edge.
      const clip = svg('clipPath', this.g), g = svg('g', this.g, 'v');
      set(clip, 'id', id);
      set(g, 'clip-path', `url(#${id})`);
      this.ink = [svg('path', clip), svg('path', g, 'f'), svg('text', g, 'n'), svg('text', g, 's')];
      this.g.append(this.i);
    }
    const [m, f, n, s] = this.ink, w = Math.max(...l.p.map((p) => p[0])), q = (l.fill ?? 0) * w * 2;
    set(f, 'd', line(l.p));
    this.write(n, s, l);
    set(m, 'd', line([[-1, w - q], [q + 1, w + 2], [-1, w + 2]]));
  }
  private write(n: El, s: El, l: Look): void {
    const [x, y] = l.at ?? [8, 22], [u, v] = l.sat ?? [8, 43];
    set(n, '#', l.n ?? '');
    set(n, 'x', x);
    set(n, 'y', y);
    set(s, '#', l.s ?? '');
    set(s, 'x', u);
    set(s, 'y', v);
  }
}

/** Keeps one solid per id. Anything that is not asked for again leaves the stage. */
export class Cast {
  all: Map<string, Solid> = new Map();
  private t = 0;
  private at = new Map<Element, Element>();
  /** The layer for whatever is in the air. */
  fly?: Element;
  constructor(private root: string) {}
  begin(): void {
    this.t++;
    this.at.clear();
  }
  put(layer: Element, id: string, look: Look): Solid {
    let s = this.all.get(id);
    if (!s) this.all.set(id, s = new Solid(look));
    s.aim(look);
    s.mark = this.t;
    if (s.air && this.fly && !look.low) layer = this.fly;
    // Painter's order is the order of the calls. The page is only touched when it changed.
    const last = this.at.get(layer);
    let next = last ? last.nextElementSibling : layer.firstElementChild;
    while (next && next !== s.g && (next as El).$?.['data-gone']) next = next.nextElementSibling;
    if (next !== s.g) last ? last.after(s.g) : layer.prepend(s.g);
    this.at.set(layer, s.g);
    return s;
  }
  /** Set for one frame when the reader starts over, so that a piece that leaves is not cut in two. */
  fresh = false;
  step(dt: number, snap: boolean): boolean {
    let on = false;
    for (const [id, s] of this.all) {
      if (s.mark !== this.t && !s.gone) {
        s.gone = true;
        set(s.g, 'data-gone', 1);
        s.o.to = 0;
        const { exit } = s.look;
        if (exit === 'cut' && !snap && !this.fresh) this.cut(id, s);
        if (exit === 'cut' || exit === 'none') s.o.jump(0);
        if (exit === 'drop') s.y.to += 46;
      }
      on = s.step(dt, snap) || on;
      if (s.gone && s.o.v < .02) {
        s.g.remove();
        this.all.delete(id);
      } else s.paint(this.root + id);
    }
    this.fresh = false;
    return on;
  }
  /** Cut a solid from corner to corner and let the two halves slide apart. */
  private cut(id: string, s: Solid): void {
    const { p, c, h = 4, to = [s.x.v, s.y.v] } = s.look, cls = c + ' lost';
    [p.filter(([x, y]) => x <= y), p.filter(([x, y]) => x >= y)].forEach((half, i) => {
      const k = i ? 10 : -10;
      const q = new Solid({ x: s.x.v, y: s.y.v, c: cls, p: half, h, from: [s.x.v, s.y.v] });
      q.aim({ x: to[0] + k, y: to[1] - k, c: cls, p: half, h, d: 1 });
      // Gone after 450 ms, so that it does not lie over the next thing that happens.
      q.o = new Spring(1, 17, 1, 9);
      q.o.to = 0;
      q.gone = true;
      set(q.g, 'data-gone', 1);
      s.g.after(q.g);
      this.all.set(id + '/' + i, q);
    });
  }
}

/** Draws plain marks. Use it like paper; it keeps the same elements underneath. */
export class Pen {
  private k = 0;
  constructor(readonly g: Element) {}
  begin(): this {
    this.k = 0;
    return this;
  }
  private next(tag: string): El {
    let e = this.g.childNodes[this.k++] as El | undefined;
    if (e && e.nodeName !== tag) {
      const n = svg(tag);
      e.replaceWith(n);
      e = n;
    }
    return e ?? svg(tag, this.g);
  }
  path(c: string, d: string): void {
    const e = this.next('path');
    set(e, 'class', c);
    set(e, 'd', d);
  }
  poly(c: string, ...p: Pt[]): void {
    this.path(c, line(p));
  }
  text(c: string, x: number, y: number, s: string | number): void {
    const e = this.next('text');
    set(e, 'class', c);
    set(e, 'x', r1(x));
    set(e, 'y', r1(y));
    set(e, '#', s);
  }
  /** A pit: cut into the page, with its top and right walls in view. Corners go clockwise. */
  pit(p: readonly Pt[], t = 4): void {
    const n = p.length;
    this.path('wf', line(p));
    let top = '', right = '';
    p.forEach(([x, y], i) => {
      const [u, v] = p[(i + 1) % n];
      if (u > x) {
        const a = p[(i + n - 1) % n][1] > y ? 0 : t;
        top += line([[x, y], [u, y], [u - t, y + t], [x - a, y + t]]);
      } else if (v > y) {
        const b = p[(i + 2) % n][0] < u ? 0 : t;
        right += line([[x, y], [x, v], [x - t, v + b], [x - t, y + t]]);
      }
    });
    this.path('wt', top);
    this.path('wr', right);
  }
  well(x: number, y: number, w: number, h: number): void {
    this.pit([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
  }
  end(): void {
    while (this.g.childNodes.length > this.k) this.g.lastChild!.remove();
  }
}

// ---------------------------------------------------------------- the loop

export interface Control {
  /** Text of the button. */
  t?: string;
  on?: boolean;
  off?: boolean;
  /** Place of a slider. */
  v?: number;
}
export interface View<S> {
  draw(s: S, w: number, warp: number): void;
  /** Draw the reader's own run. Returns true while it is still moving. */
  chart(s: S, w: number, dt: number): boolean;
  /** Which goals are met: `goals(s)[step][i]`. */
  goals(s: S): boolean[][];
  /** Words for what just happened. `{name}` is an inline symbol. */
  say(f: Fact, s: S): string;
  /** A sentence for right now. It replaces the last fact on screen and is not kept in the event list. */
  status?(s: S): string;
  /** How fast the clock runs. 0 means that nothing is going to happen by itself. */
  rate(s: S): number;
  controls(s: S): Record<string, Control>;
  /** Numbers for the counts under the drawing. */
  counts(s: S): number[];
}
export interface Frame {
  stage: Element;
  chart: Element;
  cast: Cast;
  /** Is this control hovered, or this symbol pointed at? */
  over(k: string): boolean;
  down(k: string): boolean;
}

/** A mounted illustration that code can drive by hand: for tests, pictures and measurements. */
export type Mounted<S> = HTMLElement & {
  sim: {
    act(a: Act): void;
    go(step: number): void;
    reset(): void;
    run(ms: number, dt?: number): void;
    wake(): void;
    /** How long each of the last frames took, in milliseconds. */
    work: number[];
    state(): S;
  };
};

/** Join a model to a view, inside a figure that is already on the page. */
export function mount<S extends { t: number; log: readonly Fact[] }>(
  root: HTMLElement,
  model: Model<S>,
  make: (f: Frame) => View<S>,
  seed = 42,
): Mounted<S> {
  const $ = <T extends Element = HTMLElement>(q: string) => root.querySelector<T>(q)!;
  const $$ = (q: string) => [...root.querySelectorAll<HTMLElement>(q)];
  const stage = $<SVGElement>('.live'), chart = $<SVGElement>('.mine'), box = stage.parentElement!;
  const words = $('.words'), aria = $('[role=status]'), log = $('ol'), hint = words.innerHTML;
  const cast = new Cast(root.id + '-');
  const work: number[] = [];
  let over = '', down = '', point = '', queue: string[] = [], said = hint, shown = hint;
  let state = model.start(seed), speed = 1, warp = 1, width = box.clientWidth;
  let raf = 0, last = 0, spoken = 0;
  let timer: ReturnType<typeof setTimeout> | 0 = 0;

  const view = make({
    stage,
    chart,
    cast,
    over: (k) => over === k || point === k,
    down: (k) => down === k,
  });
  const symbol = (s: string) =>
    s.replace(/\{(\w+)\}/g, (_, k) => $(`[data-y="${k}"]`)?.outerHTML ?? '');

  /** One frame of `dt` real milliseconds. */
  function tick(dt: number): boolean {
    const r = view.rate(state);
    warp += ((r || 1) - warp) * (r > 1 ? .07 : .4);
    if (Math.abs(warp - 1) < .05) warp = 1;
    if (r) state = model.advance(state, state.t + dt * speed * warp);
    hear();
    tell();
    cast.begin();
    view.draw(state, width, warp);
    const moving = cast.step(dt * speed, still());
    return view.chart(state, width, dt * speed) || moving || r > 0;
  }
  function frame(now: number): void {
    const a = performance.now(), on = tick(last ? Math.min(now - last, 50) : 16);
    last = on ? now : 0;
    raf = on ? requestAnimationFrame(frame) : 0;
    if (work.push(performance.now() - a) > 2000) work.shift();
  }
  function wake(): void {
    raf ||= requestAnimationFrame(frame);
  }
  function hear(): void {
    if (spoken === state.log.length) return;
    for (; spoken < state.log.length; spoken++) {
      const s = view.say(state.log[spoken], state);
      if (!s) continue;
      queue.push(said = s);
      log.insertAdjacentHTML('beforeend', `<li>${symbol(s)}`);
    }
    timer ||= setTimeout(() => {
      timer = 0;
      aria.textContent = queue.join(' ').replace(/\{\w+\} ?/g, '');
      queue = [];
    }, 600);
    check();
  }
  function tell(): void {
    const s = view.status?.(state) || said;
    if (s !== shown) words.innerHTML = symbol(shown = s);
  }
  function pace(v: number): void {
    speed = v;
    $('.slow span').textContent = `Speed ${v < .3 ? '¼' : v < 1 ? '½' : 1}×`;
  }
  function check(): void {
    const all = view.goals(state), c = view.controls(state), n = view.counts(state);
    $$('[data-s]').forEach((b, i) =>
      b.classList.toggle('ok', !!all[i]?.length && !all[i].includes(false))
    );
    $$('[data-g]').forEach((li) => {
      const [i, j] = li.dataset.g!.split('.'), ok = all[+i][+j];
      li.classList.toggle('ok', ok);
      li.querySelector('i')!.textContent = ok ? 'Done: ' : 'To do: ';
    });
    $$('[data-a]').forEach((b) => {
      const v = c[b.dataset.a!] ?? {};
      b.classList.toggle('on', !!v.on);
      b.setAttribute('aria-disabled', '' + !!v.off);
      if (v.v !== undefined) (b as HTMLInputElement).value = '' + v.v;
      const at = b.querySelector('span');
      if (v.t) {
        at
          ? at.textContent = v.t
          : b.setAttribute(v.v === undefined ? 'aria-label' : 'aria-valuetext', v.t);
      }
    });
    $$('dd').forEach((d, i) => d.textContent = '' + n[i]);
  }
  function go(i: number): void {
    root.dataset.step = '' + i;
    $$('[data-s]').forEach((b, k) => b.setAttribute('aria-current', k === i ? 'step' : 'false'));
    $$('[data-p]').forEach((p, k) => p.inert = k !== i);
    $$('[data-from]').forEach((b) => b.classList.toggle('later', +b.dataset.from! > i));
    wake();
  }
  function act(a: Act): void {
    if (view.controls(state)[a.k]?.off) return;
    state = model.send(state, a);
    hear();
    tell();
    check();
    wake();
  }
  function reset(): void {
    clearTimeout(timer);
    state = model.start(seed);
    cast.fresh = true;
    spoken = timer = 0;
    // What was still waiting to be read out belongs to the old run.
    queue = [];
    said = hint;
    log.textContent = aria.textContent = '';
    pace(1);
    tell();
    check();
    go(0);
  }

  $$('[data-a]').forEach((b) => {
    const k = b.dataset.a!, at = (o: string, d: string) => () => (over = o, down = d, wake());
    b.onclick = () => {
      if (b.tagName === 'INPUT') return;
      act({ k });
      if (+b.dataset.from! > +root.dataset.step!) go(+b.dataset.from!);
    };
    b.onpointerenter = b.onfocus = b.onpointerup = at(k, '');
    b.onpointerleave = b.onblur = b.onpointercancel = at('', '');
    b.onpointerdown = at(k, k);
    b.oninput = () => (act({ k, v: +(b as HTMLInputElement).value }), check());
  });
  // A symbol in the text lifts its objects on the stage.
  root.onpointerover = (e) => {
    const k = (e.target as Element).closest<HTMLElement>('[data-o]')?.dataset.o ?? '';
    if (k !== point) point = k, wake();
  };
  $$('[data-s]').forEach((b, i) => b.onclick = () => go(i));
  $$('[data-next]').forEach((b, i) => b.onclick = () => (go(i + 1), $$('[data-s]')[i + 1].focus()));
  $('.reset').onclick = reset;
  $('.slow').onclick = () => pace(speed > .3 ? speed / 2 : 1);
  new ResizeObserver(() => {
    // A width of 0 means that the illustration is hidden, for example in a closed tab.
    if (!box.clientWidth || box.clientWidth === width) return;
    width = box.clientWidth;
    tick(0);
    cast.all.forEach((s) => (s.x.jump(s.x.to), s.y.jump(s.y.to)));
    wake();
  }).observe(box);
  root.classList.add('js');
  width = box.clientWidth;
  check();
  go(0);
  tick(0);

  /** Drive the stage by hand: for tests, pictures and measurements. */
  const run = (ms: number, dt = 16) => {
    cancelAnimationFrame(raf);
    raf = 0;
    for (; ms > 0; ms -= dt) tick(dt);
  };
  return Object.assign(root, { sim: { act, go, reset, run, wake, work, state: () => state } });
}
