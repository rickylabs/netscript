import type { TelemetrySpan } from '@netscript/telemetry/query';
import type { DbRuntimeMetricSample } from '../../ports/db-metrics-snapshot-port.ts';

/** Stable Drizzle bottleneck recommendation categories. */
export type DbBottleneckRecommendationKind =
  | 'n_plus_one_burst'
  | 'slow_rqb_fanout'
  | 'pool_exhaustion'
  | 'lock_wait'
  | 'cdc_wal_lag';

/** One actionable Drizzle bottleneck recommendation derived from telemetry evidence. */
export interface DbBottleneckRecommendation {
  /** Machine-readable bottleneck category. */
  readonly kind: DbBottleneckRecommendationKind;
  /** Diagnostic severity. */
  readonly severity: 'warn' | 'fail';
  /** Whether the finding came from spans, runtime meter samples, or both. */
  readonly signalSource: 'spans' | 'metrics' | 'spans_and_metrics';
  /** Concise evidence-backed finding summary. */
  readonly summary: string;
  /** Concrete Drizzle remediation guidance. */
  readonly advice: string;
  /** Optional grouped operation label associated with the finding. */
  readonly operation?: string;
}

/** Aggregated runtime database meter summary (fields omitted when no samples exist). */
export interface DbRuntimeMetricsSummary {
  /** Total number of matching database metric observations. */
  readonly sampleCount: number;
  /** Maximum observed `db.client.connection.count` value. */
  readonly poolConnectionsMax?: number;
  /** Maximum observed `db.client.connection.pending_requests` value. */
  readonly poolPendingMax?: number;
  /** Nearest-rank p95 of `db.client.connection.use_time` normalized to milliseconds. */
  readonly poolUseTimeMsP95?: number;
  /** Nearest-rank p95 of `db.client.connection.wait_time` normalized to milliseconds. */
  readonly poolWaitMsP95?: number;
  /** Nearest-rank p95 of `netscript.db.cdc.lag_ms` in milliseconds. */
  readonly cdcWalLagMsP95?: number;
  /** Maximum observed `netscript.db.cdc.lag_ms` in milliseconds. */
  readonly cdcWalLagMsMax?: number;
  /** Maximum observed `netscript.db.lock.wait_ms` normalized to milliseconds. */
  readonly lockWaitMsMax?: number;
  /** Maximum observed `netscript.db.batch.size`. */
  readonly batchSizeMax?: number;
}

/** Minimal grouped operation shape consumed by remediation detectors. */
export interface BottleneckOperationSnapshot {
  readonly operation: string;
  readonly count: number;
  readonly totalDurationMs: number;
  readonly p95DurationMs: number;
  readonly errorCount: number;
}

const POOL_ERROR_TYPES = new Set([
  'db.connection.timeout',
  'db.connection.unavailable',
]);
const LOCK_ERROR_TYPES = new Set([
  'db.tx.deadlock_detected',
  'db.tx.serialization_failure',
]);
const RQB_HINT_RE = /\b(?:db\.query\.|rqb\b|with:)/i;
const N_PLUS_ONE_THRESHOLD = 10;
const SLOW_RQB_P95_MS = 100;

function nearestRank(values: readonly number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(percentile * sorted.length) - 1)] ?? 0;
}

function toMilliseconds(sample: DbRuntimeMetricSample, defaultUnit: 's' | 'ms'): number {
  const unit = sample.unit ?? defaultUnit;
  return unit === 's' ? sample.value * 1_000 : sample.value;
}

