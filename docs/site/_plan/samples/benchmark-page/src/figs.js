import { arc, D, lin, log, ms, nf, spread, tw } from './core.js';
export const NX = 'netscript-next';
export const NS = 'netscript-stable';
const TS = [NX, NS, 'express-prisma', 'nestjs', 'nextjs', 'fastify-prisma', 'adonis'],
  CO = ['go-gin-gorm', 'dotnet-minimal', 'spring', 'axum-seaorm', 'ktor', 'quarkus'];
export const cohort = (a) =>
  TS.includes(a) ? 'typescript' : CO.includes(a) ? 'compiled' : 'dynamic';
export const inGroup = (a, s) =>
  !s.group || s.group === 'all' || a === NX || a === NS || a === s.vs || cohort(a) === s.group;
const name = (d, a) => d.labels[a],
  short = (d, a) => d.series[a]?.short ?? d.labels[a] ?? a,
  brief = (d, a) =>
    short(d, a).replace(' + Prisma', '').replace(' + GORM', '').replace(
      ' + SeaORM',
      '',
    ).replace('Laravel ', 'L. ').replace('Django REST', 'Django').replace(
      'ASP.NET Core',
      'ASP.NET',
    );
export const full = (d, s) => d.cells['batteries.' + s.cpu];
const any = (d, s) => d.cells[`${s.mode}.${s.cpu}`];
const who = (a, s) => a === NX ? 'sig' : a === NS ? 'ink' : a === s.vs ? 'c2' : 'bar';
const lead = (a, s) => a === NX || a === NS || a === s.vs;
const fade = (a, s, lo = .3) => s.hover && s.hover !== a ? lo : 1;
const tnum = (v) => v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : nf(v);
export const ord = (n) =>
  n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
// A small sign for the language family, the same on every chart: square TypeScript, diamond compiled, circle dynamic.
const sign = (g, id, a, x, y, f, o = {}, z = 4) => {
  const c = cohort(a);
  return c === 'typescript'
    ? g.r(id, x - z, y - z, z * 2, z * 2, f, o)
    : c === 'compiled'
    ? g.diamond(id, x, y, z * 1.32, f, o)
    : g.c(id, x, y, z * 1.08, f, o);
};
const tick = (max, n = 4) => {
  const r = max / n,
    p = 10 ** Math.floor(Math.log10(r)),
    k = [1, 2, 2.5, 5, 10].find((m) => m * p >= r) * p;
  const a = [];
  for (let v = 0; v <= max * 1.0001; v += k) a.push(v);
  return a;
};

// One second of traffic. Every square is the same number of requests.
export function second(d, s, W) {
  const g = new D(W),
    ph = W < 620,
    c = any(d, s),
    rows = Object.entries(c).filter(([a]) => inGroup(a, s)).sort((a, b) => b[1].rps - a[1].rps),
    many = rows.length > 15,
    R = ph || many ? 3 : 4,
    gap = 2,
    lx = ph ? 0 : 186,
    room = W - lx - (ph ? 2 : 84),
    mx = rows[0][1].rps,
    best =
      [5, 10, 20, 25, 40, 50, 100].flatMap((u) =>
        (ph ? [4, 5] : [5, 6, 7]).map((z) => [u, z, Math.ceil(mx / u / R) * (z + gap)])
      ).filter((q) => q[2] <= room).sort((a, b) => b[2] - a[2] || a[0] - b[0])[0] || [100, 4, 0],
    [unit, z] = best,
    st = z + gap,
    RH = ph ? 20 + R * st + 8 : R * st + (many ? 8 : 10),
    t = s.t ?? 1;
  g.unit = unit;
  rows.forEach(([a, r], i) => {
    const y = i * RH,
      ty = ph ? y + 20 : y,
      W0 = who(a, s),
      col = W0 === 'bar' ? 'edge' : W0,
      o = fade(a, s, .35),
      k = W0 === 'bar' ? .68 : 1,
      all = r.rps / unit,
      slow = r.runs ? Math.min(...r.runs) / unit : all,
      n = all * t,
      L = lead(a, s),
      cy = y + (R * st - gap) / 2;
    if (s.hover === a) g.r('hl', ph ? -12 : -16, y - (ph ? 4 : 5), W + (ph ? 24 : 32), RH, 'h0');
    if (!ph) {
      sign(g, 'm/' + a, a, 5, cy, col, { o: o * k });
      g.t('n/' + a, 20, cy + 5, name(d, a), L ? 'bm' : 'b', L ? 'ink' : 'muted', 's', { o });
    } else {
      g.t('n/' + a, 0, y + 13, name(d, a), L ? 'cm' : 'c', L ? 'ink' : 'muted', 's', { o });
      g.t('v/' + a, W, y + 13, nf(r.rps * t), L ? 'cm' : 'c', 'ink', 'e', { o });
    }
    g.u('u/' + a, lx, ty, Math.min(n, slow), R, z, gap, col, { o: o * k });
    if (n > slow) {
      g.u('x/' + a, lx, ty, n, R, z, gap, col, { o: o * k * .45, from: Math.round(slow) });
    }
    const ex = lx + Math.ceil(Math.max(1, Math.round(n)) / R) * st;
    if (r.cap && t === 1) g.hatch('cap/' + a, ex + 2, ty, 14, R * st - gap, 'muted', 5);
    if (!ph) {
      g.t(
        'v/' + a,
        ex + (r.cap && t === 1 ? 24 : 8),
        cy + 5,
        nf(r.rps * t),
        L ? 'bm' : 'b',
        'ink',
        's',
        { o, now: t < 1 },
      );
    }
    g.hit(a, ph ? 0 : -16, y - 5, W + (ph ? 0 : 32), RH, {
      t: name(d, a),
      r: [
        ['Requests per second', nf(r.rps)],
        ...(r.runs ? [['Slower run', nf(Math.min(...r.runs))]] : []),
        ['p99 latency', ms(r.p[3]) + ' ms'],
        ['Peak memory', nf(r.peak) + ' MiB'],
        ...(r.cap ? [['Limited by', 'PostgreSQL CPU']] : []),
      ],
      x: lx + Math.ceil(all / R) * st,
      y: ty,
      side: 76,
    }, { app: a });
  });
  return g.end(rows.length * RH - (ph ? 2 : 8));
}

// Two percentile curves, filled to the bottom edge of the card.
export function curve(d, s, W) {
  const g = new D(W),
    c = full(d, s),
    H = 112,
    A = c[NS].p,
    B = c[NX].p,
    mx = A[4] * 1.04,
    y = lin(0, mx, H, 8),
    X = [0, .5, .72, .86, 1].map((v) => v * W),
    poly = (p) =>
      `M0 ${H}` + p.slice(0, 5).map((v, i) => `L${X[i].toFixed(1)} ${y(v).toFixed(1)}`).join('') +
      `L${W} ${H}Z`,
    ln = (p) => p.slice(0, 5).map((v, i) => [X[i], y(v)]),
    at = s.at ?? 3;
  g.p('fa', poly(A), { f: 'ink', o: .09 }).path('la', ln(A), 'ink', { sw: 2 }).p('fb', poly(B), {
    f: 'sig',
    o: .2,
  }).path('lb', ln(B), 'sig', { sw: 2.5 });
  g.line('at', X[at], 0, X[at], H, 'edge', { dash: [2, 3] });
  g.r('da', X[at] - 4, y(A[at]) - 4, 8, 8, 'ink', { s: 'plate', sw: 2 });
  g.r('db', X[at] - 4, y(B[at]) - 4, 8, 8, 'sig', { s: 'plate', sw: 2 });
  ['p50', 'p90', 'p95', 'p99', 'p99.9'].forEach((l, i) => {
    const a = i ? (X[i - 1] + X[i]) / 2 : 0, b = i < 4 ? (X[i] + X[i + 1]) / 2 : W;
    g.hit('at' + i, a, 0, b - a, H, {
      t: l,
      r: [[short(d, NX), ms(B[i]) + ' ms'], [short(d, NS), ms(A[i]) + ' ms']],
      x: X[i],
      y: y(A[i]),
    }, { at: i });
  });
  return g.end(H);
}

// The median start of both versions on one clock.
export function clock(d, s, W) {
  const g = new D(W),
    k = '.' + s.mode,
    R = [[NX, 'sig'], [NS, 'ink']],
    mx = 1000,
    x = lin(0, mx, 0, W);
  for (let i = 0; i <= 40; i++) {
    g.r('t' + i, Math.min(W - 1, x(i * 25)), i % 10 ? 88 : 84, 1, i % 10 ? 4 : 8, 'edge', {
      o: i % 10 ? .5 : 1,
    });
  }
  [0, 250, 500, 750, 1000].forEach((v, i) =>
    g.t(
      'l' + i,
      x(v),
      108,
      v === 1000 ? '1 s' : v ? v + ' ms' : '0',
      'g',
      'subtle',
      i === 0 ? 's' : i === 4 ? 'e' : 'm',
    )
  );
  R.forEach(([a, c], i) => {
    const v = d.cold[a + k],
      m = v[7],
      y = i * 40,
      l = i ? `${short(d, a)}, ${m} ms` : short(d, a),
      inside = i && tw(l, 'gm') + 24 < x(m);
    g.r('w' + i, 0, y, W, 30, 'well');
    g.r('b' + i, 0, y, x(m), 30, c, { g: 'x' });
    g.t(
      'n' + i,
      inside ? x(m) - 12 : x(m) + 10,
      y + 20,
      l,
      'gm',
      inside ? 'plate' : 'ink',
      inside ? 'e' : 's',
    );
    g.hit('s' + i, 0, y, W, 38, {
      t: name(d, a),
      r: [['Median of 15', m + ' ms'], ['Fastest', v[0] + ' ms'], ['Slowest', v[14] + ' ms']],
      x: x(m),
      y,
    });
  });
  return g.end(112);
}

