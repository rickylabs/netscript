import * as F from './figs.js';
import { attrs, statics, TAG } from './svg.js';
import { ms, nf, place } from './core.js';
const NSV = 'http://www.w3.org/2000/svg',
  calm = matchMedia('(prefers-reduced-motion: reduce)'),
  STILL = () => calm.matches || document.body.classList.contains('still');
// One loop moves every number with a critically damped spring, so a change halfway keeps its speed.
const moving = new Set();
let raf = 0, last = 0;
const loop = (now) => {
  raf = 0;
  const dt = Math.min(.05, (now - (last || now)) / 1000) || .016;
  last = now;
  for (const m of moving) if (m(dt)) moving.delete(m);
  if (moving.size) raf = requestAnimationFrame(loop);
  else last = 0;
};
const wake = (m) => {
  moving.add(m);
  raf ||= requestAnimationFrame(loop);
};
const W0 = 17;
const spring = (q, dt) => {
  if (q.wait > 0) {
    q.wait -= dt;
    return false;
  }
  const c1 = q.x - q.to, c2 = q.v + W0 * c1, e = Math.exp(-W0 * dt);
  q.x = q.to + (c1 + c2 * dt) * e;
  q.v = (c2 - W0 * (c1 + c2 * dt)) * e;
  if (Math.abs(q.x - q.to) < .02 && Math.abs(q.v) < .4) {
    q.x = q.to;
    q.v = 0;
    return true;
  }
  return false;
};
const NUM = /-?\d+\.?\d*/g,
  nums = (d) => d.match(NUM)?.map(Number) || [],
  skel = (d) => d.replace(NUM, '#');
