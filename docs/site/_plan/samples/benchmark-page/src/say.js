import { COST, CPU, duelOf, full, MEAS, NS, NX, ord, warmOf } from './figs.js';
import { ms, nf } from './core.js';
const sum = (v) => v.reduce((a, b) => a + b, 0),
  any = (d, s) => d.cells[`${s.mode}.${s.cpu}`],
  pc = (a, b) => {
    const v = Math.round((a / b - 1) * 100);
    return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '%';
  };
const times = (a, b) => {
  const v = a / b;
  return (v >= 10 ? Math.round(v) : v.toFixed(1)) + ' times';
};
const join = (a) =>
  a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const place = (d, s) => {
  const c = any(d, s), r = Object.keys(c).sort((a, b) => c[b].rps - c[a].rps), i = r.indexOf(NX);
  return { i: i + 1, n: r.length, up: r.slice(0, i).map((a) => d.labels[a]) };
};
// Every number in the text is read from the same data as the charts.
export const SAY = {
  cpu: (d, s) => s.cpu + ' vCPU',
  mode: (d, s) => s.mode === 'raw' ? 'database routes only' : 'full application',
  vs: (d, s) => d.labels[s.vs],
  vsShort: (d, s) => d.labels[s.vs],
  rps: (d, s) => nf(any(d, s)[NX].rps),
  rpsD: (d, s) => pc(any(d, s)[NX].rps, any(d, s)[NS].rps),
  place: (d, s) => {
    const p = place(d, s);
    return `${ord(p.i)} of ${p.n} stacks${p.up.length ? `, behind ${join(p.up)}` : ''}`;
  },
  rpsN: (d, s) => `${d.labels[NS]} serves ${nf(any(d, s)[NS].rps)}`,
  cap: (d, s) => {
    const n = Object.values(any(d, s)).filter((r) => r.cap).length;
    return n ? 'Hatched end: PostgreSQL used all its CPU, so the stack could be faster.' : '';
  },
  p99: (d, s) => ms(full(d, s)[NX].p[3]),
  p99D: (d, s) => pc(full(d, s)[NX].p[3], full(d, s)[NS].p[3]),
  p50: (d, s) => ms(full(d, s)[NX].p[0]) + ' ms',
  p999: (d, s) => ms(full(d, s)[NX].p[4]) + ' ms',
  cold: (d, s) => d.cold[NX + '.' + s.mode][7] + '',
  coldD: (d, s) => pc(d.cold[NX + '.' + s.mode][7], d.cold[NS + '.' + s.mode][7]),
  coldA: (d, s) => d.cold[NX + '.' + s.mode][0] + ' ms',
  coldB: (d, s) => d.cold[NX + '.' + s.mode][14] + ' ms',
  idle: (d, s) => nf(any(d, s)[NX].idle),
  idleD: (d, s) => pc(any(d, s)[NX].idle, any(d, s)[NS].idle),
  peak: (d, s) => nf(any(d, s)[NX].peak) + ' MiB',
  per: (d, s) => nf(any(d, s)[NX].rps / any(d, s)[NX].peak) + ' req/s',
  cput: (d, s) => sum(full(d, s)[NX].cpu).toFixed(2),
  cputD: (d, s) => pc(sum(full(d, s)[NX].cpu), sum(full(d, s)[NS].cpu)),
  cpuA: (d, s) => Math.round(full(d, s)[NX].cpu[0] / sum(full(d, s)[NX].cpu) * 100) + '%',
  cpuB: (d, s) => Math.round(full(d, s)[NX].cpu[1] / sum(full(d, s)[NX].cpu) * 100) + '%',
  duel: (d, s) => {
    const r = duelOf(d, s);
    return `${r.filter((x) => x.win > 0).length} of ${r.length}`;
  },
  duelN: (d, s) => `measures where ${d.series[NX].short} is ahead of ${d.labels[s.vs]}`,
  slo: (d, s) => nf(full(d, s)[NX].slo),
  sloN: (d, s) => {
    const a = full(d, s)[NX].slo, b = full(d, s)[s.vs].slo;
    return a >= b
      ? `${times(a, b)} the rate of ${d.labels[s.vs]}`
      : `${d.labels[s.vs]} holds ${times(b, a)} that rate`;
  },
  warm: (d) => nf(d.cells['batteries.2'][NX].warm[0]),
  warmN: (d, s) => {
    const a = warmOf(d, s), v = nf(d.cells['batteries.2'][a].warm[0]);
    return `${d.labels[a]} serves ${v} in the same 15 seconds${
      a === s.vs ? '' : `. ${d.labels[s.vs]} was not measured after a restart.`
    }`;
  },
  per2: (d, s) => nf(full(d, s)[NX].rps / full(d, s)[NX].peak),
  per2N: (d, s) =>
    `${d.labels[s.vs]} serves ${(full(d, s)[s.vs].rps / full(d, s)[s.vs].peak).toFixed(1)}`,
  rank: (d, s) => ord(place(d, s).i),
  rankN: (d, s) => {
    const r = [1, 2, 4].map((cpu) => ord(place(d, { ...s, cpu }).i));
    return `of ${place(d, s).n} stacks at ${s.cpu} vCPU`;
  },
  gain: (d, s) =>
    (d.cells[s.mode + '.4'][NX].rps / d.cells[s.mode + '.1'][NX].rps).toFixed(1) + '×',
  gainN: (d) => `the requests per second of 1 vCPU, ${d.labels[NX]}`,
  hit: (d, s) => {
    const r = full(d, s)[s.flow || NX];
    return Math.round(r.cache[0] / (r.n[0] + r.n[1]) * 100) + '%';
  },
  stacks: (d, s) => Object.keys(full(d, s)).length + '',
};