// Memory as a row of equal bars.
export function bars(d, s, W) {
  const g = new D(W), c = any(d, s), mx = c[NS].peak, n = Math.floor(W / 7.4), st = W / n;
  [[NX, 'sig'], [NS, 'ink']].forEach(([a, f], j) => {
    const y = j * 56, r = c[a], l = short(d, a);
    g.t('l' + j, 0, y + 12, l, 'gm', 'ink');
    g.t('v' + j, W, y + 12, `${nf(r.idle)} to ${nf(r.peak)} MiB`, 'g', 'muted', 'e');
    for (let i = 0; i < n; i++) {
      const v = (i + .5) / n * mx, on = v <= r.idle || !i ? 1 : v <= r.peak ? .42 : 0;
      g.r(`b${j}/${i}`, i * st, y + 21, st - 3, 26, on ? f : 'well2', {
        o: on || 1,
        g: 'o',
        dl: i * 4,
      });
    }
    g.hit('h' + j, 0, y, W, 50, {
      t: name(d, a),
      r: [['Idle', nf(r.idle) + ' MiB'], ['Peak', nf(r.peak) + ' MiB']],
      x: Math.max(60, r.peak / mx * W / 2),
      y: y + 20,
    });
  });
  return g.end(112);
}

// CPU time of one request in both versions, part by part.
export const CPU = [['Application', 'ink'], ['PostgreSQL', 'c5'], ['Redis', 'c4'], [
  'OpenTelemetry',
  'c3',
]];
const sum = (v) => v.reduce((a, b) => a + b, 0);
export function ribbon(d, s, W) {
  const g = new D(W), c = full(d, s), x = lin(0, sum(c[NS].cpu), 0, W);
  [NX, NS].forEach((a, j) => {
    const y = j * 56, v = c[a].cpu, l = short(d, a);
    let u = 0;
    g.t('l' + j, 0, y + 12, l, 'gm', 'ink');
    g.t('v' + j, W, y + 12, sum(v).toFixed(2) + ' ms', 'g', 'muted', 'e');
    g.r('w' + j, 0, y + 21, W, 26, 'well');
    v.forEach((q, i) => {
      const w = x(q) - 2;
      g.r(
        `s${j}/${i}`,
        x(u),
        y + 21,
        Math.max(1.5, w),
        26,
        i ? CPU[i][1] : a === NX ? 'sig' : 'ink',
        { g: 'x', dl: i * 50 },
      );
      u += q;
    });
    g.hit('h' + j, 0, y, W, 50, {
      t: name(d, a),
      r: v.map((q, i) => [CPU[i][0], q.toFixed(3) + ' ms']),
      x: x(u) / 2,
      y: y + 20,
    });
  });
  return g.end(112);
}

// Two stacks, measure by measure.
export const MEAS = [
  ['Requests per second', (r) => r.rps, 1, (v) => nf(v)],
  ['Requests per second, p99 under 100 ms', (r) => r.slo, 1, (v) => nf(v)],
  [
    'p50 latency',
    (r) => r.p[0],
    0,
    (v) => ms(v) + ' ms',
  ],
  ['p99 latency', (r) => r.p[3], 0, (v) => ms(v) + ' ms'],
  ['CPU time per request', (r) => sum(r.cpu), 0, (v) => v.toFixed(2) + ' ms'],
  ['Idle memory', (r) => r.idle, 0, (v) => nf(v) + ' MiB'],
  [
    'Peak memory',
    (r) => r.peak,
    0,
    (v) => nf(v) + ' MiB',
  ],
  ['Container image', (r) => r.img, 0, (v) => nf(v) + ' MiB'],
];
export const duelOf = (d, s) => {
  const c = full(d, s), a = c[NX], b = c[s.vs];
  return MEAS.map(([l, f, up, u]) => {
    const x = f(a), y = f(b);
    return { l, x, y, u, win: x === y ? 0 : (x > y) === !!up ? 1 : -1 };
  });
};
export function duel(d, s, W) {
  const g = new D(W),
    ph = W < 520,
    R = duelOf(d, s),
    RH = ph ? 62 : 46,
    mid = ph ? 0 : 212,
    hw = (W - mid) / 2,
    a1 = hw,
    b0 = hw + mid;
  R.forEach((r, i) => {
    const y = i * RH,
      by = ph ? y + 26 : y + 8,
      h = ph ? 22 : 26,
      m = Math.max(r.x, r.y),
      wa = r.x / m * (hw - (ph ? 2 : 0)),
      wb = r.y / m * (hw - (ph ? 2 : 0)),
      on = !s.row || s.row === 'r' + i,
      o = on ? 1 : .35;
    if (i && !ph) g.line('ln' + i, 0, y, W, y, 'line');
    const words = ph
      ? [r.l]
      : tw(r.l, 'c') > mid - 20
      ? [r.l.slice(0, r.l.lastIndexOf(',') + 1), r.l.slice(r.l.lastIndexOf(',') + 2)]
      : [r.l];
    words.forEach((w, k) =>
      g.t(
        `l${i}/${k}`,
        W / 2,
        ph ? y + 16 : y + 26 + (k - (words.length - 1) / 2) * 17,
        w,
        words.length > 1 ? 'g' : 'c',
        'ink',
        'm',
        { o },
      )
    );
    g.r('wa' + i, 0, by, hw, h, 'well');
    g.r('wb' + i, b0, by, hw, h, 'well');
    g.r('a' + i, a1 - wa, by, wa, h, 'sig', { o: r.win < 0 ? o * .45 : o, g: 'xr', dl: i * 30 });
    g.r('b' + i, b0, by, wb, h, 'c2', { o: r.win > 0 ? o * .45 : o, g: 'x', dl: i * 30 });
    const va = r.u(r.x),
      vb = r.u(r.y),
      ta = tw(va, 'cm'),
      tb = tw(vb, 'cm'),
      oa = hw - wa > ta + 16,
      ob = hw - wb > tb + 16,
      cy = by + h / 2 + 5;
    g.t(
      'va' + i,
      oa ? a1 - wa - 10 : a1 - wa + 10,
      cy,
      va,
      r.win > 0 ? 'cm' : 'c',
      oa || r.win < 0 ? 'ink' : 'onSig',
      oa ? 'e' : 's',
      { o },
    );
    g.t(
      'vb' + i,
      ob ? b0 + wb + 10 : b0 + wb - 10,
      cy,
      vb,
      r.win < 0 ? 'cm' : 'c',
      ob || r.win > 0 ? 'ink' : 'onC2',
      ob ? 's' : 'e',
      { o },
    );
    g.hit('r' + i, 0, y, W, RH, null, { row: 'r' + i });
  });
  return g.end(R.length * RH);
}