export function mount(host, data, S, bus) {
  const key = host.dataset.fig,
    draw0 = F[key],
    svg = document.createElementNS(NSV, 'svg'),
    tip = document.createElement('div'),
    say = document.createElement('div'),
    live = new Map();
  let g,
    w = 0,
    own = host.dataset.state ? JSON.parse(host.dataset.state) : {},
    over = {},
    sel = -1,
    cur = null,
    seen = false,
    shown = false,
    dirty = false;
  svg.classList.add('xs');
  svg.setAttribute('role', 'img');
  svg.tabIndex = 0;
  svg.setAttribute('aria-label', host.dataset.label || key);
  tip.className = 'tip';
  tip.hidden = true;
  say.className = 'sr';
  say.setAttribute('aria-live', 'polite');
  host.append(svg, tip, say);
  const step = (dt) => {
    let rest = true;
    for (const n of live.values()) {
      if (!n.run) continue;
      let done = true;
      for (const [k, q] of Object.entries(n.q)) {
        if (Array.isArray(q)) {
          for (const a of q) done = spring(a, dt) && done;
          let i = 0;
          n.el.setAttribute(k, n.tpl.replace(/#/g, () => +q[i++].x.toFixed(2)));
        } else if (q.x !== q.to || q.v) {
          done = spring(q, dt) && done;
          n.el.setAttribute(k, +q.x.toFixed(3));
        }
      }
      if (done) n.run = false;
      else rest = false;
    }
    return rest;
  };
  const paint = (move = true) => {
    g = draw0(data, { ...S, ...own, ...over }, w);
    svg.setAttribute('viewBox', `0 0 ${w} ${g.h}`);
    svg.setAttribute('width', w);
    svg.setAttribute('height', g.h);
    const go = move && !STILL(), enter = go && !seen, keep = new Set();
    let prev = null, run = false;
    for (const e of g.els) {
      keep.add(e.id);
      let n = live.get(e.id);
      if (!n || n.k !== e.k) {
        n?.el.remove();
        n = { k: e.k, el: document.createElementNS(NSV, TAG[e.k]), q: {}, fresh: true };
        live.set(e.id, n);
      }
      const st = statics(e);
      for (const [k, v] of Object.entries(st)) if (n.s?.[k] !== v) n.el.setAttribute(k, v);
      if (n.s) { for (const k in n.s) if (!(k in st)) n.el.removeAttribute(k); }
      n.s = st;
      if (e.k === 't' && n.txt !== e.s) n.el.textContent = n.txt = e.s;
      const A = attrs(e);
      A.opacity ??= 1;
      const born = n.fresh, wait = enter ? (e.dl || 0) / 1000 : 0;
      for (const [k, v] of Object.entries(A)) {
        if (k === 'd') {
          const t = skel(v);
          if (e.k === 'u' || born || n.tpl !== t || !go) {
            n.tpl = t;
            n.q.d = e.k === 'u' ? undefined : nums(v).map((x) => ({ x, to: x, v: 0 }));
            if (e.k === 'u') delete n.q.d;
            n.el.setAttribute('d', v);
          } else {
            nums(v).forEach((x, i) => {
              n.q.d[i].to = x;
            });
            n.run = run = true;
          }
          continue;
        }
        const q = n.q[k];
        if (!q || !go || e.now) {
          n.q[k] = { x: v, to: v, v: 0 };
          n.el.setAttribute(k, v);
        } else if (q.to !== v) {
          q.to = v;
          n.run = run = true;
        }
      }
      if (born && go) {
        const from = (k, x) => {
          const q = n.q[k];
          if (!q) return;
          q.x = x;
          q.wait = wait;
          n.el.setAttribute(k, x);
          n.run = run = true;
        };
        const G = e.g;
        if (enter && G === 'x') from('width', 0);
        else if (enter && G === 'xr') {
          from('x', e.x + e.w);
          from('width', 0);
        } else if (enter && G === 'y') {
          from('y', e.y + e.h);
          from('height', 0);
        } else if (enter && G === 'draw') {
          n.el.setAttribute('pathLength', 1);
          n.el.classList.add('draw');
        } else if (!enter || G === 'o') from('opacity', 0);
      }
      n.fresh = false;
      const after = prev ? prev.nextSibling : svg.firstChild;
      if (after !== n.el) svg.insertBefore(n.el, after);
      prev = n.el;
    }
    for (const [id, n] of live) {
      if (!keep.has(id)) {
        n.el.remove();
        live.delete(id);
      }
    }
    if (run) wake(step);
    host.dispatchEvent(new CustomEvent('drawn', { detail: g }));
  };
  const draw = (move) => {
    if (!w) return;
    if (!shown && !STILL()) {
      dirty = true;
      return;
    }
    paint(move);
    seen = true;
    dirty = false;
  };
  const show = (h) => {
    if (!h?.tip || (cur && cur.key !== h.key)) {
      tip.hidden = true;
      return;
    }
    const a = h.on?.app, pick = a && a !== F.NX && a !== F.NS && a !== S.vs && full1(a);
    tip.innerHTML = `<b>${h.tip.t}</b>${
      h.tip.r.map(([a, b]) => `<span><i>${a}</i><em>${b}</em></span>`).join('')
    }${pick ? `<u>Select to compare with ${data.series[F.NX].short}</u>` : ''}`;
    tip.hidden = false;
    const [x, y] = place(h.tip, w, tip.offsetWidth, tip.offsetHeight, g.h);
    tip.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
    say.textContent = h.tip.t + ', ' + h.tip.r.map((r) => r.join(' ')).join(', ');
  };
  const full1 = (a) => !!data.cells['batteries.' + S.cpu][a];
  const pick = (h) => {
    if ((h?.key ?? null) === (cur?.key ?? null)) return;
    cur = h || null;
    const { app, ...mine } = h?.on || {};
    over = mine;
    svg.style.cursor = app && full1(app) && app !== F.NX && app !== F.NS ? 'pointer' : '';
    if ((S.hover ?? null) !== (app ?? null)) bus.hover(app);
    else draw(true);
    if (!app && !Object.keys(mine).length) draw(true);
    else if (Object.keys(mine).length) {
      draw(true);
      bus.mine?.(host, mine);
    }
    if (!h) bus.mine?.(host, {});
    show(h);
  };
  const at = (ev) => {
    const r = svg.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    let b, bd = 1e9;
    for (const h of g?.hits || []) {
      if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) {
        const d = Math.hypot(h.x + h.w / 2 - x, h.y + h.h / 2 - y);
        if (d < bd) b = h, bd = d;
      }
    }
    if (!b && g?.near) {
      for (const h of g.hits) {
        const d = Math.hypot(h.x + h.w / 2 - x, h.y + h.h / 2 - y);
        if (d < Math.min(bd, g.near)) b = h, bd = d;
      }
    }
    return b;
  };
  svg.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'touch') pick(at(e));
  });
  svg.addEventListener('pointerleave', () => pick(null));
  svg.addEventListener('click', (e) => {
    const h = at(e);
    if (e.pointerType === 'touch' && cur?.key !== h?.key) {
      pick(h);
      return;
    }
    if (h?.on?.app) bus.choose(h.on.app);
  });
  svg.addEventListener('blur', () => {
    sel = -1;
    pick(null);
  });
  svg.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (d) {
      e.preventDefault();
      sel = Math.max(0, Math.min(g.hits.length - 1, sel + d));
      pick(g.hits[sel]);
    }
    if (e.key === 'Enter' && cur?.on?.app) bus.choose(cur.on.app);
    if (e.key === 'Escape') {
      sel = -1;
      pick(null);
    }
  });
  new ResizeObserver(() => {
    const n = Math.floor(host.clientWidth);
    if (n && n !== w) {
      w = n;
      if (seen || STILL()) draw(false);
      else {
        g = draw0(data, { ...S, ...own }, w);
        svg.setAttribute('width', w);
        svg.setAttribute('height', g.h);
        if (shown) draw(true);
      }
    }
  }).observe(host);
  new IntersectionObserver((es) => {
    shown = es[es.length - 1].isIntersecting;
    if (shown && (!seen || dirty)) {
      draw(true);
      host.dispatchEvent(new Event('first'));
    }
  }, { rootMargin: '0px 0px -8% 0px' }).observe(host);
  const list = document.createElement('div');
  list.className = 'list';
  list.hidden = true;
  list.tabIndex = 0;
  host.append(list);
  let on = false;
  const table = () => {
    const G = draw0(data, { ...S, ...own }, 900),
      seenKey = new Set(),
      rows = (key === 'duel'
        ? F.duelOf(data, S).map((
          r,
        ) => [r.l, [[data.labels[F.NX], r.u(r.x)], [data.labels[S.vs], r.u(r.y)]]])
        : key === 'ring'
        ? F.CPU.map((
          [n],
          i,
        ) => [n, [['CPU time', F.full(data, S)[own.who || F.NX].cpu[i].toFixed(3) + ' ms']]])
        : key === 'hundred'
        ? []
        : G.hits.filter((h) => h.tip).map((h) => [h.tip.t, h.tip.r])).filter((r) => {
          const k = JSON.stringify(r);
          return !seenKey.has(k) && seenKey.add(k);
        });
    if (/^(field|bump)$/.test(key)) {
      const n = (r) => +r[1][key === 'bump' ? 1 : 0][1].split(', ').pop().replace(/[^\d.]/g, '');
      rows.sort((a, b) => n(b) - n(a));
    }
    const cols = [...new Set(rows.flatMap((r) => r[1].map((x) => x[0])))];
    list.innerHTML = `<table><thead><tr><th>${host.dataset.first || 'Framework'}</th>${
      cols.map((c) => `<th>${c}</th>`).join('')
    }</tr></thead><tbody>${
      rows.map(([n, r]) =>
        `<tr><th scope="row">${n}</th>${
          cols.map((c) => `<td>${r.find((x) => x[0] === c)?.[1] ?? ''}</td>`).join('')
        }</tr>`
      ).join('')
    }</tbody></table>`;
  };
  return {
    host,
    key,
    get state() {
      return { ...S, ...own };
    },
    get visible() {
      return shown;
    },
    get hits() {
      return g?.hits || [];
    },
    draw,
    set: (o) => {
      Object.assign(own, o);
      draw(true);
      if (on) table();
    },
    over: (o) => {
      over = o;
      draw(true);
    },
    refresh: () => {
      cur = null;
      tip.hidden = true;
      over = {};
      draw(true);
      if (on) table();
    },
    toggle: () => {
      on = !on;
      list.hidden = !on;
      svg.style.display = on ? 'none' : '';
      tip.hidden = true;
      if (on) table();
      return on;
    },
  };
}
