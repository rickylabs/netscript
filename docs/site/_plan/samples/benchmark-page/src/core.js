// Draw lists: a chart is a pure function (data, state, width) -> {w, h, els, hits}.
// The same list is drawn as SVG in the page, tweened between states, and replayed in Figma.
const W4 = [
  310,
  280,
  350,
  800,
  650,
  860,
  710,
  200,
  390,
  390,
  460,
  590,
  220,
  490,
  220,
  470,
  650,
  650,
  650,
  650,
  650,
  650,
  650,
  650,
  650,
  650,
  220,
  220,
  590,
  590,
  590,
  500,
  890,
  670,
  600,
  710,
  690,
  540,
  520,
  730,
  680,
  230,
  400,
  630,
  520,
  860,
  690,
  760,
  590,
  790,
  640,
  610,
  590,
  630,
  710,
  1010,
  640,
  640,
  540,
  390,
  470,
  390,
  590,
  670,
  400,
  560,
  600,
  550,
  600,
  560,
  330,
  620,
  570,
  210,
  210,
  530,
  210,
  900,
  570,
  580,
  600,
  600,
  380,
  500,
  360,
  540,
  550,
  810,
  570,
  590,
  470,
  390,
  230,
  390,
  590,
];
// style: [family, size, line, weight]
export const ST = {
  t: ['s', 17, 24, 500],
  b: ['s', 15, 22, 400],
  bm: ['s', 15, 22, 500],
  c: ['s', 14, 20, 400],
  cm: ['s', 14, 20, 500],
  g: ['s', 13, 18, 400],
  gm: ['s', 13, 18, 500],
  k: ['m', 12, 16, 400],
  n: ['s', 28, 34, 500],
  N: ['s', 44, 48, 500],
};
export const tw = (s, st = 'c') => {
  const [f, z] = ST[st];
  if (f === 'm') return s.length * z * .6;
  let w = 0;
  for (const ch of s) w += W4[ch.charCodeAt(0) - 32] || 600;
  return w / 1000 * z;
};
export const nf = (v) => Math.round(v).toLocaleString('en-US');
export const ms = (v) => v >= 100 ? nf(v) : v >= 10 ? v.toFixed(0) : v.toFixed(1);
export const lin = (d0, d1, r0, r1) => {
  const f = (v) => r0 + (v - d0) / (d1 - d0) * (r1 - r0);
  f.inv = (p) => d0 + (p - r0) / (r1 - r0) * (d1 - d0);
  return f;
};
export const log = (d0, d1, r0, r1) => {
  const a = Math.log10(d0), b = Math.log10(d1);
  return (v) => r0 + (Math.log10(Math.max(v, d0)) - a) / (b - a) * (r1 - r0);
};
const q = (n) => +n.toFixed(2);
export class D {
  constructor(w) {
    this.w = w;
    this.els = [];
    this.hits = [];
    this.h = 0;
  }
  r(id, x, y, w, h, f, o = {}) {
    this.els.push({
      k: 'r',
      id,
      x: q(x),
      y: q(y),
      w: q(Math.max(0, w)),
      h: q(Math.max(0, h)),
      f,
      ...o,
    });
    return this;
  }
  p(id, d, o = {}) {
    this.els.push({ k: 'p', id, d, ...o });
    return this;
  }
  c(id, x, y, r, f, o = {}) {
    this.els.push({ k: 'c', id, x: q(x), y: q(y), r, f, ...o });
    return this;
  }
  t(id, x, y, s, st = 'c', c = 'ink', a = 's', o = {}) {
    this.els.push({ k: 't', id, x: q(x), y: q(y), s: String(s), st, c, a, ...o });
    return this;
  }
  line(id, x1, y1, x2, y2, s = 'line', o = {}) {
    return this.p(id, `M${q(x1)} ${q(y1)}L${q(x2)} ${q(y2)}`, { s, sw: 1, ...o });
  }
  path(id, pts, s, o = {}) {
    return this.p(id, 'M' + pts.map(([x, y]) => q(x) + ' ' + q(y)).join('L'), { s, sw: 2, ...o });
  }
  // A bar standing on the plate: a face and the two sides of the mark.
  slab(id, x, y, w, h, tone = 'sig', d = 4) {
    const [f, l, b] = {
      sig: ['sig', 'sigL', 'sigB'],
      ink: ['ink', 'sideL2', 'sideB2'],
      c2: ['c2', 'c2L', 'c2B'],
      c3: ['c3', 'c3L', 'c3B'],
      c4: ['c4', 'c4L', 'c4B'],
      bar: ['bar', 'qL', 'qB'],
    }[tone];
    const c = 1.5, g = 1;
    if (w < 1 || h < 1) {
      this.r(id, x, y, Math.max(w, 1), Math.max(h, 1), f);
      return this;
    }
    this.p(
      id + '/l',
      `M${q(x - c)} ${q(y + c)}L${q(x - c)} ${q(y + c + h - g)}L${q(x - c - d)} ${
        q(y + c + h - g + d)
      }L${q(x - c - d)} ${q(y + c + d)}Z`,
      { f: l },
    );
    this.p(
      id + '/b',
      `M${q(x - c + g)} ${q(y + h + c)}L${q(x - c + w)} ${q(y + h + c)}L${q(x - c + w - d)} ${
        q(y + h + c + d)
      }L${q(x - c + g - d)} ${q(y + h + c + d)}Z`,
      { f: b },
    );
    return this.r(id, x, y, w, h, f);
  }
  hatch(id, x, y, w, h, s = 'edge', step = 5) {
    let d = '';
    for (let i = step; i < w + h; i += step) {
      const x1 = Math.min(w, i), y1 = i - x1, y2 = Math.min(h, i), x2 = i - y2;
      d += `M${q(x + x1)} ${q(y + y1)}L${q(x + x2)} ${q(y + y2)}`;
    }
    return this.p(id, d, { s, sw: 1 });
  }
  hit(key, x, y, w, h, tip, on) {
    this.hits.push({ key, x, y, w, h, tip, on });
    return this;
  }
  // gridlines with labels below
  xgrid(x, ticks, y0, y1, fmt, o = {}) {
    ticks.forEach((v, i) => {
      this.line('gx' + i, x(v), y0, x(v), y1, i || o.zero === false ? 'line' : 'edge');
      this.t(
        'gl' + i,
        x(v),
        y1 + 18,
        fmt(v, i),
        'g',
        'subtle',
        o.first && !i ? 's' : o.last && i === ticks.length - 1 ? 'e' : 'm',
      );
    });
    return this;
  }
  ygrid(y, ticks, x0, x1, fmt, o = {}) {
    ticks.forEach((v, i) => {
      this.line('gy' + i, x0, y(v), x1, y(v), i || o.zero === false ? 'line' : 'edge');
      this.t('gt' + i, x0 - 10, y(v) + 4.5, fmt(v, i), 'g', 'subtle', 'e');
    });
    return this;
  }
  end(h) {
    this.h = Math.ceil(h);
    return this;
  }
}
// push labels apart so they never touch
export const spread = (items, gap) => {
  const a = items.map((v, i) => ({ v, i, y: v })).sort((m, n) => m.v - n.v);
  for (let k = 0; k < 60; k++) {
    let moved = 0;
    for (let i = 1; i < a.length; i++) {
      const o = gap - (a[i].y - a[i - 1].y);
      if (o > .1) {
        a[i].y += o / 2;
        a[i - 1].y -= o / 2;
        moved = 1;
      }
    }
    if (!moved) break;
  }
  const r = [];
  a.forEach((m) => {
    r[m.i] = m.y;
  });
  return r;
};
// Tooltip position: beside the end of a bar when it fits, else above the mark, else below it.
export const place = (t, w, W, H, h) => {
  if (t.side && w > 520 && t.x + t.side + W <= w) {
    return [
      Math.max(t.x + t.side, t.right ? w - t.right - W : 0),
      Math.max(0, Math.min(h - H, t.y + 7 - H / 2)),
    ];
  }
  const up = t.y - H - 14;
  return [Math.max(0, Math.min(w - W, t.x - W / 2)), up > -40 ? up : t.y + 26];
};
// Squares packed column by column: every square stands for the same number of things.
D.prototype.u = function (id, x, y, n, rows, z, gap, f, o = {}) {
  this.els.push({ k: 'u', id, x: q(x), y: q(y), n, rows, z, gap, f, ...o });
  return this;
};
export const squares = (x, y, n, rows, z, gap, from = 0) => {
  let d = '';
  const N = Math.round(n), s = z + gap;
  for (let i = from; i < N; i++) {
    d += `M${q(x + Math.floor(i / rows) * s)} ${q(y + (i % rows) * s)}h${z}v${z}h-${z}z`;
  }
  return d || 'M0 0';
};
// A label on a filled tab whose pointed end touches the thing it names.
D.prototype.flag = function (id, x, y, s, o = {}) {
  const w = tw(s, 'gm') + 16, h = 22, c = 7, r = o.end === 'r';
  const X = r ? x - w - c : x + c;
  this.p(
    id + '/f',
    r
      ? `M${q(X)} ${q(y - h / 2)}h${q(w)}l${c} ${h / 2}l-${c} ${h / 2}h-${q(w)}z`
      : `M${q(X + w)} ${q(y - h / 2)}h-${q(w)}l-${c} ${h / 2}l${c} ${h / 2}h${q(w)}z`,
    { f: o.f || 'ink' },
  );
  return this.t(id + '/t', X + w / 2, y + 4.5, s, 'gm', o.c || 'plate', 'm');
};
D.prototype.diamond = function (id, x, y, r, f, o = {}) {
  return this.p(
    id,
    `M${q(x)} ${q(y - r)}L${q(x + r)} ${q(y)}L${q(x)} ${q(y + r)}L${q(x - r)} ${q(y)}Z`,
    { f, ...o },
  );
};
export const arc = (cx, cy, r0, r1, a0, a1) => {
  const P = (r, a) => `${q(cx + r * Math.cos(a))} ${q(cy + r * Math.sin(a))}`,
    big = a1 - a0 > Math.PI ? 1 : 0;
  return `M${P(r1, a0)}A${r1} ${r1} 0 ${big} 1 ${P(r1, a1)}L${P(r0, a1)}A${r0} ${r0} 0 ${big} 0 ${
    P(r0, a0)
  }Z`;
};