// The rank of two stacks on eight measures. The rim is first place.
const SHORT = [
  'Requests/s',
  'p99 ≤ 100 ms',
  'p50',
  'p99',
  'CPU time',
  'Idle memory',
  'Peak memory',
  'Image',
];
export function radar(d, s, W0) {
  const g = new D(W0),
    wide = W0 > 700,
    W = wide ? Math.round(W0 * .46) : W0,
    c = full(d, s),
    A = Object.keys(c),
    N = A.length,
    ph = W < 380,
    R = Math.min(ph ? (W - 164) / 2 : W / 2 - 92, 152),
    cx = ph ? W / 2 + 14 : W / 2,
    cy = R + 44,
    n = MEAS.length,
    P = (i, r) => {
      const a = -Math.PI / 2 + i * 2 * Math.PI / n;
      return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    },
    pol = (p) => 'M' + p.map((q) => q.map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z';
  const rk = (a) =>
      MEAS.map(([, f, up]) =>
        1 + A.filter((b) => up ? f(c[b]) > f(c[a]) : f(c[b]) < f(c[a])).length
      ),
    rr = (k) => R * (1 - (k - 1) / N * .92),
    me = rk(NX),
    it = rk(s.vs);
  [1, .75, .5, .25].forEach((v, i) =>
    g.p('ring' + i, pol(MEAS.map((_, j) => P(j, R * v))), {
      f: i ? null : 'well',
      s: i ? 'line' : 'edge',
      sw: 1,
    })
  );
  MEAS.forEach((_, i) => {
    const p = P(i, R);
    g.line('ax' + i, cx, cy, p[0], p[1], 'line');
  });
  g.p('b', pol(it.map((k, i) => P(i, rr(k)))), { f: 'c2', o: .16, g: 'o' }).p(
    'bl',
    pol(it.map((k, i) => P(i, rr(k)))),
    { s: 'c2', sw: 2 },
  ).p('a', pol(me.map((k, i) => P(i, rr(k)))), { f: 'sig', o: .22, g: 'o' }).p(
    'al',
    pol(me.map((k, i) => P(i, rr(k)))),
    { s: 'sig', sw: 2.5 },
  );
  MEAS.forEach((m, i) => {
    const pb = P(i, rr(it[i])),
      pa = P(i, rr(me[i])),
      L = P(i, R + 14),
      ca = Math.cos(-Math.PI / 2 + i * 2 * Math.PI / n),
      sa = Math.sin(-Math.PI / 2 + i * 2 * Math.PI / n),
      al = Math.abs(ca) < .2 ? 'm' : ca > 0 ? 's' : 'e',
      ly = L[1] + (sa < -.9 ? -18 : sa > .9 ? 12 : -2);
    g.r('pb' + i, pb[0] - 4, pb[1] - 4, 8, 8, 'c2', { s: 'plate', sw: 2 });
    g.r('pa' + i, pa[0] - 4, pa[1] - 4, 8, 8, 'sig', { s: 'plate', sw: 2 });
    g.t(
      'l' + i,
      L[0],
      ly,
      SHORT[i],
      s.row === 'r' + i ? 'gm' : 'g',
      s.row === 'r' + i ? 'ink' : 'muted',
      al,
    );
    g.t('k' + i, L[0], ly + 17, `${ord(me[i])}, ${ord(it[i])}`, 'gm', 'ink', al);
    g.hit('r' + i, L[0] - (al === 'e' ? 90 : al === 'm' ? 50 : 10), ly - 16, 100, 44, {
      t: m[0],
      r: [[name(d, NX), `${ord(me[i])} of ${N}`], [name(d, s.vs), `${ord(it[i])} of ${N}`]],
      x: L[0],
      y: ly,
    }, { row: 'r' + i });
  });
  if (wide) {
    const x0 = W + 40,
      tx = x0 + 132,
      te = W0 - 156,
      RH = (cy + R + 10) / (n + .6),
      X = lin(1, N, te - 6, tx + 6),
      y0 = RH * .6;
    g.t('hl', tx, 12, N + 'th', 'g', 'subtle').t('hr', te, 12, '1st', 'g', 'subtle', 'e').t(
      'ha',
      W0 - 96,
      12,
      short(d, NX),
      'g',
      'subtle',
      'e',
    ).t('hb', W0, 12, brief(d, s.vs), 'g', 'subtle', 'e');
    MEAS.forEach((m, i) => {
      const y = y0 + i * RH + RH / 2, on = s.row === 'r' + i;
      g.line('tl' + i, x0, y0 + i * RH, W0, y0 + i * RH, 'line');
      if (on) g.r('th', x0 - 8, y0 + i * RH + 1, W0 - x0 + 16, RH - 1, 'well');
      g.t('tn' + i, x0, y + 5, SHORT[i], on ? 'cm' : 'c', 'ink');
      for (let k = 1; k <= N; k++) g.r(`tt${i}/${k}`, X(k) - .5, y - 4, 1, 8, 'bar');
      const a = X(me[i]), b = X(it[i]);
      g.r('tb' + i, Math.min(a, b), y - 1, Math.abs(a - b), 2, me[i] <= it[i] ? 'sig' : 'c2', {
        o: .5,
      });
      g.r('tv' + i, b - 5, y - 5, 10, 10, 'c2', { s: 'plate', sw: 2 });
      g.r('tm' + i, a - 5, y - 5, 10, 10, 'sig', { s: 'plate', sw: 2 });
      g.t('ta' + i, W0 - 96, y + 5, ord(me[i]), 'cm', 'ink', 'e');
      g.t('tc' + i, W0, y + 5, ord(it[i]), 'c', 'ink', 'e');
      g.hit('r' + i, x0, y0 + i * RH, W0 - x0, RH, null, { row: 'r' + i });
    });
  }
  return g.end(cy + R + 46);
}

// Latency of every stack as graded bars: half, 90%, 99%, 99.9% and all requests.
export function quant(d, s, W) {
  const g = new D(W),
    ph = W < 560,
    c = full(d, s),
    L = s.L ?? 0,
    op = s.op ?? 0,
    rows = Object.entries(c).filter(([a, r]) => inGroup(a, s) && r.L[L]).map((
      [a, r],
    ) => [a, r.L[L][op]]).sort((a, b) => a[1][3] - b[1][3]),
    RH = ph ? 44 : rows.length > 15 ? 27 : rows.length > 10 ? 38 : 44,
    lx = ph ? 0 : 168,
    rx = ph ? 0 : 76,
    y0 = ph ? 2 : 24,
    yb = y0 + rows.length * RH,
    top = Math.max(...rows.map((r) => r[1][5])),
    lo = L ? 1 : op || s.cpu > 1 ? 2 : 5,
    hi = [50, 100, 200, 500, 1000, 2000, 5000].find((v) => v >= top) || 10000,
    T = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].filter((v) => v >= lo && v <= hi),
    x = log(lo, hi, lx, W - rx);
  T.forEach((v, i) => {
    if (ph && T.length > 6 && String(v)[0] !== '1') return;
    g.line('x' + i, x(v), y0 - 4, x(v), yb, 'line');
    g.t(
      'xl' + i,
      x(v),
      yb + 20,
      v >= 1000 ? v / 1000 + ' s' : v + (ph ? '' : ' ms'),
      'g',
      'subtle',
      i || ph ? (v === hi ? 'e' : 'm') : 's',
    );
  });
  if (!ph) g.t('h', W, 12, 'p99', 'g', 'subtle', 'e');
  rows.forEach(([a, p], i) => {
    const y = y0 + i * RH,
      h = ph || rows.length > 15 ? 16 : 18,
      by = ph ? y + 22 : y + RH / 2 - h / 2,
      w = who(a, s),
      o = fade(a, s),
      K = { sig: 'sig', ink: 'ink', c2: 'c2', bar: 'edge' }[w],
      LD = lead(a, s),
      X = p.map((v) => x(Math.max(lo, Math.min(hi, v)))),
      seg = [[lx, X[0], 1], [X[0], X[1], .62], [X[1], X[3], .34], [X[3], X[4], .16]];
    if (s.hover === a) g.r('hl', ph ? 0 : -12, y, W + (ph ? 0 : 24), RH, 'well');
    g.t(
      'n/' + a,
      0,
      ph ? y + 16 : y + RH / 2 + 5,
      name(d, a),
      LD ? 'bm' : 'b',
      LD ? 'ink' : 'muted',
      's',
      { o },
    );
    g.r('u/' + a, lx, by, X[4] - lx, h, s.hover === a ? 'well' : 'plate');
    seg.forEach(([u, v, k], j) =>
      g.r(`s${j}/${a}`, u, by, Math.max(0, v - u - (j < 3 ? 1.5 : 0)), h, K, {
        o: o * k,
        g: 'x',
        dl: j * 60,
      })
    );
    g.line('w/' + a, X[4], by + h / 2, X[5], by + h / 2, K, { o: .6 * o });
    g.r('e/' + a, X[5] - 1, by + 3, 1.5, h - 6, K, { o: .6 * o });
    g.r('p/' + a, X[3] - 1.5, by - 2, 3, h + 4, K, { o });
    g.t('v/' + a, W, ph ? y + 16 : y + RH / 2 + 5, ms(p[3]) + ' ms', LD ? 'bm' : 'b', 'ink', 'e', {
      o,
    });
    g.hit(a, ph ? 0 : -12, y, W + (ph ? 0 : 24), RH, {
      t: name(d, a),
      r: ['p50', 'p90', 'p95', 'p99', 'p99.9', 'Maximum'].map((l, j) => [l, ms(p[j]) + ' ms']),
      x: X[3],
      y: by,
      side: 90,
    }, { app: a });
  });
  return g.end(yb + 28);
}

// One hundred requests as a ten by ten block.
export function hundred(d, s, W) {
  if (W > 630) {
    const g = new D(W),
      A = [NX, NS, s.vs],
      gp = 40,
      cw = (W - gp * 2) / 3,
      st = Math.min(36, cw / 10),
      u = st - 4;
    A.forEach((a, m) => {
      const x0 = m * (cw + gp),
        p = full(d, s)[a].p,
        k = 'ohb'[m],
        B = [[50, p[0]], [90, p[1]], [95, p[2]], [99, p[3]], [100, p[5]]];
      g.t('h' + m, x0, 14, name(d, a), 'bm', 'ink');
      for (let i = 0; i < 100; i++) {
        const j = B.findIndex((z) => i < z[0]);
        g.r(`q${m}/${i}`, x0 + (i % 10) * st, 30 + Math.floor(i / 10) * st, u, u, k + (j + 1), {
          o: s.band !== undefined && s.band !== j ? .22 : 1,
          g: 'o',
          dl: i * 4 + m * 120,
        });
      }
      const n = [50, 40, 5, 4, 1], w = st * 10 - 4;
      B.forEach(([, v], i) => {
        const y = 30 + st * 10 + 14 + i * 30;
        g.r(`k${m}/${i}`, x0, y + 4, 10, 10, k + (i + 1));
        g.t(`t${m}/${i}`, x0 + 18, y + 14, `${n[i]} request${n[i] === 1 ? '' : 's'}`, 'cm', 'ink');
        g.t(`v${m}/${i}`, x0 + w, y + 14, `up to ${ms(v)} ms`, 'c', 'muted', 'e');
        g.hit(`b${m}/${i}`, x0, y, w, 30, null, { band: i });
      });
    });
    return g.end(30 + st * 10 + 14 + 150);
  }
  const g = new D(W),
    a = s.who || NX,
    p = full(d, s)[a].p,
    u = Math.min(35, Math.floor((W + 5) / 10) - 5),
    st = u + 5,
    k = a === NX ? 'o' : a === NS ? 'h' : 'b',
    B = [[50, p[0], 1], [90, p[1], 2], [95, p[2], 3], [99, p[3], 4], [100, p[5], 5]],
    bk = (i) => B.findIndex((z) => i < z[0]);
  for (let i = 0; i < 100; i++) {
    const j = bk(i);
    g.r('q' + i, (i % 10) * st, Math.floor(i / 10) * st, u, u, k + (j + 1), {
      o: s.band !== undefined && s.band !== j ? .22 : 1,
      g: 'o',
      dl: i * 5,
    });
  }
  const gx = 10 * st + 20, side = W - gx > 120, Y = (i) => side ? [0, 5, 9, 9.5, 10][i] : 0;
  const T = [['50', p[0]], ['40', p[1]], ['5', p[2]], ['4', p[3]], ['1', p[5]]],
    mid = [2.5, 7, 9, 9.6, 10];
  const ly = side
    ? spread([2.5 * st, 7 * st, 9.1 * st, 9.5 * st, 9.8 * st], 44).map((v) => Math.min(v, v))
    : null;
  T.forEach(([n, v], i) => {
    const y = side ? Math.min(ly[i], 10 * st - 24 - (4 - i) * 46) : 10 * st + 10 + i * 30,
      x = side ? gx : 0;
    g.r('k' + i, x, side ? y - 8 : y + 4, 10, 10, k + (i + 1));
    if (side) {
      g.t('t' + i, x + 18, y + 1, `${n} request${n === '1' ? '' : 's'}`, 'cm', 'ink');
      g.t('v' + i, x + 18, y + 20, `up to ${ms(v)} ms`, 'c', 'muted');
    } else {
      g.t('t' + i, x + 18, y + 14, `${n} request${n === '1' ? '' : 's'}`, 'cm', 'ink');
      g.t('v' + i, W, y + 14, `up to ${ms(v)} ms`, 'c', 'muted', 'e');
    }
    g.hit('b' + i, x, side ? y - 16 : y, W - x, side ? 42 : 30, null, { band: i });
  });
  return g.end(side ? 10 * st - 5 : 10 * st + 10 + 150);
}

