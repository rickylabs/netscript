import { attachScreening, type TrialPair } from './pg18-audit.ts';
import {
  recoveryStudy,
  title as studyTitle,
} from '../../docs/site/comparisons/enterprise-recovery.page.ts';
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
type Feature = {
  by: 'framework' | 'first-party' | 'third-party' | 'mixed' | 'custom';
  what: string;
};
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
  conditions?: { receipt: string }[];
  receipts: {
    path: string;
    status: string;
    evidence: string;
    fault?: string | null;
    smokeTest?: boolean;
    warmupSec?: number;
  }[];
  plans?: { blocks: number; planSha256: string }[];
  bestRun?: { of: number; runs: number; receipt: string; metrics: Metrics } | null;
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
    .map(({ variant, coreSlos }) => ({
      variant,
      rows: coreSlos.map(({ vcpu, sloRps, nextFailRps, nextFailP99Ms, winP50Ms, winP99Ms }) => ({
        vcpu,
        sloRps,
        nextFailRps,
        nextFailP99Ms,
        winP50Ms,
        winP99Ms,
      })),
    }));
  const join = SUBSYSTEM_PANELS.find((x) => x.id === 's9')!.peers.filter((x) =>
    /^(netscript|nestjs|encore)-s9 /.test(x.stack)
  ).map(({ stack, primaryValue, imageMB }) => ({ stack, primaryValue, imageMB }));
  const deployment = CORE_MYSQL_AND_PG_FRAMEWORKS.filter((x) =>
    ['netscript-pg', 'netscript-compiled-pg'].includes(x.id)
  )
    .map(({ id, coldStartP50Ms, coldStartP95Ms, imageMB }) => ({
      id,
      coldStartP50Ms,
      coldStartP95Ms,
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
// Public charts follow the 11-framework review. One Laravel application has
// two server configurations. The plain SQL drivers are separate references.
const chartApps = new Set([
  'netscript',
  'netscript-preview',
  'laravel',
  'laravel-fpm',
  'laravel-octane',
  'nextjs',
  'nestjs',
  'express-prisma',
  'express',
  'go-gin-gorm',
  'go-gin',
  'dotnet-minimal',
  'spring',
  'django-drf',
  'rails',
  'fastapi',
]);
const mainstream = ({ id }: { id: string }) => chartApps.has(id);
const decemberCohort = 'cohort-20261215T2003';
const jsRuntime = (runtime: string) =>
  runtime.match(/^(?:Deno|Node\.js|Bun)\b(?: \d+(?:\.\d+)*)?/)?.[0];
function cellValues(cpu: Cpu, app: string) {
  const confirmed = cpu.status === 'accepted';
  if (!confirmed && cpu.status !== 'measured' || !cpu.metrics) return;
  // The receipt history can include earlier cohorts, withdrawn trials and smoke
  // tests. The conditions array identifies the exact inputs to these aggregates.
  const history = cpu.receipts.filter((r) =>
    r.evidence === (confirmed ? 'confirmation' : 'screening')
  );
  const selected = cpu.conditions && new Set(cpu.conditions.map((c) => c.receipt));
  const receipts = history.filter((r) => selected ? selected.has(r.path) : !r.smokeTest);
  if (
    selected && (selected.size !== cpu.conditions!.length || selected.size !== receipts.length ||
      receipts.some((r) => r.smokeTest))
  ) return;
  if (
    !confirmed && cpu.cohort === decemberCohort &&
    (app === 'netscript' || app === 'netscript-preview') &&
    !history.some((r) => r.smokeTest)
  ) return;
  // The original Spring runs warmed up for only a minute. Require the index
  // to identify the replacements explicitly, even in exports without faults.
  const springRepeat = app === 'spring' && cpu.cohort === decemberCohort;
  if (
    springRepeat && (!selected ||
      receipts.some(({ warmupSec = 0 }) => !Number.isFinite(warmupSec) || warmupSec < 300))
  ) return;
  const paired = !confirmed && cpu.cohort === decemberCohort;
  const best = paired ? cpu.bestRun : undefined;
  const count = confirmed ? cpu.plans?.[0]?.blocks : receipts.length;
  if (
    !count || confirmed && (count < 8 || !cpu.plans?.[0].planSha256) ||
    paired && (count !== 2 || best?.of !== 2 || best.runs !== 2 || !selected?.has(best.receipt)) ||
    new Set(receipts.filter((r) => r.path && r.status === 'complete').map((r) => r.path)).size <
      count
  ) return;
  const faulty = cpu.faults?.some((f) => !selected || selected.has(f.receipt));
  const retesting = !!faulty || receipts.some((r) => !!r.fault);
  if (selected && retesting) return;
  const values: Record<string, number[]> = {};
  // Keep the two-run range separate from the selected observation. All
  // selected values must come from the same passing 64-connection trial.
  const picked: Record<string, number> = {};
  function keep(key: string, s?: Stat | null) {
    if (retesting && !/^(coldReadyMs$|warmReadyMs$|starts\.|imageBytes\.)/.test(key)) return;
    const value = validateStat(s, count!);
    if (!value) return;
    values[key] = value;
    if (!best) return;
    const [metric, scope] = key.split('.');
    const entry = best.metrics[metric];
    const observation = validateStat(
      scope ? (entry as Record<string, Stat>)?.[scope] : entry as Stat,
      1,
    );
    if (!observation || observation[0] < value[1] || observation[0] > value[2]) {
      throw Error('Selected run disagrees with the range for ' + app + ' ' + key);
    }
    picked[key] = observation[0];
  }
  const issues: StepIssues = {};
  const failures: Record<string, number> = {};
  if (!retesting) {
    for (const rate of [50, 200] as const) {
      const latency = cpu.metrics['p99MsAt' + rate + 'Rps'] as Stat | null;
      if (!latency) continue;
      if (latency.failedTrials) failures[rate] = latency.failedTrials;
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
  if (paired && (!values.throughput64Rps || picked.throughput64Rps !== values.throughput64Rps[2])) {
    return;
  }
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
      selected: best ? picked : undefined,
      failures: Object.keys(failures).length ? failures : undefined,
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
  runtime?: string;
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
  selected?: Record<string, number>;
  runs?: TrialPair;
  failures?: Record<string, number>;
  warmupGainPct?: number[];
  infrastructureLimited?: number;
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
            runtime: jsRuntime(v.runtime),
            driverOnly: v.dataLayer.kind === 'driver',
            // This launch configuration was confirmed for this cohort only.
            startupNote: v.id === 'spring' && cpu.cohort === decemberCohort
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

type VerifiedRow = {
  app: string;
  mode: Mode;
  vcpu: number;
  counted: { receipt: string; flags: string[]; lastMinuteVsPreviousPct?: number }[];
  bestRun: { receipt: string; indexThroughput64Rps: number; indexP99Ms: number };
};
type Checkpoint = {
  protocol: string;
  indexSha256: string;
  indexGeneratedAt: string;
  rows: VerifiedRow[];
  supplementalWithoutOrm: VerifiedRow[];
};

// Qualification notes belong to the exact run pair. Keep private receipt
// paths and the conformance manifests out of the public report.
export async function verifyCheckpoint(
  source: string,
  checkpoint: Checkpoint,
  cells: Cell[],
): Promise<void> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  const index: Matrix = JSON.parse(source);
  if (
    checkpoint.protocol !== protocol || checkpoint.indexGeneratedAt !== index.generatedAt ||
    new Uint8Array(digest).toHex() !== checkpoint.indexSha256
  ) throw Error('Checkpoint does not match index');
  const variants = new Map(index.targets.flatMap((t) => t.variants.map((v) => [v.id, v] as const)));
  const seen = new Set<Cell>();
  for (const row of [...checkpoint.rows, ...checkpoint.supplementalWithoutOrm]) {
    if (!mainstream({ id: row.app })) continue;
    const cell = cells.find((c) =>
      c.id === row.app && c.mode === row.mode && c.cpu === String(row.vcpu)
    );
    const cpu = variants.get(row.app)?.modes[row.mode]?.vcpu?.[row.vcpu];
    // The checkpoint uses paths relative to the matrix directory. Match
    // the entire relative name so two suffixes cannot identify one trial.
    const relative = (path: string) => path.split('/pg18-matrix/').at(-1)!;
    const counted = new Set(cpu?.conditions?.map((c) => relative(c.receipt)));
    if (
      !cell?.selected || seen.has(cell) || !cpu?.bestRun ||
      cell.driverOnly !== checkpoint.supplementalWithoutOrm.includes(row) ||
      row.counted.length !== 2 || new Set(row.counted.map((t) => t.receipt)).size !== 2 ||
      counted.size !== 2 || !row.counted.every((t) => counted.has(t.receipt)) ||
      relative(cpu.bestRun.receipt) !== row.bestRun.receipt ||
      cell.selected.throughput64Rps !== row.bestRun.indexThroughput64Rps ||
      cell.selected.p99MsAt64Connections !== row.bestRun.indexP99Ms
    ) {
      throw Error(
        'Checkpoint disagrees with selected trials for ' + row.app + ' ' + row.mode + ' ' +
          row.vcpu,
      );
    }
    seen.add(cell);
    const limited = row.counted.filter((t) => t.flags.includes('infra-limited')).length;
    if (limited) cell.infrastructureLimited = limited;
    if (cell.id === 'spring' && cell.mode === 'batteries' && cell.cpu === '1') {
      cell.warmupGainPct = row.counted.map((t) => {
        if (
          typeof t.lastMinuteVsPreviousPct !== 'number' ||
          !Number.isFinite(t.lastMinuteVsPreviousPct)
        ) throw Error('Missing JVM warm-up data');
        return t.lastMinuteVsPreviousPct;
      });
    }
  }
  if (seen.size !== cells.length) throw Error('Missing checkpoint row');
}

// Pending rows carry no statistics. Never infer a cohort for a cell without a run.
type Pending = Pick<
  Cell,
  'id' | 'label' | 'mode' | 'cpu' | 'variant' | 'runtime' | 'dataLayer' | 'driverOnly'
>;
export function pendingRuns(index: Matrix, published: Cell[]): Pending[] {
  const pending = [];
  const seen = new Set<string>();
  for (const v of index.targets.flatMap((t) => t.variants)) {
    if (seen.has(v.id) || !['default', 'preview'].includes(v.variant)) continue;
    if (!mainstream(v)) continue;
    seen.add(v.id);
    for (const mode of Object.keys(profiles) as Mode[]) {
      const m = v.modes[mode];
      if (m?.workload !== profiles[mode] || !m.conformance?.passed || !m.conformance.current) {
        continue;
      }
      for (const cpu of ['1', '2', '4']) {
        if (
          !m.vcpu?.[cpu] || published.some((c) => c.id === v.id && c.mode === mode && c.cpu === cpu)
        ) continue;
        pending.push({
          id: v.id,
          label: v.label,
          mode,
          cpu,
          variant: v.variant,
          runtime: jsRuntime(v.runtime),
          dataLayer: v.dataLayer.name,
          driverOnly: v.dataLayer.kind === 'driver',
        });
      }
    }
  }
  return pending;
}

type FileCount = { lines: number; tokens: number };
type SourceReport = {
  apps: {
    id: string;
    label: string;
    generated: string | null;
    code: FileCount;
    build: FileCount;
    config: FileCount;
    scaffold: FileCount;
  }[];
};
type SourceCount = Pick<Cell, 'id' | 'label' | 'variant' | 'runtime' | 'driverOnly'> & {
  lines: number[];
  tokens: number;
  prisma: boolean;
};
export function sourceCounts(input: SourceReport, index: Matrix): SourceCount[] {
  const variants = new Map(index.targets.flatMap((t) => t.variants.map((v) => [v.id, v] as const)));
  const seen = new Set<string>();
  return input.apps.map((app) => {
    const { id, label, generated } = app;
    const variant = variants.get(id === 'laravel' ? 'laravel-fpm' : id);
    if (!variant || !label?.trim() || seen.has(id)) {
      throw Error('Unknown or duplicate source entry ' + id);
    }
    seen.add(id);
    const lines = (['code', 'config', 'build', 'scaffold'] as const).map((k) => app[k].lines);
    if (![...lines, app.code.tokens].every((n) => Number.isSafeInteger(n) && n >= 0) || !lines[0]) {
      throw Error('Invalid source count for ' + id);
    }
    return {
      id,
      label,
      runtime: jsRuntime(variant.runtime),
      variant: variant.variant,
      driverOnly: variant.dataLayer.kind === 'driver',
      lines,
      tokens: app.code.tokens,
      prisma: generated === 'prisma',
    };
  }).sort((a, b) => a.label.localeCompare(b.label, 'en'));
}

function implementations(index: Matrix) {
  const seen = new Set<string>();
  const apps = [];
  for (const { language, variants } of index.targets) {
    for (const { id, label, variant, runtime, dataLayer, batteries, tuning, modes } of variants) {
      if (
        !chartApps.has(id.replace(/-tuned$/, '')) || seen.has(id) || !batteries ||
        variant === 'preview' ||
        ['unsupported', 'planned'].includes(modes.batteries.status)
      ) continue;
      if (
        !features.every((key) =>
          batteries[key]?.what &&
          ['framework', 'first-party', 'third-party', 'mixed', 'custom'].includes(batteries[key].by)
        )
      ) throw Error('Check ' + id);
      apps.push({
        id,
        label: jsRuntime(runtime) ? label + ' (' + jsRuntime(runtime) + ')' : label,
        language,
        variant,
        runtime,
        dataLayerName: dataLayer.name,
        tuning: tuning?.map((change) => change.replace(/, \d+ MiB buffer$/, '')),
        features: features.map((k) => {
          const { by, what } = batteries[k];
          return [by === 'framework' ? 'first-party' : by, what];
        }),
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
  const input = await Deno.readTextFile(path);
  const index: Matrix = JSON.parse(input);
  const cells = measurements(index).filter(mainstream);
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
  const verification = Deno.args.find((s) => s.startsWith('--checkpoint='))?.slice(
    '--checkpoint='.length,
  );
  const audit = Deno.args.find((s) => s.startsWith('--audit='))?.slice('--audit='.length);
  if (!verification || !audit) {
    throw Error('Supply --checkpoint and --audit for the frozen screening release');
  }
  const snapshotText = await Deno.readTextFile(verification);
  const published = [...cells, ...preview];
  await attachScreening(input, snapshotText, await Deno.readTextFile(audit), published);
  await verifyCheckpoint(input, JSON.parse(snapshotText), published);
  const pathData = 'docs/site/comparisons/_pg18.json';
  const sourcePath = Deno.args.find((s) => s.startsWith('--code-size='))?.slice(
    '--code-size='.length,
  );
  const source: SourceCount[] = sourcePath
    ? sourceCounts(JSON.parse(await Deno.readTextFile(sourcePath)), index)
    : JSON.parse(await Deno.readTextFile(pathData)).source;
  const pending = pendingRuns(index, [...cells, ...preview]);
  if (pending.length) throw Error('Unexpected pending cells in frozen screening');
  const snapshot = {
    protocol,
    generatedAt: index.generatedAt,
    cells,
    preview,
    pending,
    source: source.filter(mainstream).map((entry) => ({
      ...entry,
      runtime: published.find((c) => c.id === entry.id)?.runtime ?? entry.runtime,
    })),
    comparison,
  };
  const serialized = JSON.stringify(snapshot, null, 2) + '\n';
  const apps = implementations(index);
  const study = { title: studyTitle, content: recoveryStudy() };
  const report = { ...archive(), apps, ...snapshot, study };
  const dataPath = 'docs/presentation/brand/results.js';
  const tour = { ...snapshot, study, apps: apps.filter((a) => a.variant === 'default') };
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
