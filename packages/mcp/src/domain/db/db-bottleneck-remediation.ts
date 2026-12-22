import type { DbRuntimeMetricsSummary } from './db-runtime-metrics.ts';
export { type DbRuntimeMetricsSummary, summarizeDbRuntimeMetrics } from './db-runtime-metrics.ts';

/** Minimal span shape inspected by database bottleneck labeling and remediation detectors. */
export interface DbTelemetrySpanLike {
  /** Span name used as the final fallback label. */
  readonly name: string;
  /** Trace identifier used to detect repeated query bursts. */
  readonly traceId: string;
  /** OpenTelemetry status code (`2` indicates error). */
  readonly statusCode: number;
  /** OpenTelemetry and NetScript span attributes. */
  readonly attributes: Readonly<Record<string, unknown>>;
}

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

/** Minimal grouped operation shape consumed by remediation detectors. */
export interface BottleneckOperationSnapshot {
  /** Normalized database or KV operation label. */
  readonly operation: string;
  /** Completed span count in the window. */
  readonly count: number;
  /** Sum of completed durations in milliseconds. */
  readonly totalDurationMs: number;
  /** Nearest-rank p95 latency in milliseconds. */
  readonly p95DurationMs: number;
  /** Count of error spans recorded for this operation. */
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

function attributeString(span: DbTelemetrySpanLike, key: string): string | undefined {
  const value = span.attributes[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function isSelectSpan(span: DbTelemetrySpanLike, label: string): boolean {
  const op = attributeString(span, 'db.operation.name')?.toUpperCase();
  if (op === 'SELECT') return true;
  const withoutSpace = label.replace(/^\[[^\]]+\]\s+/, '').trim().toUpperCase();
  return withoutSpace.startsWith('SELECT ');
}

function isRqbSpan(span: DbTelemetrySpanLike, label: string): boolean {
  if (attributeString(span, 'netscript.db.query_mode')?.toLowerCase() === 'rqb') return true;
  const summary = attributeString(span, 'db.query.summary') ?? '';
  return RQB_HINT_RE.test(summary) || RQB_HINT_RE.test(span.name) || RQB_HINT_RE.test(label);
}

/** Detect Drizzle-native bottleneck patterns from spans and optional runtime meter metrics. */
export function detectDbBottleneckRecommendations(input: {
  readonly spans: readonly DbTelemetrySpanLike[];
  readonly labelsBySpan: ReadonlyMap<DbTelemetrySpanLike, string>;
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
    (span) =>
      span.statusCode === 2 && POOL_ERROR_TYPES.has(attributeString(span, 'error.type') ?? ''),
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
    const details: string[] = [];
    if (input.metrics?.poolPendingMax !== undefined) {
      details.push(`pending max=${input.metrics.poolPendingMax}`);
    }
    if (input.metrics?.poolWaitMsP95 !== undefined) {
      details.push(`wait_time p95=${Math.round(input.metrics.poolWaitMsP95)} ms`);
    }
    if (input.metrics?.poolUseTimeMsP95 !== undefined) {
      details.push(`use_time p95=${Math.round(input.metrics.poolUseTimeMsP95)} ms`);
    }
    if (poolErrorSpans.length > 0) {
      details.push(`pool errors=${poolErrorSpans.length}`);
    }
    recommendations.push({
      kind: 'pool_exhaustion',
      severity: poolErrorSpans.length > 0 || (input.metrics?.poolPendingMax ?? 0) > 0
        ? 'fail'
        : 'warn',
      signalSource,
      summary: poolMetricTrigger
        ? `Connection pool contention detected (${details.join(', ')}).`
        : `Observed ${poolErrorSpans.length} database connection pool timeout/unavailable error span(s).`,
      advice:
        'Keep db.transaction() blocks short, move HTTP/queue/external I/O outside database transactions, and review target PoolSize configuration.',
    });
  }

  // 4. Lock wait / deadlock detector (span errors AND/OR lock wait meter).
  const lockErrorSpans = input.spans.filter(
    (span) =>
      span.statusCode === 2 && LOCK_ERROR_TYPES.has(attributeString(span, 'error.type') ?? ''),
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
        ? `Database lock contention observed (max lock wait=${
          Math.round(input.metrics?.lockWaitMsMax ?? 0)
        } ms, deadlock/serialization errors=${lockErrorSpans.length}).`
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
      summary: `PostgreSQL logical replication CDC lag elevated (p95=${
        Math.round(cdcP95)
      } ms, max=${Math.round(cdcMax)} ms).`,
      advice:
        'Run `netscript db doctor`, inspect PostgreSQL logical replication slot backlog, and verify @netscript/plugin-streams consumer throughput.',
    });
  }

  return recommendations;
}