// p99 as the request rate rises. The limit is a hard line.
export function load(d, s, W) {
  const g = new D(W),
    ph = W < 620,
    c = full(d, s),
    nR = Object.keys(c).filter((a) => inGroup(a, s)).length,
    H = ph ? 300 : W < 800 ? 400 : Math.max(360, nR * (nR > 15 ? 27 : 33) - 88),
    x0 = ph ? 30 : 64,
    x1 = W - (ph ? 4 : 18),
    y0 = 10,
    yb = y0 + H,
    x = log(45, 12000, x0, x1),
    y = log(2.5, 3000, yb, y0),
    A = Object.keys(c).filter((a) => inGroup(a, s)).sort((a, b) =>
      lead(a, s) - lead(b, s) || (a === NX) - (b === NX)
    );
  g.r('over', x0, y0, x1 - x0, y(100) - y0, 'well2', { o: .55 });
  [3, 10, 30, 300, 1000, 3000].forEach((v) => {
    g.line('y' + v, x0, y(v), x1, y(v), 'line2');
    g.t(
      'yl' + v,
      x0 - 8,
      y(v) + 4.5,
      v >= 1000 ? v / 1000 + ' s' : v + (ph ? '' : ' ms'),
      'g',
      'subtle',
      'e',
    );
  });
  [50, 100, 200, 500, 1000, 2000, 5000, 10000].forEach((v) => {
    if (ph && [100, 500, 2000, 10000].includes(v)) return;
    g.line('x' + v, x(v), y0, x(v), yb, 'line2');
    g.t('xl' + v, x(v), yb + 20, nf(v), 'g', 'subtle', 'm');
  });
  A.forEach((a) => {
    const r = c[a],
      L = lead(a, s),
      w = who(a, s),
      K = w === 'bar' ? 'edge' : w,
      o = L ? fade(a, s) : s.hover === a ? 1 : s.hover ? .18 : .42,
      p = r.load.filter((q) => q[2] < 3000),
      P = p.map((q) => [x(q[0]), y(q[2])]);
    g.path('l/' + a, P, K, { sw: a === NX ? 3 : L ? 2.25 : 1.25, o, g: 'draw' });
    if (L || s.hover === a) {
      p.forEach((q, i) =>
        g.r(`d/${a}/${i}`, P[i][0] - 4, P[i][1] - 4, 8, 8, q[3] ? K : 'wellp', {
          s: q[3] ? 'wellp' : K,
          sw: q[3] ? 2 : 1.75,
          o,
        })
      );
    }
    p.forEach((q, i) =>
      g.hit(a + '@' + q[0], P[i][0] - 9, P[i][1] - 9, 18, 18, {
        t: name(d, a),
        r: [['Request rate', nf(q[0]) + '/s'], ['p50', ms(q[1]) + ' ms'], [
          'p99',
          (q[2] < 1000 ? q[2].toFixed(1) : nf(q[2])) + ' ms',
        ], ['Under the limit', q[3] ? 'yes' : 'no']],
        x: P[i][0],
        y: P[i][1],
      }, { app: a })
    );
  });
  g.line('lim', x0, y(100), x1, y(100), 'ink', { sw: 1.5 });
  g.flag('lf', x0 + (ph ? 4 : 10), y(100), ph ? '100 ms' : 'p99 limit, 100 ms', { f: 'ink' });
  const T = [NX, NS, s.vs].filter((a) => c[a]),
    sx = spread(T.map((a) => x(c[a].slo)), ph ? 56 : 66);
  T.forEach((a, i) => {
    const w = who(a, s), X = x(c[a].slo), v = nf(c[a].slo), o = fade(a, s);
    g.line('dr/' + a, X, y(100), X, yb - 30, w, { dash: [3, 3], sw: 1.5, o });
    const bw = tw(v, 'cm') + 18;
    g.r('fb/' + a, Math.min(x1 - bw, Math.max(x0, sx[i] - bw / 2)), yb - 32, bw, 24, w, { o });
    g.t(
      'fv/' + a,
      Math.min(x1 - bw, Math.max(x0, sx[i] - bw / 2)) + bw / 2,
      yb - 15,
      v,
      'cm',
      w === 'sig' ? 'onSig' : w === 'c2' ? 'onC2' : 'plate',
      'm',
      { o },
    );
  });
  g.near = 120;
  return g.end(yb + 28);
}

// What every stack holds under the limit, as a thin ranking.
export function holds(d, s, W) {
  const g = new D(W),
    c = full(d, s),
    R = Object.entries(c).filter(([a]) => inGroup(a, s)).sort((a, b) => b[1].slo - a[1].slo),
    RH = R.length > 15 ? 27 : 33,
    mx = R[0][1].slo;
  R.forEach(([a, r], i) => {
    const y = i * RH, L = lead(a, s), w = who(a, s), o = fade(a, s);
    sign(g, 'm/' + a, a, 5, y + 12, w === 'bar' ? 'edge' : w, { o });
    g.t('n/' + a, 18, y + 17, name(d, a), L ? 'cm' : 'c', L ? 'ink' : 'muted', 's', { o });
    g.t('v/' + a, W, y + 17, nf(r.slo), L ? 'cm' : 'c', 'ink', 'e', { o });
    g.r('t/' + a, 0, y + 24, W, 2, 'line2');
    g.r('b/' + a, 0, y + 24, r.slo / mx * W, L ? 3 : 2, w === 'bar' ? 'edge' : w, {
      o,
      g: 'x',
      dl: i * 25,
    });
    g.hit(a, 0, y, W, RH, null, { app: a });
  });
  return g.end(R.length * RH);
}

// Throughput after a restart.
// The stack to show after a restart: the selected one, or Spring Boot if the selected one was not measured.
export const warmOf = (d, s) => d.cells['batteries.2'][s.vs]?.warm?.length ? s.vs : 'spring';
export function warm(d, s, W) {
  const g = new D(W),
    ph = W < 520,
    c = d.cells['batteries.2'],
    vs = warmOf(d, s),
    S = [[vs, 'c2'], [NX, 'sig']],
    H = ph ? 210 : 260,
    y0 = 26,
    yb = y0 + H,
    N = Math.max(...S.map(([a]) => c[a].warm.length)),
    top = Math.max(...S.flatMap(([a]) => c[a].warm)) * 1.12,
    ticks = [1, 2, 3, 4, 5].map((i) => i * (top > 6000 ? 2000 : 1000)).filter((v) => v < top),
    x = lin(0, N * 15, 0, W),
    y = lin(0, top, yb, y0),
    st = (v) => v.flatMap((r, i) => [[x(i * 15), y(r)], [x((i + 1) * 15), y(r)]]),
    mean = (a) => c[a].warm.reduce((p, v) => p + v, 0) / c[a].warm.length;
  ticks.forEach((v) => {
    g.line('y' + v, 0, y(v), W, y(v), 'line');
  });
  S.forEach(([a, k]) => {
    const p = st(c[a].warm), e = p[p.length - 1];
    g.p(
      'f/' + a,
      'M' + [[0, yb], ...p, [e[0], yb]].map((q) => q.map((v) => v.toFixed(1)).join(' ')).join('L') +
        'Z',
      { f: k, o: a === NX ? .24 : .13, g: 'o' },
    );
    g.path('l/' + a, p, k, { sw: a === NX ? 3 : 2, g: 'draw' });
    if (a === NX && c[a].warm.length < N) {
      g.line('c', e[0], e[1], W, e[1], 'sig', { sw: 1.5, dash: [3, 4] });
      if (!ph) g.t('cn', e[0] + 12, e[1] - 9, 'Measured for 1 minute', 'g', 'muted');
    }
  });
  const q = s.q;
  if (q !== undefined) g.line('cr', x(q * 15 + 7.5), y0, x(q * 15 + 7.5), yb, 'ink', { sw: 1 });
  if (N > 8) for (let m = 1; m < N / 4; m++) g.t('m' + m, x(m * 60), yb + 20, m + ' min', 'g', 'subtle', 'm');
  else for (let i = 1; i < N; i++) g.t('m' + i, x(i * 15), yb + 20, i * 15 + ' s', 'g', 'subtle', 'm');
  g.line('base', 0, yb, W, yb, 'edge');
  ticks.forEach((v) =>
    g.t('yl' + v, W - 24, y(v) + 4.5, nf(v), 'g', 'muted', 'e', { halo: 'plate' })
  );
  // The name of the faster stack is above its line, the other name is below.
  S.forEach(([a], i) => {
    const v = c[a].warm,
      at = v.length > 8 ? W * .5 : v.length < N ? 24 : x(15) + 12,
      on = v.filter((_, n) => x((n + 1) * 15) > at - 6 && x(n * 15) < at + 130),
      under = y(Math.min(...on)) + 25,
      up = mean(a) > mean(S[1 - i][0]) && v.length === N || under > yb - 6;
    g.t('t/' + i, at, up ? y(Math.max(...on)) - 10 : under, name(d, a), 'cm', 'ink');
  });
  for (let i = 0; i < N; i++) {
    g.hit('q' + i, x(i * 15), y0, W / N, H, {
      t: `${i * 15} to ${(i + 1) * 15} s`,
      r: [[NX], [vs]].map(([a]) => [
        name(d, a),
        c[a].warm[i] ? nf(c[a].warm[i]) + '/s' : 'not measured',
      ]),
      x: x(i * 15 + 7.5),
      y: y((c[vs].warm[i] ?? c[NX].warm[i])),
    }, { q: i });
  }
  return g.end(yb + 34);
}

// Every measured start is one dot.
export function swarm(d, s, W) {
  const g = new D(W),
    ph = W < 460,
    R = [
      [short(d, NX), 'Full application', NX + '.batteries', 'sig'],
      [short(d, NS), 'Full application', NS + '.batteries', 'ink'],
      [short(d, NX), 'Database only', NX + '.raw', 'sig'],
      [short(d, NS), 'Database only', NS + '.raw', 'ink'],
    ],
    RH = ph ? 88 : 80,
    lx = ph ? 0 : 128,
    x = log(100, 1150, lx, W - 4),
    r = 3.4;
  [100, 200, 300, 500, 1000].forEach((v, i) => {
    g.line('x' + i, x(v), 0, x(v), RH * 4, i ? 'line' : 'edge');
    g.t('l' + i, x(v), RH * 4 + 20, v === 1000 ? '1 s' : v + ' ms', 'g', 'subtle', i ? 'm' : 's');
  });
  R.forEach(([a, b, k, f], j) => {
    const v = d.cold[k], cy = j * RH + (ph ? 55 : 40), put = [], m = v[7];
    if (j && !ph) g.line('r' + j, 0, j * RH, W, j * RH, 'line');
    if (ph) g.t('n' + j, 6, j * RH + 16, `${a}, ${b.toLowerCase()}`, 'cm', 'ink');
    else {
      g.t('n' + j, 0, cy - 2, a, 'bm', 'ink');
      g.t('b' + j, 0, cy + 17, b, 'c', 'muted');
    }
    v.forEach((q, i) => {
      const X = x(q);
      let t = 0;
      while (
        put.some(([px, py]) =>
          Math.hypot(px - X, py - (t % 2 ? 1 : -1) * Math.ceil(t / 2) * r * 2) < r * 2
        )
      ) t++;
      const Y = (t % 2 ? 1 : -1) * Math.ceil(t / 2) * r * 2;
      put.push([X, Y]);
      g.c(`d${j}/${i}`, X, cy + Y, r - .3, f, { o: i === 7 ? 1 : .62, g: 'o', dl: i * 14 });
    });
    g.line('md' + j, x(m), cy - 26, x(m), cy + 26, 'ink', { sw: 1.5 });
    const l = m + ' ms', right = x(v[14]) + 14, e = right + tw(l, 'bm') > W;
    g.t('v' + j, e ? x(v[0]) - 14 : right, cy + 5, l, 'bm', 'ink', e ? 'e' : 's');
    g.hit('h' + j, 0, j * RH, W, RH, {
      t: `${a}, ${b.toLowerCase()}`,
      r: [['Median of 15', m + ' ms'], ['Fastest', nf(v[0]) + ' ms'], [
        'Slowest',
        nf(v[14]) + ' ms',
      ]],
      x: x(m),
      y: cy - 20,
    });
  });
  return g.end(RH * 4 + 28);
}

