// The page. Text that depends on a measurement is a data-say hook, filled from the data.
import { readFileSync } from 'node:fs';
import { NS, NX } from './figs.js';

const data = JSON.parse(readFileSync(new URL('../data.json', import.meta.url), 'utf8'));
// A name with a hyphen stays on one line in running text.
const glue = (text) => text.replace(/-(?=next|stable)/g, '-\u2060');
const NEXT = glue(data.labels[NX]), STABLE = glue(data.labels[NS]);
const BOTH = `${data.series[NX].short} and ${data.series[NS].short}`;
const I = {
  table: '<path d="M2.75 3.75h14.5v12.5H2.75zM2.75 8h14.5M2.75 12.1h14.5M8 8v8.25"/>',
  chart: '<path d="M3 16.5h14M5 16V10M10 16V4M15 16V7"/>',
  prev: '<path d="M12 5l-5 5 5 5"/>',
  next: '<path d="M8 5l5 5-5 5"/>',
  replay: '<path d="M4 4.5v4h4M4.6 8.4A6 6 0 1 1 4.2 12"/>',
};
const ic = (n, c = '') =>
  `<svg class="${c}" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5">${
    I[n]
  }</svg>`;
const say = (k, c = '') => `<span data-say="${k}"${c ? ` class="${c}"` : ''}></span>`;
const TV =
  `<button class="ib tv" type="button" data-tv aria-pressed="false" aria-label="Show as table">${
    ic('table', 't')
  }${ic('chart', 'c')}</button>`;
const seg = (name, opts, own = 1, on) =>
  `<div class="seg" role="group">${
    opts.map(([v, l, list = '']) =>
      (list && '<span class="sp">') +
      `<button type="button" data-${own ? 'own' : 'set'}="${name}" data-v="${v}"${
        own ? ` aria-pressed="${v === on}"` : ''
      }>${l}</button>${list}` + (list && '</span>')
    ).join('')
  }</div>`;
// Every list of stacks is the same native control. A change in one changes all of them.
const list = (c = '') => `<select data-vs aria-label="Compare with"${c && ` class="${c}"`}></select>`;
const chip = (k) =>
  `<span class="chip" data-chip="${k}"><svg viewBox="0 0 8 8" width="8" height="8"><path d="M0 0v8h8z" fill="currentColor"/></svg><b></b></span>`;
const plot = (fig, o = {}) =>
  `<div class="plot" data-fig="${fig}"${o.state ? ` data-state='${JSON.stringify(o.state)}'` : ''}${
    o.first ? ` data-first="${o.first}"` : ''
  } data-label="${
    (o.label || '').replace(/<span data-say="vs">.*?<\/span>/g, 'the selected stack').replace(
      /<[^>]+>/g,
      '',
    )
  }"></div>`;
const cells = (a) =>
  `<footer class="cells">${
    a.map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join('')
  }</footer>`;
// One card: title and controls, an optional figure, the chart, an optional strip of values.
const w = (c, fig, title, sub, o = {}) =>
  `<article class="w ${c} ${o.cls || 'plate'}"${
    o.link ? ' data-link' : ''
  }><header><div class="tt"><h3>${title}</h3>${sub ? `<p>${sub}</p>` : ''}</div><div class="act">${
    o.act || ''
  }${o.tv === false ? '' : TV}</div></header>${
    o.fig
      ? `<div class="fig"><b>${say(o.fig)}</b>${o.unit ? `<i>${o.unit}</i>` : ''}${
        o.chip ? chip(o.chip) : ''
      }${o.note ? `<em>${o.note}</em>` : ''}</div>`
      : ''
  }${o.row || ''}${plot(fig, { label: title, ...o })}${o.cells ? cells(o.cells) : ''}</article>`;
const WHO = [[NX, data.series[NX].short], [NS, data.series[NS].short]],
  who = (vs = 1) => seg('who', [...WHO, ...(vs ? [['vs', say('vs'), list('arrow')]] : [])], 1, NX);
const pager =
  `<div class="pager"><button type="button" class="ib" data-step="-1" aria-label="Previous framework">${
    ic('prev')
  }</button>${list()}<button type="button" class="ib" data-step="1" aria-label="Next framework">${
    ic('next')
  }</button></div>`;
const key = (a) =>
  `<div class="key">${
    a.map(([c, l]) => `<span><i style="--k:var(--x-${c})"></i>${l}</span>`).join('')
  }</div>`;
