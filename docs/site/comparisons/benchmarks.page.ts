import { type ChartSize, esc, fmtInt, renderMemoryScatter } from './_two-series-charts.ts';
import {
  BENCHMARK_PROVENANCE,
  BROWSER_FACTS,
  CAPABILITY_COLUMNS,
  CAPABILITY_ROWS,
  COHORT_FILTERS,
  type CpuBudget,
  type FeatureOrigin,
  FRESH3_RUNTIME_ROWS,
  FULL_APP_SCALING_SERIES,
  GENERATIONAL_DUMBBELL_ROWS,
  HERO_KPIS,
  METHOD_ROWS,
  PG18_RANKINGS,
  type Pg18RankRow,
  SCALING_SUMMARY_ROWS,
  type SeriesKind,
  WEB_RENDER_ROWS,
  WORKLOAD_MIX,
  type WorkloadMode,
} from './_two-series-data.ts';

export const layout = 'layouts/base.vto';
export const title = 'NetScript benchmarks';
export const nav_title = 'Benchmarks';
export const url = '/comparisons/benchmarks/';
export const order = 4;
export const edit_source = '/comparisons/benchmarks.page.ts';
export const description =
  'PostgreSQL 18, Redis 7, background workers, OpenTelemetry, and Fresh 3 multi-runtime benchmarks comparing NetScript-stable and NetScript-next across 1, 2, and 4 vCPUs.';

const WORKLOADS: readonly (readonly [WorkloadMode, string])[] = [
  ['batteries', 'Full application'],
  ['raw', 'Database only'],
];
const BUDGETS: readonly CpuBudget[] = [1, 2, 4];

/** One chart, three controls: workload, CPU budget, and language family. */
function renderRanking(): string {
  const controls = (
    name: string,
    attribute: string,
    options: readonly (readonly [string, string])[],
    selected: string,
  ) =>
    `<div class="ns-bench-pills" role="group" aria-label="${name}">${
      options.map(([id, label]) =>
        `<button type="button" class="ns-bench-pill-btn" ${attribute}="${id}" aria-pressed="${
          id === selected
        }">${esc(label)}</button>`
      ).join('')
    }</div>`;

  const layers = WORKLOADS.flatMap(([mode, workload]) =>
    BUDGETS.map((cpu) => {
      const rows: readonly Pg18RankRow[] = PG18_RANKINGS[mode][cpu];
      const max = Math.max(...rows.map((r) => r.rps));
      const body = rows.map((r) =>
        barRow(
          {
            label: r.infraLimited ? `${r.label}*` : r.label,
            value: r.rps,
            max,
            kind: r.kind,
            cohort: r.cohort,
          },
          `<td class="num ns-bench-val--${r.kind}">${fmtInt(r.rps)}</td>
        <td class="num ns-bench-muted">${r.p99Ms.toFixed(1)}</td>
        <td class="num ns-bench-muted ns-bench-wide-col">${fmtInt(r.peakMiB)}</td>`,
        )
      ).join('');
      const shown = mode === 'batteries' && cpu === 4;
      return `<div class="ns-bench-rank-layer" data-layer="${mode}-${cpu}v"${
        shown ? '' : ' hidden'
      }>
      <table class="ns-bench-rank-table">
        <caption class="ns-sr-only">${esc(workload)} · ${cpu} vCPU</caption>
        <thead>
          <tr>
            <th scope="col">Stack</th>
            <th scope="col" class="ns-bench-rank-bar-head" data-twin-ignore><span class="ns-sr-only">Relative throughput</span></th>
            <th scope="col" class="num">req/s</th>
            <th scope="col" class="num">p99 ms</th>
            <th scope="col" class="num ns-bench-wide-col">Peak MiB</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
    })
  ).join('');

  return `<section class="ns-bench-card ns-bench-ranking" data-ranking aria-label="PostgreSQL 18 ranking">
    <div class="ns-bench-controls" data-twin-ignore>
      ${controls('Workload', 'data-workload', WORKLOADS, 'batteries')}
      ${
    controls('CPU budget', 'data-cpu', BUDGETS.map((n) => [String(n), `${n} vCPU`] as const), '4')
  }
      <div class="ns-bench-controls__cohorts" data-cohort-filters hidden>${
    controls('Languages', 'data-cohort-filter', COHORT_FILTERS, 'all')
  }</div>
    </div>
    ${layers}
    <p class="ns-bench-card__foot">* The test database was at its CPU limit in this run, so the stack may be faster than shown.</p>
  </section>`;
}

