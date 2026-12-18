import {
  BENCHMARK_PROVENANCE,
  CHROMIUM_CWV_ROWS,
  type CpuBudget,
  type FeatureOrigin,
  FRESH3_RUNTIME_ROWS,
  FULL_APP_SCALING_SERIES,
  GENERATIONAL_DUMBBELL_ROWS,
  HERO_KPIS,
  IMPLEMENTATION_COLUMNS,
  IMPLEMENTATION_ROWS,
  PG18_RANKINGS,
  type Pg18RankRow,
  SCALING_SUMMARY_ROWS,
  STAMPEDE_ROWS,
  WEBHOOK_ROWS,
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
  'PostgreSQL 18, Redis 7, background workers, OpenTelemetry, and Fresh 3 multi-runtime benchmarks comparing NetScript 0.0.12 (Latest Stable) and NetScript Next across 1, 2, and 4 vCPUs.';

function esc(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

function renderRankPanel(
  mode: WorkloadMode,
  heading: string,
  subtitle: string,
  footnote?: string,
  accentSubtitle = false,
): string {
  const budgets: readonly CpuBudget[] = [1, 2, 4];

  const buttons = budgets.map((cpu) =>
    `<button type="button" class="ns-bench-pill-btn" data-layer-target="${mode}-${cpu}v" aria-pressed="${
      cpu === 4 ? 'true' : 'false'
    }">${cpu} vCPU</button>`
  ).join('');

  const layers = budgets.map((cpu) => {
    const rows: readonly Pg18RankRow[] = PG18_RANKINGS[mode][cpu];
    const maxRps = Math.max(...rows.map((r) => r.rps));

    const body = rows.map((r) => {
      const pct = Math.max(2, (r.rps / maxRps) * 100).toFixed(1);
      const label = `${r.label}${r.infraLimited ? '*' : ''}`;
      return `<tr class="ns-bench-rank-row ns-bench-rank-row--${r.kind}">
        <th scope="row">${esc(label)}</th>
        <td class="ns-bench-rank-bar-cell" data-twin-ignore>
          <span class="ns-bench-track"><span class="ns-bench-fill ns-bench-fill--${r.kind}" style="width:${pct}%"></span></span>
        </td>
        <td class="num ns-bench-val--${r.kind}">${fmtInt(r.rps)}</td>
        <td class="num ns-bench-muted">${r.p99Ms.toFixed(1)}</td>
      </tr>`;
    }).join('');

    return `<div class="ns-bench-rank-layer" data-layer="${mode}-${cpu}v"${
      cpu === 4 ? '' : ' hidden'
    }>
      <table class="ns-bench-rank-table">
        <caption class="ns-sr-only">${esc(heading)} · ${cpu} vCPU</caption>
        <thead>
          <tr>
            <th scope="col">Stack</th>
            <th scope="col" class="ns-bench-rank-bar-head" data-twin-ignore><span class="ns-sr-only">Relative throughput</span></th>
            <th scope="col" class="num">req/s</th>
            <th scope="col" class="num">p99 ms</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
  }).join('');

  const foot = footnote ? `<p class="ns-bench-card__foot">${esc(footnote)}</p>` : '';

  return `<section class="ns-bench-card" data-layer-panel>
    <div class="ns-bench-card__head">
      <div>
        <h3 class="ns-bench-card__title">${esc(heading)}</h3>
        <p class="ns-bench-card__sub${accentSubtitle ? ' ns-bench-card__sub--accent' : ''}">${
    esc(subtitle)
  }</p>
      </div>
      <div class="ns-bench-pills" role="group" aria-label="${
    esc(heading)
  } CPU budget" data-twin-ignore>${buttons}</div>
    </div>
    ${layers}
    ${foot}
  </section>`;
}

function renderScalingSvg(): string {
  const width = 680;
  const height = 256;
  const padL = 52;
  const padR = 54;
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
      return `<g class="ns-bench-point" tabindex="0" role="button" aria-label="${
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
  return `<svg class="ns-bench-svg" viewBox="0 0 ${width} ${height}" role="group" aria-label="Full-application scaling across 1, 2, and 4 vCPUs" data-twin-ignore>
    ${grid}
    ${xAxis}
    ${lines}
  </svg>`;
}

function renderGlyph(origin: FeatureOrigin, includeLabel = false): string {
  const sr = (label: string) => includeLabel ? `<span class="ns-sr-only">${label}</span>` : '';
  switch (origin) {
    case 'framework':
      return `<span class="ns-glyph ns-glyph--framework" title="Framework (first-party)" aria-hidden="true"></span>${
        sr('Framework')
      }`;
    case 'package':
      return `<span class="ns-glyph ns-glyph--package" title="Third-party package" aria-hidden="true"></span>${
        sr('Package')
      }`;
    case 'custom':
      return `<span class="ns-glyph ns-glyph--custom" title="Custom benchmark code" aria-hidden="true">×</span>${
        sr('Custom')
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
      `NetScript Next: ${row.nextDisplay} vs NetScript 0.0.12: ${row.stableDisplay} (${row.delta})`;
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

  const stampedeHtml = STAMPEDE_ROWS.map((r) =>
    `<tr class="${r.highlight ? 'ns-bench-row--stable' : ''}">
      <th scope="row">${esc(r.stack)}</th>
      <td class="num">${esc(r.loads)}</td>
      <td class="num">${esc(r.p99Ms)}</td>
      <td class="num">${esc(r.cpuMs)}</td>
    </tr>`
  ).join('');

  const webhookHtml = WEBHOOK_ROWS.map((r) =>
    `<tr class="${r.highlight ? 'ns-bench-row--stable' : ''}">
      <th scope="row">${esc(r.stack)}</th>
      <td class="num">${esc(r.rps)}</td>
      <td class="num">${esc(r.p99Ms)}</td>
      <td class="num">${esc(r.recoveryMs)}</td>
    </tr>`
  ).join('');

  const maxRtRps = 1150;
  const runtimeHtml = FRESH3_RUNTIME_ROWS.map((r) => {
    const pct = ((r.rps / maxRtRps) * 100).toFixed(1);
    return `<tr class="ns-bench-rank-row ns-bench-rank-row--${r.kind}">
      <th scope="row">${esc(r.target)}</th>
      <td class="ns-bench-rank-bar-cell" data-twin-ignore>
        <span class="ns-bench-track"><span class="ns-bench-fill ns-bench-fill--${r.kind}" style="width:${pct}%"></span></span>
      </td>
      <td class="num ns-bench-val--${r.kind}">${fmtInt(r.rps)}</td>
      <td class="num ns-bench-muted">${esc(r.ramMiB)}</td>
      <td class="num ns-bench-muted">${esc(r.imageMB)}</td>
    </tr>`;
  }).join('');

  const cwvHtml = CHROMIUM_CWV_ROWS.map((r) =>
    `<tr>
      <th scope="row">${esc(r.metric)}</th>
      <td class="num${r.accent ? ' ns-bench-val--next' : ''}">${esc(r.value)}</td>
    </tr>`
  ).join('');

  const implHeaders = IMPLEMENTATION_COLUMNS.map((c) =>
    `<th scope="col" class="center">${esc(c)}</th>`
  ).join('');
  const implRows = IMPLEMENTATION_ROWS.map((r) =>
    `<tr class="${r.highlight ? 'ns-bench-row--next' : ''}">
      <th scope="row">${esc(r.name)}</th>
      ${r.features.map((f) => `<td class="center">${renderGlyph(f, true)}</td>`).join('')}
    </tr>`
  ).join('');

  return `<div class="ns-bench-page">
    <p class="ns-bench-eyebrow">NETSCRIPT / PERFORMANCE</p>
    <h1>NetScript benchmarks</h1>
    <p class="ns-lede">PostgreSQL 18, Redis 7, background workers, and OpenTelemetry on pinned 1, 2, and 4 vCPU containers. Two NetScript series: <strong>0.0.12</strong> (Latest Stable) and <strong>Next</strong> (Drizzle 1.0, Hono 5, oRPC v2, Fresh 3, Bun 1.5 AOT).</p>

    <div class="ns-bench-legend ns-bench-legend--hero">
      <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--next"></span><strong>NetScript Next</strong> (upcoming 0.1.0 · Drizzle 1.0 + Hono 5 + oRPC v2 + Bun 1.5 AOT)</span>
      <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--stable"></span><strong>NetScript 0.0.12</strong> (Latest Stable · Deno 2.9.8 + Prisma 7)</span>
    </div>

    <div class="ns-bench-kpis" aria-label="Headline benchmark metrics">${kpisHtml}</div>

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">01 / POSTGRESQL 18 MATRIX</p>
    <h2 id="postgresql-18">Full application and database routes across 1, 2, and 4 vCPUs</h2>
    <p>Every stack runs the same 5-operation PostgreSQL 18 workload at 64 connections (two randomized blocks per cell, higher passing run selected). Full application adds Redis 7 caching with write invalidation, background audit workers, and OpenTelemetry trace export.</p>

    <div class="ns-bench-grid-2">
      ${
    renderRankPanel(
      'batteries',
      'Full application',
      'PG18 + Redis 7 + workers + OTel traces · 64 conn',
    )
  }
      ${
    renderRankPanel(
      'raw',
      'Database routes',
      'Full ORM + validation + PG18 · 64 conn',
      '*NetScript Next 4 vCPU raw (15,218 req/s) hit the harness infra-limited flag (>85% PostgreSQL, Redis, and OTel collector CPU); the shared infrastructure, not the app binary, capped throughput.',
      true,
    )
  }
    </div>

    <section class="ns-bench-card ns-bench-scaling">
      <div class="ns-bench-scaling__summary">
        <span class="ns-bench-card__title">Full-application scaling</span>
        <div class="ns-bench-scaling__hero"><span class="ns-bench-val--next">5,934</span> <small>req/s</small></div>
        <div class="ns-bench-stat-list">${scalingStatsHtml}</div>
      </div>
      <div class="ns-bench-scaling__plot">
        <div class="ns-bench-legend" data-twin-ignore>
          <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--next"></span>NetScript Next</span>
          <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--spring"></span>Spring Boot 4.2</span>
          <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--peer"></span>NestJS 12</span>
          <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--stable"></span>NetScript 0.0.12</span>
          <span class="ns-bench-legend__item"><span class="ns-bench-dot-swatch ns-bench-swatch--subtle"></span>Next.js 16</span>
        </div>
        ${renderScalingSvg()}
      </div>
    </section>

    <div class="ns-bench-mix" aria-label="PostgreSQL 18 operation mix" data-twin-ignore>${mixBarsHtml}</div>
    <div class="ns-bench-legend ns-bench-legend--mix">${mixLegendHtml}</div>
    <p class="ns-bench-meta">${
    esc(BENCHMARK_PROVENANCE.matrixRun)
  } / PostgreSQL 18 / Redis 7 / OTel Collector / ${
    esc(BENCHMARK_PROVENANCE.environment)
  } / 2 blocks × 64 conn / 0 failed trials</p>

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">02 / PRODUCTION SCENARIOS</p>
    <h2 id="production-scenarios">Built-in reliability under failure</h2>
    <p>Two real-world stress tests from the <code>pg18-features</code> suite (1 vCPU PostgreSQL 18 + Redis 7, measured on NetScript 0.0.11 baseline): 200 concurrent clients per tenant (400 total) across 20 cold report keys, and HMAC-signed webhooks surviving two worker <code>SIGKILL</code> crashes.</p>

    <div class="ns-bench-grid-2">
      <section class="ns-bench-card">
        <div class="ns-bench-card__head">
          <div>
            <h3 class="ns-bench-card__title">Cache stampede coalescing (default vs default)</h3>
            <p class="ns-bench-card__sub">200 clients/tenant (400 total) × 20 cold keys · 1 vCPU</p>
          </div>
        </div>
        <table class="ns-bench-data-table">
          <caption class="ns-sr-only">Cache stampede coalescing, default implementations, 1 vCPU</caption>
          <thead>
            <tr>
              <th scope="col">Implementation</th>
              <th scope="col" class="num">Loads</th>
              <th scope="col" class="num">p99 ms</th>
              <th scope="col" class="num">CPU ms</th>
            </tr>
          </thead>
          <tbody>${stampedeHtml}</tbody>
        </table>
        <p class="ns-bench-card__foot">2.3× lower p99 and 6.5× less CPU than Next.js; 100% single origin load.</p>
      </section>

      <section class="ns-bench-card">
        <div class="ns-bench-card__head">
          <div>
            <h3 class="ns-bench-card__title">Signed HMAC webhooks + 2× worker SIGKILL (tuned)</h3>
            <p class="ns-bench-card__sub">Reconciled delivery ledger &amp; balances after two worker kills · 1 vCPU</p>
          </div>
        </div>
        <table class="ns-bench-data-table">
          <caption class="ns-sr-only">Signed HMAC webhooks with two worker kills, tuned variants, 1 vCPU</caption>
          <thead>
            <tr>
              <th scope="col">Implementation</th>
              <th scope="col" class="num">req/s</th>
              <th scope="col" class="num">p99 ms</th>
              <th scope="col" class="num">Recover</th>
            </tr>
          </thead>
          <tbody>${webhookHtml}</tbody>
        </table>
        <p class="ns-bench-card__foot">2.9× faster than Next.js (custom worker) and 15.4× faster than Laravel Octane (tuned). Note: NetScript 0.0.11's default outbox-relay webhook variant failed conformance in that run (0 of 1,101 deliveries stored); the tuned inbox-as-queue variant passed all correctness gates (0 problems).</p>
      </section>
    </div>

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">03 / FRESH 3 WEB &amp; MULTI-RUNTIME</p>
    <h2 id="fresh-3-multi-runtime">One Fresh 3 app. Every JavaScript runtime.</h2>
    <p>The upcoming <code>origin/next</code> Fresh 3 app (Vite 8, Nitro v3, Preact 11) built once and measured across five passing 6/6 targets on Deno, Node, and Bun in pinned 1-vCPU containers (<code>bun compile --no-aot</code> failed 2/6 static-asset checks and is excluded) — alongside five cold and five warm Chromium 156 Lighthouse runs.</p>

    <div class="ns-bench-grid-asymmetric">
      <section class="ns-bench-card">
        <div class="ns-bench-card__head">
          <div>
            <h3 class="ns-bench-card__title">Multi-runtime 1-vCPU SSR matrix (5 passing targets)</h3>
            <p class="ns-bench-card__sub">16 concurrent connections · streaming SSR + islands + SSE · 0 errors</p>
          </div>
        </div>
        <table class="ns-bench-rank-table">
          <caption class="ns-sr-only">Fresh 3 multi-runtime 1-vCPU SSR matrix</caption>
          <thead>
            <tr>
              <th scope="col">Target runtime</th>
              <th scope="col" class="ns-bench-rank-bar-head" data-twin-ignore><span class="ns-sr-only">Relative RPS</span></th>
              <th scope="col" class="num">SSR RPS</th>
              <th scope="col" class="num">RAM (MiB)</th>
              <th scope="col" class="num">Image</th>
            </tr>
          </thead>
          <tbody>${runtimeHtml}</tbody>
        </table>
        <p class="ns-bench-card__foot">With <code>serverCache: false</code>, a separate pruned Bun 1.5 AOT PGO build ships a 67.1 MB single binary in a 142.0 MB image at 1,030 req/s and 4.0 / 32.0 MiB RAM (8.6× lower peak RAM than Node 24).</p>
      </section>

      <section class="ns-bench-card">
        <div class="ns-bench-card__head">
          <div>
            <h3 class="ns-bench-card__title">Chromium 156 real-browser proof</h3>
            <p class="ns-bench-card__sub">5 cold + 5 warm Lighthouse runs · Playwright SSE (Deno 2.9.8)</p>
          </div>
        </div>
        <table class="ns-bench-data-table">
          <caption class="ns-sr-only">Chromium 156 real-browser Lighthouse and SSE measurements</caption>
          <thead>
            <tr>
              <th scope="col">Metric</th>
              <th scope="col" class="num">Measured</th>
            </tr>
          </thead>
          <tbody>${cwvHtml}</tbody>
        </table>
      </section>
    </div>

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">04 / IMPLEMENTATIONS</p>
    <h2 id="implementations">Where each feature comes from</h2>
    <p>Each column reflects the actual <code>pg18-matrix</code> full-application manifest for the 11 framework rows below (collapsing NetScript 0.0.12 &amp; Next and Laravel Octane &amp; PHP-FPM, whose manifests match). Framework means first-party; Package means a third-party library; Custom means the benchmark authors wrote that part by hand.</p>

    <section class="ns-bench-card">
      <div class="ns-bench-legend ns-bench-legend--panel">
        <span class="ns-bench-legend__item">${
    renderGlyph('framework')
  } Framework (first-party)</span>
        <span class="ns-bench-legend__item">${renderGlyph('package')} Package</span>
        <span class="ns-bench-legend__item">${renderGlyph('custom')} Custom</span>
      </div>
      <div class="ns-bench-table-scroll">
        <table class="ns-bench-data-table ns-bench-impl-table">
          <caption class="ns-sr-only">Feature provenance across benchmarked PostgreSQL 18 full-application stacks</caption>
          <thead>
            <tr>
              <th scope="col">Implementation</th>
              ${implHeaders}
            </tr>
          </thead>
          <tbody>${implRows}</tbody>
        </table>
      </div>
    </section>

    <hr class="ns-bench-rule" />
    <p class="ns-bench-eyebrow">05 / GENERATIONAL LEAP</p>
    <h2 id="generational-leap">What changes from 0.0.12 to Next?</h2>
    <p>NetScript Next combines Drizzle 1.0, Hono 5, oRPC v2, and Bun 1.5 AOT (<code>--trim</code>) on the identical PostgreSQL 18 + Redis 7 + OpenTelemetry application. Each row uses its own scale — lower is better across every footprint metric.</p>

    <div class="ns-bench-legend ns-bench-legend--hero">
      <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--next"></span>NetScript Next</span>
      <span class="ns-bench-legend__item"><span class="ns-bench-ring-swatch"></span>NetScript 0.0.12 (Latest Stable)</span>
    </div>

    <section class="ns-bench-card">
      <div class="ns-bench-table-scroll">
        <table class="ns-bench-db-table">
          <caption class="ns-sr-only">Footprint and startup comparison from NetScript 0.0.12 to NetScript Next</caption>
          <thead>
            <tr>
              <th scope="col">Metric</th>
              <th scope="col" class="ns-bench-db-track-head" data-twin-ignore><span class="ns-sr-only">Comparison</span></th>
              <th scope="col" class="num">Next</th>
              <th scope="col" class="num">0.0.12</th>
              <th scope="col" class="num">Delta</th>
            </tr>
          </thead>
          <tbody>${renderDumbbellRows()}</tbody>
        </table>
      </div>
    </section>

    <div class="ns-bench-receipts">
      <span class="ns-bench-receipts__tag">RECEIPTS</span>
      <p>PG18 matrix: <code>${
    esc(BENCHMARK_PROVENANCE.matrixRun)
  }</code> (24/24 trials, 0 failed) · Cold start: <code>${
    esc(BENCHMARK_PROVENANCE.coldRun)
  }</code> (n=15) · Feature scenarios: <code>pg18-features</code> (0.0.11 baseline) · Fresh 3: 5 passing DinD targets + Chromium 156 Lighthouse · Full JSON receipts and conformance harnesses live in <a href="${
    esc(BENCHMARK_PROVENANCE.repoUrl)
  }"><code>rickylabs/laravel-framework-benchmarking-2026</code></a>. See also the <a href="/comparisons/enterprise-recovery/">worker failure &amp; recovery case study</a>.</p>
    </div>
  </div>
  <script type="module" src="/assets/docs/benchmarks.js"></script>`;
}
