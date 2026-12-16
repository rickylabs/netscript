import { capabilities } from './capabilities.ts';
// Build the offline dashboard. Application manifests describe design choices.
// Only the protocol-specific results index can supply comparative measurements.
import {
  CORE_MYSQL_AND_PG_FRAMEWORKS,
  ENTERPRISE_SLO_SERIES,
  SUBSYSTEM_PANELS,
} from '../../docs/site/comparisons/_benchmarks-data.ts';

const profiles = { raw: 'crud/1.0.0', batteries: 'batteries/1.0.0' } as const;
export const protocol = '2.2.0';
type Mode = keyof typeof profiles;
type Feature = { by: 'first-party' | 'third-party' | 'mixed' | 'custom'; what: string };
type Stat = {
  median: number | null;
  min: number | null;
  max: number | null;
  trials: number;
  failedTrials: number;
  invalidTrials: number;
};
type Metrics = Record<string, Stat | Record<string, Stat> | null>;
type Cpu = {
  cohort: string | null;
  repeatedStarts?: {
    coldMs: Omit<Stat, 'failedTrials' | 'invalidTrials'>;
    warmMs: Omit<Stat, 'failedTrials' | 'invalidTrials'>;
    failedBlocks: number;
    receipts: string[];
  } | null;
  status: string;
  faults?: { receipt: string; reason: string }[];
  receipts: {
    path: string;
    status: string;
    evidence: string;
    fault?: string | null;
    warmupSec?: number;
  }[];
  plans?: { blocks: number; planSha256: string }[];
  metrics: (Metrics & { capacityBounds?: { resolved: boolean }[] }) | null;
};
type ModeResult = {
  workload: string;
  status: string;
  conformance?: {
    passed: boolean;
    current: boolean;
    receipt: string;
    imageId: string;
    sourceSha256: string;
    sqlStatementsPerRequestAt50Rps?: number;
  };
  vcpu?: Record<string, Cpu>;
};
export type Matrix = {
  schemaVersion: string;
  generatedAt?: string;
  protocol: string;
  database: string;
  cohorts: { id: string }[];
  workloads: typeof profiles;
  targets: {
    language: string;
    variants: {
      batteries?: Record<string, Feature>;
      tuning?: string[];
      id: string;
      variant: string;
      label: string;
      runtime: string;
      dataLayer: { name: string; kind: string };
      modes: Record<Mode, ModeResult>;
    }[];
  }[];
};
const features = ['validation', 'auth', 'rateLimit', 'cache', 'durability', 'observability'];

function archive() {
  const scale = ENTERPRISE_SLO_SERIES.filter((x) => ['default', 'optin'].includes(x.variant))
    .map(({ variant, coreSlos }) => ({ variant, rows: coreSlos }));
  const join = SUBSYSTEM_PANELS.find((x) => x.id === 's9')!.peers.filter((x) =>
    /^(netscript|nestjs|encore)-s9 /.test(x.stack)
  );
  const deployment = CORE_MYSQL_AND_PG_FRAMEWORKS.filter((x) =>
    ['netscript-pg', 'netscript-compiled-pg'].includes(x.id)
  )
    .map(({ id, coldStartP50Ms, coldStartP95Ms, idleRamMiB, steadyRamMiB, imageMB }) => ({
      id,
      coldStartP50Ms,
      coldStartP95Ms,
      idleRamMiB,
      steadyRamMiB,
      imageMB,
    }));
  return { scale, join, deployment };
}