/** A table row with its bar. Wide screens draw it in its own cell, phones under the row (`--bar`). */
function barRow(
  row: { label: string; value: number; max: number; kind: SeriesKind; cohort?: string },
  cells: string,
): string {
  const share = Math.max(0.005, row.value / row.max).toFixed(3);
  const cohort = row.cohort ? ` data-cohort="${row.cohort}"` : '';
  return `<tr class="ns-bench-rank-row ns-bench-rank-row--${row.kind}"${cohort} style="--bar:${share}">
      <th scope="row">${esc(row.label)}</th>
      <td class="ns-bench-rank-bar-cell" data-twin-ignore><span class="ns-bench-track"><span class="ns-bench-fill ns-bench-fill--${row.kind}"></span></span></td>
      ${cells}
    </tr>`;
}

function renderScalingSvg(size: ChartSize): string {
  const [width, height] = size === 'wide' ? [680, 256] : [320, 250];
  const padL = size === 'wide' ? 52 : 42;
  const padR = size === 'wide' ? 54 : 46;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const yMax = 6500;
  const xPos = [padL, padL + plotW / 2, padL + plotW];
  const yOf = (v: number): number => padT + plotH - (v / yMax) * plotH;

  const grid = [0, 2000, 4000, 6000].map((tick) => {
    const y = yOf(tick).toFixed(1);
    return `<line class="ns-bench-grid-line" x1="${padL}" y1="${y}" x2="${
      padL + plotW
    }" y2="${y}" />
      <text class="ns-bench-tick" x="${padL - 10}" y="${
      Number(y) + 4
    }" text-anchor="end" aria-hidden="true">${fmtInt(tick)}</text>`;
  }).join('');

  const xAxis = ['1 vCPU', '2 vCPU', '4 vCPU'].map((label, i) => {
    const x = xPos[i].toFixed(1);
    const vline = i === 2
      ? `<line class="ns-bench-vguide" x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" />`
      : '';
    return `${vline}<text class="ns-bench-tick${
      i === 2 ? ' ns-bench-tick--accent' : ''
    }" x="${x}" y="${padT + plotH + 22}" text-anchor="middle" aria-hidden="true">${label}</text>`;
  }).join('');

  const lines = FULL_APP_SCALING_SERIES.map((s) => {
    const pts = s.values.map((v, i) => [xPos[i], yOf(v)] as const);
    const poly = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const r = s.kind === 'next' ? 4.8 : s.kind === 'stable' || s.kind === 'spring' ? 3.8 : 3.2;

    const dots = pts.map(([x, y], i) => {
      const cpu = i === 0 ? '1 vCPU' : i === 1 ? '2 vCPU' : '4 vCPU';
      const tip = `${
        fmtInt(s.values[i])
      } req/s · Full application (PG18 + Redis 7 + workers + OTel)`;
      return `<g class="ns-bench-point" tabindex="0" role="img" aria-label="${
        esc(`${s.label} ${cpu}: ${fmtInt(s.values[i])} req/s`)
      }" data-tip-title="${esc(`${s.label} · ${cpu}`)}" data-tip-body="${esc(tip)}">
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="10" fill="transparent" />
        <circle class="ns-bench-dot ns-bench-dot--${s.kind}" cx="${x.toFixed(1)}" cy="${
        y.toFixed(1)
      }" r="${r}" />
      </g>`;
    }).join('');

    const dy = s.id === 'spring' ? -6 : s.id === 'netscript-next' ? 8 : 4;
    const endLabel = `<text class="ns-bench-end-label ns-bench-end-label--${s.kind}" x="${
      (pts[2][0] + 10).toFixed(1)
    }" y="${(pts[2][1] + dy).toFixed(1)}" aria-hidden="true">${fmtInt(s.values[2])}</text>`;

    return `<g>
      <polyline class="ns-bench-series ns-bench-series--${s.kind}" points="${poly}" />
      ${dots}
      ${endLabel}
    </g>`;
  }).join('');

  // Intentionally omit the SVG from the Markdown/AI twin via data-twin-ignore: the 1/2/4 vCPU
  // ranking tables above already emit every scaling series value into the twin without duplication.
  return `<svg class="ns-bench-svg ns-bench-svg--${size}" viewBox="0 0 ${width} ${height}" role="group" aria-label="Full-application scaling across 1, 2, and 4 vCPUs" data-twin-ignore>
    ${grid}
    ${xAxis}
    ${lines}
  </svg>`;
}