function attributeString(span: TelemetrySpan, key: string): string | undefined {
  const value = span.attributes[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/** Summarize real OTel/NetScript database runtime meter samples without fabricating missing instruments. */
export function summarizeDbRuntimeMetrics(
  samples: readonly DbRuntimeMetricSample[],
): DbRuntimeMetricsSummary | undefined {
  if (samples.length === 0) return undefined;

  const connCounts: number[] = [];
  const pendingCounts: number[] = [];
  const useTimeMs: number[] = [];
  const waitTimeMs: number[] = [];
  const cdcLagMs: number[] = [];
  const lockWaitMs: number[] = [];
  const batchSizes: number[] = [];

  for (const sample of samples) {
    if (!Number.isFinite(sample.value)) continue;
    switch (sample.name) {
      case 'db.client.connection.count':
        connCounts.push(sample.value);
        break;
      case 'db.client.connection.pending_requests':
        pendingCounts.push(sample.value);
        break;
      case 'db.client.connection.use_time':
        useTimeMs.push(toMilliseconds(sample, 's'));
        break;
      case 'db.client.connection.wait_time':
        waitTimeMs.push(toMilliseconds(sample, 's'));
        break;
      case 'netscript.db.cdc.lag_ms':
        cdcLagMs.push(toMilliseconds(sample, 'ms'));
        break;
      case 'netscript.db.lock.wait_ms':
        lockWaitMs.push(toMilliseconds(sample, 'ms'));
        break;
      case 'netscript.db.batch.size':
        batchSizes.push(sample.value);
        break;
      default:
        break;
    }
  }

  return {
    sampleCount: samples.length,
    ...(connCounts.length > 0 ? { poolConnectionsMax: Math.max(...connCounts) } : {}),
    ...(pendingCounts.length > 0 ? { poolPendingMax: Math.max(...pendingCounts) } : {}),
    ...(useTimeMs.length > 0 ? { poolUseTimeMsP95: nearestRank(useTimeMs, 0.95) } : {}),
    ...(waitTimeMs.length > 0 ? { poolWaitMsP95: nearestRank(waitTimeMs, 0.95) } : {}),
    ...(cdcLagMs.length > 0
      ? {
        cdcWalLagMsP95: nearestRank(cdcLagMs, 0.95),
        cdcWalLagMsMax: Math.max(...cdcLagMs),
      }
      : {}),
    ...(lockWaitMs.length > 0 ? { lockWaitMsMax: Math.max(...lockWaitMs) } : {}),
    ...(batchSizes.length > 0 ? { batchSizeMax: Math.max(...batchSizes) } : {}),
  };
}

function isSelectSpan(span: TelemetrySpan, label: string): boolean {
  const op = attributeString(span, 'db.operation.name')?.toUpperCase();
  if (op === 'SELECT') return true;
  const withoutSpace = label.replace(/^\[[^\]]+\]\s+/, '').trim().toUpperCase();
  return withoutSpace.startsWith('SELECT ');
}

function isRqbSpan(span: TelemetrySpan, label: string): boolean {
  if (attributeString(span, 'netscript.db.query_mode')?.toLowerCase() === 'rqb') return true;
  const summary = attributeString(span, 'db.query.summary') ?? '';
  return RQB_HINT_RE.test(summary) || RQB_HINT_RE.test(span.name) || RQB_HINT_RE.test(label);
}

/** Detect Drizzle-native bottleneck patterns from spans and optional runtime meter metrics. */
export function detectDbBottleneckRecommendations(input: {
  readonly spans: readonly TelemetrySpan[];
  readonly labelsBySpan: ReadonlyMap<TelemetrySpan, string>;
  readonly operations: readonly BottleneckOperationSnapshot[];
  readonly metrics?: DbRuntimeMetricsSummary;
}): readonly DbBottleneckRecommendation[] {
  const recommendations: DbBottleneckRecommendation[] = [];

  // 1. N+1 burst detector (spans-only): >= 10 identical SELECT labels within one traceId.
  const selectCountsByTraceOp = new Map<string, { readonly operation: string; count: number }>();
  for (const span of input.spans) {
    const label = input.labelsBySpan.get(span) ?? span.name;
    if (!isSelectSpan(span, label)) continue;
    const key = `${span.traceId}\0${label}`;
    const existing = selectCountsByTraceOp.get(key);
    if (existing) existing.count += 1;
    else selectCountsByTraceOp.set(key, { operation: label, count: 1 });
  }
  let worstBurst: { readonly operation: string; readonly count: number } | undefined;
  for (const entry of selectCountsByTraceOp.values()) {
    if (entry.count >= N_PLUS_ONE_THRESHOLD && (!worstBurst || entry.count > worstBurst.count)) {
      worstBurst = entry;
    }
  }
  if (worstBurst) {
    recommendations.push({
      kind: 'n_plus_one_burst',
      severity: 'warn',
      signalSource: 'spans',
      operation: worstBurst.operation,
      summary:
        `Detected ${worstBurst.count} repeated SELECT queries for "${worstBurst.operation}" within a single trace.`,
      advice:
        'Collapse the per-row loop using Drizzle db.batch() or RQB v2 eager loading (with: { ... }) so related rows load in a single round-trip.',
    });
  }

  // 2. Slow RQB fan-out detector (spans-only): RQB-marked operation with p95 >= 100 ms.
  const rqbLabels = new Set<string>();
  for (const span of input.spans) {
    const label = input.labelsBySpan.get(span) ?? span.name;
    if (isRqbSpan(span, label)) rqbLabels.add(label);
  }
  const slowRqb = input.operations.find(
    (op) => rqbLabels.has(op.operation) && op.p95DurationMs >= SLOW_RQB_P95_MS,
  );
  if (slowRqb) {
    recommendations.push({
      kind: 'slow_rqb_fanout',
      severity: 'warn',
      signalSource: 'spans',
      operation: slowRqb.operation,
      summary:
        `Relational query "${slowRqb.operation}" reached p95 ${slowRqb.p95DurationMs} ms across ${slowRqb.count} calls.`,
      advice:
        'Replace nested relational fan-out on this hot path with Drizzle Query Builder (db.select({ ... })) and explicit projected columns.',
    });
  }

  // 3. Pool exhaustion detector (span errors AND/OR meter samples).
  const poolErrorSpans = input.spans.filter(
    (span) => span.statusCode === 2 && POOL_ERROR_TYPES.has(attributeString(span, 'error.type') ?? ''),
  );
  const poolMetricTrigger = input.metrics !== undefined && (
    (input.metrics.poolPendingMax ?? 0) > 0 ||
    (input.metrics.poolWaitMsP95 ?? 0) >= 50 ||
    (input.metrics.poolUseTimeMsP95 ?? 0) >= 500
  );
  if (poolErrorSpans.length > 0 || poolMetricTrigger) {
    const signalSource = poolErrorSpans.length > 0 && poolMetricTrigger
      ? 'spans_and_metrics'
      : poolErrorSpans.length > 0
      ? 'spans'
      : 'metrics';
    recommendations.push({
      kind: 'pool_exhaustion',
      severity: poolErrorSpans.length > 0 || (input.metrics?.poolPendingMax ?? 0) > 0
        ? 'fail'
        : 'warn',
      signalSource,
      summary: poolMetricTrigger
        ? `Connection pool contention detected (pending max=${input.metrics?.poolPendingMax ?? 0}, use_time p95=${Math.round(input.metrics?.poolUseTimeMsP95 ?? 0)} ms, pool errors=${poolErrorSpans.length}).`
        : `Observed ${poolErrorSpans.length} database connection pool timeout/unavailable error span(s).`,
      advice:
        'Keep db.transaction() blocks short, move HTTP/queue/external I/O outside database transactions, and review target PoolSize configuration.',
    });
  }

  // 4. Lock wait / deadlock detector (span errors AND/OR lock wait meter).
  const lockErrorSpans = input.spans.filter(
    (span) => span.statusCode === 2 && LOCK_ERROR_TYPES.has(attributeString(span, 'error.type') ?? ''),
  );
  const lockMetricTrigger = (input.metrics?.lockWaitMsMax ?? 0) >= 100;
  if (lockErrorSpans.length > 0 || lockMetricTrigger) {
    const signalSource = lockErrorSpans.length > 0 && lockMetricTrigger
      ? 'spans_and_metrics'
      : lockErrorSpans.length > 0
      ? 'spans'
      : 'metrics';
    recommendations.push({
      kind: 'lock_wait',
      severity: lockErrorSpans.length > 0 ? 'fail' : 'warn',
      signalSource,
      summary: lockMetricTrigger
        ? `Database lock contention observed (max lock wait=${Math.round(input.metrics?.lockWaitMsMax ?? 0)} ms, deadlock/serialization errors=${lockErrorSpans.length}).`
        : `Observed ${lockErrorSpans.length} deadlock or serialization-failure error span(s).`,
      advice:
        'Acquire row locks in a consistent key order, use FOR UPDATE SKIP LOCKED on Postgres/MySQL (or lease columns on SQLite/Turso), and shorten transaction critical sections.',
    });
  }

  // 5. CDC WAL lag detector (metrics-backed).
  const cdcMax = input.metrics?.cdcWalLagMsMax ?? 0;
  const cdcP95 = input.metrics?.cdcWalLagMsP95 ?? 0;
  if (cdcMax >= 1_000 || cdcP95 >= 500) {
    recommendations.push({
      kind: 'cdc_wal_lag',
      severity: cdcMax >= 5_000 ? 'fail' : 'warn',
      signalSource: 'metrics',
      summary:
        `PostgreSQL logical replication CDC lag elevated (p95=${Math.round(cdcP95)} ms, max=${Math.round(cdcMax)} ms).`,
      advice:
        'Run `netscript db doctor`, inspect PostgreSQL logical replication slot backlog, and verify @netscript/plugin-streams consumer throughput.',
    });
  }

  return recommendations;
}
