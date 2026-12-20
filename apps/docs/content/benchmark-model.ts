/** Fields common to both suites. Only full application receipts include service costs and ramps. */
export interface Cell {
  rps: number;
  p: number[];
  idle: number;
  peak: number;
  runs?: number[];
  cap?: number;
  cpu?: number[];
  img?: number;
  slo?: number;
  load?: number[][];
  L?: (number[][] | null)[];
  warm?: number[];
  n?: number[];
  cache?: number[];
}
export interface Receipts {
  labels: Record<string, string>;
  cells: Record<string, Record<string, Cell>>;
  cold: Record<string, number[]>;
  web: (string | number)[][];
  runtimes: (string | number)[][];
  features: string[];
  support: string[][];
  lighthouse: number;
}
export const next = 'netscript-next', stable = 'netscript-stable';
export const modes: string[] = ['Full application', 'Database only'],
  cpus: number[] = [1, 2, 4],
  groups: string[] = ['All', 'TypeScript', 'Compiled', 'PHP, Python, Ruby, Elixir'];
export const operations: string[] = ['List', 'Get', 'Create', 'Update', 'Delete'];
export const components: string[] = ['Application', 'PostgreSQL', 'Redis', 'OpenTelemetry'];
export const support: Record<string, string> = {
  f: 'Built in',
  p: 'Package',
  c: 'Custom code',
  u: 'Not checked',
};
export const runtimeAxes: string[] = [
  'Pages per second',
  'p99 latency',
  'Idle memory',
  'Peak memory',
  'Cold start',
  'Image size',
];
export const runtimeUnits: string[] = ['', ' ms', ' MiB', ' MiB', ' ms', ' MB'];
export const percentiles: string[] = ['p50', 'p90', 'p95', 'p99', 'p99.9', 'Max'];
export const sum = (a: number[]): number => Number(a.reduce((x, y) => x + y, 0).toFixed(3));
export const fmt = (value: number, digits?: number): string =>
  value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits ?? 3,
  });
export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return n + 'th';
  return n + (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
}
export function family(id: string): number {
  if (
    ['express-prisma', 'nestjs', 'nextjs', 'fastify-prisma', 'adonis', next, stable].includes(id)
  ) return 1;
  if (
    ['go-gin-gorm', 'dotnet-minimal', 'spring', 'axum-seaorm', 'ktor', 'quarkus']
      .includes(id)
  ) return 2;
  return 3;
}
export const defaults = { mode: 'batteries', cpu: 2, group: 0, vs: 'spring' };
export type Selection = typeof defaults;
const codes = ['all', 'typescript', 'compiled', 'php-python-ruby'];
export function fromUrl(query: URLSearchParams): Selection {
  const cpu = Number(query.get('cpu'));
  return {
    mode: query.get('mode') === 'raw' ? 'raw' : 'batteries',
    cpu: cpus.includes(cpu) ? cpu : 2,
    group: Math.max(0, codes.indexOf(query.get('group') ?? '')),
    vs: query.get('vs') ?? defaults.vs,
  };
}
export function query(s: Selection): string {
  return '?' +
    new URLSearchParams({ vs: s.vs, cpu: String(s.cpu), mode: s.mode, group: codes[s.group] });
}
export const measures: string[] = [
  'Requests per second',
  'Requests per second, p99 ≤ 100 ms',
  'p50 latency',
  'p99 latency',
  'CPU time per request',
  'Idle memory',
  'Peak memory',
  'Container image',
];
export const units: string[] = ['', '', ' ms', ' ms', ' ms', ' MiB', ' MiB', ' MiB'];
export function comparison(data: Receipts, state: Selection): Model {
  const { mode, cpu, group } = state;
  const full = mode === 'batteries';
  const cells = data.cells[mode + '.' + cpu];
  const ids = Object.keys(cells).filter((id) =>
    !group || family(id) === group || id === next || id === stable
  ).sort((a, b) => cells[b].rps - cells[a].rps);
  const rivals = ids.filter((id) => id !== next && id !== stable);
  const vs = rivals.includes(state.vs) ? state.vs : rivals[0];
  const label = (id: string) => data.labels[id] ?? id;
  const values = (
    c: Cell,
  ) => [c.rps, c.slo, c.p[0], c.p[3], c.cpu && sum(c.cpu), c.idle, c.peak, c.img];
  const metrics = measures.flatMap((name, i) =>
    values(cells[next])[i] === undefined ? [] : [{ name, i, unit: units[i], higher: i < 2 }]
  );
  const stacks = ids.map((id) => ({
    ...cells[id],
    id,
    name: label(id),
    values: values(cells[id]),
  }));
  const rank = (id: string, i: number) => {
    const v = values(cells[id])[i]!;
    return 1 + stacks.filter((s) => i < 2 ? s.values[i]! > v : s.values[i]! < v).length;
  };
  const scaled = stacks.filter((s) => data.cells[mode + '.4'][s.id]).map((s) => {
    const history = cpus.map((n) => data.cells[mode + '.' + n][s.id].rps);
    return { ...s, history, gain: history[2] / history[0] };
  });
  const warm = data.cells['batteries.2'];
  const cold = [mode, full ? 'raw' : 'batteries'].flatMap((m) =>
    [next, stable].map((id) => ({
      name: (id === next ? 'ns-next' : 'ns-stable') + ', ' + modes[+(m === 'raw')],
      values: data.cold[id + '.' + m],
      tone: id === next ? 1 as const : 2 as const,
    }))
  );
  const picks = [next, stable, vs];
  return {
    cells,
    stacks,
    ids,
    rivals,
    vs,
    picks,
    label,
    rank,
    metrics,
    scaled,
    warm,
    cold,
    full,
    values,
    context: modes[+!full] + ', ' + cpu + ' vCPU',
  };
}
export interface Stack extends Cell {
  id: string;
  name: string;
  values: (number | undefined)[];
}
export interface Model {
  cells: Record<string, Cell>;
  stacks: Stack[];
  ids: string[];
  rivals: string[];
  vs: string;
  picks: string[];
  label: (id: string) => string;
  rank: (id: string, i: number) => number;
  metrics: { name: string; i: number; unit: string; higher: boolean }[];
  scaled: (Stack & { history: number[]; gain: number })[];
  warm: Record<string, Cell>;
  cold: { name: string; values: number[]; tone: 1 | 2 }[];
  full: boolean;
  values: (c: Cell) => (number | undefined)[];
  context: string;
}
export type Table = (string | number)[][];
export function cacheLinks(c: Cell): { from: string; to: string; value: number }[] {
  if (!c.cache || !c.n) return [];
  const [hits, misses] = c.cache, writes = sum(c.n.slice(2));
  return [
    ['All requests', 'Reads', hits + misses],
    ['All requests', 'Writes', writes],
    ['Reads', 'Redis', hits],
    ['Reads', 'PostgreSQL', misses],
    ['Writes', 'PostgreSQL', writes],
  ].map(([from, to, value]) => ({ from: String(from), to: String(to), value: Number(value) }));
}
