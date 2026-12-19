import { SAY } from './say.js';
import { mount } from './live.js';
import * as F from './figs.js';
const S = { mode: 'batteries', cpu: 2, group: 'all', vs: 'spring' },
  $ = (q, r = document) => [...r.querySelectorAll(q)],
  figs = [];
let t = 0;
const words = () => {
  $('[data-say]').forEach((e) => {
    const v = SAY[e.dataset.say](DATA, { ...S, ...(e.closest('.w')?._st || {}) })
      .replace(/-(?=next|stable)/g, '-\u2060');
    if (e.textContent !== v) e.textContent = v;
  });
  $('[data-cap]').forEach((e) => {
    e.hidden = !SAY.cap(DATA, S);
  });
  $('[data-chip]').forEach((e) => {
    const v = SAY[e.dataset.chip](DATA, S);
    e.lastElementChild.textContent = v;
    e.classList.toggle('up', v[0] === '+');
  });
  $('[data-set]').forEach((b) =>
    b.setAttribute('aria-pressed', String(S[b.dataset.set]) === b.dataset.v)
  );
  const A = Object.keys(DATA.cells['batteries.' + S.cpu]).filter((a) => a !== F.NX && a !== F.NS);
  $('select[data-vs]').forEach((e) => {
    const h = A.map((a) => [DATA.labels[a], a]).sort((a, b) => a[0].localeCompare(b[0])).map((
      [l, a],
    ) => `<option value="${a}"${a === S.vs ? ' selected' : ''}>${l}</option>`).join('');
    if (e._h !== h) e.innerHTML = e._h = h;
    e.value = S.vs;
  });
};
const all = () => {
  words();
  figs.forEach((f) => f.refresh());
};
const bus = {
  hover(a) {
    S.hover = a;
    for (const f of figs) f.draw(true);
  },
  choose(a) {
    if (a === F.NX || a === F.NS || a === S.vs || !DATA.cells['batteries.' + S.cpu][a]) return;
    S.vs = a;
    all();
  },
  mine(host, o) {
    const p = host.closest('[data-link]');
    if (p) {
      figs.forEach((f) => {
        if (f.host !== host && p.contains(f.host)) f.over(o);
      });
    }
  },
};
$('[data-fig]').forEach((h) => {
  const f = mount(h, DATA, S, bus);
  figs.push(f);
  h._fig = f;
});
const of = (e) => $('[data-fig]', e.closest('.w'))[0]._fig;
const race = (slow = 1) => {
  const h = $('[data-fig=second]')[0], f = h?._fig;
  if (!f) return;
  cancelAnimationFrame(t);
  const out = $('[data-clock]')[0],
    T0 = performance.now(),
    go = (n) => {
      const p = Math.min(1, (n - T0) / 1000 / slow);
      f.draw(false);
      f.set({ t: p });
      out.textContent = p.toFixed(2) + ' s';
      if (p < 1) t = requestAnimationFrame(go);
      else f.set({ t: undefined });
    };
  t = requestAnimationFrame(go);
};
document.addEventListener('click', (e) => {
  const q = (s) => e.target.closest(s);
  let b;
  if ((b = q('[data-tv]'))) {
    const on = of(b).toggle();
    b.setAttribute('aria-pressed', on);
    b.setAttribute('aria-label', on ? 'Show as chart' : 'Show as table');
  }
  if ((b = q('[data-set]'))) {
    const v = b.dataset.v;
    S[b.dataset.set] = isNaN(v) ? v : +v;
    if (!DATA.cells['batteries.' + S.cpu][S.vs]) S.vs = 'spring';
    all();
  }
  if ((b = q('[data-own]'))) {
    // A second click on the open tab shows its list.
    if (e.isTrusted && b.getAttribute('aria-pressed') === 'true') {
      $('.sp>select', b.closest('.seg')).forEach((x) => x.parentNode === b.parentNode && x.showPicker?.());
    }
    const v = b.dataset.v,
      o = { [b.dataset.own]: v === 'vs' ? S.vs : isNaN(v) || v === '' ? v : +v };
    $(`[data-own=${b.dataset.own}]`, b.closest('.w')).forEach((x) =>
      x.setAttribute('aria-pressed', x === b)
    );
    const w = b.closest('.w');
    w._st = { ...w._st, ...(b.dataset.own === 'who' ? { flow: v } : {}) };
    w._vs = v === 'vs' ? b.dataset.own : w._vs === b.dataset.own ? null : w._vs;
    of(b).set(o);
    words();
  }
  if ((b = q('[data-step]'))) {
    const A = [...$('select[data-vs]')[0].options].map((o) => o.value), i = A.indexOf(S.vs);
    S.vs = A[(i + +b.dataset.step + A.length) % A.length];
    all();
  }
  if ((b = q('[data-race]'))) race(+b.dataset.race);
  if (q('[data-theme]')) document.body.classList.toggle('dark');
});
document.addEventListener('change', (e) => {
  if (e.target.matches('[data-vs]')) {
    S.vs = e.target.value;
    all();
    // In a row of tabs, the list also opens the tab of the stack.
    $('button[aria-pressed=false]', e.target.parentNode).forEach((b) => b.click());
  }
});
const followVs = new MutationObserver(() => {});
const all0 = all;
$('.w').forEach((w) => {
  if (w.querySelector('[data-v=vs]')) w._f = 1;
});
const sync = () =>
  $('.w').forEach((w) => {
    if (w._vs) {
      const f = $('[data-fig]', w)[0]._fig;
      if (f.state[w._vs] !== S.vs) f.set({ [w._vs]: S.vs });
    }
  });
document.addEventListener('click', sync);
document.addEventListener('change', sync);
$('[data-fig=second]').forEach((h) =>
  h.addEventListener('first', () => {
    if (
      !document.body.classList.contains('still') &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    ) race(1);
  }, { once: true })
);
$('[data-fig=second]').forEach((h) =>
  h.addEventListener('drawn', (e) => {
    $('[data-unit]')[0].textContent = e.detail.unit;
  })
);
const lead = (b) => {
  const s = b.parentNode;
  if (s.scrollWidth > s.clientWidth) s.scrollLeft = b.offsetLeft - s.offsetLeft - 48;
};
addEventListener('load', () => $('.seg [aria-pressed=true]').forEach(lead));
document.addEventListener('click', (e) => {
  const b = e.target.closest('.seg button');
  if (b) lead(b);
});
words();
window.__S = S;
window.__all = all;
window.__figs = figs;
