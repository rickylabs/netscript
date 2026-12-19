/** Server-rendered charts for `/comparisons/benchmarks/` that need more than a table row. */
import { type CpuBudget, PG18_RANKINGS, type Pg18RankRow } from './_two-series-data.ts';

export function esc(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/** Stacks named next to their dot. Every other dot is named in its tooltip and in the ranking table. */
const SCATTER_LABELS: Record<1 | 4, Record<string, readonly [number, number, 'start' | 'end']>> = {
  1: {
    'netscript-next': [10, 4, 'start'],
    'netscript-stable': [10, 4, 'start'],
    'axum-seaorm': [10, 4, 'start'],
    'go-gin-gorm': [10, 4, 'start'],
    'dotnet-minimal': [10, 4, 'start'],
    ktor: [-10, 4, 'end'],
    quarkus: [-10, 4, 'end'],
    spring: [10, 4, 'start'],
  },
  4: {
    'netscript-next': [10, 4, 'start'],
    'netscript-stable': [10, 4, 'start'],
    'go-gin-gorm': [10, 4, 'start'],
    'dotnet-minimal': [10, 4, 'start'],
    spring: [-10, 4, 'end'],
    nestjs: [-10, 4, 'end'],
    nextjs: [0, -14, 'end'],
    'laravel-octane': [0, -10, 'start'],
  },
};

/** Stacks named on the phone chart, where only a few labels fit. */
const COMPACT_LABELS: Record<1 | 4, Record<string, readonly [number, number, 'start' | 'end']>> = {
  1: {
    'netscript-next': [10, 4, 'start'],
    'go-gin-gorm': [10, 4, 'start'],
  },
  4: {
    'netscript-next': [10, 4, 'start'],
    'netscript-stable': [8, -22, 'end'],
    'go-gin-gorm': [10, 4, 'start'],
    'dotnet-minimal': [-10, 4, 'end'],
    spring: [6, -11, 'end'],
  },
};

/** Every chart is drawn twice, once for wide screens and once for phones, so text keeps its size. */
const SCATTER = {
  wide: { width: 760, height: 360, padL: 52, padR: 70, padT: 30, padB: 48 },
  compact: { width: 320, height: 300, padL: 42, padR: 8, padT: 30, padB: 48 },
} as const;
const MEMORY_TICKS = { wide: [25, 50, 100, 200, 400, 800, 1600], compact: [50, 200, 800] } as const;

export type ChartSize = keyof typeof SCATTER;

function scatterSvg(cpu: 1 | 4, size: ChartSize): string {
  const { width, height, padL, padR, padT, padB } = SCATTER[size];
  const labels = (size === 'wide' ? SCATTER_LABELS : COMPACT_LABELS)[cpu];
  const rows: readonly Pg18RankRow[] = PG18_RANKINGS.batteries[cpu as CpuBudget];
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const step = cpu === 1 ? 2000 : 4000;
  const yMax = Math.ceil(Math.max(...rows.map((r) => r.rps)) / step) * step;
  const [lo, hi] = [Math.log(20), Math.log(1800)];
  const xOf = (mib: number) => padL + ((Math.log(mib) - lo) / (hi - lo)) * plotW;
  const yOf = (rps: number) => padT + plotH - (rps / yMax) * plotH;

  const grid = Array.from({ length: yMax / step + 1 }, (_, i) => i * step).map((tick) => {
    const y = yOf(tick).toFixed(1);
    return `<line class="ns-bench-grid-line" x1="${padL}" y1="${y}" x2="${
      padL + plotW
    }" y2="${y}" /><text class="ns-bench-tick" x="${padL - 10}" y="${
      (Number(y) + 4).toFixed(1)
    }" text-anchor="end" aria-hidden="true">${fmtInt(tick)}</text>`;
  }).join('');
  const axis = MEMORY_TICKS[size].map((tick) =>
    `<text class="ns-bench-tick" x="${xOf(tick).toFixed(1)}" y="${
      padT + plotH + 20
    }" text-anchor="middle" aria-hidden="true">${fmtInt(tick)}</text>`
  ).join('');

  // NetScript is drawn last so that no other dot covers it.
  const dots = rows.toSorted((a, b) => Number(a.kind !== 'peer') - Number(b.kind !== 'peer')).map(
    (r) => {
      const [x, y] = [xOf(r.peakMiB), yOf(r.rps)];
      const place = labels[r.id];
      const label = place
        ? `<text class="ns-bench-dot-label ns-bench-dot-label--${r.kind}" x="${
          (x + place[0]).toFixed(1)
        }" y="${(y + place[1]).toFixed(1)}" text-anchor="${place[2]}" aria-hidden="true">${
          esc(r.label)
        }</text>`
        : '';
      return `<g class="ns-bench-point" tabindex="0" role="button" aria-label="${
        esc(`${r.label}, ${cpu} vCPU: ${fmtInt(r.rps)} req/s with ${fmtInt(r.peakMiB)} MiB`)
      }" data-tip-title="${esc(`${r.label} · ${cpu} vCPU`)}" data-tip-body="${
        esc(`${fmtInt(r.rps)} req/s · ${fmtInt(r.peakMiB)} MiB peak`)
      }"><circle cx="${x.toFixed(1)}" cy="${
        y.toFixed(1)
      }" r="13" fill="transparent" /><circle class="ns-bench-mark ns-bench-mark--${r.kind}" cx="${
        x.toFixed(1)
      }" cy="${y.toFixed(1)}" r="${r.kind === 'peer' ? 4.5 : 6.5}" />${label}</g>`;
    },
  ).join('');

  return `<svg class="ns-bench-svg ns-bench-svg--${size}" viewBox="0 0 ${width} ${height}" role="group" aria-label="Requests per second against peak memory, full application, ${cpu} vCPU">
    ${grid}${axis}
    <text class="ns-bench-tick" x="${padL}" y="14" aria-hidden="true">req/s ↑ faster</text>
    <text class="ns-bench-tick" x="${padL}" y="${
    height - 4
  }" aria-hidden="true">← less memory · peak MiB, log scale</text>
    ${dots}
  </svg>`;
}

/** Throughput against memory. The ranking tables carry the same numbers, so the Markdown twin skips it. */
export function renderMemoryScatter(): string {
  const layer = (cpu: 1 | 4) =>
    `<div data-layer="memory-${cpu}v"${cpu === 4 ? '' : ' hidden'}>${scatterSvg(cpu, 'wide')}${
      scatterSvg(cpu, 'compact')
    }</div>`;
  const button = (cpu: 1 | 4) =>
    `<button type="button" class="ns-bench-pill-btn" data-layer-target="memory-${cpu}v" aria-pressed="${
      cpu === 4
    }">${cpu} vCPU</button>`;
  return `<section class="ns-bench-card ns-bench-memory" data-layer-panel data-twin-ignore>
    <div class="ns-bench-card__head">
      <div>
        <h3 class="ns-bench-card__title">Speed against memory</h3>
        <p class="ns-bench-card__sub">Full application · 64 connections · top left is best</p>
      </div>
      <div class="ns-bench-pills" role="group" aria-label="Speed against memory CPU budget">${
    button(1)
  }${button(4)}</div>
    </div>
    <div class="ns-bench-memory__plot">
      <div class="ns-bench-legend">
        <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--next"></span>NetScript-next</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--stable"></span>NetScript-stable</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--peer"></span>Other stacks</span>
      </div>
      ${layer(1)}${layer(4)}</div>
  </section>`;
}
