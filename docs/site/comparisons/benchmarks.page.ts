import snapshot from './_pg18.json' with { type: 'json' };
import {
  BENCHMARK_METHODOLOGY,
  CORE_MYSQL_AND_PG_FRAMEWORKS,
  type CoreFrameworkRow,
  ENTERPRISE_SLO_SERIES,
  H1_ENTERPRISE_FOOTPRINT,
  PAIRED_AI_BENCH_ROWS,
  PARITY_MATRIX_ROWS,
  RADAR_AXES,
  RADAR_PROFILES,
  RELEASE_LEAP_DELTAS,
  S11_OTEL_TAX_ROWS,
  SUBSYSTEM_PANELS,
} from './_benchmarks-data.ts';

export const layout = 'layouts/base.vto';
export const title = 'NetScript benchmarks';
export const nav_title = 'Benchmarks';
export const url = '/comparisons/benchmarks/';
export const order = 4;
export const edit_source = '/comparisons/benchmarks.page.ts';
export const description =
  'Explore NetScript and other PostgreSQL applications at 1, 2 and 4 vCPUs. Inspect throughput, p99 latency, fixed-rate checks, CPU time, startup and image size.';

function esc(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtNum(n: number, decimals = 1): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

// The interactive view replaces these tables. The Markdown export also reads them.
function screeningTables(): string {
  const rows = [...snapshot.cells, ...(snapshot.preview ?? [])].filter((c) => !c.driverOnly)
    .sort((a, b) => a.label.localeCompare(b.label, 'en'));
  const tables = ['batteries', 'raw'].flatMap((mode) =>
    ['1', '2', '4'].map((cpu) => {
      const title = mode === 'batteries' ? 'Full application' : 'Database routes';
      const body = rows.filter((c) => c.mode === mode && c.cpu === cpu).map((c) => {
        const run = c.runs.find((r) => r.selected);
        if (!run) throw Error('Missing selected PG18 trial for ' + c.id);
        const flags: string[] = run.flags;
        const notes = [
          'runtime' in c && c.runtime,
          c.dataLayer,
          flags.includes('infra-limited') && 'Infrastructure limit',
          flags.includes('load-cores-busy') && 'Busy load generator',
          'warmupGainPct' in c && c.warmupGainPct &&
          'Throughput rose ' + c.warmupGainPct.join('% and ') + '% in minute five of warm-up.',
        ].filter(Boolean).join(' · ');
        // Match the published index precision used in both interactive views.
        const { throughput64Rps, p99MsAt64Connections } = c.selected;
        return '<tr><th scope="row">' + esc(c.label) + ' <small>· ' + esc(notes) +
          '</small></th><td>' + fmtNum(throughput64Rps) + '</td><td>' +
          fmtNum(p99MsAt64Connections) + '</td></tr>';
      }).join('');
      return '<section class="pg-screening"><h3>' + title + ' · ' + cpu + ' vCPU</h3>' +
        '<table><thead><tr><th scope="col">Application</th><th scope="col">req/s</th>' +
        '<th scope="col">p99 (ms)</th></tr></thead><tbody>' + body + '</tbody></table></section>';
    })
  );
  return '<h2>PostgreSQL 18 screening</h2><p>' +
    esc(snapshot.generatedAt.slice(0, 16).replace('T', ' ')) + ' UTC · ' +
    esc(rows[0].cohort) + '</p>' +
    '<p>The NetScript project ran this exploratory screening on one shared AMD Ryzen 7 255. ' +
    'Four vCPUs share two physical cores. Spring Boot warmed up for five minutes.</p>' +
    '<p>Each row shows the higher throughput of two runs at 64 connections and the p99 from ' +
    'that same run. This test has no latency cutoff. Compare rows within one workload and CPU budget.</p>' +
    '<p>NetScript Next · Upcoming in 0.1.0 (RFC 0019 + oRPC v2 + Hono spike — preview, not shipped yet)</p>' +
    tables.join('');
}

function fmtCompact(n: number): string {
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(2)}k`;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function seriesColorCss(id: string): string {
  switch (id) {
    case 'netscript-default':
    case 'ns-default':
    case 'netscript-pg':
    case 'netscript-mysql':
      return 'var(--bench-ns-default)';
    case 'netscript-optin':
    case 'ns-optin':
    case 'netscript-compiled-pg':
    case 'netscript-compiled':
      return 'var(--bench-ns-optin)';
    case 'encore':
    case 'encore-ts':
    case 'encore-ts-pg':
      return 'var(--bench-encore)';
    case 'laravel-rust':
    case 'rocket':
    case 'beego-go':
      return 'var(--bench-rust)';
    case 'netscript-v010':
      return 'var(--bench-baseline)';
    default:
      return 'var(--bench-peer)';
  }
}

function leaderboardSeriesKey(row: CoreFrameworkRow): string {
  if (row.id === 'netscript-compiled' || row.id === 'netscript-compiled-pg') return 'ns-optin';
  if (row.isNetScript) return 'ns-default';
  if (row.cohort === 'compiled') return 'compiled';
  if (row.id.startsWith('encore-ts')) return 'encore';
  return 'peer';
}

function renderEnterpriseSvg(mode: 'ts-zoom' | 'all-scale'): string {
  const width = 760;
  const height = 310;
  const padL = 62;
  const padR = 46;
  const padT = 24;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const yMax = mode === 'ts-zoom' ? 800 : 2200;
  const yTicks = mode === 'ts-zoom' ? [0, 200, 400, 600, 800] : [0, 500, 1000, 1500, 2000];
  const xFor = (vcpu: 1 | 2 | 4): number => {
    const t = vcpu === 1 ? 0.14 : vcpu === 2 ? 0.5 : 0.86;
    return padL + t * plotW;
  };
  const yFor = (val: number): number => padT + plotH - (val / yMax) * plotH;

  const seriesList = mode === 'ts-zoom'
    ? ENTERPRISE_SLO_SERIES.filter((s) => s.variant !== 'rust')
    : ENTERPRISE_SLO_SERIES;

  const gridLines = yTicks.map((tick) => {
    const y = yFor(tick).toFixed(1);
    return `<line class="ns-bench-grid-line" x1="${padL}" y1="${y}" x2="${
      width - padR
    }" y2="${y}" />
      <text class="ns-bench-tick" x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end">${
      fmtInt(tick)
    }</text>`;
  }).join('');

  const xTicks = ([1, 2, 4] as const).map((v) => {
    const x = xFor(v).toFixed(1);
    return `<line class="ns-bench-grid-line" x1="${x}" y1="${padT}" x2="${x}" y2="${
      padT + plotH
    }" />
      <text class="ns-bench-tick" x="${x}" y="${
      padT + plotH + 20
    }" text-anchor="middle">${v} vCPU</text>`;
  }).join('');

  const paths = seriesList.map((s) => {
    const pts = s.coreSlos.map((c) => `${xFor(c.vcpu).toFixed(1)},${yFor(c.sloRps).toFixed(1)}`)
      .join(' ');
    const stroke = seriesColorCss(s.id);
    const dashed = s.variant === 'baseline' ? ' ns-bench-line--dashed' : '';
    const dots = s.coreSlos.map((c) => {
      const cx = xFor(c.vcpu);
      const cy = yFor(c.sloRps);
      const fill = s.variant === 'baseline' ? 'var(--ns-bg)' : stroke;
      const tipTitle = `${s.name} · ${c.vcpu} vCPU PG 18`;
      const tipBody = `SLO: ${c.sloRps} RPS (Win p50 ${c.winP50Ms.toFixed(2)} ms · p99 ${
        c.winP99Ms.toFixed(2)
      } ms · Peak whole-stack ${
        fmtNum(c.peakWholeRamMiB, 0)
      } MiB · Next fail @ ${c.nextFailRps} RPS: ${c.nextFailP99Ms.toFixed(1)} ms)`;

      // Stagger static text offsets deterministically to prevent collision
      let dy = -10;
      let dx = 0;
      let anchor = 'middle';
      let skipLabel = false;

      if (mode === 'ts-zoom') {
        if (s.id === 'netscript-default' && c.vcpu === 1) {
          dy = -11;
          dx = -6;
          anchor = 'end';
        } else if (s.id === 'netscript-optin' && c.vcpu === 1) {
          dy = -9;
          dx = 8;
          anchor = 'start';
        } else if (s.id === 'encore' && c.vcpu === 1) {
          dy = 15;
          dx = 8;
          anchor = 'start';
        } else if (s.id === 'netscript-v010' && c.vcpu === 1) {
          dy = 16;
          dx = -6;
          anchor = 'end';
        } else if (s.id === 'encore' && c.vcpu === 2) {
          dy = 16;
          skipLabel = false;
        } else if (s.id === 'netscript-v010' && c.vcpu === 2) {
          skipLabel = true; // identical 275 RPS at 2v; shared below
        } else if (s.id === 'netscript-default' && c.vcpu === 2) {
          dy = 16;
        } else if (s.id === 'encore' && c.vcpu === 4) {
          dy = -10;
        } else if (s.id === 'netscript-v010' && c.vcpu === 4) {
          dy = 15;
        }
      } else {
        if (s.id !== 'laravel-rust' && c.vcpu === 1) skipLabel = true;
        if (s.id === 'netscript-default' && c.vcpu === 2) skipLabel = true;
        if ((s.id === 'encore' || s.id === 'netscript-v010') && c.vcpu === 2) skipLabel = true;
        if (s.id === 'encore' && c.vcpu === 4) dy = -8;
        if (s.id === 'netscript-v010' && c.vcpu === 4) dy = 15;
      }

      const labelText = mode === 'ts-zoom' && s.id === 'encore' && c.vcpu === 2
        ? '275 (shared)'
        : fmtInt(c.sloRps);

      const labelSvg = skipLabel
        ? ''
        : `<text class="ns-bench-data-label${
          s.variant === 'baseline' ? ' ns-bench-data-label--subtle' : ''
        }" x="${(cx + dx).toFixed(1)}" y="${(cy + dy).toFixed(1)}" text-anchor="${anchor}">${
          esc(labelText)
        }</text>`;

      return `<g class="ns-bench-point" tabindex="0" data-tip-title="${
        esc(tipTitle)
      }" data-tip-body="${esc(tipBody)}">
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="10" fill="transparent" />
        <circle cx="${cx.toFixed(1)}" cy="${
        cy.toFixed(1)
      }" r="4.5" fill="${fill}" stroke="${stroke}" stroke-width="2" />
        ${labelSvg}
      </g>`;
    }).join('');

    return `<g>
      <polyline class="ns-bench-line${dashed}" points="${pts}" stroke="${stroke}" />
      ${dots}
    </g>`;
  }).join('');

  return `<svg class="ns-bench-svg" viewBox="0 0 ${width} ${height}" aria-hidden="true">
    ${gridLines}
    ${xTicks}
    <line class="ns-bench-axis-line" x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" />
    <line class="ns-bench-axis-line" x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${
    padT + plotH
  }" />
    <text class="ns-bench-axis-title" x="${padL}" y="12">60s Mixed-HTTP SLO (RPS, p99 &lt; 100 ms, &lt;0.1% errors)</text>
    ${paths}
  </svg>`;
}

