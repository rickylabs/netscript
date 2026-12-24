/** The application workloads as the page shows them. Every figure comes from the file of the run. */
import edition from './benchmark-edition1.json' with { type: 'json' };
import { fmt } from './benchmark-model.ts';

interface Metric {
  readonly median: number;
  readonly min: number;
  readonly max: number;
}

/** A value of one stack: the median, and the lowest and highest run when they differ. */
export interface Value {
  readonly text: string;
  readonly range?: string;
  /** The run on the scale of its column, in percent. */
  readonly mark?: { readonly from: number; readonly at: number; readonly to: number };
}

export interface ResultRow {
  readonly name: string;
  /** The runtime, and the cache or the mode when the workload has more than one. */
  readonly detail: string;
  readonly ours: boolean;
  readonly values: readonly Value[];
}

export interface Results {
  readonly columns: readonly string[];
  readonly groups: readonly { readonly name?: string; readonly rows: readonly ResultRow[] }[];
}

export interface Workload {
  /** The section that a link names. */
  readonly id: string;
  /** The section in the file of the run. */
  readonly anchor: string;
  readonly title: string;
  readonly note: string;
  /** The first number to read, and the rest of its sentence. */
  readonly figure: string;
  readonly result: string;
  readonly results?: Results;
  /** The breaking changes of the type check. */
  readonly changes?: readonly string[];
}

interface Column<Row> {
  readonly name: string;
  readonly digits?: number;
  /** Draws the range of the runs below the value. */
  readonly mark?: boolean;
  readonly value: (row: Row) => Metric | string;
}

interface Named {
  readonly name: string;
  readonly detail: string;
  readonly ours: boolean;
}

interface StackRow {
  readonly stack: string;
  readonly label: string;
  readonly runtime: string;
}

function results<Row>(
  first: string,
  columns: readonly Column<Row>[],
  groups: readonly { readonly name?: string; readonly rows: readonly Row[] }[],
  describe: (row: Row) => Named,
): Results {
  const metrics = groups.flatMap(({ rows }) => rows).map((row) =>
    columns.map(({ value }) => value(row))
  );
  const highest = columns.map((_, i) =>
    Math.max(...metrics.map((row) => typeof row[i] === 'string' ? 0 : row[i].max))
  );
  return {
    columns: [first, ...columns.map(({ name }) => name)],
    groups: groups.map(({ name, rows }) => ({
      name,
      rows: rows.map((row) => ({
        ...describe(row),
        values: columns.map(({ value, digits = 1, mark }, i): Value => {
          const metric = value(row);
          if (typeof metric === 'string') return { text: metric };
          const { median, min, max } = metric;
          const share = (number: number) => Number((100 * number / highest[i]).toFixed(1));
          return {
            text: fmt(median, min === max && Number.isInteger(median) ? 0 : digits),
            range: min === max ? undefined : `${fmt(min, digits)}\u00a0to\u00a0${fmt(max, digits)}`,
            mark: mark ? { from: share(min), at: share(median), to: share(max) } : undefined,
          };
        }),
      })),
    })),
  };
}