// Throughput against a cost the reader chooses.
export const COST = [
  ['Peak memory', (r) => r.peak, [20, 1700], [30, 100, 300, 1000], ' MiB'],
  ['CPU time', (r) => sum(r.cpu), [.4, 16], [.5, 1, 2, 5, 10], ' ms'],
  [
    'p99 latency',
    (r) => r.p[3],
    [14, 2200],
    [20, 50, 100, 200, 500, 1000],
    ' ms',
  ],
  ['Image size', (r) => r.img, [18, 1700], [30, 100, 300, 1000], ' MiB'],
];
export function field(d, s, W) {
  const g = new D(W),
    ph = W < 560,
    c = full(d, s),
    [l, f, dom, T, u] = COST[s.cost ?? 0],
    x0 = ph ? 34 : 56,
    nR = Object.keys(c).filter((a) => inGroup(a, s)).length,
    H = ph ? 340 : Math.max(380, nR * (nR > 15 ? 24 : 35) + 18),
    y0 = 8,
    yb = y0 + H,
    x1 = W,
    x = log(dom[0], dom[1], x0, x1),
    y = log(60, 15000, yb, y0),
    M = !s.cost;
  g.r('bg', x0, y0, x1 - x0, H, 'well');
  T.forEach((v, i) => {
    g.line('x' + i, x(v), y0, x(v), yb, 'line');
    g.t(
      'xl' + i,
      x(v),
      yb + 21,
      v >= 1000 && u === ' ms' ? v / 1000 + ' s' : nf2(v) + (ph ? '' : u),
      'g',
      'subtle',
      'm',
    );
  });
  [100, 300, 1000, 3000, 10000].forEach((v) => {
    g.line('y' + v, x0, y(v), x1, y(v), 'line');
    g.t('yl' + v, x0 - 8, y(v) + 4.5, ph && v >= 1000 ? v / 1000 + 'k' : nf(v), 'g', 'subtle', 'e');
  });
  if (M) {
    [1, 10, 100].forEach((k) => {
      const a = Math.max(dom[0], 60 / k), b = Math.min(dom[1], 15000 / k);
      g.line('iso' + k, x(a), y(a * k), x(b), y(b * k), 'edge', { dash: [2, 4], o: .8 });
    });
  }
  const E = Object.entries(c).filter(([a]) => inGroup(a, s)).sort((a, b) =>
      lead(a[0], s) - lead(b[0], s)
    ),
    P = E.map(([a, r]) => [a, r, x(f(r)), y(r.rps)]),
    box = [];
  const hit = (q) => box.some((b) => q[0] < b[2] && q[2] > b[0] && q[1] < b[3] && q[3] > b[1]);
  P.forEach(([, , X, Y]) => box.push([X - 8, Y - 8, X + 8, Y + 8]));
  const lab = {};
  P.slice().reverse().forEach(([a, r, X, Y]) => {
    const t = ph ? brief(d, a) : name(d, a), w = tw(t, lead(a, s) ? 'cm' : 'g');
    for (
      const [dx, dy, al] of [
        [13, 5, 's'],
        [a === NX ? -19 : -13, 5, 'e'],
        [0, -14, 'm'],
        [0, 25, 'm'],
        [11, -10, 's'],
        [11, 19, 's'],
        [-11, -10, 'e'],
        [-11, 19, 'e'],
      ]
    ) {
      const lx = X + dx - (al === 'e' ? w : al === 'm' ? w / 2 : 0),
        b = [lx - 2, Y + dy - 13, lx + w + 2, Y + dy + 4];
      if (b[0] < x0 + 2 || b[2] > x1 - 2 || b[1] < y0 || b[3] > yb || hit(b)) continue;
      box.push(b);
      lab[a] = [X + dx, Y + dy, t, al];
      break;
    }
  });
  if (M) {
    [100, 10, 1].forEach((k) => {
      const t = ph ? k + '' : k + ' req/s per MiB', w = tw(t, 'g');
      for (const u of [.82, .7, .6, .5, .4, .3, .9, .2]) {
        const a = Math.log(Math.max(dom[0], 60 / k)),
          b = Math.log(Math.min(dom[1], 15000 / k)),
          q = Math.exp(a + (b - a) * u),
          X = x(q) + 10,
          Y = y(q * k) + 14,
          B = [X - 4, Y - 13, X + w + 4, Y + 5];
        if (B[2] > x1 - 4 || B[3] > yb - 2 || hit(B)) continue;
        box.push(B);
        g.t('il' + k, X, Y, t, 'g', 'subtle', 's', { halo: 'well' });
        break;
      }
    });
  }
  P.forEach(([a, r, X, Y]) => {
    const w = who(a, s), L = lead(a, s), o = fade(a, s);
    if (L || s.hover === a) {
      g.line('gx/' + a, X, Y, X, yb, w === 'bar' ? 'edge' : w, {
        dash: [2, 3],
        o: s.hover === a ? .9 : .28,
      });
      g.line('gy/' + a, x0, Y, X, Y, w === 'bar' ? 'edge' : w, {
        dash: [2, 3],
        o: s.hover === a ? .9 : .28,
      });
    }
    if (a === NX) g.slab('m/' + a, X - 8, Y - 8, 16, 16, 'sig', 4);
    else sign(g, 'm/' + a, a, X, Y, w === 'bar' ? 'edge' : w, { s: 'well', sw: 2, o }, L ? 7 : 5.5);
    if (lab[a]) {
      g.t(
        't/' + a,
        lab[a][0],
        lab[a][1],
        lab[a][2],
        L ? 'cm' : 'g',
        L ? 'ink' : 'muted',
        lab[a][3],
        { o, halo: 'well' },
      );
    }
    g.hit(a, X - 13, Y - 13, 26, 26, {
      t: name(d, a),
      r: [
        ['Requests per second', nf(r.rps)],
        [l, nf2(f(r)) + u],
        ...(M ? [['Requests/s per MiB', tnum(r.rps / r.peak)]] : []),
      ],
      x: X,
      y: Y,
    }, { app: a });
  });
  g.near = 90;
  return g.end(yb + 30);
}
const nf2 = (v) => v < 10 ? +v.toFixed(2) + '' : nf(v);

// Idle to peak memory for every stack.
export function dumb(d, s, W) {
  const g = new D(W),
    c = full(d, s),
    R = Object.entries(c).filter(([a]) => inGroup(a, s)).sort((a, b) => a[1].peak - b[1].peak),
    lx = 130,
    x = log(5, 2000, lx, W - 44),
    RH = R.length > 15 ? 24 : 35,
    yb = R.length * RH;
  [10, 100, 1000].forEach((v) => {
    g.line('x' + v, x(v), 0, x(v), yb, 'line');
    g.t('xl' + v, x(v), yb + 20, nf(v), 'g', 'subtle', 'm');
  });
  g.t('u', W, yb + 20, 'MiB', 'g', 'subtle', 'e');
  R.forEach(([a, r], i) => {
    const y = i * RH + RH / 2,
      L = lead(a, s),
      w = who(a, s),
      k = w === 'bar' ? 'edge' : w,
      o = fade(a, s);
    if (s.hover === a) g.r('hl', -10, y - RH / 2, W + 20, RH, 'well');
    g.t(
      'n/' + a,
      0,
      y + 5,
      short(d, a),
      L ? 'cm' : 'c',
      L ? 'ink' : 'muted',
      's',
      { o },
    );
    g.r('b/' + a, x(r.idle), y - 1.5, x(r.peak) - x(r.idle), 3, k, {
      o: o * .5,
      g: 'x',
      dl: i * 25,
    });
    g.c('i/' + a, x(r.idle), y, 4.5, 'plate', { s: k, sw: 2, o });
    g.c('p/' + a, x(r.peak), y, 5.5, k, { o });
    g.t('v/' + a, W, y + 5, nf(r.peak), L ? 'cm' : 'c', 'ink', 'e', { o });
    g.hit(a, -10, y - RH / 2, W + 20, RH, {
      t: name(d, a),
      r: [['Idle', nf(r.idle) + ' MiB'], ['Peak', nf(r.peak) + ' MiB']],
      x: x(r.peak),
      y: y - 8,
    }, { app: a });
  });
  return g.end(yb + 28);
}