interface PlacedLabel {
  x: number;
  y: number;
  w: number;
  h: number;
}

function renderScatterSvg(axis: 'ram' | 'cold' | 'image'): string {
  const width = 760;
  const height = 340;
  const padL = 62;
  const padR = 32;
  const padT = 26;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const yMax = 2200;
  const yTicks = [0, 500, 1000, 1500, 2000];
  const yFor = (rps: number): number => padT + plotH - (rps / yMax) * plotH;

  const xValOf = (row: CoreFrameworkRow): number =>
    axis === 'ram' ? row.steadyRamMiB : axis === 'cold' ? row.coldStartP50Ms : row.imageMB;

  let xTicks: { value: number; label: string }[];
  let xFor: (v: number) => number;
  let xTitle: string;

  if (axis === 'ram') {
    xTicks = [
      { value: 0, label: '0' },
      { value: 100, label: '100' },
      { value: 200, label: '200' },
      { value: 300, label: '300' },
      { value: 400, label: '400' },
    ];
    xFor = (v) => padL + (Math.min(Math.max(v, 0), 400) / 400) * plotW;
    xTitle = 'Steady 50 RPS Peak RAM (MiB, upper left = leaner & faster)';
  } else if (axis === 'cold') {
    const minL = Math.log10(100);
    const maxL = Math.log10(16000);
    xTicks = [
      { value: 125, label: '125 ms' },
      { value: 250, label: '250 ms' },
      { value: 500, label: '500 ms' },
      { value: 1000, label: '1s' },
      { value: 2500, label: '2.5s' },
      { value: 10000, label: '10s' },
    ];
    xFor = (v) => padL + ((Math.log10(Math.max(v, 100)) - minL) / (maxL - minL)) * plotW;
    xTitle = 'Container Cold-Start p50 ms (log scale, left = faster boot)';
  } else {
    const minL = Math.log10(80);
    const maxL = Math.log10(1800);
    xTicks = [
      { value: 100, label: '100' },
      { value: 200, label: '200' },
      { value: 300, label: '300' },
      { value: 500, label: '500' },
      { value: 800, label: '800' },
      { value: 1500, label: '1,500 MB' },
    ];
    xFor = (v) => padL + ((Math.log10(Math.max(v, 80)) - minL) / (maxL - minL)) * plotW;
    xTitle = 'Container Image Size MB (log scale, left = smaller image)';
  }

  // Compute Pareto frontier: minimize X while maximizing rampRps
  const sortedByX = [...CORE_MYSQL_AND_PG_FRAMEWORKS].sort((a, b) => xValOf(a) - xValOf(b));
  const pareto: CoreFrameworkRow[] = [];
  let bestY = -1;
  // Walk right-to-left or filter non-dominated points: a point is non-dominated if no other point has smaller-or-equal X and strictly larger Y (or smaller X and >= Y)
  for (const cand of sortedByX) {
    const x = xValOf(cand);
    const y = cand.rampRps;
    const dominated = CORE_MYSQL_AND_PG_FRAMEWORKS.some((other) =>
      other !== cand && xValOf(other) <= x && other.rampRps >= y &&
      (xValOf(other) < x || other.rampRps > y)
    );
    if (!dominated && y >= bestY * 0.999) {
      pareto.push(cand);
      bestY = Math.max(bestY, y);
    }
  }
  const paretoSorted = [...pareto].sort((a, b) => xValOf(a) - xValOf(b));
  const paretoPts = paretoSorted.map((r) =>
    `${xFor(xValOf(r)).toFixed(1)},${yFor(r.rampRps).toFixed(1)}`
  ).join(' ');

  const gridLinesY = yTicks.map((tick) => {
    const y = yFor(tick).toFixed(1);
    return `<line class="ns-bench-grid-line" x1="${padL}" y1="${y}" x2="${
      width - padR
    }" y2="${y}" />
      <text class="ns-bench-tick" x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end">${
      fmtInt(tick)
    }</text>`;
  }).join('');

  const gridLinesX = xTicks.map((t) => {
    const x = xFor(t.value).toFixed(1);
    return `<line class="ns-bench-grid-line" x1="${x}" y1="${padT}" x2="${x}" y2="${
      padT + plotH
    }" />
      <text class="ns-bench-tick" x="${x}" y="${padT + plotH + 18}" text-anchor="middle">${
      esc(t.label)
    }</text>`;
  }).join('');

  const priorityOrder = [
    'rocket',
    'beego-go',
    'laravel-rust',
    'encore-ts',
    'nestjs',
    'netscript-pg',
    'netscript-compiled-pg',
    'dotnet-aspnet',
    'java-spring',
    'nextjs',
    'rails',
    'django-drf',
    'laravel-php',
    'encore-ts-pg',
    'netscript-mysql',
    'netscript-compiled',
  ];
  const orderedRows = [...CORE_MYSQL_AND_PG_FRAMEWORKS].sort(
    (a, b) => priorityOrder.indexOf(a.id) - priorityOrder.indexOf(b.id),
  );

  const shortNames: Record<string, string> = {
    rocket: 'Rocket 0.5',
    'beego-go': 'Beego 2',
    'laravel-rust': 'Laravel Rust',
    'encore-ts': 'Encore (MySQL)',
    'encore-ts-pg': 'Encore (PG)',
    nestjs: 'NestJS 11',
    'netscript-pg': 'NetScript PG',
    'netscript-mysql': 'NetScript MySQL',
    'netscript-compiled-pg': 'NS Compiled PG',
    'netscript-compiled': 'NS Compiled',
    'java-spring': 'Java Spring',
    'dotnet-aspnet': '.NET 9',
    nextjs: 'Next.js 16',
    rails: 'Rails 8.1',
    'django-drf': 'Django DRF',
    'laravel-php': 'Laravel PHP',
  };

  const placed: PlacedLabel[] = [];
  const collides = (cand: PlacedLabel): boolean =>
    placed.some((p) =>
      cand.x < p.x + p.w && cand.x + cand.w > p.x && cand.y < p.y + p.h && cand.y + cand.h > p.y
    );

  const dotsSvg = orderedRows.map((row) => {
    const cx = xFor(xValOf(row));
    const cy = yFor(row.rampRps);
    const color = row.isNetScript
      ? (row.id.includes('compiled') ? 'var(--bench-ns-optin)' : 'var(--bench-ns-default)')
      : row.cohort === 'compiled'
      ? 'var(--bench-rust)'
      : row.id.startsWith('encore-ts')
      ? 'var(--bench-encore)'
      : 'var(--bench-peer)';
    const fill = row.db === 'postgres' ? color : 'var(--ns-bg)';

    const tipTitle = `${row.name} (${row.db === 'postgres' ? 'PG 18' : 'MySQL 8.4'})`;
    const tipBody = `Ramp: ${fmtNum(row.rampRps)} RPS · Steady p99: ${
      row.steadyP99Ms.toFixed(2)
    } ms · Steady RAM: ${
      row.steadyRamMiB.toFixed(1)
    } MiB · Cold p50: ${row.coldStartP50Ms} ms · Image: ${row.imageMB.toFixed(1)} MB`;

    const nameText = shortNames[row.id] ?? row.name;
    const labelW = nameText.length * 6.4 + 6;
    const labelH = 14;

    const offsets: [number, number, 'start' | 'end'][] = [
      [8, -7, 'start'],
      [8, 12, 'start'],
      [-8, -7, 'end'],
      [-8, 12, 'end'],
      [8, -19, 'start'],
      [-8, -19, 'end'],
    ];

    let chosenLabel = '';
    for (const [dx, dy, anchor] of offsets) {
      const boxX = anchor === 'start' ? cx + dx : cx + dx - labelW;
      const boxY = cy + dy - 10;
      if (
        boxX < padL || boxX + labelW > width - 4 || boxY < padT - 6 || boxY + labelH > padT + plotH
      ) {
        continue;
      }
      const box = { x: boxX, y: boxY, w: labelW, h: labelH };
      if (!collides(box)) {
        placed.push(box);
        chosenLabel = `<text class="ns-bench-data-label${
          row.isNetScript ? '' : ' ns-bench-data-label--subtle'
        }" x="${(cx + dx).toFixed(1)}" y="${(cy + dy).toFixed(1)}" text-anchor="${anchor}">${
          esc(nameText)
        }</text>`;
        break;
      }
    }

    const r = row.isNetScript ? 5.5 : 4.5;
    return `<g class="ns-bench-point" tabindex="0" data-tip-title="${
      esc(tipTitle)
    }" data-tip-body="${esc(tipBody)}">
      <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="10" fill="transparent" />
      <circle cx="${cx.toFixed(1)}" cy="${
      cy.toFixed(1)
    }" r="${r}" fill="${fill}" stroke="${color}" stroke-width="2" />
      ${chosenLabel}
    </g>`;
  }).join('');

  return `<svg class="ns-bench-svg" viewBox="0 0 ${width} ${height}" aria-hidden="true">
    ${gridLinesY}
    ${gridLinesX}
    <line class="ns-bench-axis-line" x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" />
    <line class="ns-bench-axis-line" x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${
    padT + plotH
  }" />
    <text class="ns-bench-axis-title" x="${padL}" y="14">1-vCPU Ramp Throughput (RPS, higher = faster)</text>
    <text class="ns-bench-axis-title" x="${width / 2}" y="${height - 6}" text-anchor="middle">${
    esc(xTitle)
  }</text>
    <polyline fill="none" stroke="var(--ns-border-strong)" stroke-width="1.5" stroke-dasharray="4 4" points="${paretoPts}" />
    ${dotsSvg}
  </svg>`;
}

