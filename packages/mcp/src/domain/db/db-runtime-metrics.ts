import type { DbRuntimeMetricSample } from '../../ports/db-metrics-snapshot-port.ts';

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

function maxOf(values: readonly number[]): number {
  let max = -Infinity;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]!;
    if (value > max) max = value;
  }
  return max;
}

function nearestRank(values: readonly number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(percentile * sorted.length) - 1)] ?? 0;
}

function toMilliseconds(sample: DbRuntimeMetricSample, defaultUnit: 's' | 'ms'): number {
  const unit = sample.unit ?? defaultUnit;
  return unit === 's' ? sample.value * 1_000 : sample.value;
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
    ...(connCounts.length > 0 ? { poolConnectionsMax: maxOf(connCounts) } : {}),
    ...(pendingCounts.length > 0 ? { poolPendingMax: maxOf(pendingCounts) } : {}),
    ...(useTimeMs.length > 0 ? { poolUseTimeMsP95: nearestRank(useTimeMs, 0.95) } : {}),
    ...(waitTimeMs.length > 0 ? { poolWaitMsP95: nearestRank(waitTimeMs, 0.95) } : {}),
    ...(cdcLagMs.length > 0
      ? {
        cdcWalLagMsP95: nearestRank(cdcLagMs, 0.95),
        cdcWalLagMsMax: maxOf(cdcLagMs),
      }
      : {}),
    ...(lockWaitMs.length > 0 ? { lockWaitMsMax: maxOf(lockWaitMs) } : {}),
    ...(batchSizes.length > 0 ? { batchSizeMax: maxOf(batchSizes) } : {}),
  };
}