// One request as a ring of sixty marks.
export function ring(d, s, W) {
  const g = new D(W),
    a = s.who || NX,
    v = full(d, s)[a].cpu,
    T = sum(v),
    n = 72,
    wd = W > 620,
    R = Math.min(W / 2, 128),
    cx = wd ? W * .23 : W / 2,
    cy = R + 2,
    tx = wd ? W * .48 : 0,
    r0 = R - 30;
  let i = 0, acc = 0;
  const K = [a === NX ? 'sig' : a === NS ? 'ink' : 'c2', 'c5', 'c4', 'c3'],
    cut = v.map((q, k) => (acc += q, Math.min(n - (3 - k), Math.round(acc / T * n))));
  for (; i < n; i++) {
    const j = cut.findIndex((z) => i < z),
      A = -Math.PI / 2 + (i + .5) / n * 2 * Math.PI,
      C = Math.cos(A),
      S = Math.sin(A),
      ri = s.part === j ? r0 - 6 : r0;
    g.p(
      't' + i,
      `M${(cx + C * ri).toFixed(1)} ${(cy + S * ri).toFixed(1)}L${(cx + C * R).toFixed(1)} ${
        (cy + S * R).toFixed(1)
      }`,
      {
        s: K[j < 0 ? 3 : j],
        sw: 6,
        o: s.part !== undefined && s.part !== j ? .25 : 1,
        g: 'o',
        dl: i * 7,
      },
    );
  }
  const j = s.part;
  g.t(
    'c',
    cx,
    cy + 6,
    (j === undefined ? T : v[j]).toFixed(j === undefined ? 2 : 3),
    'N',
    'ink',
    'm',
  );
  g.t('cu', cx, cy + 30, j === undefined ? 'ms of CPU time' : CPU[j][0], 'c', 'muted', 'm');
  const y0 = wd ? R + 2 - 72 : 2 * R + 26;
  v.forEach((q, i) => {
    const y = y0 + i * 36;
    g.line('ln' + i, tx, y, W, y, 'line');
    g.r('k' + i, tx, y + 13, 10, 10, K[i]);
    g.t('n' + i, tx + 20, y + 23, CPU[i][0], 'c', 'ink');
    g.t('p' + i, W - 84, y + 23, q.toFixed(3) + ' ms', 'c', 'muted', 'e');
    g.t('s' + i, W, y + 23, (q / T * 100).toFixed(q / T < .1 ? 1 : 0) + '%', 'cm', 'ink', 'e');
    g.hit('p' + i, tx, y, W - tx, 36, null, { part: i });
  });
  return g.end(wd ? 2 * R + 8 : y0 + 4 * 36);
}

// CPU time of one request for every stack, as time or as shares.
export function stack(d, s, W) {
  const g = new D(W),
    ph = W < 520,
    c = full(d, s),
    sh = s.share,
    R = Object.entries(c).filter(([a, r]) => inGroup(a, s) && r.cpu[0]).map((
      [a, r],
    ) => [a, r.cpu, sum(r.cpu)]).sort((a, b) => a[2] - b[2]),
    RH = ph ? 46 : R.length > 15 ? 26 : 34,
    lx = ph ? 0 : 168,
    V = R.map((r) => r[2]),
    big = V[V.length - 1],
    nxt = V[V.length - 2] || big,
    cutAt = !sh && big > nxt * 2.2,
    mx = sh ? 1 : cutAt ? nxt * 1.18 : big,
    x = lin(0, mx, lx, W - 76),
    yb = R.length * RH;
  (sh ? [0, .25, .5, .75, 1] : tick(mx, 4)).forEach((v, i) => {
    if (ph) return;
    g.line('x' + i, x(v), 0, x(v), yb, i ? 'line' : 'edge');
    g.t(
      'xl' + i,
      x(v),
      yb + 20,
      sh ? v * 100 + '%' : v + (v ? ' ms' : ''),
      'g',
      'subtle',
      i ? 'm' : 's',
    );
  });
  R.forEach(([a, v, T], i) => {
    const y = i * RH, L = lead(a, s), o = fade(a, s), by = ph ? y + 22 : y + RH / 2 - 8;
    let u = 0;
    if (s.hover === a) g.r('hl', ph ? 0 : -12, y, W + (ph ? 0 : 24), RH, 'well');
    if (!ph) {
      g.r(
        'u/' + a,
        x(0) + 1,
        by,
        Math.min(x(sh ? 1 : T), x(mx)) - x(0) - 2,
        16,
        s.hover === a ? 'well' : 'plate',
      );
    }
    g.t(
      'n/' + a,
      0,
      ph ? y + 15 : y + RH / 2 + 5,
      name(d, a),
      L ? 'bm' : 'b',
      L ? 'ink' : 'muted',
      's',
      { o },
    );
    const far = cutAt && T > mx, end = x(mx) - x(0);
    v.forEach((q, j) => {
      let w = x(sh ? q / T : q) - x(0);
      if (far) w = j ? 0 : end;
      g.r(
        `s${j}/${a}`,
        x(0) + u,
        by,
        Math.max(0, w - 1.5),
        16,
        j ? ['', 'c5', 'c4', 'c3'][j] : who(a, s) === 'bar' ? 'edge' : who(a, s),
        { o: j || L ? o : o * .55, g: 'x', dl: j * 50 },
      );
      u += w;
    });
    if (far) {
      [0, 9].forEach((k) =>
        g.p(`cut${k}/` + a, `M${x(0) + end - 34 + k} ${by + 20}l12 -24`, { s: 'plate', sw: 4 })
      );
    }
    g.t(
      'v/' + a,
      ph ? W : x(0) + u + 10,
      ph ? y + 15 : y + RH / 2 + 5,
      sh ? (v[0] / T * 100).toFixed(0) + '% app' : T.toFixed(2) + ' ms',
      L ? 'cm' : 'c',
      'ink',
      ph ? 'e' : 's',
      { o },
    );
    g.hit(a, ph ? 0 : -12, y, W + (ph ? 0 : 24), RH, {
      t: name(d, a),
      r: v.map((q, j) => [CPU[j][0], q.toFixed(3) + ' ms']),
      x: x(0) + u,
      y: by,
      side: 78,
    }, { app: a });
  });
  return g.end(yb + (ph ? 0 : 28));
}

// Five operations, every stack, one colour scale.
const OP = ['List', 'Get', 'Create', 'Update', 'Delete'];
export function heat(d, s, W) {
  const g = new D(W),
    ph = W < 520,
    c = full(d, s),
    P = s.pc ?? 3,
    R = Object.entries(c).filter(([a]) => inGroup(a, s)).sort((a, b) => a[1].p[P] - b[1].p[P]),
    lx = ph ? 92 : 154,
    gp = 2,
    cw = (W - lx - gp * 4) / 5,
    ch = R.length > 15 ? 27 : 33,
    y0 = 28,
    sc = log(P ? 10 : 4, P ? 1200 : 400, 0, 5.99);
  OP.forEach((o, j) =>
    g.t(
      'h' + j,
      lx + j * (cw + gp) + cw / 2,
      14,
      o,
      s.col === j ? 'gm' : 'g',
      s.col === j ? 'ink' : 'muted',
      'm',
    )
  );
  R.forEach(([a, r], i) => {
    const y = y0 + i * (ch + gp), L = lead(a, s), k = a === NX ? 'o' : a === s.vs ? 'b' : 'h';
    g.t(
      'n/' + a,
      0,
      y + ch / 2 + 5,
      ph ? brief(d, a) : name(d, a),
      L ? (ph ? 'cm' : 'bm') : ph ? 'c' : 'b',
      L ? 'ink' : 'muted',
      's',
      { o: fade(a, s) },
    );
    for (let j = 0; j < 5; j++) {
      const v = r.L[0][j + 1][P],
        b = Math.max(0, Math.min(5, Math.floor(sc(v)))),
        x = lx + j * (cw + gp),
        on = s.hover === a && s.col === j;
      g.r(`c${j}/${a}`, x, y, cw, ch, k + b, {
        g: 'o',
        dl: (i + j) * 18,
        o: fade(a, s, .45),
        ...(on ? { s: 'ink', sw: 2 } : {}),
      });
      g.t(
        `v${j}/${a}`,
        x + cw / 2,
        y + ch / 2 + 4.5,
        ms(v),
        L ? 'gm' : 'g',
        b >= 3 ? 'on' + k.toUpperCase() : 'ink',
        'm',
      );
      g.hit(a + '/' + j, x, y, cw, ch + gp, {
        t: `${name(d, a)}, ${OP[j].toLowerCase()}`,
        r: ['p50', 'p90', 'p95', 'p99', 'p99.9'].map((l, q) => [l, ms(r.L[0][j + 1][q]) + ' ms']),
        x: x + cw / 2,
        y,
      }, { app: a, col: j });
    }
  });
  return g.end(y0 + R.length * (ch + gp));
}

// What the cache answers and what reaches the database.
export function flow(d, s, W) {
  const g = new D(W),
    ph = W < 420,
    r = full(d, s)[s.who === NS ? NS : NX],
    own = s.who !== NS,
    rd = r.n[0] + r.n[1],
    wr = r.n[2] + r.n[3] + r.n[4],
    T = rd + wr,
    [hit, miss] = r.cache,
    H = s.h || 430,
    k = (H - 34) / T,
    nw = 14,
    X2 = W * .44,
    X4 = W - nw,
    gp = 34,
    hR = rd * k,
    hW = wr * k,
    hH = hit * k,
    hM = miss * k,
    dbY = hH + gp,
    band = (id, x1, a1, a2, x2, b1, b2, f, o) => {
      const m = (x1 + x2) / 2;
      g.p(
        id,
        `M${x1} ${a1}C${m} ${a1} ${m} ${b1} ${x2} ${b1}L${x2} ${b2}C${m} ${b2} ${m} ${a2} ${x1} ${a2}Z`,
        { f, o: s.band === undefined || s.band === id ? o : o * .35, g: 'o' },
      );
    };
  band('f1', nw, 0, hR, X2, 0, hR, 'ink', .1);
  band('f2', nw, hR, hR + hW, X2, hR + gp, hR + gp + hW, 'ink', .1);
  band('f3', X2 + nw, 0, hH, X4, 0, hH, own ? 'sig' : 'ink', .24);
  band('f4', X2 + nw, hH, hR, X4, dbY, dbY + hM, 'c5', .4);
  band('f5', X2 + nw, hR + gp, hR + gp + hW, X4, dbY + hM, dbY + hM + hW, 'c5', .4);
  g.r('n0', 0, 0, nw, hR + hW, 'ink').r('n1', X2, 0, nw, hR, 'ink').r(
    'n2',
    X2,
    hR + gp,
    nw,
    hW,
    'ink',
  ).r('n3', X4, 0, nw, hH, own ? 'sig' : 'ink').r('n4', X4, dbY, nw, hM + hW, 'c5');
  const L = (id, x, y, a, b, al = 's') => {
    g.t(id + 'a', x, y, a, 'cm', 'ink', al);
    g.t(id + 'b', x, y + 19, b, 'c', 'muted', al);
  };
  L('l0', nw + 12, 24, 'All requests', nf(T));
  L('l1', X2 + nw + 12, 24, 'Reads', nf(rd));
  L('l2', X2 + nw + 12, hR + gp + 24, 'Writes', nf(wr));
  L('l3', X4 - 12, 78, 'Redis', `${nf(hit)}, ${Math.round(hit / rd * 100)}%`, 'e');
  L('l4', X4 - 12, ph ? dbY + hM + hW - 32 : dbY + (hM + hW) / 2, 'PostgreSQL', nf(miss + wr), 'e');
  [['f3', 0, hH, 'Reads from Redis', hit], ['f4', hH, hR, 'Reads from PostgreSQL', miss], [
    'f5',
    hR + gp,
    hR + gp + hW,
    'Writes to PostgreSQL',
    wr,
  ]].forEach(([id, a, b, t, n]) =>
    g.hit(id, X2 + nw, a, X4 - X2 - nw, Math.max(20, b - a), {
      t,
      r: [['Requests', nf(n)], ['Share', (n / T * 100).toFixed(1) + '%']],
      x: (X2 + X4) / 2,
      y: a + 20,
    }, { band: id })
  );
  return g.end(H);
}