function renderGlyph(origin: FeatureOrigin, includeLabel = false): string {
  const sr = (label: string) => includeLabel ? `<span class="ns-sr-only">${label}</span>` : '';
  switch (origin) {
    case 'framework':
      return `<span class="ns-glyph ns-glyph--framework" title="Built in" aria-hidden="true"></span>${
        sr('Built in')
      }`;
    case 'package':
      return `<span class="ns-glyph ns-glyph--package" title="Package" aria-hidden="true"></span>${
        sr('Package')
      }`;
    case 'custom':
      return `<span class="ns-glyph ns-glyph--custom" title="Write it yourself" aria-hidden="true">×</span>${
        sr('Write it yourself')
      }`;
    case 'unknown':
      return `<span class="ns-glyph ns-glyph--custom" title="Not checked" aria-hidden="true">–</span>${
        sr('Not checked')
      }`;
  }
}

function renderDumbbellRows(): string {
  return GENERATIONAL_DUMBBELL_ROWS.map((row) => {
    const scaleMax = row.stableValue * 1.06;
    const nextPct = ((row.nextValue / scaleMax) * 100).toFixed(2);
    const stablePct = ((row.stableValue / scaleMax) * 100).toFixed(2);
    const spanW = Math.max(1, Number(stablePct) - Number(nextPct)).toFixed(2);
    const tip =
      `NetScript-next: ${row.nextDisplay} vs NetScript-stable: ${row.stableDisplay} (${row.delta})`;
    return `<tr class="ns-bench-db-row" tabindex="0" data-tip-title="${
      esc(row.label)
    }" data-tip-body="${esc(tip)}">
      <th scope="row">${esc(row.label)}</th>
      <td class="ns-bench-db-track-cell" data-twin-ignore>
        <div class="ns-bench-db-track">
          <span class="ns-bench-db-axis"></span>
          <span class="ns-bench-db-span" style="left:${nextPct}%;width:${spanW}%"></span>
          <span class="ns-bench-db-next" style="left:${nextPct}%"></span>
          <span class="ns-bench-db-stable" style="left:${stablePct}%"></span>
        </div>
      </td>
      <td class="num ns-bench-val--next">${esc(row.nextDisplay)}</td>
      <td class="num ns-bench-muted">${esc(row.stableDisplay)}</td>
      <td class="num ns-bench-delta">${esc(row.delta)}</td>
    </tr>`;
  }).join('');
}