function renderDumbbellSvg(): string {
  const width = 760;
  const rowH = 33;
  const padL = 228;
  const padR = 128;
  const padT = 30;
  const padB = 34;
  const height = padT + RELEASE_LEAP_DELTAS.length * rowH + padB;
  const plotW = width - padL - padR;

  const minM = 0.8;
  const maxM = 6.2;
  const minLog = Math.log10(minM);
  const maxLog = Math.log10(maxM);
  const xForRatio = (ratio: number): number =>
    padL +
    ((Math.log10(Math.min(Math.max(ratio, minM), maxM)) - minLog) / (maxLog - minLog)) * plotW;

  const ticks = [1.0, 1.5, 2.0, 3.0, 4.5, 5.8];
  const grid = ticks.map((t) => {
    const x = xForRatio(t).toFixed(1);
    const isOne = t === 1.0;
    return `<line x1="${x}" y1="${padT - 8}" x2="${x}" y2="${height - padB}" stroke="${
      isOne ? 'var(--ns-border-strong)' : 'var(--bench-grid)'
    }" stroke-width="${isOne ? '1.5' : '1'}" ${isOne ? 'stroke-dasharray="4 3"' : ''} />
      <text class="ns-bench-tick" x="${x}" y="${height - 12}" text-anchor="middle">${
      t === 1 ? '1.0x (v0.0.10)' : `${t}x`
    }</text>`;
  }).join('');

  const rows = RELEASE_LEAP_DELTAS.map((d, idx) => {
    const y = padT + idx * rowH + rowH / 2;
    const defRatio = d.v011Default / d.v010;
    const optRatio = d.v011OptIn ? d.v011OptIn / d.v010 : null;
    const minR = Math.min(1.0, defRatio, optRatio ?? 1.0);
    const maxR = Math.max(1.0, defRatio, optRatio ?? 1.0);
    const x1 = xForRatio(minR).toFixed(1);
    const x2 = xForRatio(maxR).toFixed(1);
    const xBase = xForRatio(1.0).toFixed(1);
    const xDef = xForRatio(defRatio).toFixed(1);
    const summaryDelta = d.optInDeltaPct ? `${d.deltaPct} · ${d.optInDeltaPct}` : d.deltaPct;
    const optPoint = optRatio
      ? `<polygon points="${Number(xForRatio(optRatio)).toFixed(1)},${(y - 6).toFixed(1)} ${
        (xForRatio(optRatio) + 6).toFixed(1)
      },${y.toFixed(1)} ${Number(xForRatio(optRatio)).toFixed(1)},${(y + 6).toFixed(1)} ${
        (xForRatio(optRatio) - 6).toFixed(1)
      },${y.toFixed(1)}" fill="var(--bench-ns-optin)" stroke="var(--ns-bg)" stroke-width="1.5" />`
      : '';

    const tipBody = d.v011OptIn
      ? `v0.0.10: ${fmtCompact(d.v010)} ${d.unit} -> Default: ${
        fmtCompact(d.v011Default)
      } ${d.unit} (${d.deltaPct}) -> ${d.optInLabel}: ${
        fmtCompact(d.v011OptIn)
      } ${d.unit} (${d.optInDeltaPct})`
      : `v0.0.10: ${fmtCompact(d.v010)} ${d.unit} -> v0.0.11 Default: ${
        fmtCompact(d.v011Default)
      } ${d.unit} (${d.deltaPct})`;

    return `<g class="ns-bench-point" tabindex="0" data-tip-title="${
      esc(d.label)
    }" data-tip-body="${esc(tipBody)}">
      <line x1="${padL}" y1="${y}" x2="${
      width - padR
    }" y2="${y}" stroke="var(--ns-border-subtle)" stroke-width="1" opacity="0.45" />
      <text class="ns-bench-tick" x="${padL - 10}" y="${
      y + 4
    }" text-anchor="end" style="fill: var(--ns-fg);">${esc(d.label)}</text>
      <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${
      defRatio < 1 ? 'var(--bench-warn)' : 'var(--bench-ns-default)'
    }" stroke-width="3" stroke-linecap="round" />
      <circle cx="${xBase}" cy="${y}" r="4" fill="var(--ns-bg)" stroke="var(--bench-baseline)" stroke-width="2" />
      <circle cx="${xDef}" cy="${y}" r="5" fill="${
      defRatio < 1 ? 'var(--bench-warn)' : 'var(--bench-ns-default)'
    }" stroke="var(--ns-bg)" stroke-width="1.5" />
      ${optPoint}
      <text class="ns-bench-data-label" x="${width - padR + 10}" y="${y + 4}" text-anchor="start">${
      esc(summaryDelta)
    }</text>
    </g>`;
  }).join('');

  return `<svg class="ns-bench-svg" viewBox="0 0 ${width} ${height}" aria-hidden="true">
    <text class="ns-bench-axis-title" x="${padL}" y="14">Relative Throughput Multiplier vs v0.0.10 Baseline (Log Scale)</text>
    ${grid}
    ${rows}
  </svg>`;
}

function renderRadarSvg(): string {
  const size = 340;
  const cx = size / 2;
  const cy = 156;
  const radius = 104;
  const count = RADAR_AXES.length;

  const angleFor = (idx: number): number => -Math.PI / 2 + (idx * 2 * Math.PI) / count;
  const pt = (idx: number, score: number): [number, number] => {
    const a = angleFor(idx);
    const r = (score / 100) * radius;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };

  const rings = [25, 50, 75, 100].map((level) => {
    const pts = RADAR_AXES.map((_, i) => {
      const [x, y] = pt(i, level);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const labelY = (cy - (level / 100) * radius + 10).toFixed(1);
    return `<polygon points="${pts}" fill="none" stroke="var(--bench-grid)" stroke-width="1" />
      <text class="ns-bench-tick" x="${
      (cx + 4).toFixed(1)
    }" y="${labelY}" style="font-size: 9px;">${level}</text>`;
  }).join('');

  const spokes = RADAR_AXES.map((label, i) => {
    const [x, y] = pt(i, 100);
    const [lx, ly] = pt(i, 120);
    const anchor = Math.abs(lx - cx) < 12 ? 'middle' : lx > cx ? 'start' : 'end';
    const shortLabel = label.replace(/\s*\([^)]+\)/, '');
    return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${
      y.toFixed(1)
    }" stroke="var(--bench-grid)" stroke-width="1" />
      <text class="ns-bench-tick" x="${lx.toFixed(1)}" y="${
      (ly + 3).toFixed(1)
    }" text-anchor="${anchor}">${esc(shortLabel)}</text>`;
  }).join('');

  const shapes = [...RADAR_PROFILES].reverse().map((profile) => {
    const stroke = seriesColorCss(profile.id);
    const fillOpacity = profile.id === 'ns-optin'
      ? '0.16'
      : profile.id === 'ns-default'
      ? '0.12'
      : profile.id === 'encore'
      ? '0.08'
      : '0.04';
    const dashed = profile.id === 'laravel-rust' ? 'stroke-dasharray="4 3"' : '';
    const coords = profile.scores.map((score, i) => (score === null ? null : pt(i, score)));
    const hasNull = coords.some((c) => c === null);

    if (!hasNull) {
      const pts = coords.map((c) => `${c![0].toFixed(1)},${c![1].toFixed(1)}`).join(' ');
      return `<polygon data-radar-poly="${
        esc(profile.id)
      }" points="${pts}" fill="${stroke}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="2" ${dashed} />`;
    }

    // Emit one polyline per contiguous run of measured axes so unmeasured axes stay visually unbridged
    const polylines: string[] = [];
    const circles: string[] = [];
    const firstNull = coords.findIndex((c) => c === null);
    let run: string[] = [];
    for (let offset = 1; offset <= coords.length; offset++) {
      const c = coords[(firstNull + offset) % coords.length];
      if (!c) {
        if (run.length >= 2) {
          polylines.push(
            `<polyline points="${
              run.join(' ')
            }" fill="none" stroke="${stroke}" stroke-width="2" />`,
          );
        }
        run = [];
        continue;
      }
      run.push(`${c[0].toFixed(1)},${c[1].toFixed(1)}`);
    }
    coords.forEach((c) => {
      if (!c) return;
      circles.push(
        `<circle cx="${c[0].toFixed(1)}" cy="${
          c[1].toFixed(1)
        }" r="3" fill="${stroke}" stroke="var(--ns-bg)" stroke-width="1" />`,
      );
    });
    return `<g data-radar-poly="${esc(profile.id)}">
      ${polylines.join('')}
      ${circles.join('')}
    </g>`;
  }).join('');

  return `<svg class="ns-bench-radar-svg" viewBox="0 0 ${size} 312" aria-hidden="true">
    ${rings}
    ${spokes}
    ${shapes}
  </svg>`;
}