// Position at each CPU budget.
export function bump(d, s, W) {
  const g = new D(W),
    ph = W < 460,
    C = [1, 2, 4].map((v) => d.cells[`${s.mode}.${v}`]),
    A = Object.keys(C[2]).filter((a) => C.every((c) => c[a]) && inGroup(a, s)),
    O = C.map((c) => A.slice().sort((a, b) => c[b].rps - c[a].rps)),
    RH = 33,
    lx = ph ? 22 : 24,
    rx = ph ? 96 : 138,
    X = [lx + 10, lx + 10 + (W - lx - rx - 20) / 2, W - rx - 10],
    y0 = 40,
    Y = (i) => y0 + i * RH;
  ['1 vCPU', '2 vCPU', '4 vCPU'].forEach((t, i) => {
    g.t(
      'h' + i,
      X[i],
      14,
      t,
      s.cpu === [1, 2, 4][i] ? 'gm' : 'g',
      s.cpu === [1, 2, 4][i] ? 'ink' : 'subtle',
      'm',
    );
    g.line('v' + i, X[i], 26, X[i], Y(A.length - 1) + 14, 'line');
  });
  A.forEach((_, i) => g.t('r' + i, 0, Y(i) + 5, i + 1 + '', 'g', 'subtle'));
  A.slice().sort((a, b) => lead(a, s) - lead(b, s)).forEach((a) => {
    const L = lead(a, s),
      w = who(a, s),
      k = w === 'bar' ? 'edge' : w,
      o = L ? fade(a, s) : s.hover === a ? 1 : s.hover ? .2 : .6,
      p = O.map((q, i) => [X[i], Y(q.indexOf(a))]),
      m = (i) => (p[i][0] + p[i + 1][0]) / 2;
    g.p(
      'l/' + a,
      `M${p[0]}C${m(0)} ${p[0][1]} ${m(0)} ${p[1][1]} ${p[1]}C${m(1)} ${p[1][1]} ${m(1)} ${
        p[2][1]
      } ${p[2]}`.replace(/,/g, ' '),
      { s: k, sw: L ? 3 : 1.5, o },
    );
    p.forEach((q, i) => {
      if (a === NX && i === 2) g.slab(`d/${a}/${i}`, q[0] - 7, q[1] - 7, 14, 14, 'sig', 3);
      else sign(g, `d/${a}/${i}`, a, q[0], q[1], k, { s: 'plate', sw: 2, o }, L ? 6 : 4.5);
    });
    g.t(
      'n/' + a,
      W - rx + 10,
      p[2][1] + 5,
      ph ? brief(d, a) : name(d, a),
      L ? 'cm' : 'c',
      L ? 'ink' : 'muted',
      's',
      { o: s.hover && s.hover !== a ? .45 : 1 },
    );
    const i = O[2].indexOf(a);
    g.hit(a, 0, Y(i) - RH / 2, W, RH, {
      t: name(d, a),
      r: [1, 2, 4].map((
        v,
        j,
      ) => [v + ' vCPU', `${ord(O[j].indexOf(a) + 1)}, ${nf(C[j][a].rps)}/s`]),
      x: X[2],
      y: Y(i) - 12,
    }, { app: a });
  });
  return g.end(Y(A.length - 1) + 20);
}

// Throughput relative to one vCPU, one panel per stack.
export function facet(d, s, W) {
  const g = new D(W),
    ph = W < 520,
    C = [1, 2, 4].map((v) => d.cells[`${s.mode}.${v}`]),
    A = Object.keys(C[2]).filter((a) => inGroup(a, s) && C[0][a]).sort((a, b) =>
      C[2][b].rps / C[0][b].rps - C[2][a].rps / C[0][a].rps
    ),
    n = ph ? 3 : W > 680 ? 5 : 4,
    gp = ph ? 10 : 14,
    cw = (W - gp * (n - 1)) / n,
    ph0 = 70,
    ch = ph0 + 60;
  A.forEach((a, i) => {
    const x0 = (i % n) * (cw + gp),
      y0 = Math.floor(i / n) * (ch + 10),
      w = who(a, s),
      k = w === 'bar' ? 'edge' : w,
      L = lead(a, s),
      o = fade(a, s),
      v = C.map((c) => c[a].rps / C[0][a].rps),
      x = lin(1, 4, x0, x0 + cw),
      y = lin(0, 4, y0 + ch, y0 + ch - ph0);
    g.r('w/' + a, x0, y0 + ch - ph0, cw, ph0, 'well');
    g.p('i/' + a, `M${x(1)} ${y(1)}L${x(4)} ${y(4)}`, { s: 'edge', sw: 1, dash: [2, 3] });
    const X = [1, 2, 4].map((q) => x(q));
    g.p(
      'a/' + a,
      `M${X[0]} ${y(0)}L${X[0]} ${y(1)}L${X[1]} ${y(v[1])}L${X[2]} ${y(v[2])}L${X[2]} ${y(0)}Z`,
      { f: k, o: (L ? .3 : .16) * o },
    );
    g.path('l/' + a, v.map((q, j) => [X[j], y(q)]), k, { sw: L ? 3 : 2, o });
    g.t(
      'n/' + a,
      x0,
      y0 + 14,
      cw < 120 ? brief(d, a) : short(d, a),
      L ? 'cm' : 'c',
      L ? 'ink' : 'muted',
      's',
      { o },
    );
    g.t('v/' + a, x0, y0 + 38, v[2].toFixed(1) + '×', 't', 'ink', 's', { o });
    g.hit(a, x0, y0, cw, ch, {
      t: name(d, a),
      r: [1, 2, 4].map((q, j) => [q + ' vCPU', nf(C[j][a].rps) + '/s']),
      x: x0 + cw / 2,
      y: y0 + 44,
    }, { app: a });
  });
  return g.end(Math.ceil(A.length / n) * (ch + 10) - 10);
}

// Server rendering, four ways to look at one page.
const WEB = [['Rails', 2072, .58, 402], ['Blazor', 1225, 51.65, 647], [NX, 1069, 28.14, 578], [
  'Next.js',
  104,
  134.39,
  1119,
]];
export function pages(d, s, W) {
  const g = new D(W), H = 176, n = 4, gp = 12, cw = (W - gp * 3) / n, y = lin(0, 2072, H, 8);
  WEB.forEach(([a, v], i) => {
    const x = i * (cw + gp) + (a === NX ? 4 : 0),
      w = cw - (a === NX ? 4 : 0),
      h = Math.max(3, H - y(v)),
      own = a === NX;
    g.r('w' + i, x, 8, w, H - 8, 'well');
    if (own) g.slab('b' + i, x, H - h, w, h - 1, 'sig', 4);
    else g.r('b' + i, x, H - h, w, h, 'edge', { o: .7, g: 'y', dl: i * 60 });
    const top = H - h < 34;
    g.t('v' + i, x + w / 2, top ? H - h + 24 : H - h - 9, nf(v), 'cm', 'ink', 'm');
    g.t('n' + i, x + w / 2, H + 24, short(d, a), own ? 'gm' : 'g', own ? 'ink' : 'muted', 'm');
  });
  return g.end(H + 32);
}
export function script(d, s, W) {
  const g = new D(W),
    R = WEB.map((r) => [r[0], r[2]]).sort((a, b) => a[1] - b[1]),
    n = Math.floor((W + 2) / 9),
    z = 7;
  let y = 0;
  R.forEach(([a, v], i) => {
    const own = a === NX, q = Math.max(1, Math.round(v)), rows = Math.ceil(q / n);
    g.t('n' + i, 0, y + 13, short(d, a), own ? 'cm' : 'c', own ? 'ink' : 'muted');
    g.t(
      'v' + i,
      W,
      y + 13,
      (v < 1 ? v.toFixed(1) : Math.round(v)) + ' KB',
      own ? 'cm' : 'c',
      'ink',
      'e',
    );
    for (let k = 0; k < rows; k++) g.r(`w${i}/${k}`, 0, y + 22 + k * 9, n * 9 - 2, z, 'well');
    let t = '';
    for (let k = 0; k < q; k++) {
      t += `M${(k % n) * 9} ${y + 22 + Math.floor(k / n) * 9}h${z}v${z}h-${z}z`;
    }
    g.p('s' + i, t, { f: own ? 'sig' : 'edge', g: 'o', dl: i * 80 });
    y += 22 + rows * 9 + 11;
  });
  return g.end(208);
}
export function ready(d, s, W) {
  const g = new D(W),
    R = WEB.map((r) => [r[0], r[3]]).sort((a, b) => a[1] - b[1]),
    x = lin(0, 1200, 0, W);
  [0, 400, 800, 1200].forEach((v, i) => {
    g.line('x' + i, x(v), 0, x(v), 180, i ? 'line' : 'edge');
    g.t(
      'l' + i,
      x(v),
      200,
      v ? (v === 1200 ? '1.2 s' : v + ' ms') : '0',
      'g',
      'subtle',
      i === 0 ? 's' : i === 3 ? 'e' : 'm',
    );
  });
  R.forEach(([a, v], i) => {
    const y = i * 45 + 4, own = a === NX, k = own ? 'sig' : 'edge';
    g.t('n' + i, 8, y + 12, short(d, a), own ? 'cm' : 'c', own ? 'ink' : 'muted');
    g.r('b' + i, 0, y + 22, x(v) - 8, 4, k, { o: .55, g: 'x', dl: i * 70 });
    g.p('h' + i, `M${x(v) - 8} ${y + 17}l8 7l-8 7z`, { f: k });
    const l = nf(v) + ' ms', r = x(v) + 8 + tw(l, 'cm') > W;
    g.t('v' + i, r ? W : x(v) + 8, r ? y + 12 : y + 29, l, 'cm', 'ink', r ? 'e' : 's');
  });
  return g.end(208);
}
export function gauge(d, s, W) {
  const g = new D(W), v = 99, n = 45, R = Math.min(W / 2 - 2, 132), cx = W / 2, cy = R + 14;
  for (let i = 0; i < n; i++) {
    const A = Math.PI * (1 - i / (n - 1)),
      on = i / (n - 1) * 100 <= v,
      C = Math.cos(A),
      S = -Math.sin(A),
      r0 = R - (on ? 30 : 22);
    g.p(
      't' + i,
      `M${(cx + C * r0).toFixed(1)} ${(cy + S * r0).toFixed(1)}L${(cx + C * R).toFixed(1)} ${
        (cy + S * R).toFixed(1)
      }`,
      { s: on ? 'sig' : 'bar', sw: 5, g: 'o', dl: i * 12 },
    );
  }
  g.t('v', cx, cy - 10, '99', 'N', 'ink', 'm');
  g.t('a', cx - R + 2, cy + 22, '0', 'g', 'subtle', 's');
  g.t('b', cx + R - 2, cy + 22, '100', 'g', 'subtle', 'e');
  g.t('c', cx, cy + 22, 'of 100', 'c', 'muted', 'm');
  return g.end(208);
}