const lines = key([['sig', data.labels[NX]], ['ink', data.labels[NS]], ['c2', list('inline')], [
  'edge',
  'Other stacks',
]]);
const parts = key([['edge', 'Application'], ['c5', 'PostgreSQL'], ['c4', 'Redis'], [
  'c3',
  'OpenTelemetry Collector',
]]);
const sec = (id, h, p, body, link) =>
  `<section id="${id}"><div class="sh"><h2>${h}</h2>${
    p ? `<p>${p}</p>` : ''
  }</div><div class="grid"${link ? ' data-link' : ''}>${body}</div></section>`;
export const controls = `<div class="bar"><div class="in"><label class="cmp"><span>Compare <i>${
  data.series[NX].short
} </i>with</span><select data-vs></select></label>${
  seg('mode', [['batteries', 'Full application'], ['raw', 'Database only']], 0)
}${seg('cpu', [[1, '1 vCPU'], [2, '2 vCPU'], [4, '4 vCPU']], 0)}${
  seg('group', [['all', 'All'], ['typescript', 'TypeScript'], ['compiled', 'Compiled'], [
    'dynamic',
    'PHP, Python, Ruby',
  ]], 0)
}</div></div>`;
const C = {
  second: (c) =>
    `<article class="w ${c} slate"><header><div class="tt"><h3>One second of traffic</h3><p>${
      say('cpu')
    }, ${
      say('mode')
    }, 64 connections</p></div><div class="act"><button type="button" class="tb" data-race="1">${
      ic('replay')
    }Replay</button><button type="button" class="tb" data-race="4">Replay at ¼ speed</button>${TV}</div></header><div class="two"><div class="lead"><div class="huge">${
      say('rps')
    }</div><p class="un">requests per second, ${NEXT}</p><p class="pl">${say('place')}. ${
      say('rpsN')
    }.</p><dl><div><dt><i class="sq"></i>One square</dt><dd><span data-unit></span> requests</dd></div><div><dt><i class="sq dim"></i>Faint squares</dt><dd>only in the faster of two runs</dd></div><div data-cap><dt><i class="sq hat"></i>Hatched end</dt><dd>PostgreSQL used all its CPU</dd></div></dl><div class="ck" data-clock>1.00 s</div></div>${
      plot('second', { label: 'Requests per second by framework' })
    }</div></article>`,
  curve: (c) =>
    w(c, 'curve', 'p99 latency', BOTH, {
      fig: 'p99',
      unit: 'ms',
      chip: 'p99D',
      cls: 'plate bleed kpi',
      tv: false,
      cells: [['p50', say('p50')], ['p99.9', say('p999')]],
    }),
  clock: (c) =>
    w(c, 'clock', 'Cold start', BOTH, {
      fig: 'cold',
      unit: 'ms',
      chip: 'coldD',
      cls: 'plate kpi',
      tv: false,
      cells: [['Fastest of 15', say('coldA')], ['Slowest', say('coldB')]],
    }),
  bars: (c) =>
    w(c, 'bars', 'Idle memory', BOTH, {
      fig: 'idle',
      unit: 'MiB',
      chip: 'idleD',
      cls: 'plate kpi',
      tv: false,
      cells: [['Peak', say('peak')], ['Per MiB', say('per')]],
    }),
  ribbon: (c) =>
    w(c, 'ribbon', 'CPU time per request', BOTH, {
      fig: 'cput',
      unit: 'ms',
      chip: 'cputD',
      cls: 'plate kpi',
      tv: false,
      cells: [['Application', say('cpuA')], ['PostgreSQL', say('cpuB')]],
    }),
  duel: (c) =>
    w(c, 'duel', `${NEXT} and ${say('vs')}`, `Full application, ${say('cpu')}`, {
      fig: 'duel',
      note: say('duelN'),
      act: pager,
      first: 'Measure',
      cls: 'plate',
    }),
  radar: (c) =>
    w(c, 'radar', 'Rank on each measure', `The rim is first of ${say('stacks')} stacks`, {
      tv: false,
      cls: 'plate',
      row: key([['sig', data.labels[NX]], ['c2', list('inline')]]),
    }),
  quant: (c) =>
    w(c, 'quant', 'Latency of every stack', `Full application, ${say('cpu')}`, {
      act: seg('L', [[2, '50 req/s'], [1, '200 req/s'], [0, '64 connections']], 1, 0),
      row: `<div class="row">${
        seg(
          'op',
          [[0, 'All'], [1, 'List'], [2, 'Get'], [3, 'Create'], [4, 'Update'], [5, 'Delete']],
          1,
          0,
        )
      }<div class="grad"><span>p50</span><i></i><i></i><i></i><i></i><span>Max</span></div></div>`,
    }),
  hundred: (c) =>
    w(c + ' hun', 'hundred', 'One hundred requests', `Full application, ${say('cpu')}`, {
      tv: false,
      act: '',
      row: `<div class="row">${who()}</div>`,
    }),
  load: (c) =>
    `<article class="w ${c} well"><header><div class="tt"><h3>p99 latency as the request rate rises</h3><p>Open loop, full application, ${
      say('cpu')
    }</p></div><div class="act">${TV}</div></header><div class="side"><div><div class="fig"><b>${
      say('slo')
    }</b><i>requests per second with p99 under 100 ms</i></div>${lines}${
      plot('load', { label: 'p99 latency by request rate' })
    }</div><aside><h4>Highest rate under the limit</h4><div class="plot" data-fig="holds" data-label="Highest rate with p99 under 100 ms, by framework"></div></aside></div></article>`,
  warm: (c) =>
    w(c, 'warm', 'Throughput after a restart', 'Full application, 2 vCPU, 15-second intervals', {
      fig: 'warm',
      unit: 'req/s',
      note: say('warmN'),
      row: key([['sig', data.labels[NX]], ['c2', list('inline')]]),
      cls: 'plate bleed',
      first: 'Time after start',
    }),
  swarm: (c) =>
    w(c, 'swarm', 'Every cold start', 'Container start to first response, 1 vCPU, 15 starts each', {
      first: 'Variant',
    }),
  field: (c) =>
    w(c, 'field', 'Throughput against cost', `Full application, ${say('cpu')}, log scales`, {
      act: seg('cost', [[0, 'Memory'], [1, 'CPU time'], [2, 'p99'], [3, 'Image']], 1, 0),
      row: key([['ink', 'Square: TypeScript'], ['ink', 'Diamond: compiled'], [
        'ink',
        'Circle: PHP, Python, Ruby, Elixir',
      ]]).replace('class="key"', 'class="key shapes"'),
    }),
  dumb: (c) =>
    w(c, 'dumb', 'Idle and peak memory', `Full application, ${say('cpu')}, log scale`, {
      fig: 'per2',
      unit: 'req/s per MiB',
      note: say('per2N'),
    }),
  ring: (c) =>
    w(c, 'ring', 'CPU time of one request', `Full application, ${say('cpu')}`, {
      row: `<div class="row">${who()}</div>`,
      first: 'Component',
    }),
  stack: (c) =>
    w(c, 'stack', 'CPU time by component', `Full application, ${say('cpu')}, 64 connections`, {
      act: seg('share', [[0, 'Time'], [1, 'Share']], 1, 0),
      row: parts,
    }),
  heat: (c) =>
    w(
      c,
      'heat',
      'Latency by operation',
      `Milliseconds, full application, ${say('cpu')}, 64 connections`,
      { act: seg('pc', [[0, 'p50'], [2, 'p95'], [3, 'p99']], 1, 3) },
    ),
  flow: (c) =>
    w(c, 'flow', 'Where requests are answered', `Full application, ${say('cpu')}, 20 seconds`, {
      fig: 'hit',
      note: 'of reads come from Redis',
      act: who(0),
      tv: false,
    }),
  bump: (c) =>
    w(c, 'bump', 'Rank at each CPU budget', `Requests per second, ${say('mode')}`, {
      fig: 'rank',
      note: say('rankN'),
    }),
  facet: (c) =>
    w(c, 'facet', 'Gain from 1 to 4 vCPU', 'The dotted line is linear scaling', {
      fig: 'gain',
      note: say('gainN'),
    }),
  pages: (c) => w(c, 'pages', 'Pages per second', '1 vCPU, 16 connections', { tv: false }),
  script: (c) => w(c, 'script', 'JavaScript sent', 'One square is 1 KB', { tv: false }),
  ready: (c) => w(c, 'ready', 'Time to interactive', 'Cold load', { tv: false }),
  runtimes: (c) =>
    w(
      c,
      'runtimes',
      'One Fresh app on five runtimes',
      '1 vCPU, 16 connections. The better value is at the top of each axis.',
      {
        row: `<div class="row">${
          seg(
            'rt',
            [[0, 'Bun, compiled'], [1, 'Bun'], [2, 'Node 24'], [3, 'Node 26'], [4, 'Deno']],
            1,
            0,
          )
        }</div>`,
        first: 'Runtime',
      },
    ),
  caps: (c) =>
    w(c, 'caps', 'Features by framework', 'From the documentation of each project, December 2026', {
      cls: 'flat',
      tv: false,
      act:
        `<div class="key" style="margin:6px 0 0"><span><i style="--k:var(--x-ink)"></i>Built in</span><span><i class="pk"></i>Package</span><span><i class="cu"></i>Custom code</span><span><i class="un"></i>Not checked</span></div>`,
      row: `<div class="row only-s">${
        seg(
          'feat',
          [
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
          ].map((l, i) => [i, l]),
          1,
          3,
        )
      }</div>`,
    }),
  gauge: (c) =>
    w(c, 'gauge', 'Lighthouse performance', `${data.series[NX].short}, median of 5 cold loads`, {
      tv: false,
    }),
};
export const page =
  `<main><div class="hero"><h1>NetScript benchmarks</h1><p>Every stack runs the same order API on PostgreSQL and passes the same checks before it is timed. The full application adds authentication, validation, rate limiting, a Redis cache, an outbox and OpenTelemetry. ${STABLE} (${
    glue(data.series[NS].short)
  }) is the stable version. ${NEXT} (${
    glue(data.series[NX].short)
  }) is a prototype of the next one.</p></div>${controls}
<section id="throughput" class="first"><div class="grid">${C.second('c12')}${C.curve('c3')}${
    C.clock('c3')
  }${C.bars('c3')}${C.ribbon('c3')}</div></section>
${
    sec(
      'compare',
      'Head to head',
      'Choose any stack here, or select one in a chart. Every chart on the page follows.',
      C.duel('c7') + C.radar('c5'),
      1,
    )
  }
${
    sec(
      'latency',
      'Latency',
      'The strong part of each bar covers the fastest half of the requests. The tall mark is p99.',
      C.quant('c8') + C.hundred('c4') + C.load('c12'),
    )
  }
${
    sec(
      'start',
      'Start and warm-up',
      `${NEXT} is a compiled Bun executable. The JVM compiles its hot code under load.`,
      C.warm('c7') + C.swarm('c5'),
    )
  }
${
    sec(
      'cost',
      'Memory and CPU',
      'Requests per second against memory, CPU time, latency or image size.',
      C.field('c8') + C.dumb('c4') + C.ring('c4') + C.stack('c8'),
    )
  }
${
    sec(
      'operations',
      'Operations and cache',
      'Reads are 75% of the load. A write runs a transaction and adds an event to the outbox.',
      C.heat('c7') + C.flow('c5'),
    )
  }
${
    sec(
      'scaling',
      'Scaling',
      '1 and 2 vCPU are one and two physical cores. 4 vCPU adds the second hardware thread of both.',
      C.bump('c5') + C.facet('c7'),
    )
  }
${
    sec(
      'pages',
      'Server-side rendering',
      'One page with 50 posts, a filter and server-sent events.',
      C.pages('c3') + C.script('c3') + C.ready('c3') + C.gauge('c3'),
    )
  }
${
    sec(
      'runtimes',
      'Runtimes',
      'The same build runs on Bun, Node.js and Deno without code changes.',
      C.runtimes('c12'),
    )
  }
${
    sec(
      'features',
      'Built-in features',
      'Built in: the framework team ships and maintains it. Package: a third-party library. Custom code: the application implements it.',
      C.caps('c12'),
    )
  }
${
    sec(
      'method',
      'Method',
      'The NetScript team wrote this suite. The applications, the load generator and the result files are in <a href="https://github.com/rickylabs/laravel-framework-benchmarking-2026/tree/main/results/2026-12-netscript-010-spike">rickylabs/laravel-framework-benchmarking-2026</a>.',
      `<dl class="method c12">${
        [[
          'Hardware',
          'AMD Ryzen 7 255, 8 cores and 16 threads. The application, the data services and the load generator are pinned to separate CPU sets.',
        ], [
          'Limits',
          '2 GiB of memory. 1 and 2 vCPU are one and two physical cores. 4 vCPU adds the second hardware thread of both.',
        ], [
          'Checks',
          '13 for the database workload and 25 for the full application. A stack that fails one is not timed.',
        ], [
          'Runs',
          'Two per result. The charts show the faster run, and the first chart also marks the slower one.',
        ], [
          'Load',
          '64 closed-loop connections: 40% list, 35% get, 10% create, 10% update, 5% delete. The p99 limit uses an open loop and counts latency from the scheduled send time.',
        ], [
          'Versions',
          `${STABLE} was measured as ${data.series[NS].version}, ${NEXT} as ${
            data.series[NX].version
          }. ${data.series[NX].note} Database: ${data.database}.`,
        ]].map(([t, x]) => `<div><dt>${t}</dt><dd>${x}</dd></div>`).join('')
      }</dl>`,
    )
  }
</main>`;
export { C, sec, w };