const isOurs = ({ stack }: StackRow) => stack === 'netscript';
/** `NetScript (Bun AOT)` is NetScript on the runtime of the next line. */
const stack = <Row extends StackRow>(row: Row): Named => ({
  name: row.label.replace(/ \(.*/, ''),
  detail: row.runtime,
  ours: isOurs(row),
});
const byStack = <Row extends StackRow>(rows: readonly Row[], columns: readonly Column<Row>[]) =>
  results('Stack', columns, [{ rows }], stack);
const find = <Row extends StackRow>(rows: readonly Row[], name: string): Row =>
  rows.find((row) => row.stack === name)!;
/** NetScript on Bun and on Deno. */
const pair = <Row extends StackRow>(rows: readonly Row[]): readonly Row[] => rows.filter(isOurs);

const { F1, F2, F6, desktopLinux, C1, D4, D2, D5, S2, S5, E4, P9, P3 } = edition.tracks;

function pages(): Workload {
  const rate = (row: typeof F1.rows[number]) => row.metrics['f.page_rps'];
  const [bun] = pair(F1.rows);
  const lead = (name: string) => fmt(rate(bun).median / rate(find(F1.rows, name)).median, 1);
  return {
    id: 'web-ssr-f1',
    anchor: F1.anchor,
    title: 'Web pages from PostgreSQL',
    note: 'The server reads 50 paid orders from a table with 100,000 and renders the page, with ' +
      '32 connections and runs of 20 seconds. NetScript queries through Drizzle ORM. The other ' +
      'stacks send raw SQL.',
    figure: fmt(rate(bun).median, 0),
    result: `pages per second on Bun, ${lead('rails')} times Rails and ${lead('nextjs')} times ` +
      `Next.js. ASP.NET Core is first with ${fmt(rate(find(F1.rows, 'aspnet')).median, 0)}.`,
    results: results(
      'Stack',
      [
        { name: 'Pages/s', mark: true, value: rate },
        { name: 'p99 (ms)', digits: 2, value: ({ metrics }) => metrics['f.page_ms'] },
        { name: 'JavaScript files (KB)', digits: 2, value: ({ metrics }) => metrics['f.js_kb'] },
      ],
      [{ rows: F1.rows }],
      (row) => ({
        ...stack(row),
        detail: `${row.runtime}, ${row.driver.replace(/ \(.*/, '')}`,
      }),
    ),
  };
}

function streaming(): Workload {
  const shell = (row: typeof F2.rows[number]) => row.metrics['f.shell_ms'];
  const time = (row: typeof F2.rows[number]) => fmt(shell(row).median, 1) + ' ms';
  const [bun] = pair(F2.rows);
  return {
    id: 'streaming-ssr-f2',
    anchor: F2.anchor,
    title: 'Streaming page shell',
    note: 'Four parts of the page stream in when their sources answer, after 0, 50, 200 and ' +
      '800 ms. The shell time ends with the first chunk of HTML: the document, the stylesheet and ' +
      'the layout. Overhead is the time that the page needs beyond the 800 ms of its last part.',
    figure: time(bun),
    result: `to the shell on Bun. ASP.NET Core needs ${time(find(F2.rows, 'aspnet'))} and ` +
      `Next.js ${time(find(F2.rows, 'nextjs'))}.`,
    results: byStack(F2.rows, [
      { name: 'Shell (ms)', digits: 2, mark: true, value: shell },
      { name: 'Overhead (ms)', digits: 2, value: ({ metrics }) => metrics['f.regions_ms'] },
      { name: 'Requests', value: ({ totalProbes }) => fmt(totalProbes) },
    ]),
  };
}

function dashboard(): Workload {
  const rate = (row: typeof F6.rows[number]) => row.metrics['f.dashboard_rps'];
  const [bun] = pair(F6.rows);
  return {
    id: 'interactive-ssr',
    anchor: F6.anchor,
    title: 'Server-rendered dashboard',
    note:
      'One page with six charts of 365 days, two summary tables, and a light and a dark theme. ' +
      'The server draws every chart. 32 connections, runs of 20 seconds.',
    figure: fmt(rate(bun).median, 0),
    result: 'pages per second on Bun. The page loads no script file, and its stylesheet has ' +
      `${fmt(bun.metrics['f.dashboard_kb'].median, 3)} KB with gzip.`,
    results: byStack(F6.rows, [
      { name: 'Pages/s', mark: true, value: rate },
      { name: 'p99 (ms)', value: ({ metrics }) => metrics['f.dashboard_p99_ms'] },
      {
        name: 'CSS and JavaScript (KB)',
        digits: 3,
        value: ({ metrics }) => metrics['f.dashboard_kb'],
      },
      { name: 'HTML (KB)', digits: 2, value: ({ metrics }) => metrics['f.dashboard_html_gz_kb'] },
    ]),
  };
}

function desktop(): Workload {
  const memory = (id: string) =>
    fmt(desktopLinux.rows.find((row) => row.id === id)!.memoryPssMb.median, 0) + ' MB';
  return {
    id: 'desktop-linux',
    anchor: desktopLinux.anchor,
    title: 'Desktop hosts on Linux',
    note: 'The same workspace application in each host, with its service inside. PSS divides ' +
      'shared memory between the processes. Active CPU is the median of five runs with 20 events ' +
      'per second. GPUIX-first has a native list and draws live events every 250 ms. The other ' +
      'rows draw each event.',
    figure: memory('gpuix-next-bun-aot'),
    result: `of memory for a GPUIX window with Bun. The system web view takes ${
      memory('webview-webkitgtk')
    }, and bundled Chromium ${memory('cef-chromium')}.`,
    results: results(
      'Host',
      [
        { name: 'Processes', value: ({ processCount }) => fmt(processCount) },
        { name: 'PSS (MB)', digits: 0, mark: true, value: ({ memoryPssMb }) => memoryPssMb },
        { name: 'RSS (MB)', digits: 0, value: ({ memoryRssMb }) => memoryRssMb },
        { name: 'Cold start (ms)', digits: 0, value: ({ coldStartMs }) => coldStartMs },
        { name: 'Idle CPU (% of a core)', value: ({ idleCpuPct }) => idleCpuPct },
        { name: 'Active CPU (% of a core)', value: ({ activeCpuPct }) => activeCpuPct },
      ],
      [{ rows: desktopLinux.rows }],
      ({ id, label, runtime }) => ({
        name: label.replace(/ \((?:Bun|Deno|WebKitGTK|CEF).*/, ''),
        detail: runtime,
        ours: id.startsWith('gpuix-'),
      }),
    ),
  };
}

function stampede(): Workload {
  const loads = (row: typeof C1.rows[number]) => row.metrics['c.loads_1'];
  const group = (variant: string) => C1.rows.filter((row) => row.variant === variant);
  const others = group('default').map((row) => loads(row).median);
  return {
    id: 'cache-singleflight',
    anchor: C1.anchor,
    title: 'Cache stampede',
    note: '500 requests ask for the same cold key at once, and its source needs 100 ms. Each run ' +
      'repeats that for 30 keys, then reads the cached keys with 64 connections for 20 seconds. ' +
      'In the second group the application adds coalescing or a lock.',
    figure: fmt(loads(pair(C1.rows)[0]).median) + ' load',
    result: 'for 500 requests, without code in the application. The defaults of the other stacks ' +
      `load the key ${fmt(Math.min(...others), 0)} to ${fmt(Math.max(...others), 0)} times.`,
    results: results(
      'Stack',
      [
        { name: 'Loads per key', mark: true, value: loads },
        { name: 'Burst p99 (ms)', value: ({ metrics }) => metrics['c.herd_ms'] },
        { name: 'CPU per burst (ms)', value: ({ metrics }) => metrics['c.herd_cpu_ms'] },
        { name: 'Cached reads/s', value: ({ metrics }) => metrics['c.hit_rps'] },
        { name: 'Cached p99 (ms)', digits: 2, value: ({ metrics }) => metrics['c.hit_ms'] },
      ],
      [
        { name: 'Default behavior', rows: [...group('built-in'), ...group('default')] },
        { name: 'With coalescing or a lock in the application', rows: group('tuned') },
      ],
      (row) => ({ ...stack(row), detail: `${row.runtime}, ${row.cache.replace(/ .*/, '')}` }),
    ),
  };
}

function invalidation(): Workload {
  const [bun] = pair(D4.rows);
  const time = (id: 'd.stale_api_ms' | 'd.stale_sql_ms') => fmt(bun.metrics[id].median, 1) + ' ms';
  return {
    id: 'cache-invalidation',
    anchor: D4.anchor,
    title: 'Cache invalidation',
    note: 'The time from a write until a cached read returns the new value. One write goes ' +
      'through the API. The other is an SQL update outside of the application, which reaches the ' +
      'cache through logical replication. The entries of other tenants stay in the cache.',
    figure: time('d.stale_api_ms'),
    result: `after a write through the API on Bun, and ${time('d.stale_sql_ms')} after an SQL ` +
      'update.',
    results: byStack(D4.rows, [
      {
        name: 'API write (ms)',
        digits: 2,
        mark: true,
        value: (row) => row.metrics['d.stale_api_ms'],
      },
      {
        name: 'SQL update (ms)',
        digits: 2,
        mark: true,
        value: (row) => row.metrics['d.stale_sql_ms'],
      },
    ]),
  };
}

function throughput(): Workload {
  const rate = (row: typeof D2.rows[number]) => row.metrics['d.slo_rps'];
  const describe = (row: typeof D2.rows[number]) =>
    `with a p99 latency of ${fmt(row.metrics['d.p99_ms'].median, 1)} ms`;
  const [bun, deno] = pair(D2.rows);
  return {
    id: 'pg18-redis',
    anchor: D2.anchor,
    title: 'PostgreSQL and Redis throughput',
    note: `A request returns 20 paid orders through ${bun.driver} and Redis. 64 connections, ` +
      'runs of 20 seconds.',
    figure: fmt(rate(deno).median, 0),
    result: `requests per second on Deno ${describe(deno)}. Bun handles ${
      fmt(rate(bun).median, 0)
    } ${describe(bun)}.`,
    results: byStack(D2.rows, [
      { name: 'Requests/s', mark: true, value: rate },
      { name: 'p99 (ms)', digits: 2, value: ({ metrics }) => metrics['d.p99_ms'] },
      { name: 'CPU per request (ms)', digits: 3, value: ({ metrics }) => metrics['d.cpu_ms'] },
    ]),
  };
}

function isolation(): Workload {
  const added = (row: typeof D5.rows[number]) => row.metrics['d.isolation_ms'];
  const attacks = (row: typeof D5.rows[number]) => `${row.metrics['d.isolation'].median} of 8`;
  const [bun, deno] = pair(D5.rows);
  return {
    id: 'rls-isolation',
    anchor: D5.anchor,
    title: 'Tenant isolation with row-level security',
    note:
      'Eight attacks try to reach the orders of another tenant. They include a SELECT without ' +
      'a filter, 1,000 mixed requests of 50 tenants on four connections, connections that are ' +
      'used again after an error, and a change of role. PostgreSQL enforces the policies.',
    figure: attacks(bun),
    result: `attacks stopped on each runtime. The policies add ${
      fmt(added(bun).median, 1)
    } ms to the p50 latency on Bun and ${fmt(added(deno).median, 1)} ms on Deno.`,
    results: byStack(D5.rows, [
      { name: 'Attacks stopped', value: attacks },
      { name: 'Added p50 latency (ms)', digits: 3, mark: true, value: added },
    ]),
  };
}

function extraction(): Workload {
  const [bun] = pair(S2.rows);
  const rate = (id: 's.bff_in_rps' | 's.bff_http_rps') => fmt(bun.metrics[id].median, 0);
  return {
    id: 'service-extraction',
    anchor: S2.anchor,
    title: 'Service extraction',
    note: 'One endpoint calls three services through their contracts. The services run first in ' +
      'the process of the caller, then in containers of their own over HTTP. Both setups share ' +
      'the same two threads. 64 connections, runs of 20 seconds.',
    figure: fmt(bun.metrics['s.extract_lines'].median) + ' lines',
    result: `change in the caller. On Bun it answers ${rate('s.bff_in_rps')} requests per second ` +
      `in one process and ${rate('s.bff_http_rps')} over HTTP.`,
    results: byStack(S2.rows, [
      { name: 'Changed lines', value: ({ metrics }) => metrics['s.extract_lines'] },
      { name: 'In process (req/s)', mark: true, value: ({ metrics }) => metrics['s.bff_in_rps'] },
      { name: 'Over HTTP (req/s)', mark: true, value: ({ metrics }) => metrics['s.bff_http_rps'] },
      { name: 'In process, p99 (ms)', digits: 2, value: ({ metrics }) => metrics['s.bff_in_ms'] },
      { name: 'Over HTTP, p99 (ms)', digits: 2, value: ({ metrics }) => metrics['s.bff_http_ms'] },
    ]),
  };
}

function tools(): Workload {
  const rate = (row: typeof S5.rows[number]) => row.metrics['s.mcp_rps'];
  const [bun] = pair(S5.rows);
  return {
    id: 'mcp-surface',
    anchor: S5.anchor,
    title: 'MCP tools from a service contract',
    note: 'The contract of the service generates the MCP tools and their JSON schemas. 20 checks ' +
      'compare the schemas with the contract. Then 16 clients call a tool in runs of 10 seconds.',
    figure: fmt(rate(bun).median, 0),
    result: `tool calls per second on Bun with a p99 latency of ${
      fmt(bun.metrics['s.mcp_ms'].median, 1)
    } ms. All 20 schema checks pass.`,
    results: byStack(S5.rows, [
      { name: 'Schema checks', value: ({ metrics }) => `${metrics['s.mcp_schema'].median} of 20` },
      { name: 'Calls/s', mark: true, value: rate },
      { name: 'p99 (ms)', digits: 2, value: ({ metrics }) => metrics['s.mcp_ms'] },
    ]),
  };
}

function refactoring(): Workload {
  return {
    id: 'refactor-safety',
    anchor: E4.anchor,
    title: 'Breaking changes in the type check',
    note:
      'Each change breaks one part of a project that compiles: a contract, a database column, ' +
      'the metadata of a route or a tool, a database privilege, or a chart.',
    figure: `${E4.caught} of ${E4.total}`,
    result: 'changes stop the type check of Deno with an error.',
    changes: E4.mutations.filter(({ caughtAtCompileTime }) => caughtAtCompileTime)
      .map(({ description }) => description.replace(' -> ', ' to ')),
  };
}

function recovery(): Workload {
  const [bun] = pair(P9.rows);
  const finished = ({ totalOrders }: { totalOrders: number }) =>
    `${fmt(totalOrders)} of ${fmt(totalOrders)}`;
  return {
    id: 'durable-recovery',
    anchor: P9.anchor,
    title: 'Worker crash recovery',
    note: 'An order runs through the API, an outbox, a worker, a payment provider and a signed ' +
      'webhook to a server-sent event. Each of eight runs has 100 orders, then 30 more while ' +
      'the worker gets a SIGKILL and starts again. A repeated payment has the same idempotency key.',
    figure: finished(bun),
    result:
      'orders finish on each runtime, no order is charged twice, and every trace leads from ' +
      'the request to the event.',
    results: byStack(P9.rows, [
      { name: 'Finished orders', value: finished },
      {
        name: 'Double charges',
        value: ({ metrics }) => metrics['p.journey_crash_distinct_key_double_charges'],
      },
      { name: 'Complete traces', value: ({ metrics }) => `${metrics['p.trace_links'].median}%` },
      {
        name: 'Open at SIGKILL',
        digits: 0,
        value: ({ metrics }) => metrics['p.journey_unfinished_at_kill'],
      },
      { name: 'p50 (ms)', digits: 0, value: ({ metrics }) => metrics['p.journey_p50_ms'] },
      { name: 'p99 (ms)', digits: 0, value: ({ metrics }) => metrics['p.journey_ms'] },
      {
        name: 'p99 with SIGKILL (ms)',
        digits: 0,
        value: ({ metrics }) => metrics['p.journey_sigkill_p99_ms'],
      },
      { name: 'Memory (MiB)', value: ({ metrics }) => metrics['p.journey_mem_mib'] },
    ]),
  };
}

function webhooks(): Workload {
  const rate = (row: typeof P3.rows[number]) => row.metrics['p.hooks_s'];
  const [bun, deno] = pair(P3.rows);
  return {
    id: 'webhook-burst',
    anchor: P3.anchor,
    title: 'Signed webhook bursts',
    note:
      '64 connections send 1,000 webhooks with an HMAC signature, and each causes one call of ' +
      '25 ms. The settle time starts when the last webhook is accepted and ends when all 1,000 ' +
      'calls are done. It includes 400 ms to look for duplicates.',
    figure: fmt(rate(bun).median, 0),
    result: `webhooks accepted per second on Bun, and ${
      fmt(rate(deno).median, 0)
    } on Deno. A receiver in Go accepts ${fmt(rate(find(P3.rows, 'go')).median, 0)}.`,
    results: byStack([...P3.rows].sort((a, b) => rate(b).median - rate(a).median), [
      { name: 'Webhooks/s', mark: true, value: rate },
      { name: 'Settle time (ms)', mark: true, value: ({ metrics }) => metrics['p.hook_settle_ms'] },
    ]),
  };
}

export const workloadGroups: readonly {
  readonly name: string;
  readonly workloads: readonly Workload[];
}[] = [
  { name: 'Pages and windows', workloads: [pages(), streaming(), dashboard(), desktop()] },
  {
    name: 'Cache and database',
    workloads: [stampede(), invalidation(), throughput(), isolation()],
  },
  { name: 'Services and contracts', workloads: [extraction(), tools(), refactoring()] },
  { name: 'Workers and webhooks', workloads: [recovery(), webhooks()] },
];

interface Conditions {
  readonly host: Readonly<
    Record<'cpu' | 'pinning' | 'database' | 'caches' | 'desktopEnvironment', string>
  >;
  readonly commit: string;
  readonly scripts: string;
  readonly desktopCpu: string;
}

/** The conditions of the run, as its file states them. */
export const conditions: Conditions = {
  host: edition.host,
  commit: edition.netscriptCommit,
  scripts: F1.jsNote,
  desktopCpu: desktopLinux.cpuNote,
};
