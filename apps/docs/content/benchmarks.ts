import receipts from '../../../docs/site/_plan/samples/benchmark-page/data.json' with {
  type: 'json',
};

interface Measurement {
  rps: number;
  p: number[];
  idle: number;
  peak: number;
  cpu: number[];
  slo: number | null;
}
type Row = [string, ...number[]];
interface Chart {
  title: string;
  columns: string[];
  rows: Row[];
  kind?: 'scatter' | 'share' | 'range' | 'bump';
}

const next = 'netscript-next';
const stable = 'netscript-stable';
const labels: Record<string, string> = receipts.labels;
const full: Record<string, Measurement> = receipts.cells['batteries.1'];
const measured = receipts.cells['batteries.1'][next];
const stacks = Object.keys(full);
const components = ['Application', 'PostgreSQL', 'Redis', 'OpenTelemetry'];
const sum = (values: number[]) => Number(values.reduce((a, b) => a + b, 0).toFixed(3));

function rank(
  title: string,
  unit: string,
  measure: (cell: Measurement) => number | null,
  ascending = false,
): Chart {
  const rows: Row[] = [];
  for (const key of stacks) {
    const value = measure(full[key]);
    if (value !== null) rows.push([labels[key], value]);
  }
  return {
    title,
    columns: ['Stack', unit],
    rows: rows.sort((a, b) => ascending ? a[1] - b[1] : b[1] - a[1]),
  };
}

function series(
  title: string,
  dimension: string,
  unit: string,
  names: string[],
  values: number[],
  kind?: 'share',
): Chart {
  return {
    title,
    columns: [dimension, unit],
    rows: names.map((name, i) => [name, values[i]]),
    kind,
  };
}

function web(title: string, unit: string, index: number, ascending = false): Chart {
  const rows: Row[] = receipts.web.map((row) => [
    labels[row[0]] ?? String(row[0]),
    Number(row[index]),
  ]);
  return {
    title,
    columns: ['Stack', unit],
    rows: rows.sort((a, b) => ascending ? a[1] - b[1] : b[1] - a[1]),
  };
}