export default function (): string {
  const kpisHtml = HERO_KPIS.map((k) =>
    `<div class="ns-bench-kpi">
      <span class="ns-bench-kpi__label">${esc(k.label)}</span>
      <span class="ns-bench-kpi__value${k.accent ? ' ns-bench-kpi__value--next' : ''}">${
      esc(k.value)
    } <span class="ns-bench-kpi__unit">${esc(k.unit)}</span></span>
      <span class="ns-bench-kpi__hi">${esc(k.highlight)}</span>
      <span class="ns-bench-kpi__sub">${esc(k.detail)}</span>
    </div>`
  ).join('');

  const scalingStatsHtml = SCALING_SUMMARY_ROWS.map(([label, val]) =>
    `<div class="ns-bench-stat-row"><span>${esc(label)}: </span><strong>${esc(val)}</strong></div>`
  ).join('');

  const mixBarsHtml = WORKLOAD_MIX.map((seg) =>
    `<span class="ns-bench-mix__seg ns-bench-mix__seg--${seg.token}" style="flex:${seg.pct}" title="${
      esc(`${seg.label} ${seg.pct}%`)
    }"></span>`
  ).join('');

  const mixLegendHtml = WORKLOAD_MIX.map((seg) =>
    `<span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--${seg.token}"></span>${
      esc(seg.label)
    } ${seg.pct}%</span>`
  ).join('');

  const maxRtRps = Math.max(...FRESH3_RUNTIME_ROWS.map((r) => r.rps));
  const runtimeHtml = FRESH3_RUNTIME_ROWS.map((r) =>
    barRow(
      { label: r.target, value: r.rps, max: maxRtRps, kind: r.kind },
      `<td class="num ns-bench-val--${r.kind}">${fmtInt(r.rps)}</td>
      <td class="num ns-bench-muted">${esc(r.ramMiB)}</td>
      <td class="num ns-bench-muted ns-bench-wide-col">${fmtInt(r.coldStartMs)}</td>
      <td class="num ns-bench-muted ns-bench-wide-col">${esc(r.imageMB)}</td>`,
    )
  ).join('');

  const maxWebRps = Math.max(...WEB_RENDER_ROWS.map((r) => r.rps));
  const renderHtml = WEB_RENDER_ROWS.map((r) =>
    barRow(
      { label: r.label, value: r.rps, max: maxWebRps, kind: r.kind },
      `<td class="num ns-bench-val--${r.kind}">${fmtInt(r.rps)}</td>
      <td class="num ns-bench-muted">${r.p99Ms.toFixed(1)}</td>`,
    )
  ).join('');

  const byPayload = WEB_RENDER_ROWS.toSorted((a, b) => a.jsGzipKB - b.jsGzipKB);
  const maxJs = Math.max(...byPayload.map((r) => r.jsGzipKB));
  const payloadHtml = byPayload.map((r) =>
    barRow(
      { label: r.label, value: r.jsGzipKB, max: maxJs, kind: r.kind },
      `<td class="num ns-bench-val--${r.kind}">${r.jsGzipKB.toFixed(1)}</td>
      <td class="num ns-bench-muted">${fmtInt(r.interactiveMs)}</td>`,
    )
  ).join('');

  const browserHtml = BROWSER_FACTS.map(([label, value]) =>
    `<div class="ns-bench-fact"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`
  ).join('');

  const capabilityHeaders = CAPABILITY_COLUMNS.map((c) =>
    `<th scope="col" class="center">${esc(c)}</th>`
  ).join('');
  const capabilityRows = CAPABILITY_ROWS.map((r) =>
    `<tr class="${r.highlight ? 'ns-bench-row--next' : ''}">
      <th scope="row">${esc(r.name)}</th>
      ${r.features.map((f) => `<td class="center">${renderGlyph(f, true)}</td>`).join('')}
    </tr>`
  ).join('');

  const methodHtml = METHOD_ROWS.map(([label, value]) =>
    `<tr><th scope="row">${esc(label)}</th><td>${esc(value)}</td></tr>`
  ).join('');

  return `<div class="ns-bench-page">
    <p class="ns-bench-eyebrow">NETSCRIPT / PERFORMANCE</p>
    <h1>NetScript benchmarks</h1>
    <p class="ns-lede">What NetScript does on real hardware limits, next to the frameworks you already know. <strong>NetScript-stable</strong> is the current release line. <strong>NetScript-next</strong> is a prototype of the coming one.</p>

    <div class="ns-bench-legend ns-bench-legend--hero">
      <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--next"></span><strong>NetScript-next</strong> (Drizzle 1.0 + Hono 5 + oRPC v2 + Bun 1.5 AOT)</span>
      <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--stable"></span><strong>NetScript-stable</strong> (Deno 2.9.8 + Prisma 7)</span>
    </div>

    <div class="ns-bench-kpis" aria-label="Headline benchmark metrics">${kpisHtml}</div>

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">01 / POSTGRESQL 18 MATRIX</p>
    <h2 id="postgresql-18">A full application, not a hello world</h2>
    <p>Every stack runs the same API on PostgreSQL 18. The full application adds access control, rate limits, Redis caching, background jobs, and OpenTelemetry tracing. On the database routes alone, NetScript-next comes first at 4 vCPU. Switch to 1 vCPU to see all 22 stacks.</p>

    ${renderRanking()}

    <section class="ns-bench-card ns-bench-scaling">
      <div class="ns-bench-scaling__summary">
        <span class="ns-bench-card__title">Full-application scaling</span>
        <div class="ns-bench-scaling__hero"><span class="ns-bench-val--next">5,934</span> <small>req/s</small></div>
        <div class="ns-bench-stat-list">${scalingStatsHtml}</div>
      </div>
      <div class="ns-bench-scaling__plot">
        <div class="ns-bench-legend" data-twin-ignore>
          <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--next"></span>NetScript-next</span>
          <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--spring"></span>Spring Boot 4.2</span>
          <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--peer"></span>NestJS 12</span>
          <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--stable"></span>NetScript-stable</span>
          <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--subtle"></span>Next.js 16</span>
        </div>
        ${renderScalingSvg('wide')}${renderScalingSvg('compact')}
      </div>
    </section>

    <div class="ns-bench-mix" aria-label="PostgreSQL 18 operation mix" data-twin-ignore>${mixBarsHtml}</div>
    <div class="ns-bench-legend ns-bench-legend--mix">${mixLegendHtml}</div>
    <p class="ns-bench-meta">PostgreSQL 18 / Redis 7 / OpenTelemetry / 64 connections / 2 runs</p>

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">02 / FRESH 3 WEB</p>
    <h2 id="fresh-3-web">Ten times the pages of Next.js, with a fifth of the JavaScript</h2>
    <p>Every stack renders the same page: 50 posts, a live filter, and server-sent updates. Each runs in a 1 vCPU container with 16 connections.</p>

    <div class="ns-bench-grid-2 ns-bench-web">
      <section class="ns-bench-card">
        <div class="ns-bench-card__head">
          <div>
            <h3 class="ns-bench-card__title">Pages rendered per second</h3>
            <p class="ns-bench-card__sub">Server rendering · higher is better</p>
          </div>
        </div>
        <table class="ns-bench-rank-table">
          <caption class="ns-sr-only">Server-rendered pages per second, 1 vCPU</caption>
          <thead>
            <tr>
              <th scope="col">Stack</th>
              <th scope="col" class="ns-bench-rank-bar-head" data-twin-ignore><span class="ns-sr-only">Relative pages per second</span></th>
              <th scope="col" class="num">pages/s</th>
              <th scope="col" class="num">p99 ms</th>
            </tr>
          </thead>
          <tbody>${renderHtml}</tbody>
        </table>
      </section>

      <section class="ns-bench-card">
        <div class="ns-bench-card__head">
          <div>
            <h3 class="ns-bench-card__title">JavaScript sent to the browser</h3>
            <p class="ns-bench-card__sub">Compressed size · lower is better</p>
          </div>
        </div>
        <table class="ns-bench-rank-table">
          <caption class="ns-sr-only">Compressed JavaScript per page and time until the page reacts</caption>
          <thead>
            <tr>
              <th scope="col">Stack</th>
              <th scope="col" class="ns-bench-rank-bar-head" data-twin-ignore><span class="ns-sr-only">Relative JavaScript size</span></th>
              <th scope="col" class="num">KB</th>
              <th scope="col" class="num">Ready ms</th>
            </tr>
          </thead>
          <tbody>${payloadHtml}</tbody>
        </table>
      </section>
    </div>

    <dl class="ns-bench-facts" aria-label="NetScript-next in Chromium 156">${browserHtml}</dl>

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">03 / RUNTIMES &amp; FOOTPRINT</p>
    <h2 id="fresh-3-multi-runtime">One Fresh 3 app. Every JavaScript runtime.</h2>
    <p>Build the app once, then run it on Bun, Node, or Deno. Compiled with Bun, it idles at 4 MiB and peaks at 32 MiB.</p>

    <section class="ns-bench-card ns-bench-runtimes">
      <div class="ns-bench-card__head">
        <div>
          <h3 class="ns-bench-card__title">The same app on five runtimes</h3>
          <p class="ns-bench-card__sub">1 vCPU · 16 connections · streaming SSR + islands + SSE · 0 errors</p>
        </div>
      </div>
      <div class="ns-bench-table-scroll" tabindex="0" role="region" aria-label="Fresh 3 runtimes">
        <table class="ns-bench-rank-table">
          <caption class="ns-sr-only">Fresh 3 on five runtimes, 1 vCPU</caption>
          <thead>
            <tr>
              <th scope="col">Runtime</th>
              <th scope="col" class="ns-bench-rank-bar-head" data-twin-ignore><span class="ns-sr-only">Relative pages per second</span></th>
              <th scope="col" class="num">pages/s</th>
              <th scope="col" class="num">Idle / peak MiB</th>
              <th scope="col" class="num ns-bench-wide-col">Start ms</th>
              <th scope="col" class="num ns-bench-wide-col">Image</th>
            </tr>
          </thead>
          <tbody>${runtimeHtml}</tbody>
        </table>
      </div>
    </section>

    ${renderMemoryScatter()}

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">04 / GENERATIONAL LEAP</p>
    <h2 id="generational-leap">What changes from stable to next?</h2>
    <p>Same application, same database. NetScript-next moves to Drizzle 1.0, Hono 5, oRPC v2, and a compiled Bun 1.5 binary. Cold starts are at 1 vCPU, the rest at 4 vCPU. Lower is better in every row.</p>

    <div class="ns-bench-legend ns-bench-legend--hero">
      <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--next"></span>NetScript-next</span>
      <span class="ns-bench-legend__item"><span class="ns-bench-ring-swatch"></span>NetScript-stable</span>
    </div>

    <section class="ns-bench-card">
      <div class="ns-bench-table-scroll" tabindex="0" role="region" aria-label="NetScript-stable compared with NetScript-next">
        <table class="ns-bench-db-table">
          <caption class="ns-sr-only">Footprint and startup comparison from NetScript-stable to NetScript-next</caption>
          <thead>
            <tr>
              <th scope="col">Metric</th>
              <th scope="col" class="ns-bench-db-track-head" data-twin-ignore><span class="ns-sr-only">Comparison</span></th>
              <th scope="col" class="num">ns-next</th>
              <th scope="col" class="num">ns-stable</th>
              <th scope="col" class="num">Delta</th>
            </tr>
          </thead>
          <tbody>${renderDumbbellRows()}</tbody>
        </table>
      </div>
    </section>

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">05 / BUILT IN</p>
    <h2 id="implementations">Ten things production apps need. NetScript ships all ten.</h2>
    <p>Built in means the framework's own team makes and maintains it. Everything else is a package you choose, or code you write.</p>

    <section class="ns-bench-card">
      <div class="ns-bench-legend ns-bench-legend--panel">
        <span class="ns-bench-legend__item">${renderGlyph('framework')} Built in</span>
        <span class="ns-bench-legend__item">${renderGlyph('package')} Package</span>
        <span class="ns-bench-legend__item">${renderGlyph('custom')} Write it yourself</span>
        <span class="ns-bench-legend__item">${renderGlyph('unknown')} Not checked</span>
      </div>
      <div class="ns-bench-table-scroll" tabindex="0" role="region" aria-label="Built-in features by framework">
        <table class="ns-bench-data-table ns-bench-impl-table">
          <caption class="ns-sr-only">Where ten production features come from in eleven frameworks</caption>
          <thead>
            <tr>
              <th scope="col">Framework</th>
              ${capabilityHeaders}
            </tr>
          </thead>
          <tbody>${capabilityRows}</tbody>
        </table>
      </div>
      <p class="ns-bench-card__foot">We chose these ten from a list of 41.</p>
    </section>

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">06 / METHOD</p>
    <h2 id="method">How we measured</h2>
    <section class="ns-bench-card">
      <table class="ns-bench-data-table ns-bench-method">
        <caption class="ns-sr-only">Benchmark method</caption>
        <thead class="ns-sr-only"><tr><th scope="col">Item</th><th scope="col">Detail</th></tr></thead>
        <tbody>${methodHtml}</tbody>
      </table>
    </section>

    <div class="ns-bench-receipts">
      <span class="ns-bench-receipts__tag">RECEIPTS</span>
      <p>Benchmark apps, scripts, and results are in <a href="${
    esc(BENCHMARK_PROVENANCE.repoUrl)
  }"><code>rickylabs/laravel-framework-benchmarking-2026</code></a>. See also the <a href="/comparisons/enterprise-recovery/">worker failure &amp; recovery case study</a>.</p>
    </div>
  </div>
  <script type="module" src="/assets/docs/benchmarks.js"></script>`;
}