export function validateStat(s: Stat | null | undefined, count: number): number[] | null {
  return s && s.failedTrials === 0 && s.invalidTrials === 0 &&
      s.median !== null && s.min !== null && s.max !== null &&
      Number.isSafeInteger(count) && count > 0 && s.trials === count &&
      [s.min, s.median, s.max].every((n) =>
        typeof n === 'number' && Number.isFinite(n) && n >= 0
      ) &&
      s.min <= s.median && s.median <= s.max
    ? [s.median, s.min, s.max]
    : null;
}
type StepIssues = Partial<Record<50 | 200, 'latency-limit' | 'failed' | 'invalid'>>;
function cellValues(cpu: Cpu, app: string) {
  const confirmed = cpu.status === 'accepted';
  if (!confirmed && cpu.status !== 'measured' || !cpu.metrics) return;
  const receipts = cpu.receipts.filter((r) =>
    r.evidence === (confirmed ? 'confirmation' : 'screening')
  );
  const count = confirmed ? cpu.plans?.[0]?.blocks : receipts.length;
  if (
    !count || confirmed && (count < 8 || !cpu.plans?.[0].planSha256) ||
    new Set(receipts.filter((r) => r.path && r.status === 'complete').map((r) => r.path)).size <
      count
  ) return;
  // The first 2.2.0 exports predate fault annotations. Do not reintroduce the
  // withdrawn Spring measurements if an older snapshot is imported again.
  const shortWarmup = app === 'spring' && cpu.cohort === 'cohort-20261215T2003' &&
    receipts.some((r) => (r.warmupSec ?? 0) < 300);
  const retesting = shortWarmup || !!cpu.faults?.length || receipts.some((r) => !!r.fault);
  const values: Record<string, number[]> = {};
  function keep(key: string, s?: Stat | null) {
    if (retesting && !/^(coldReadyMs$|warmReadyMs$|starts\.|imageBytes\.)/.test(key)) return;
    const value = validateStat(s, count!);
    if (value) values[key] = value;
  }
  const issues: StepIssues = {};
  if (!retesting) {
    for (const rate of [50, 200] as const) {
      const latency = cpu.metrics['p99MsAt' + rate + 'Rps'] as Stat | null;
      if (!latency) continue;
      if (latency.invalidTrials) issues[rate] = 'invalid';
      else if (latency.failedTrials) {
        // The protocol retains latency only when every answer was correct.
        // The limit is based on the exact count, not a rounded p99 reading.
        issues[rate] = latency.trials === count && latency.median !== null
          ? 'latency-limit'
          : 'failed';
      }
    }
  }
  for (
    const key of [
      'throughput64Rps',
      'answersInWindowAt64Connections',
      'idleCpuPctOfOneCore',
      'p50MsAt64Connections',
      'p99MsAt64Connections',
      'p50MsAt50Rps',
      'p99MsAt50Rps',
      'p50MsAt200Rps',
      'p99MsAt200Rps',
      'coldReadyMs',
      'warmReadyMs',
      'cacheHitRatioAt200Rps',
    ]
  ) {
    keep(key, cpu.metrics[key] as Stat);
  }
  // The 64-connection test has no latency ceiling. A rate alone is misleading.
  if (!values.p99MsAt64Connections) delete values.throughput64Rps;
  // Repeated cold and warm starts are a separate experiment from the load trials.
  const starts = cpu.repeatedStarts;
  if (
    starts?.failedBlocks === 0 && starts.receipts.length > 0 &&
    starts.receipts.every(Boolean) && new Set(starts.receipts).size === starts.receipts.length
  ) {
    for (const name of ['coldMs', 'warmMs'] as const) {
      const stat = starts[name];
      if (!stat || stat.trials !== 30) continue;
      const range = validateStat({ ...stat, failedTrials: 0, invalidTrials: 0 }, 30);
      if (range) values['starts.' + name] = range;
    }
  }
  const bounds = cpu.metrics.capacityBounds;
  if (bounds?.length === count && bounds.every((b) => b.resolved === true)) {
    keep('capacityRps', cpu.metrics.capacityRps as Stat);
  }
  for (
    const key of [
      'cpuMsPerRequestAt50Rps',
      'cpuMsPerRequestAt200Rps',
      'idleMemoryBytes',
      'peakMemoryBytes',
      'imageBytes',
    ]
  ) {
    const group = cpu.metrics[key] as Record<string, Stat>;
    const scopes = ['deployment', 'withRedis', 'total'];
    if (key.startsWith('cpuMsPerRequestAt')) scopes.push('db', 'redis', 'otel', 'window', 'tail');
    for (const scope of scopes) {
      keep(key + '.' + scope, group?.[scope]);
    }
  }
  if (retesting || Object.keys(values).length) {
    return {
      stage: confirmed ? 'confirmation' : 'screening',
      count,
      values,
      retesting: retesting || undefined,
      issues: Object.keys(issues).length ? issues : undefined,
    };
  }
  return undefined;
}
type Cell = {
  id: string;
  label: string;
  dataLayer: string;
  driverOnly: boolean;
  startupNote?: string;
  retesting?: boolean;
  issues?: StepIssues;
  variant: string;
  mode: Mode;
  cpu: string;
  stage: string;
  cohort: string;
  count: number;
  values: Record<string, number[]>;
  sql?: number;
};
export function measurements(index: Matrix, track: 'released' | 'preview' = 'released'): Cell[] {
  if (
    index.schemaVersion !== protocol || index.protocol !== protocol ||
    index.database !== 'PostgreSQL 18' ||
    (Object.keys(profiles) as Mode[]).some((k) => index.workloads[k] !== profiles[k])
  ) throw Error('Unrecognized or withdrawn measurement protocol');
  const cohorts = new Set(index.cohorts.map((c) => c.id));
  if (cohorts.size !== index.cohorts.length) throw Error('Ambiguous measurement cohort');
  const cells = [];
  for (
    const v of new Map(index.targets.flatMap((t) => t.variants.map((v) => [v.id, v] as const)))
      .values()
  ) {
    if (
      track === 'preview'
        ? v.variant !== 'preview' || v.id !== 'netscript-preview'
        : v.variant !== 'default' && v.variant !== 'tuned'
    ) continue;
    for (const mode of Object.keys(profiles) as Mode[]) {
      const m = v.modes[mode], c = m?.conformance;
      if (
        m?.workload !== profiles[mode] || !['measured', 'accepted'].includes(m.status) ||
        c?.passed !== true || c.current !== true || !c.receipt || !c.imageId || !c.sourceSha256
      ) continue;
      for (const n of ['1', '2', '4']) {
        const cpu = m.vcpu?.[n];
        if (!cpu?.cohort || !cohorts.has(cpu.cohort)) continue;
        const data = cellValues(cpu, v.id);
        if (data) {
          if (!v.dataLayer?.name?.trim() || !v.dataLayer.kind) {
            throw Error('Missing data layer for ' + v.id);
          }
          cells.push({
            id: v.id,
            label: v.label,
            dataLayer: v.dataLayer.name,
            driverOnly: v.dataLayer.kind === 'driver',
            // This launch configuration was confirmed for this cohort only.
            startupNote: v.id === 'spring' && cpu.cohort === 'cohort-20261215T2003'
              ? 'Spring Boot used an extracted JAR on a standard JRE. Class data sharing or an AOT cache could shorten startup. Neither was enabled.'
              : undefined,
            variant: v.variant,
            mode,
            cpu: n,
            cohort: cpu.cohort,
            ...data,
            sql: !data.retesting && Number.isFinite(c.sqlStatementsPerRequestAt50Rps)
              ? c.sqlStatementsPerRequestAt50Rps
              : undefined,
          });
        }
      }
    }
  }
  return cells.sort((a, b) => a.label.localeCompare(b.label, 'en'));
}