const cold = receipts.cold;
const warm = receipts.cells['batteries.2'];
const two: Record<string, { rps: number }> = warm;
const four: Record<string, { rps: number }> = receipts.cells['batteries.4'];
const raw: Record<string, { rps: number }> = receipts.cells['raw.1'];
const cpuKeys = Object.keys(four);
const percentiles = ['p50', 'p90', 'p95', 'p99', 'p99.9', 'Maximum'];
const runtimeNames = ['Bun, compiled', 'Bun', 'Node A', 'Node B', 'Deno'];
const metrics: Chart[] = [
  rank('Throughput', 'Requests/s', (c) => c.rps),
  rank('p99 latency', 'ms', (c) => c.p[3], true),
  series('Median cold start', 'Stack', 'ms', [labels[next], labels[stable]], [
    cold['netscript-next.batteries'][7],
    cold['netscript-stable.batteries'][7],
  ]),
  rank('Idle memory', 'MiB', (c) => c.idle, true),
  rank('CPU time per request', 'ms', (c) => sum(c.cpu), true),
  {
    title: 'Database routes and full application',
    kind: 'range',
    columns: ['Stack', 'Database requests/s', 'Full requests/s'],
    rows: stacks.map((k) => [labels[k], raw[k].rps, full[k].rps]),
  },
  {
    title: 'NetScript-next among all stacks',
    columns: ['Measure', 'Rank'],
    rows: [
      ['Throughput', 1 + stacks.filter((k) => full[k].rps > measured.rps).length],
      ['p99 latency', 1 + stacks.filter((k) => full[k].p[3] < measured.p[3]).length],
      ['Idle memory', 1 + stacks.filter((k) => full[k].idle < measured.idle).length],
      ['CPU time', 1 + stacks.filter((k) => sum(full[k].cpu) < sum(measured.cpu)).length],
    ],
  },
  rank('Median latency', 'ms', (c) => c.p[0], true),
  series('NetScript-next latency', 'Percentile', 'ms', percentiles, measured.p),
  {
    title: 'NetScript-next under increasing load',
    kind: 'scatter',
    columns: ['Step', 'Requests/s', 'p99 in ms'],
    rows: measured.load.map(([rate, _, p99]) => [String(rate), rate, p99]),
  },
  rank('Highest rate with p99 below 100 ms', 'Requests/s', (c) => c.slo),
  {
    title: 'Throughput after a restart at 2 vCPU',
    kind: 'range',
    columns: ['Interval', 'ns-stable requests/s', 'ns-next requests/s'],
    rows: warm[next].warm.map((
      value,
      i,
    ) => [`${i * 15} to ${(i + 1) * 15} s`, warm[stable].warm[i], value]),
  },
  {
    title: 'Time to first response across 15 starts',
    kind: 'range',
    columns: ['Sorted start', 'ns-stable ms', 'ns-next ms'],
    rows: cold['netscript-next.batteries'].map((
      value,
      i,
    ) => [String(i + 1), cold['netscript-stable.batteries'][i], value]),
  },
  {
    title: 'Latency against throughput',
    kind: 'scatter',
    columns: ['Stack', 'Requests/s', 'p99 in ms'],
    rows: stacks.map((k) => [labels[k], full[k].rps, full[k].p[3]]),
  },
  {
    title: 'Idle and peak memory',
    kind: 'range',
    columns: ['Stack', 'Idle MiB', 'Peak MiB'],
    rows: stacks.map((k) => [labels[k], full[k].idle, full[k].peak]),
  },
  series(
    'NetScript-next CPU time per request',
    'Component',
    'ms',
    components,
    measured.cpu,
    'share',
  ),
  {
    title: 'CPU time by component',
    kind: 'range',
    columns: ['Component', 'ns-stable ms', 'ns-next ms'],
    rows: components.map((
      name,
      i,
    ) => [name, receipts.cells['batteries.1'][stable].cpu[i], measured.cpu[i]]),
  },
  series('NetScript-next p99 latency by operation', 'Operation', 'ms', [
    'List',
    'Get',
    'Create',
    'Update',
    'Delete',
  ], measured.L[0].slice(1).map((row) => row[3])),
  series(
    'NetScript-next reads over 20 seconds',
    'Cache result',
    'Requests',
    ['Redis hits', 'Redis misses'],
    measured.cache,
    'share',
  ),
  {
    title: 'Throughput rank at 1, 2 and 4 vCPU',
    kind: 'bump',
    columns: ['Stack', '1 vCPU requests/s', '2 vCPU requests/s', '4 vCPU requests/s'],
    rows: cpuKeys.map((k) => [labels[k], full[k].rps, two[k].rps, four[k].rps]),
  },
  {
    title: 'Throughput at 4 vCPU relative to 1 vCPU',
    columns: ['Stack', 'Speedup'],
    rows: cpuKeys
      .map((k): Row => [labels[k], Number((four[k].rps / full[k].rps).toFixed(2))])
      .sort((a, b) => b[1] - a[1]),
  },
  web('Server rendering', 'Pages/s', 1),
  web('JavaScript sent', 'KB', 2, true),
  web('Time to interactive', 'ms', 3, true),
  series('Lighthouse performance across five cold loads', 'Stack', 'Median out of 100', [
    labels[next],
  ], [
    receipts.lighthouse,
  ]),
  {
    title: 'One Fresh application on five runtimes',
    columns: ['Runtime', 'Pages/s'],
    rows: receipts.runtimes.map(([, pages], i) => [runtimeNames[i], Number(pages)]),
  },
];

const support: Record<string, string> = {
  f: 'Built in',
  p: 'Package',
  c: 'Custom code',
  u: 'Not checked',
};
function table(columns: string[], rows: (string | number)[][]): string {
  return [columns, columns.map(() => '---'), ...rows].map((row) => '| ' + row.join(' | ') + ' |')
    .join('\n');
}

/** Expand before parsing so that search, the article and its Markdown copy share every value. */
export function benchmarkSource(source: string): string {
  const { series, database } = receipts;
  return source.replace(
    '[versions]',
    `<!-- version-source: receipt -->\nThe team measured ${labels[stable]} as ${
      series[stable].version
    } and ${labels[next]} as ${series[next].version} on ${database}. Node A ran ${
      receipts.runtimes[2][0]
    } and Node B ran ${receipts.runtimes[3][0]}.`,
  )
    .replace(
      '[features]',
      table(
        ['Framework', ...receipts.features],
        receipts.support.map(([name, codes]) => [name, ...Array.from(codes, (c) => support[c])]),
      ),
    )
    .replace(
      /\[charts (\d+)-(\d+)\]/g,
      (_, start, end) =>
        metrics.slice(Number(start) - 1, Number(end)).map((chart) =>
          `<!-- role: figure -->\n<!-- benchmark: ${
            chart.kind ?? 'ranking'
          } -->\n${chart.title}\n\n${table(chart.columns, chart.rows)}`
        ).join('\n\n'),
    );
}