export default function () {
  const cohortCounts = {
    all: CORE_MYSQL_AND_PG_FRAMEWORKS.length,
    typescript: CORE_MYSQL_AND_PG_FRAMEWORKS.filter((r) => r.cohort === 'typescript').length,
    enterprise: CORE_MYSQL_AND_PG_FRAMEWORKS.filter((r) => r.cohort === 'enterprise').length,
    compiled: CORE_MYSQL_AND_PG_FRAMEWORKS.filter((r) => r.cohort === 'compiled').length,
    dynamic: CORE_MYSQL_AND_PG_FRAMEWORKS.filter((r) => r.cohort === 'dynamic').length,
  };

  const enterpriseTableRows = ENTERPRISE_SLO_SERIES.map((s) => {
    const s1 = s.coreSlos[0];
    const s2 = s.coreSlos[1];
    const s4 = s.coreSlos[2];
    return `<tr>
      <td><strong>${esc(s.name)}</strong><br /><span class="ns-bench-tick">${
      esc(s.subtitle)
    }</span></td>
      <td class="num">${s1.sloRps} RPS</td>
      <td class="num">${s2.sloRps} RPS</td>
      <td class="num"><strong>${s4.sloRps} RPS</strong></td>
      <td class="num">${s.scaling2v.toFixed(2)}×</td>
      <td class="num">${s.scaling4v.toFixed(2)}×</td>
      <td class="num">${s4.winP50Ms.toFixed(2)} / ${s4.winP99Ms.toFixed(2)} ms</td>
      <td class="num">${s.imageMB.toFixed(1)} MB (${s.sidecars} sidecar${
      s.sidecars > 1 ? 's' : ''
    })</td>
    </tr>`;
  }).join('');

  const sortedCoreForBars = [...CORE_MYSQL_AND_PG_FRAMEWORKS].sort((a, b) => b.rampRps - a.rampRps);
  const maxCoreRamp = Math.max(...sortedCoreForBars.map((r) => r.rampRps));

  const barRowsHtml = sortedCoreForBars.map((row, idx) => {
    const widthPct = ((row.rampRps / maxCoreRamp) * 100).toFixed(1);
    const seriesKey = leaderboardSeriesKey(row);
    const dbBadge = row.db === 'postgres'
      ? '<span class="ns-bench-pill ns-bench-pill--pg">PG 18</span>'
      : '<span class="ns-bench-pill">MySQL 8.4</span>';
    const deltaTxt = row.priorV010RampRps ? `v0.0.10: ${fmtNum(row.priorV010RampRps)}` : '';
    const p99AchievedNote = row.equalLoad975AchievedRps
      ? `@${fmtNum(row.equalLoad975AchievedRps)}`
      : '';

    return `<div class="ns-bench-bar-row"
      data-cohort="${esc(row.cohort)}"
      data-highlight="${row.isNetScript ? 'netscript' : 'peer'}"
      data-ramp="${row.rampRps}"
      data-p99-975="${row.equalLoad975P99Ms ?? 'na'}"
      data-p99-975-note="${esc(p99AchievedNote)}"
      data-cold="${row.coldStartP50Ms}"
      data-image="${row.imageMB}"
      data-ram="${row.steadyRamMiB}"
      data-ramp-delta="${esc(deltaTxt)}">
      <span class="ns-bench-bar-rank" data-rank>${idx + 1}</span>
      <div class="ns-bench-bar-name">
        <div class="ns-bench-bar-title"><span>${esc(row.name)}</span>${dbBadge}</div>
        <div class="ns-bench-bar-sub" title="${esc(row.stack)}">${esc(row.stack)}</div>
      </div>
      <div class="ns-bench-bar-track"><div class="ns-bench-bar-fill" data-series="${seriesKey}" style="width:${widthPct}%"></div></div>
      <div class="ns-bench-bar-value">
        <span data-metric-display>${fmtNum(row.rampRps)} RPS</span>
        <span class="ns-bench-bar-delta" data-metric-delta>${esc(deltaTxt)}</span>
      </div>
    </div>`;
  }).join('');

  const leapTableRows = RELEASE_LEAP_DELTAS.map((d) => {
    const optVal = d.v011OptIn ? `${fmtCompact(d.v011OptIn)} ${d.unit} (${d.optInDeltaPct})` : '—';
    return `<tr>
      <td><strong>${esc(d.label)}</strong></td>
      <td>${esc(d.track)}</td>
      <td class="num">${fmtCompact(d.v010)} ${esc(d.unit)}</td>
      <td class="num">${fmtCompact(d.v011Default)} ${esc(d.unit)} (<strong>${
      esc(d.deltaPct)
    }</strong>)</td>
      <td class="num">${esc(optVal)}</td>
    </tr>`;
  }).join('');

  const subsystemTabsHtml = SUBSYSTEM_PANELS.map((panel, i) =>
    `<button type="button" role="tab" class="ns-bench-sub-tab" id="subtab-${
      esc(panel.id)
    }" aria-controls="subpanel-${esc(panel.id)}" aria-selected="${
      i === 0 ? 'true' : 'false'
    }" tabindex="${i === 0 ? '0' : '-1'}">${esc(panel.id.toUpperCase())}</button>`
  ).join('');

  const subsystemPanelsHtml = SUBSYSTEM_PANELS.map((panel, i) => {
    const maxPeerVal = Math.max(...panel.peers.map((p) => p.primaryValue));
    const peerBars = panel.peers.map((peer, pIdx) => {
      const pct = ((peer.primaryValue / maxPeerVal) * 100).toFixed(1);
      const series = peer.isOptIn
        ? 'ns-optin'
        : peer.isNetScript
        ? 'ns-default'
        : peer.stack.includes('rust')
        ? 'compiled'
        : peer.stack.includes('encore')
        ? 'encore'
        : 'peer';
      const optBadge = peer.isOptIn
        ? '<span class="ns-bench-pill ns-bench-pill--optin">Opt-In</span>'
        : peer.isNetScript
        ? '<span class="ns-bench-pill ns-bench-pill--ns">NetScript</span>'
        : '';

      return `<div class="ns-bench-bar-row" data-highlight="${
        peer.isNetScript ? 'netscript' : 'peer'
      }">
        <span class="ns-bench-bar-rank">${pIdx + 1}</span>
        <div class="ns-bench-bar-name">
          <div class="ns-bench-bar-title"><span>${esc(peer.stack)}</span>${optBadge}</div>
          <div class="ns-bench-bar-sub">${esc(peer.secondaryLabel)} · ${
        peer.ramMiB.toFixed(1)
      } MiB · ${peer.imageMB.toFixed(0)} MB</div>
        </div>
        <div class="ns-bench-bar-track"><div class="ns-bench-bar-fill" data-series="${series}" style="width:${pct}%"></div></div>
        <div class="ns-bench-bar-value">${fmtCompact(peer.primaryValue)} ${esc(panel.unit)}</div>
      </div>`;
    }).join('');

    const optCallout = panel.optInCallout
      ? `<div class="ns-bench-sub-callout">${esc(panel.optInCallout)}</div>`
      : '';

    return `<div id="subpanel-${
      esc(panel.id)
    }" role="tabpanel" class="ns-bench-sub-panel" aria-labelledby="subtab-${esc(panel.id)}"${
      i === 0 ? '' : ' hidden'
    }>
      <div class="ns-bench-sub-panel__head">
        <span class="ns-eyebrow">${esc(panel.badge)} · ${esc(panel.metricLabel)}</span>
        <h3 class="ns-bench-sub-panel__title">${esc(panel.title)}</h3>
        <p class="ns-bench-sub-panel__summary">${esc(panel.summary)}</p>
      </div>
      <div class="ns-bench-bars" data-twin-ignore>${peerBars}</div>
      ${optCallout}
    </div>`;
  }).join('');

  const subsystemTwinRows = SUBSYSTEM_PANELS.map((panel) => {
    const topPeer = panel.peers.find((p) => !p.isNetScript);
    let defaultCell = '—';
    let optInCell = '—';

    switch (panel.id) {
      case 's1':
        defaultCell = '685.5 RPS (Fresh 2 islands)';
        break;
      case 's2':
        defaultCell = '1.31k RPS (in-process; HTTP: 830.3 RPS)';
        break;
      case 's3':
        defaultCell = '285.9 wf/s (PG 18; Deno KV: 146.8 wf/s)';
        break;
      case 's4':
        defaultCell = '2.23k jobs/s (Redis; Garnet: 1.66k; Deno KV: 237.7)';
        break;
      case 's5':
        defaultCell = '332.0 jobs/s (Web Worker pool)';
        break;
      case 's6':
        defaultCell = '12.7k RPS (process-local dedupe)';
        break;
      case 's7':
        defaultCell = '37.3k ev/s (in-process, 0 sidecar)';
        break;
      case 's8':
        defaultCell = '7.82k RPS (default auth)';
        optInCell = '19.0k RPS (AUTH_CACHE=1)';
        break;
      case 's9':
        defaultCell = '1.64k RPS (Prisma PG 18)';
        optInCell = '3.45k RPS (pg-fast; raw-pg: 2.87k)';
        break;
      case 's10':
        defaultCell = '7.87k RPS (Zod 4, OTEL=0)';
        optInCell = '9.46k RPS (TypeBox, OTEL=0)';
        break;
    }

    return `<tr>
      <td><strong>${esc(panel.id.toUpperCase())}</strong> · ${esc(panel.title)}</td>
      <td>${esc(panel.metricLabel)}</td>
      <td class="num">${esc(defaultCell)}</td>
      <td class="num">${esc(optInCell)}</td>
      <td>${
      topPeer ? `${esc(topPeer.stack)}: ${fmtCompact(topPeer.primaryValue)} ${panel.unit}` : '—'
    }</td>
    </tr>`;
  }).join('');

  const radarTableRows = RADAR_PROFILES.map((p) =>
    `<tr>
      <td><strong>${esc(p.name)}</strong></td>
      ${
      p.scores.map((s) => `<td class="num">${s === null ? 'Unmeasured' : s.toFixed(2)}</td>`).join(
        '',
      )
    }
    </tr>`
  ).join('');

  const s11OtelRowsHtml = S11_OTEL_TAX_ROWS.map((r) =>
    `<tr>
      <td><strong>${esc(r.name)}</strong></td>
      <td class="num">${fmtInt(r.off200Rps)} → ${fmtInt(r.on200Rps)}</td>
      <td class="num">${fmtInt(r.off10kRps)} → ${fmtInt(r.on10kRps)}</td>
      <td class="num">${fmtInt(r.off100kRps)} → ${fmtInt(r.on100kRps)}</td>
      <td class="num">${r.delta10kPct.toFixed(2)}%</td>
      <td class="num">${r.ramOffMiB.toFixed(1)} → ${r.ramOnMiB.toFixed(1)} MiB</td>
    </tr>`
  ).join('');

  const pillForParity = (val: string): string => {
    switch (val) {
      case 'built-in':
        return '<span class="ns-bench-pill ns-bench-pill--good">Built-in</span>';
      case 'opt-in':
        return '<span class="ns-bench-pill ns-bench-pill--optin">Opt-In</span>';
      case 'sidecar':
        return '<span class="ns-bench-pill">Sidecar</span>';
      case 'sidecar-redis':
        return '<span class="ns-bench-pill">Sidecar (Redis)</span>';
      case 'ecosystem':
        return '<span class="ns-bench-pill">Ecosystem</span>';
      case 'manual':
        return '<span class="ns-bench-pill">Manual</span>';
      default:
        return 'None';
    }
  };

  const parityRowsHtml = PARITY_MATRIX_ROWS.map((r) =>
    `<tr>
    <td><strong>${esc(r.capability)}</strong></td>
    <td>${pillForParity(r.netscript)}</td>
    <td>${pillForParity(r.encore)}</td>
    <td>${pillForParity(r.nestjs)}</td>
    <td>${pillForParity(r.nextjs)}</td>
    <td>${pillForParity(r.spring)}</td>
    <td>${pillForParity(r.dotnet)}</td>
    <td>${pillForParity(r.laravelRust)}</td>
  </tr>`
  ).join('');

  const maxImgFoot = Math.max(...H1_ENTERPRISE_FOOTPRINT.map((f) => f.imageMB));
  const maxSlocFoot = Math.max(...H1_ENTERPRISE_FOOTPRINT.map((f) => f.totalHandSloc));

  const imageMeterHtml = H1_ENTERPRISE_FOOTPRINT
    .filter((f) => f.id !== 'netscript-default')
    .map((f) => {
      const pct = ((f.imageMB / maxImgFoot) * 100).toFixed(1);
      const label = f.id === 'netscript-optin' ? 'NetScript v0.0.11-canary.2' : f.name;
      const color = f.id === 'netscript-optin'
        ? 'ns-default'
        : f.id === 'encore'
        ? 'encore'
        : 'compiled';
      return `<div class="ns-bench-foot-row">
        <div class="ns-bench-foot-row__top">
          <span>${esc(label)} · ${f.sidecars} sidecar${f.sidecars > 1 ? 's' : ''} (${
        esc(f.sidecarLabel)
      })</span>
          <strong>${f.imageMB.toFixed(1)} MB</strong>
        </div>
        <div class="ns-bench-bar-track"><div class="ns-bench-bar-fill" data-series="${color}" style="width:${pct}%"></div></div>
      </div>`;
    }).join('');

  const slocMeterHtml = H1_ENTERPRISE_FOOTPRINT
    .filter((f) => f.id !== 'netscript-optin')
    .map((f) => {
      const pct = ((f.totalHandSloc / maxSlocFoot) * 100).toFixed(1);
      const label = f.id === 'netscript-default' ? 'NetScript (v0.0.10 H1 audit)' : f.name;
      const color = f.id === 'netscript-default'
        ? 'ns-default'
        : f.id === 'encore'
        ? 'encore'
        : 'compiled';
      return `<div class="ns-bench-foot-row">
        <div class="ns-bench-foot-row__top">
          <span>${esc(label)} · ${f.thirdPartyPkgs} runtime deps</span>
          <strong>${fmtInt(f.coreAppSloc)} core / ${fmtInt(f.totalHandSloc)} total</strong>
        </div>
        <div class="ns-bench-bar-track"><div class="ns-bench-bar-fill" data-series="${color}" style="width:${pct}%"></div></div>
      </div>`;
    }).join('');

  const aiBenchRowsHtml = PAIRED_AI_BENCH_ROWS.map((row) =>
    `<tr>
    <td><strong>${esc(row.name)}</strong></td>
    <td>${esc(row.score)}</td>
    <td class="num">${row.wallClockSec.toFixed(1)} s</td>
    <td class="num">${row.turns} (${row.toolCalls} tools)</td>
    <td class="num">${row.docsReads}</td>
    <td class="num">${fmtInt(row.uncachedPlusOutputTokens)}</td>
    <td class="num">${fmtInt(row.totalLoggedTokens)}</td>
    <td class="num">${fmtInt(row.handAuthoredSloc)} (${row.touchedFiles}f)</td>
  </tr>`
  ).join('');

  const explorerRowsHtml = sortedCoreForBars.map((row) =>
    `<tr
    data-cohort="${esc(row.cohort)}"
    data-highlight="${row.isNetScript ? 'netscript' : 'peer'}">
    <td data-sort-val="${esc(row.name)}"><strong>${
      esc(row.name)
    }</strong><br /><span class="ns-bench-tick">${esc(row.stack)}</span></td>
    <td data-sort-val="${esc(row.db)}">${row.db === 'postgres' ? 'PG 18' : 'MySQL 8.4'}</td>
    <td class="num" data-sort-val="${row.rampRps}"><strong>${fmtNum(row.rampRps)}</strong>${
      row.rampPreKneeRps
        ? `<br /><span class="ns-bench-tick">knee ${fmtNum(row.rampPreKneeRps)}</span>`
        : ''
    }</td>
    <td class="num" data-sort-val="${row.steadyP99Ms}">${row.steadyP99Ms.toFixed(2)} ms</td>
    <td class="num" data-sort-val="${row.equalLoad500P99Ms ?? 'na'}">${
      row.equalLoad500P99Ms !== null && row.equalLoad500P99Ms !== undefined
        ? `${row.equalLoad500P99Ms.toFixed(2)} ms${
          row.equalLoad500AchievedRps ? ` (@${fmtNum(row.equalLoad500AchievedRps)})` : ''
        }`
        : '—'
    }</td>
    <td class="num" data-sort-val="${row.equalLoad975P99Ms ?? 'na'}">${
      row.equalLoad975P99Ms !== null && row.equalLoad975P99Ms !== undefined
        ? `${row.equalLoad975P99Ms.toFixed(2)} ms${
          row.equalLoad975AchievedRps ? ` (@${fmtNum(row.equalLoad975AchievedRps)})` : ''
        }`
        : '—'
    }</td>
    <td class="num" data-sort-val="${row.steadyRamMiB}">${row.steadyRamMiB.toFixed(1)} MiB</td>
    <td class="num" data-sort-val="${row.coldStartP50Ms}">${fmtInt(row.coldStartP50Ms)} ms</td>
    <td class="num" data-sort-val="${row.imageMB}">${row.imageMB.toFixed(1)} MB</td>
  </tr>`
  ).join('');

  return `<div class="ns-bench-page">
    <h1>NetScript benchmarks</h1>
    <link rel="stylesheet" href="/assets/docs/pg18.css">
    <div id="ns-matrix">${screeningTables()}</div>
    <script id="pg18-data" type="application/json">${
    JSON.stringify(snapshot).replaceAll('<', '\\u003c')
  }</script>
    <script defer src="/assets/docs/pg18.js"></script>
    <p><a href="/comparisons/enterprise-recovery/">What happens when a worker dies?</a> · Enterprise case study, 2 December 2026</p>
    <h2>Earlier tests with 0.0.11-canary.2</h2>
    <p class="ns-lede">This earlier workload used two replicas and a gateway. It measured the highest passing load under a latency limit. Its rates use a different method from the 64-connection test above.</p>

    <div class="ns-bench-meta-strip">
      <span><strong>Suite</strong> <a href="https://github.com/${
    esc(BENCHMARK_METHODOLOGY.repoSlug)
  }/tree/${esc(BENCHMARK_METHODOLOGY.commitSha)}"><code>${esc(BENCHMARK_METHODOLOGY.repoSlug)}@${
    esc(BENCHMARK_METHODOLOGY.commitSha.slice(0, 7))
  }</code></a> (<a href="https://github.com/${esc(BENCHMARK_METHODOLOGY.repoSlug)}/blob/${
    esc(BENCHMARK_METHODOLOGY.commitSha)
  }/REPORT.md">report</a>)</span>
      <span class="ns-bench-meta-sep" aria-hidden="true">/</span>
      <span><strong>Targets</strong> 12 frameworks · 16 core DB baselines · 57 baseline subsystems + 3 opt-in variants</span>
      <span class="ns-bench-meta-sep" aria-hidden="true">/</span>
      <span><strong>Enterprise Gate</strong> 11 features · PG 18 · unexpected errors &lt; 0.1% · p99 &lt; 100 ms</span>
    </div>

    <div class="ns-bench-kpis" aria-label="Headline benchmark metrics">
      <div class="ns-bench-kpi">
        <span class="ns-bench-kpi__label">4-vCPU Enterprise SLO</span>
        <span class="ns-bench-kpi__value ns-bench-kpi__value--brand">650 <span class="ns-bench-tick">/ 750 RPS</span></span>
        <span class="ns-bench-kpi__sub">Default 650 RPS (3.71× 1v→4v) · Opt-In 750 RPS (5.00× 1v→4v) on PG 18 vs Encore.ts 450 RPS</span>
        <div class="ns-bench-kpi__meter" data-twin-ignore>
          <div class="ns-bench-kpi__meter-track">
            <div class="ns-bench-kpi__meter-fill" style="width: 86.7%"></div>
            <div class="ns-bench-kpi__meter-fill ns-bench-kpi__meter-fill--optin" style="width: 13.3%"></div>
          </div>
          <span class="ns-bench-kpi__meter-caption">Encore.ts 4v peak = 60% of NetScript Opt-In</span>
        </div>
      </div>

      <div class="ns-bench-kpi">
        <span class="ns-bench-kpi__label">Changes from v0.0.10 (4 vCPU)</span>
        <span class="ns-bench-kpi__value">+62.5% <span class="ns-bench-tick">/ +87.5%</span></span>
        <span class="ns-bench-kpi__sub">4v PG 18 SLO: 400 → 650 RPS Default (+62.5%) / 750 RPS Opt-In (+87.5%); 1v +75.0% / +50.0%; 2v +72.7% / +90.9%</span>
        <div class="ns-bench-kpi__meter" data-twin-ignore>
          <div class="ns-bench-kpi__meter-track">
            <div class="ns-bench-kpi__meter-fill" style="width: 87.5%"></div>
          </div>
          <span class="ns-bench-kpi__meter-caption">Same-tier v0.0.10 → v0.0.11-canary.2 comparisons</span>
        </div>
      </div>

      <div class="ns-bench-kpi">
        <span class="ns-bench-kpi__label">App + Sidecar Images</span>
        <span class="ns-bench-kpi__value">230.1 MB</span>
        <span class="ns-bench-kpi__sub">App + stack-specific sidecar images (Redis only) vs Encore.ts 701.0 MB (Redis + Temporal); excludes shared PG, proxy, collector</span>
        <div class="ns-bench-kpi__meter" data-twin-ignore>
          <div class="ns-bench-kpi__meter-track">
            <div class="ns-bench-kpi__meter-fill" style="width: 32.8%"></div>
          </div>
          <span class="ns-bench-kpi__meter-caption">1 stack-specific sidecar vs 2 for Encore.ts</span>
        </div>
      </div>

      <div class="ns-bench-kpi">
        <span class="ns-bench-kpi__label">Hot-Path Subsystems</span>
        <span class="ns-bench-kpi__value ns-bench-kpi__value--info">2.38×–5.77×</span>
        <span class="ns-bench-kpi__sub">S8 RBAC auth 3.29k → 7.82k (18.96k Opt-In); S2 BFF +173.4%; S6 Webhooks 12.7k RPS (5.1% below Rust, process-local vs Redis Lua dedupe); S10 10 KB, tracing off: Zod -5.7%, TypeBox +13.2% vs Rust</span>
        <div class="ns-bench-kpi__meter" data-twin-ignore>
          <div class="ns-bench-kpi__meter-track">
            <div class="ns-bench-kpi__meter-fill ns-bench-kpi__meter-fill--optin" style="width: 95%"></div>
          </div>
          <span class="ns-bench-kpi__meter-caption">See S11 table below for tracing-on rankings</span>
        </div>
      </div>
    </div>

    <h2 id="enterprise-slo">Multi-core enterprise SLO scaling (PG 18)</h2>
    <p>Phase E pairs an <strong>11-feature PostgreSQL 18 black-box conformance suite</strong> with <strong>60-second stepped mixed-HTTP SLO probes</strong> under 1, 2, and 4 vCPU budgets. Each 25 RPS step passes only when <code>p99 &lt; 100 ms</code>, unexpected errors stay <code>&lt; 0.1%</code>, delivery reaches <code>&gt;= 98%</code>, drops stay <code>&lt;= 0.5%</code>, the proxy and k6 generator remain unsaturated, and the transactional outbox drains completely (all winning probes shown recorded <code>0</code> unexpected errors).</p>
    <p>Eliminating per-request SHA-256 auth allocations, short-circuiting disabled OTel spans, pre-importing HMAC <code>CryptoKey</code> instances, and adding optional in-process <code>AUTH_CACHE</code> + singleflight coalescing lifted <code>v0.0.11-canary.2</code> from <code>100 / 275 / 400 RPS</code> in <code>v0.0.10</code> to <code>175 / 475 / 650 RPS</code> by default (<strong>3.71×</strong> 1v→4v scaling) and <code>150 / 525 / 750 RPS</code> opt-in (<strong>5.00×</strong> 1v→4v scaling) with only one stack-specific Redis sidecar.</p>

    <div class="ns-bench-panel" data-layer-panel>
      <div class="ns-bench-panel__head" data-twin-ignore>
        <div class="ns-bench-panel__titles">
          <h3 class="ns-bench-panel__title">PostgreSQL 18 60-Second Mixed-HTTP SLO by vCPU Allocation</h3>
          <p class="ns-bench-panel__subtitle" data-dynamic-subtitle>Focused 0–800 RPS scale comparing TypeScript runtimes &amp; v0.0.10 baseline; switch to include native Rust.</p>
        </div>
        <div class="ns-bench-controls" data-twin-ignore>
          <div class="ns-bench-btn-group" role="group" aria-label="Enterprise chart Y-axis scale">
            <button type="button" class="ns-bench-btn" data-layer-target="ts-zoom" data-layer-subtitle="Focused 0–800 RPS scale comparing TypeScript runtimes &amp; v0.0.10 baseline; switch to include native Rust." aria-pressed="true">TypeScript Zoom (0–800)</button>
            <button type="button" class="ns-bench-btn" data-layer-target="all-scale" data-layer-subtitle="Full 0–2,200 RPS scale including native compiled Laravel for Rust 0.1.4 alongside TypeScript stacks." aria-pressed="false">Include Rust Ceiling (0–2,200)</button>
          </div>
        </div>
      </div>
      <div class="ns-bench-legend" data-twin-ignore>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--ns-optin"></span>NetScript v0.0.11-canary.2 Opt-In</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--ns-default"></span>NetScript v0.0.11-canary.2 Default</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--encore"></span>Encore.ts v1.58.10</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--baseline"></span>NetScript v0.0.10 Archive</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--rust"></span>Laravel for Rust 0.1.4</span>
      </div>
      <div class="ns-bench-panel__body" data-twin-ignore>
        <div class="ns-bench-svg-wrap" data-layer="ts-zoom">
          ${renderEnterpriseSvg('ts-zoom')}
        </div>
        <div class="ns-bench-svg-wrap" data-layer="all-scale" hidden>
          ${renderEnterpriseSvg('all-scale')}
        </div>
      </div>
      <div class="ns-bench-panel__foot" data-twin-ignore>Hover or focus any point for win-window p50/p99 latency, whole-stack RAM peak, and the exact next failing 25 RPS step.</div>
    </div>

    <div class="ns-bench-table-wrap">
      <table>
        <thead>
          <tr>
            <th>Enterprise Stack (v0.0.11-canary.2 vs Peers)</th>
            <th class="num">1 vCPU SLO</th>
            <th class="num">2 vCPU SLO</th>
            <th class="num">4 vCPU SLO</th>
            <th class="num">2v/1v</th>
            <th class="num">4v/1v</th>
            <th class="num">4v Win p50 / p99</th>
            <th class="num">App+Sidecar Img &amp; Sidecars</th>
          </tr>
        </thead>
        <tbody>
          ${enterpriseTableRows}
        </tbody>
      </table>
    </div>

    <h2 id="efficiency-frontier">Efficiency frontier across 12 frameworks (1 vCPU)</h2>
    <p>Single-vCPU ramp tests show where language runtimes sit before horizontal scaling: compiled Rust and Go binaries hold <code>1,974.7–1,991.5 RPS</code> ramp peaks under <code>37 MiB</code> RAM, while TypeScript stacks trade memory footprint and ORM ergonomics against startup latency. Plotting peak <code>0</code>-fail RPS against steady RAM, cold start (log scale), and container image size (log scale) surfaces the Pareto frontier without cherry-picking one dimension.</p>

    <div class="ns-bench-panel" data-layer-panel>
      <div class="ns-bench-panel__head" data-twin-ignore>
        <div class="ns-bench-panel__titles">
          <h3 class="ns-bench-panel__title">Throughput vs. Resource Cost Frontier (16 Configs Across 12 Frameworks)</h3>
          <p class="ns-bench-panel__subtitle" data-dynamic-subtitle>Upper-left marks higher 1-vCPU throughput at lower steady-state RAM. Dashed line connects Pareto-optimal stacks.</p>
        </div>
        <div class="ns-bench-controls" data-twin-ignore>
          <div class="ns-bench-btn-group" role="group" aria-label="Scatter chart X-axis metric">
            <button type="button" class="ns-bench-btn" data-layer-target="scatter-ram" data-layer-subtitle="Upper-left marks higher 1-vCPU throughput at lower steady-state RAM. Dashed line connects Pareto-optimal stacks." aria-pressed="true">Steady RAM (MiB)</button>
            <button type="button" class="ns-bench-btn" data-layer-target="scatter-cold" data-layer-subtitle="Upper-left marks higher throughput with faster 30-trial container cold-start p50 (log scale)." aria-pressed="false">Cold Start p50 (ms)</button>
            <button type="button" class="ns-bench-btn" data-layer-target="scatter-image" data-layer-subtitle="Upper-left marks higher throughput with leaner production OCI image size (log scale)." aria-pressed="false">Image Size (MB)</button>
          </div>
        </div>
      </div>
      <div class="ns-bench-legend" data-twin-ignore>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--ns-default"></span>NetScript Source</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--ns-optin"></span>NetScript Compiled AOT</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--rust"></span>Rust / Go Compiled</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--encore"></span>Encore.ts</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--peer"></span>Peers · Filled = PG 18 · Hollow = MySQL 8.4</span>
      </div>
      <div class="ns-bench-panel__body" data-twin-ignore>
        <div class="ns-bench-svg-wrap" data-layer="scatter-ram">${renderScatterSvg('ram')}</div>
        <div class="ns-bench-svg-wrap" data-layer="scatter-cold" hidden>${
    renderScatterSvg('cold')
  }</div>
        <div class="ns-bench-svg-wrap" data-layer="scatter-image" hidden>${
    renderScatterSvg('image')
  }</div>
      </div>
      <div class="ns-bench-panel__foot" data-twin-ignore>Each point covers two GET routes on one vCPU behind Nginx. Compare points on the same database. Hover or focus a marker for exact numbers.</div>
    </div>

    <h2 id="leaderboard">12-framework leaderboard (MySQL 8.4 &amp; PG 18)</h2>
    <p>Each competitor ran its canonical HTTP + ORM stack sequentially on the same pinned host (<code>MySQL 8.4</code> across the shared baseline, plus <code>PG 18</code> where database engine semantics matter—Encore's PG-only native <code>SQLDatabase</code> vs raw <code>mysql2</code>, and NetScript's PG 18 vs MySQL 8.4 configs). In single-run <code>v0.0.11-canary.2</code> source CRUD tests vs <code>v0.0.10</code>, PG 18 ramp peak moved from <code>1,258.6</code> to <code>1,071.8 RPS</code> (<code>-14.8%</code>) and MySQL 8.4 moved from <code>1,174.7</code> to <code>1,005.7 RPS</code> (<code>-14.4%</code>), while MySQL p99 near <code>975 RPS</code> improved from <code>123.06</code> to <code>44.11 ms</code>. Compilation reduced image size by about <strong>70%</strong> versus source (<code>625.0 → 189.1 MB</code> PG 18; <code>622.3 → 190.0 MB</code> MySQL 8.4) and halved cold start to <code>379–428 ms</code> while raising PID 1 file descriptors via PR <code>#2775</code>.</p>

    <div class="ns-bench-panel" data-leaderboard data-twin-ignore>
      <div class="ns-bench-panel__head">
        <div class="ns-bench-panel__titles">
          <h3 class="ns-bench-panel__title">Ranked Cross-Framework Leaderboard</h3>
          <p class="ns-bench-panel__subtitle" data-leaderboard-subtitle>1-vCPU Ramp Peak 0-Fail RPS (higher is better)</p>
        </div>
        <div class="ns-bench-controls" data-twin-ignore>
          <div class="ns-bench-btn-group" role="group" aria-label="Leaderboard metric">
            <button type="button" class="ns-bench-btn" data-metric-key="ramp" aria-pressed="true">Ramp RPS</button>
            <button type="button" class="ns-bench-btn" data-metric-key="p99" aria-pressed="false">p99 near 975 RPS</button>
            <button type="button" class="ns-bench-btn" data-metric-key="cold" aria-pressed="false">Cold Start</button>
            <button type="button" class="ns-bench-btn" data-metric-key="image" aria-pressed="false">Image MB</button>
            <button type="button" class="ns-bench-btn" data-metric-key="ram" aria-pressed="false">Steady RAM</button>
          </div>
          <div class="ns-bench-btn-group" role="group" aria-label="Filter by cohort">
            <button type="button" class="ns-bench-btn" data-cohort-filter="all" aria-pressed="true">All (${cohortCounts.all})</button>
            <button type="button" class="ns-bench-btn" data-cohort-filter="typescript" aria-pressed="false">TypeScript (${cohortCounts.typescript})</button>
            <button type="button" class="ns-bench-btn" data-cohort-filter="enterprise" aria-pressed="false">Enterprise (${cohortCounts.enterprise})</button>
            <button type="button" class="ns-bench-btn" data-cohort-filter="compiled" aria-pressed="false">Compiled (${cohortCounts.compiled})</button>
            <button type="button" class="ns-bench-btn" data-cohort-filter="dynamic" aria-pressed="false">Dynamic (${cohortCounts.dynamic})</button>
          </div>
        </div>
      </div>
      <div class="ns-bench-panel__body" data-twin-ignore>
        <div class="ns-bench-bars" data-leaderboard-rows>
          ${barRowsHtml}
        </div>
      </div>
      <div class="ns-bench-panel__foot"><span data-leaderboard-count>${cohortCounts.all} shown</span> · For latency, cold-start, image, and RAM views, shorter bars and lower values win; frameworks saturating below the 975 RPS band sort last.</div>
    </div>

    <h2 id="release-leap">Changes from v0.0.10 to v0.0.11-canary.2</h2>
    <p>Comparing identical benchmarks between archived <code>v0.0.10</code> and <code>v0.0.11-canary.2</code> shows where seven targeted PRs (<code>#2767</code>–<code>#2779</code>) removed hot-path overhead—and where default Prisma 7 query hydration still trades raw single-query RPS (<code>-6.5%</code> on S9 default) unless opting into <code>@netscript/database/pg-fast</code> (<code>+96.5%</code>).</p>

    <div class="ns-bench-panel" data-twin-ignore>
      <div class="ns-bench-panel__head">
        <div class="ns-bench-panel__titles">
          <h3 class="ns-bench-panel__title">Delta Range from v0.0.10 Baseline to v0.0.11-canary.2 Default &amp; Opt-In</h3>
          <p class="ns-bench-panel__subtitle">Indexed relative to v0.0.10 = 1.0x (log scale) across Phase E and Wave F1–F3 tracks.</p>
        </div>
      </div>
      <div class="ns-bench-legend" data-twin-ignore>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--baseline"></span>v0.0.10 Baseline (1.0×)</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--ns-default"></span>v0.0.11-canary.2 Default</span>
        <span class="ns-bench-legend__item"><span class="ns-bench-swatch ns-bench-swatch--ns-optin"></span>v0.0.11-canary.2 Opt-In Flag</span>
      </div>
      <div class="ns-bench-panel__body" data-twin-ignore>
        <div class="ns-bench-svg-wrap">
          ${renderDumbbellSvg()}
        </div>
      </div>
    </div>

    <div class="ns-bench-table-wrap">
      <table>
        <thead>
          <tr>
            <th>Track</th>
            <th>Suite</th>
            <th class="num">v0.0.10 Archive</th>
            <th class="num">v0.0.11-canary.2 Default (Delta)</th>
            <th class="num">v0.0.11-canary.2 Opt-In (Delta)</th>
          </tr>
        </thead>
        <tbody>
          ${leapTableRows}
        </tbody>
      </table>
    </div>

    <h2 id="subsystems">Wave F1–F3 subsystem benchmarks (S1–S11)</h2>
    <p>Isolated micro-architectural tracks test each framework primitive individually across <strong>57 baseline targets plus three opt-in variants</strong>: SSR streaming &amp; hydration (<code>S1</code>), 3-hop BFF composition (<code>S2</code>), durable sagas (<code>S3</code>), queue DLQ &amp; chaos drain (<code>S4</code>), CPU isolate pools (<code>S5</code>), HMAC webhooks &amp; cron locks (<code>S6</code>), 2,500-client SSE fan-out (<code>S7</code>), RBAC auth (<code>S8</code>), 50-row PG/MySQL ORM hot paths (<code>S9</code>), and payload validation / OTLP overhead (<code>S10</code>–<code>S11</code>).</p>

    <div class="ns-bench-split">
      <div class="ns-bench-radar-card" data-radar-container data-twin-ignore>
        <div class="ns-bench-panel__titles">
          <span class="ns-eyebrow">6-Axis Normalized Profile</span>
          <h3 class="ns-bench-panel__title">Subsystem Score (100 = Axis Leader)</h3>
          <p class="ns-bench-panel__subtitle">Computed as 100 × measured throughput / highest throughput on that axis; S1 SSR was not measured for Encore or NestJS.</p>
        </div>
        ${renderRadarSvg()}
        <div class="ns-bench-legend" style="border: 0; border-top: 1px solid var(--ns-border-subtle); padding: 10px 0 0; background: transparent;">
          ${
    RADAR_PROFILES.map((p) =>
      `<button type="button" class="ns-bench-legend__item" data-interactive="true" data-radar-series="${
        esc(p.id)
      }" aria-pressed="false"><span class="ns-bench-swatch" style="background:${
        seriesColorCss(p.id)
      }"></span>${esc(p.name)}</button>`
    ).join('')
  }
        </div>
      </div>

      <div class="ns-bench-subsystems" data-subsystems-tabs data-twin-ignore>
        <div class="ns-bench-sub-tabs" role="tablist" aria-label="Subsystem tracks S1 through S10">
          ${subsystemTabsHtml}
        </div>
        ${subsystemPanelsHtml}
      </div>
    </div>

    <div class="ns-bench-table-wrap">
      <table>
        <thead>
          <tr>
            <th>Subsystem Track</th>
            <th>Primary Metric</th>
            <th class="num">NetScript Default (v0.0.11-canary.2)</th>
            <th class="num">NetScript Opt-In / Alt</th>
            <th>Fastest Non-NetScript Peer</th>
          </tr>
        </thead>
        <tbody>
          ${subsystemTwinRows}
        </tbody>
      </table>
    </div>

    <h3>Normalized 6-axis subsystem radar scores</h3>
    <p>Each cell is normalized directly from the subsystem peaks above as <code>100 × measured throughput / highest throughput on that axis</code> (<code>10 KB OTEL=0</code> validation for S10). Encore.ts and NestJS 11 were not measured on S1 SSR.</p>

    <div class="ns-bench-table-wrap">
      <table>
        <thead>
          <tr>
            <th>Profile</th>
            <th class="num">SSR (S1)</th>
            <th class="num">3-Hop BFF (S2)</th>
            <th class="num">Sagas (S3)</th>
            <th class="num">Webhooks (S6)</th>
            <th class="num">RBAC Auth (S8)</th>
            <th class="num">Validation 10KB (S10)</th>
          </tr>
        </thead>
        <tbody>
          ${radarTableRows}
        </tbody>
      </table>
    </div>

    <h3>S11 OpenTelemetry export overhead (OTEL=0 vs OTEL=1)</h3>
    <p>Measuring validation routes with OTel disabled versus live OTLP span export captures the runtime cost of distributed tracing (<code>OTEL=0 → OTEL=1</code>, plus process peak RAM before and after enabling instrumentation):</p>

    <div class="ns-bench-table-wrap">
      <table>
        <thead>
          <tr>
            <th>Stack</th>
            <th class="num">200 B Off → On (RPS)</th>
            <th class="num">10 KB Off → On (RPS)</th>
            <th class="num">100 KB Off → On (RPS)</th>
            <th class="num">10 KB Delta</th>
            <th class="num">RAM Off → On</th>
          </tr>
        </thead>
        <tbody>
          ${s11OtelRowsHtml}
        </tbody>
      </table>
    </div>

    <h2 id="enterprise-parity">Enterprise feature parity, sidecars &amp; build economics</h2>
    <p>Across the 11-feature PG 18 enterprise specification, NetScript and Laravel Rust require only a Redis sidecar, whereas Encore.ts pairs a Temporal server for durable sagas, Redis Lua for atomic quotas, and external OTLP libraries for trace export (<code>700.98 MB</code> combined app + stack-specific sidecar images vs <code>230.09 MB</code> for NetScript; both figures exclude shared PostgreSQL 18, Nginx proxy, and OTel collector images).</p>

    <div class="ns-bench-table-wrap">
      <table>
        <thead>
          <tr>
            <th>Capability Category</th>
            <th>NetScript</th>
            <th>Encore.ts</th>
            <th>NestJS 11</th>
            <th>Next.js 16</th>
            <th>Spring 3.5</th>
            <th>.NET 9</th>
            <th>Laravel Rust</th>
          </tr>
        </thead>
        <tbody>
          ${parityRowsHtml}
        </tbody>
      </table>
    </div>
    <p>In this matrix, NetScript's built-in implementations pair oRPC + OpenAPI 3.1 contracts, AsyncLocalStorage in-process RPC transport, GCRA rate limits, revocable Durable Streams SSE, native PG/KV sagas, Fresh islands SSR with copied Fresh UI components (Fresh 2 in the <code>v0.0.11</code> baseline, upgraded to Fresh 3 on <code>next</code>), and Aspire 17 orchestration; entries marked <em>Built-in</em> on Next.js or .NET indicate that stack's own built-in SSR/component model rather than Fresh Islands.</p>

    <div class="ns-bench-footprint-grid">
      <div class="ns-bench-foot-card">
        <h3>App + Stack-Specific Sidecar Images (PG 18 Enterprise)</h3>
        ${imageMeterHtml}
      </div>
      <div class="ns-bench-foot-card">
        <h3>H1 Hand-Authored Code SLOC (v0.0.10 Audit)</h3>
        ${slocMeterHtml}
      </div>
    </div>
    <p>At the explicit <code>v0.0.10</code> H1 audit checkpoint (standalone-packages mode), NetScript required <strong>8.3% more core SLOC</strong> (<code>2,808</code> vs <code>2,593</code>) and <strong>12.9% more total SLOC</strong> (<code>3,406</code> vs <code>3,017</code>) than Encore.ts, and 15.2% fewer core SLOC than Laravel for Rust (<code>3,313</code>); all three H1 stacks required four non-native additive subsystems.</p>

    <h3>Paired AI agent build-cost trial (10/10 conformance)</h3>
    <p>We ran a single-trial comparison from isolated starter sandboxes against an identical specification (<code>extended/ai-bench/spec.md</code>) using the same <code>flash</code> model executed concurrently on a shared host with zero benchmark leakage. Every stack reached <code>10/10</code> functional conformance and passed fresh restart persistence probes.</p>

    <aside class="ns-callout" data-variant="note">
      <p class="ns-callout__label">Confounders &amp; scope note</p>
      <div class="ns-callout__body">
        <p>Encore.ts finished fastest (<code>317.0 s</code>) and used the fewest tokens across both uncached+output (<code>336,965</code>) and total logged tokens including cache reads (<code>5,214,304</code> vs <code>10,433,914</code> for NetScript <code>v0.0.10</code> and <code>19,535,722</code> for Laravel for Rust). Several confounders prevent causal attribution from one concurrent run per stack: prior model familiarity is a possible confounder (the trial measured <code>12</code> documentation reads for NetScript vs <code>3</code> for Encore), Encore's starter used <code>195</code> lines of raw <code>node:sqlite</code> SQL without an ORM whereas NetScript scaffolded Prisma 7, auto-generated OpenAPI 3.1.1, and typechecked a sibling Fresh web app across Clean Architecture layers (<code>956</code> vs <code>441</code> hand SLOC).</p>
      </div>
    </aside>

    <div class="ns-bench-table-wrap">
      <table>
        <thead>
          <tr>
            <th>Lane (Same Model)</th>
            <th>Score</th>
            <th class="num">Wall Clock</th>
            <th class="num">Turns (Tools)</th>
            <th class="num">Docs Reads</th>
            <th class="num">Uncached + Out</th>
            <th class="num">Total Tokens (incl. cache reads)</th>
            <th class="num">Hand SLOC</th>
          </tr>
        </thead>
        <tbody>
          ${aiBenchRowsHtml}
        </tbody>
      </table>
    </div>

    <h2 id="data-explorer">Complete 12-framework dataset</h2>
    <p>Every primary measurement from the <code>1</code>-vCPU MySQL <code>8.4</code> and PostgreSQL <code>18</code> core matrix is sortable and filterable below. Matched-load latency columns report <code>0</code>-fail 10-second windows near <code>500</code> and <code>975 RPS</code> within the benchmark extractor's <code>12%</code> target-rate tolerance (so achieved RPS is annotated where a framework saturated just below target, such as <code>@461.9</code> for Rails 8.1 and <code>@905.0</code> for .NET 9).</p>

    <div class="ns-bench-panel" data-explorer>
      <div class="ns-bench-panel__head" data-twin-ignore>
        <div class="ns-bench-panel__titles">
          <h3 class="ns-bench-panel__title">Core Framework Matrix (All 16 Targets · v0.0.11-canary.2 NetScript)</h3>
          <p class="ns-bench-panel__subtitle">Click any column heading to sort numerically; missing values denote saturation outside the 12% target tolerance.</p>
        </div>
        <div class="ns-bench-controls" data-twin-ignore>
          <div class="ns-bench-btn-group" role="group" aria-label="Filter data table by cohort">
            <button type="button" class="ns-bench-btn" data-explorer-filter="all" aria-pressed="true">All (${cohortCounts.all})</button>
            <button type="button" class="ns-bench-btn" data-explorer-filter="typescript" aria-pressed="false">TypeScript (${cohortCounts.typescript})</button>
            <button type="button" class="ns-bench-btn" data-explorer-filter="enterprise" aria-pressed="false">Enterprise (${cohortCounts.enterprise})</button>
            <button type="button" class="ns-bench-btn" data-explorer-filter="compiled" aria-pressed="false">Compiled (${cohortCounts.compiled})</button>
            <button type="button" class="ns-bench-btn" data-explorer-filter="dynamic" aria-pressed="false">Dynamic (${cohortCounts.dynamic})</button>
          </div>
        </div>
      </div>
      <div class="ns-bench-table-wrap" style="margin: 0; border: 0;">
        <table data-sort-table>
          <thead>
            <tr>
              <th data-sort-type="string" data-sort-default="ascending"><span class="ns-bench-th-twin">Framework &amp; Stack</span><button type="button" class="ns-bench-sort-btn">Framework &amp; Stack</button></th>
              <th data-sort-type="string" data-sort-default="ascending"><span class="ns-bench-th-twin">DB</span><button type="button" class="ns-bench-sort-btn">DB</button></th>
              <th class="num" data-sort-type="number" data-sort-default="descending" aria-sort="descending"><span class="ns-bench-th-twin">1v Ramp RPS</span><button type="button" class="ns-bench-sort-btn">1v Ramp RPS</button></th>
              <th class="num" data-sort-type="number" data-sort-default="ascending"><span class="ns-bench-th-twin">Steady p99</span><button type="button" class="ns-bench-sort-btn">Steady p99</button></th>
              <th class="num" data-sort-type="number" data-sort-default="ascending"><span class="ns-bench-th-twin">p99 near 500 RPS</span><button type="button" class="ns-bench-sort-btn">p99 near 500 RPS</button></th>
              <th class="num" data-sort-type="number" data-sort-default="ascending"><span class="ns-bench-th-twin">p99 near 975 RPS</span><button type="button" class="ns-bench-sort-btn">p99 near 975 RPS</button></th>
              <th class="num" data-sort-type="number" data-sort-default="ascending"><span class="ns-bench-th-twin">Steady RAM</span><button type="button" class="ns-bench-sort-btn">Steady RAM</button></th>
              <th class="num" data-sort-type="number" data-sort-default="ascending"><span class="ns-bench-th-twin">Cold p50</span><button type="button" class="ns-bench-sort-btn">Cold p50</button></th>
              <th class="num" data-sort-type="number" data-sort-default="ascending"><span class="ns-bench-th-twin">Image MB</span><button type="button" class="ns-bench-sort-btn">Image MB</button></th>
            </tr>
          </thead>
          <tbody>
            ${explorerRowsHtml}
          </tbody>
        </table>
      </div>
    </div>

    <h2 id="trade-offs">Candid trade-offs: where competitors lead</h2>
    <p>Across these suites, four non-NetScript stacks hold measurable advantages depending on your dominant workload constraint:</p>

    <div class="ns-bench-cards-2">
      <div class="ns-bench-trade-card">
        <h3>Native Rust &amp; Go (Rocket, Beego, Laravel Rust)</h3>
        <p>Rocket, Beego, and Laravel Rust hit <code>1,974.7–1,991.5 RPS</code> MySQL ramp peaks (capped at <code>2,000 RPS</code> by the ramp profile) and <code>1,986.7–3,448.9 RPS</code> 3-run ceiling medians (where the Nginx proxy and k6 generator saturated on the fastest runs), alongside <code>131–170 ms</code> cold starts and <code>4.6–11.4 MiB</code> steady RAM.</p>
      </div>
      <div class="ns-bench-trade-card">
        <h3>NestJS 11 (Express + TypeORM)</h3>
        <p>NestJS 11 leads tested TypeScript ORM lanes on MySQL 8.4 (<code>1,318.1 RPS</code> ramp peak, <code>100.9 MiB</code> steady RAM, <code>29.91 ms</code> p99 near <code>975 RPS</code>), outperforming NetScript source and compiled variants on raw MySQL throughput and steady RAM.</p>
      </div>
      <div class="ns-bench-trade-card">
        <h3>Encore.ts v1.58.10 (MySQL &amp; Single-Trial Start)</h3>
        <p>Encore.ts leads tested TypeScript MySQL lanes using raw <code>mysql2</code> (<code>1,475.3 RPS</code> ramp peak), boots in <code>231 ms</code> at <code>67.8 MiB</code> steady RAM, and finished first in the single-run AI starter trial (<code>317.0 s</code>). In the separate PostgreSQL 18 read-only test at about 500 RPS, p99 was <code>12.25 ms</code> for NetScript source and <code>270.42 ms</code> for Encore.ts. The S9 page read and S3 durable saga tests measure individual subsystems.</p>
      </div>
      <div class="ns-bench-trade-card">
        <h3>.NET 9 ASP.NET Core &amp; EF Core 9</h3>
        <p>.NET 9 achieved the fastest clean Docker image build (<code>18.16 s</code>), a compact <code>230.4 MB</code> container, and <code>80.5 MiB</code> steady RAM—booting <code>20.6×</code> faster than Spring Boot 3.5 for teams standardizing on C#.</p>
      </div>
    </div>

    <h2 id="horizon">Architecture horizon toward 0.1.0</h2>
    <p>Two accepted architectural migrations target the bottlenecks observed in the <code>v0.0.11</code> baseline runs above for <code>0.1.0</code>:</p>
    <ul>
      <li><strong>Fresh 3 Unified Web Runtime on Vite 8 + Nitro v3 + Preact 11 (RFC 0017 — landed on <code>next</code>):</strong> Replaces Fresh 2 with the NetScript-owned <code>@netscript/fresh-runtime</code> single-pass SSR and standalone Nitro <code>.output/</code> pipeline. Measured on converged <code>next</code> (1-vCPU DinD Track S1): <code>1,020.4 RPS</code> (<strong>9.8×</strong> vs the <code>v0.0.11</code> Next.js 16 baseline and <strong>1.733×</strong> 1-pass vs 2-pass A/B), <code>1.10 ms</code> streaming TTFC, <code>247 ms</code> cold start, <code>176.6 MB</code> image (-60% vs Fresh 2), and <code>99</code> cold / <code>100</code> warm Lighthouse.</li>
      <li><strong>Drizzle ORM v1 + Native Drivers (RFC 0019 — in progress for <code>0.1.0</code>):</strong> Targets replacing Prisma 7's query engine overhead observed in <code>S9</code> default (<code>1,641.5 RPS</code> default vs <code>3,448.7 RPS</code> <code>pg-fast</code>) and the core CRUD steady RAM runs (<code>278–350 MiB</code>), while adding native PostgreSQL realtime views and first-class MSSQL support.</li>
    </ul>

    <h2 id="methodology">Methodology &amp; reproducibility</h2>
    <ul>
      <li><strong>Repository &amp; commit:</strong> All measurements originate from <a href="https://github.com/${
    esc(BENCHMARK_METHODOLOGY.repoSlug)
  }/tree/${esc(BENCHMARK_METHODOLOGY.commitSha)}"><code>${
    esc(BENCHMARK_METHODOLOGY.repoSlug)
  }</code></a> at verified commit <a href="https://github.com/${
    esc(BENCHMARK_METHODOLOGY.repoSlug)
  }/commit/${esc(BENCHMARK_METHODOLOGY.commitSha)}"><code>${
    esc(BENCHMARK_METHODOLOGY.commitSha)
  }</code></a> (<a href="https://github.com/${esc(BENCHMARK_METHODOLOGY.repoSlug)}/blob/${
    esc(BENCHMARK_METHODOLOGY.commitSha)
  }/REPORT.md">REPORT.md</a>).</li>
      <li><strong>Hardware &amp; isolation:</strong> ${
    esc(BENCHMARK_METHODOLOGY.hostCpu)
  }; containers run sequentially inside pinned CPU/memory cgroups behind ${
    esc(BENCHMARK_METHODOLOGY.proxy)
  }.</li>
      <li><strong>Suite scope:</strong> ${
    esc(BENCHMARK_METHODOLOGY.coreRunCounts)
  }. Enterprise <code>1/2/4 vCPU</code> probes advance in <code>25 RPS</code> increments and stop at the highest tier with <code>p99 &lt; 100 ms</code>, unexpected errors <code>&lt; 0.1%</code>, delivery <code>&gt;= 98%</code>, drops <code>&lt;= 0.5%</code>, and an unsaturated proxy/generator and drained outbox.</li>
      <li><strong>Cross-reference:</strong> Pair these runtime numbers with architecture integration scenarios in <a href="/comparisons/">Comparisons</a>, <a href="/comparisons/frontend/">Web app comparisons</a>, and <a href="/comparisons/backend/">Backend workflow comparisons</a>.</li>
    </ul>
  </div>
  <script type="module" src="/assets/docs/benchmarks.js"></script>`;
}
