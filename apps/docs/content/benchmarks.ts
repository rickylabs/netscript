import receipts from '../../../docs/site/_plan/samples/benchmark-page/data.json' with {
  type: 'json',
};
import {
  cacheLinks,
  comparison,
  components,
  defaults,
  fmt,
  next,
  operations,
  percentiles,
  runtimeAxes,
  runtimeUnits,
  stable,
  support,
  type Table,
} from './benchmark-model.ts';
export { receipts };

function figure(title: string, [columns, ...rows]: Table) {
  return '<!-- role: figure -->\n' + title + '\n\n' +
    [columns, columns.map(() => '---'), ...rows].map((row) =>
      '| ' + row.map((v) => typeof v === 'number' ? fmt(v) : v).join(' | ') + ' |'
    ).join('\n');
}
/** Build the static manual and search index from the same comparison as the initial HTML. */
export function benchmarkSource(source: string): string {
  const { database, series, web, runtimes, features } = receipts;
  const { stacks, metrics, vs, picks, label, cold, warm, scaled, rank, cells } = comparison(
    receipts,
    defaults,
  );
  const ns = cells[next];
  const sections: Record<string, string[]> = {
    traffic: [
      figure('One second of traffic, full application, 2 vCPU, 64 connections', [
        [
          'Stack',
          'Requests/s',
          'Slowest run',
          'p99 ms',
          'Idle MiB',
          'Peak MiB',
          'CPU ms/request',
          'Image MiB',
        ],
        ...stacks.map(
          (s) => [
            s.name,
            s.rps,
            s.runs ? Math.min(...s.runs) : 'no repeat run',
            s.p[3],
            s.idle,
            s.peak,
            s.values[4]!,
            s.img!,
          ],
        ),
      ]),
      figure('Cold start at 1 vCPU, full application', [
        ['Stack', 'Median ms'],
        ...cold.slice(0, 2).map((c) => [c.name, c.values[7]]),
      ]),
    ],
    head: [
      figure(label(next) + ' vs. ' + label(vs), [
        ['Measure', label(next), label(vs)],
        ...metrics.map((m) => [
          m.name,
          ...[next, vs].map((id) => fmt(stacks.find((s) => s.id === id)!.values[m.i]!) + m.unit),
        ]),
      ]),
      figure('Rank on each measure', [
        ['Measure', ...picks.map(label)],
        ...metrics.map((m) => [m.name, ...picks.map((id) => rank(id, m.i))]),
      ]),
    ],
    latency: [
      figure('Latency of every stack in milliseconds', [
        ['Stack', ...percentiles],
        ...stacks.map((s) => [s.name, ...s.p]),
      ]),
      figure('One hundred requests, ns-next', [
        ['Requests', 'Up to (ms)'],
        ...[50, 40, 5, 4, 1].map((n, i) => [n, ns.p[i === 4 ? 5 : i]]),
      ]),
      figure('p99 latency as the request rate rises', [
        ['Stack', 'Requests/s', 'p99 ms'],
        ...stacks.flatMap((s) => s.load!.map(([rate, , p]) => [s.name, rate, p])),
      ]),
      figure('Highest rate under the limit', [
        ['Stack', 'Requests/s at p99 ≤ 100 ms'],
        ...stacks.map((s) => [s.name, s.slo!]),
      ]),
    ],
    start: [
      figure('Throughput after a restart', [
        ['Stack', 'Interval ending (s)', 'Requests/s'],
        ...stacks.flatMap((s) => warm[s.id].warm!.map((v, i) => [s.name, 15 * (i + 1), v])),
      ]),
      figure('Every cold start in milliseconds at 1 vCPU', [[
        'Stack',
        ...cold[0].values.map((_, i) => i + 1),
      ], ...cold.map((c) => [c.name, ...c.values])]),
    ],
    cost: [
      figure('Throughput against cost and idle and peak memory', [[
        'Stack',
        'Requests/s',
        'Idle MiB',
        'Peak MiB',
        'Requests/s per MiB',
      ], ...stacks.map((s) => [s.name, s.rps, s.idle, s.peak, s.rps / s.peak])]),
      figure('CPU time of one request by component in milliseconds', [
        ['Stack', ...components],
        ...stacks.map((s) => [s.name, ...s.cpu!]),
      ]),
    ],
    operations: [
      figure('Latency by operation, p99 in milliseconds', [
        ['Stack', ...operations],
        ...stacks.map((s) => [
          s.name,
          ...s.L![0]!.slice(1).map((row) => row[3]),
        ]),
      ]),
      figure('Cache requests', [
        ['Stack', 'From', 'To', 'Requests'],
        ...[next, stable].flatMap((id) =>
          cacheLinks(cells[id]).map((l) => [label(id), l.from, l.to, l.value])
        ),
      ]),
    ],
    scaling: [
      figure('Rank at each CPU budget and gain from 1 to 4 vCPU', [[
        'Stack',
        '1 vCPU req/s',
        '2 vCPU req/s',
        '4 vCPU req/s',
        'Gain',
      ], ...scaled.map((s) => [s.name, ...s.history, fmt(s.gain, 1) + '×'])]),
    ],
    web: [
      figure('Server-side rendering, 1 vCPU, 16 connections', [[
        'Stack',
        'Pages per second',
        'JavaScript sent (KB)',
        'Time to interactive (ms)',
      ], ...web.map(([id, ...v]) => [label(String(id)), ...v])]),
      figure('Lighthouse performance', [['Stack', 'Score out of 100'], [
        'ns-next',
        receipts.lighthouse,
      ]]),
    ],
    runtimes: [
      figure('One Fresh app on five runtimes', [
        ['Runtime', ...runtimeAxes],
        ...runtimes.map(([name, ...values]) => [
          name,
          ...values.map((v, i) => fmt(Number(v)) + runtimeUnits[i]),
        ]),
      ]),
    ],
    features: [
      figure('Features by framework, December 2026', [
        ['Framework', ...features, 'Built in'],
        ...receipts.support.map(([name, codes]) => [
          name,
          ...Array.from(codes, (c) => support[c]),
          codes.split('f').length - 1,
        ]),
      ]),
    ],
  };
  return source.replace(
    '[versions]',
    '<!-- version-source: receipt -->\n**Versions** The team measured NetScript-stable as ' +
      series[stable].version + ' and NetScript-next as ' + series[next].version + '. Both used ' +
      database + '.',
  ).replace(/^\[(\w+)\]$/gm, (token, key) => sections[key]?.join('\n\n') ?? token);
}