// One app on five runtimes. Every axis puts the better value at the top.
const RT = [
    ['Bun, compiled', 1069, 30.1, 4.0, 32.1, 511, 153],
    ['Bun', 1124, 31.5, 13.9, 55.1, 578, 294],
    ['Node 24', 1122, 32.4, 28.2, 277.1, 604, 232],
    ['Node 26', 1024, 33.8, 29.9, 231.3, 594, 263],
    ['Deno', 1007, 29.3, 25.7, 198.9, 2960, 177],
  ],
  RH6 = [
    ['Pages per second', '', 1],
    ['p99 latency', ' ms'],
    ['Idle memory', ' MiB'],
    ['Peak memory', ' MiB'],
    ['Cold start', ' ms'],
    ['Image size', ' MB'],
  ];
export function runtimes(d, s, W) {
  const g = new D(W),
    ph = W < 620,
    pick = s.rt ?? 0,
    f = (v) => v < 100 && v % 1 ? v.toFixed(1) : nf(v);
  if (ph) {
    const r = RT[pick], RH = 52;
    RH6.forEach(([l, u, up], i) => {
      const v = RT.map((q) => q[i + 1]),
        y = i * RH,
        x = log(Math.min(...v) * .8, Math.max(...v) * 1.1, 4, W - 4);
      g.t('l' + i, 0, y + 14, l, 'c', 'muted');
      g.t('v' + i, W, y + 14, f(r[i + 1]) + u, 'cm', 'ink', 'e');
      g.r('t' + i, 0, y + 29, W, 2, 'line');
      v.forEach((q, j) => j !== pick && g.r(`m${i}/${j}`, x(q) - 3, y + 27, 6, 6, 'edge'));
      g.r('me' + i, x(r[i + 1]) - 5, y + 25, 10, 10, 'sig');
    });
    return g.end(6 * RH);
  }
  const H = 236,
    y0 = 66,
    pad = 132,
    X = (i) => pad + i * (W - pad - 66) / 5,
    Y = RH6.map(([, , up], i) => {
      const v = RT.map((r) => r[i + 1]), a = Math.min(...v), b = Math.max(...v);
      return (q) => {
        const p = (Math.log(q) - Math.log(a)) / (Math.log(b) - Math.log(a));
        return y0 + (up ? 1 - p : p) * H;
      };
    });
  RH6.forEach(([l, u, up], i) => {
    const v = RT.map((r) => r[i + 1]);
    g.line('ax' + i, X(i), y0 - 8, X(i), y0 + H + 8, 'edge', { o: .55 });
    g.t('ah' + i, X(i), 16, l, 'cm', 'ink', 'm');
    g.t(
      'aw' + i,
      X(i),
      y0 + H + 28,
      f(up ? Math.min(...v) : Math.max(...v)) + u,
      'g',
      'subtle',
      'm',
    );
  });
  RT.map((r, j) => j).sort((a, b) => (a === pick) - (b === pick)).forEach((j) => {
    const r = RT[j],
      on = j === pick,
      hv = s.line === j,
      p = RH6.map((_, i) => [X(i), Y[i](r[i + 1])]),
      k = on ? 'sig' : hv ? 'ink' : 'edge';
    g.path('ln' + j, p, k, { sw: on ? 3 : hv ? 2 : 1.5, o: on || hv ? 1 : .5, g: 'draw' });
    p.forEach((q, i) => {
      const z = on ? 5 : 3.5;
      g.r(`d${j}/${i}`, q[0] - z, q[1] - z, z * 2, z * 2, k, { s: 'plate', sw: 2 });
      g.hit(j + '@' + i, q[0] - 12, q[1] - 12, 24, 24, {
        t: r[0],
        r: RH6.map(([l, u], m) => [l, f(r[m + 1]) + u]),
        x: q[0],
        y: q[1],
      }, { line: j });
    });
  });
  RH6.forEach(([, u], i) => {
    const q = Y[i](RT[pick][i + 1]),
      nx = i < 5 ? Y[i + 1](RT[pick][i + 2]) : q,
      t = f(RT[pick][i + 1]) + u;
    g.t('vv' + i, X(i) + 11, nx < q - 4 && q < y0 + H - 8 ? q + 20 : q - 9, t, 'cm', 'ink', 's', {
      halo: 'plate',
    });
  });
  const ly = spread(RT.map((r) => Y[0](r[1])), 22);
  RT.forEach((r, j) =>
    g.t(
      'rn' + j,
      0,
      ly[j] + 5,
      r[0],
      j === pick ? 'cm' : 'c',
      j === pick || s.line === j ? 'ink' : 'muted',
    )
  );
  g.near = 60;
  return g.end(y0 + H + 34);
}

// Who maintains each feature.
export const COLS = [
  'Validation',
  'Access control',
  'Rate limiting',
  'Stampede protection',
  'Outbox',
  'Background jobs',
  'Durable workflows',
  'Replayable streams',
  'OpenAPI',
  'Tracing',
];
export const CAPS = [
    ['NetScript', 'ffffffffff'],
    ['Spring Boot', 'ffffffpupf'],
    ['Next.js', 'cpffpfffpf'],
    ['NestJS', 'fffpfpfpfp'],
    ['Laravel', 'fffcffpppp'],
    ['ASP.NET Core', 'ffpfcpfufp'],
    ['Rails', 'fpfcffpppp'],
    ['FastAPI', 'ffpppppcff'],
    ['Django REST', 'ffpppppppp'],
    ['Gin', 'fppfpppppp'],
    ['Express', 'pcpppppppp'],
  ],
  LAB = { f: 'Built in', p: 'Package', c: 'Custom code', u: 'Not checked' };
export function caps(d, s, W) {
  const g = new D(W),
    ph = W < 720,
    RH = 40,
    z = 16,
    mark = (id, x, y, k, own, o) =>
      k === 'f'
        ? g.r(id, x, y, z, z, own ? 'sig' : 'ink', { o })
        : k === 'p'
        ? g.p(id, `M${x} ${y}L${x + z} ${y + z}L${x} ${y + z}Z`, { f: 'edge', o }).r(
          id + 'o',
          x + .75,
          y + .75,
          z - 1.5,
          z - 1.5,
          null,
          { s: 'edge', sw: 1.5, o },
        )
        : k === 'c'
        ? g.r(id, x + .75, y + .75, z - 1.5, z - 1.5, null, { s: 'edge', sw: 1.5, o })
        : g.r(id, x + 2, y + z / 2 - 1, z - 4, 2, 'edge', { o });
  if (ph) {
    const c = s.feat ?? 3;
    CAPS.forEach(([n, v], i) => {
      const y = i * 46;
      g.line('r' + i, 0, y, W, y, 'line');
      g.t('n' + i, 0, y + 29, n, i ? 'b' : 'bm', 'ink');
      mark('m' + i, W - 132, y + 15, v[c], !i, 1);
      g.t('l' + i, W - 106, y + 29, LAB[v[c]], i ? 'c' : 'cm', i ? 'muted' : 'ink');
    });
    return g.end(CAPS.length * 46 + 1);
  }
  const lx = 132, rx = 190, cw = (W - lx - rx) / 10, y0 = 52;
  COLS.forEach((c, j) => {
    const on = s.fc === j, w = c.split(' ');
    if (on) g.r('col', lx + j * cw - 8, 6, cw, y0 + CAPS.length * RH - 6, 'well2', { o: .6 });
    w.forEach((q, i) =>
      g.t(
        `h${j}/${i}`,
        lx + j * cw,
        38 - (w.length - 1 - i) * 17,
        q,
        on ? 'gm' : 'g',
        on ? 'ink' : 'muted',
      )
    );
  });
  g.t('hb', W - rx + 22, 38, 'Built in', 'g', 'muted');
  CAPS.forEach(([n, v], i) => {
    const y = y0 + i * RH, on = s.fr === i, f = [...v].filter((k) => k === 'f').length;
    if (on) g.r('row', -12, y, W + 24, RH, 'well2', { o: .6 });
    g.line('r' + i, 0, y, W, y, 'line');
    g.t('n' + i, 0, y + 25, n, i ? 'b' : 'bm', 'ink');
    [...v].forEach((k, j) => {
      mark(`m${i}/${j}`, lx + j * cw, y + 12, k, !i, 1);
      g.hit(i + '/' + j, lx + j * cw - 8, y, cw, RH, {
        t: n,
        r: [[COLS[j], LAB[k]]],
        x: lx + j * cw + 8,
        y: y + 8,
      }, { fr: i, fc: j });
    });
    for (let q = 0; q < 10; q++) {
      g.r(
        `b${i}/${q}`,
        W - rx + 22 + q * 12,
        y + 12,
        9,
        16,
        q < f ? (i ? 'edge' : 'sig') : 'well2',
        { g: 'o', dl: q * 25 },
      );
    }
    g.t('c' + i, W, y + 25, f + '', i ? 'c' : 'cm', 'ink', 'e');
  });
  g.line('rr', 0, y0 + CAPS.length * RH, W, y0 + CAPS.length * RH, 'line');
  return g.end(y0 + CAPS.length * RH + 1);
}