function implementations(index: Matrix) {
  const seen = new Set<string>();
  const apps = [];
  for (const { language, variants } of index.targets) {
    for (const { id, label, variant, runtime, dataLayer, batteries, tuning, modes } of variants) {
      if (
        seen.has(id) || !batteries || variant === 'preview' ||
        ['unsupported', 'planned'].includes(modes.batteries.status)
      ) continue;
      if (
        !features.every((key) =>
          batteries[key]?.what &&
          ['first-party', 'third-party', 'mixed', 'custom'].includes(batteries[key].by)
        )
      ) throw Error('Check ' + id);
      apps.push({
        id,
        label,
        language,
        variant,
        runtime,
        dataLayerName: dataLayer.name,
        tuning,
        features: features.map((k) => [batteries[k].by, batteries[k].what]),
      });
      seen.add(id);
    }
  }
  if (!apps.some((a) => a.id === 'netscript') || !apps.some((a) => a.id === 'laravel-fpm')) {
    throw Error('Incomplete implementation directory');
  }
  return apps.sort((a, b) => a.label.localeCompare(b.label, 'en'));
}
export function embed(page: string, data: unknown): string {
  const json = JSON.stringify(data).replaceAll('<', '\\u003c');
  const marker = /<script id="report" type="application\/json">[\s\S]*?<\/script>/;
  if (!marker.test(page)) throw Error('Missing report slot');
  return page.replace(
    marker,
    () => '<script id="report" type="application/json">' + json + '</script>',
  );
}
if (import.meta.main) {
  const [path] = Deno.args;
  if (!path) throw Error('Supply the protocol 2.2.0 results index');
  const dest = 'docs/presentation/tour/benchmarks.html';
  const page = await Deno.readTextFile(dest);
  const index: Matrix = JSON.parse(await Deno.readTextFile(path));
  const cells = measurements(index);
  const preview = measurements(index, 'preview');
  if (!index.generatedAt || !Number.isFinite(Date.parse(index.generatedAt))) {
    throw Error('Missing snapshot timestamp');
  }
  const matrixPath = Deno.args.find((s) => s.startsWith('--capabilities='))?.slice(
    '--capabilities='.length,
  );
  const comparison = matrixPath
    ? capabilities(JSON.parse(await Deno.readTextFile(matrixPath)))
    : JSON.parse(await Deno.readTextFile('docs/site/comparisons/_pg18.json')).comparison;
  const snapshot = { protocol, generatedAt: index.generatedAt, cells, preview, comparison };
  const pathData = 'docs/site/comparisons/_pg18.json';
  const serialized = JSON.stringify(snapshot, null, 2) + '\n';
  const apps = implementations(index);
  const report = { ...archive(), apps, ...snapshot };
  const dataPath = 'docs/presentation/brand/results.js';
  const tour = { ...snapshot, apps: apps.filter((a) => a.variant === 'default') };
  const browser = '// Generated by pg18-report.ts\nglobalThis.presentationReport=' +
    JSON.stringify(tour).replaceAll('<', '\\u003c') + ';\n';
  const next = embed(page, report);
  if (Deno.args.includes('--check')) {
    if (
      await Deno.readTextFile(dataPath) !== browser || next !== page ||
      await Deno.readTextFile(pathData) !== serialized
    ) throw Error('Refresh the tour benchmark snapshot');
  } else {
    await Deno.writeTextFile(pathData, serialized);
    await Deno.writeTextFile(dataPath, browser);
    await Deno.writeTextFile(dest, next);
  }
  console.log(
    apps.length,
    'implementations /',
    cells.length,
    'released /',
    preview.length,
    'preview cells',
  );
}
