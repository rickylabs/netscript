import type { MeterPort } from '@netscript/telemetry';
import type { QueryMetricsSnapshot } from '@netscript/database/ports/operations';
import { type DbOperation, labels } from './sanitize.ts';

/** Instrument failures must never change the result of a database operation. */
export function safely<T>(action: () => T): T | undefined {
  try {
    return action();
  } catch {
    return undefined;
  }
}

function measurement(value: number, integer = false) {
  if (!Number.isFinite(value) || value < 0 || (integer && !Number.isSafeInteger(value))) {
    throw new TypeError('Invalid database measurement.');
  }
  return value;
}

export interface Measurements {
  enter(): void;
  leave(): void;
  start(): void;
  finish(binding: DbOperation, durationMs: number, errorType?: string, system?: string): void;
  snapshotMetrics(): QueryMetricsSnapshot;
  pool(connections: number, pendingRequests: number, system?: string): void;
  cdcLag(value: number, system?: string): void;
  useTime(value: number, system?: string): void;
  batch(binding: DbOperation, value: number, system?: string): void;
  shutdown(): Promise<void>;
}

export function createMetrics(
  port: MeterPort,
  defaultSystem: string,
  target: string,
): Measurements {
  const meter = port.getMeter('@netscript/database-drizzle');
  const duration = meter.createHistogram('db.client.operation.duration', { unit: 's' });
  const useTime = meter.createHistogram('db.client.connection.use_time', { unit: 's' });
  const size = meter.createHistogram('netscript.db.batch.size', { unit: '{query}' });
  const commonBySystem = new Map<string, ReturnType<typeof labels>>();
  const succeededBySystem = new Map<string, Map<DbOperation, ReturnType<typeof labels>>>();
  const totals = { queries: 0, inFlight: 0, failures: 0, durationMs: 0 };
  const samples = new Map<string, { readonly value: number; readonly system: string }>();
  const cleanup: Array<() => void> = [];
  let active = 0;
  let resolveDrain: (() => void) | undefined;
  let shutdown: Promise<void> | undefined;

  function commonOf(system: string) {
    let known = commonBySystem.get(system);
    if (!known) commonBySystem.set(system, known = labels(system, target));
    return known;
  }

  function labelsOf(system: string, binding: DbOperation, errorType?: string) {
    if (errorType) return labels(system, target, binding, errorType);
    let byOp = succeededBySystem.get(system);
    if (!byOp) succeededBySystem.set(system, byOp = new Map());
    let known = byOp.get(binding);
    if (!known) byOp.set(binding, known = labels(system, target, binding));
    return known;
  }

  function gauge(name: string, unit: string) {
    const instrument = meter.createObservableGauge(name, { unit });
    const observe: Parameters<typeof instrument.addCallback>[0] = (result) => {
      const sample = samples.get(name);
      if (sample !== undefined) result.observe(sample.value, commonOf(sample.system));
    };
    cleanup.push(() => instrument.removeCallback(observe));
    instrument.addCallback(observe);
  }

  function release() {
    for (const remove of cleanup.splice(0)) safely(remove);
    samples.clear();
  }

  function open() {
    if (shutdown) throw new TypeError('Database telemetry is closing.');
  }

  function drain() {
    if (!active && !totals.inFlight) resolveDrain?.();
  }

  const count = 'db.client.connection.count';
  const pending = 'db.client.connection.pending_requests';
  const lag = 'netscript.db.cdc.lag_ms';
  try {
    gauge(count, '{connection}');
    gauge(pending, '{request}');
    gauge(lag, 'ms');
  } catch (error) {
    release();
    throw error;
  }
  return {
    enter() {
      open();
      active++;
    },
    leave() {
      active--;
      drain();
    },
    start() {
      totals.queries++;
      totals.inFlight++;
    },
    finish(binding: DbOperation, durationMs: number, errorType?: string, system = defaultSystem) {
      totals.inFlight--;
      if (errorType) totals.failures++;
      if (Number.isFinite(durationMs) && durationMs >= 0) {
        totals.durationMs += durationMs;
        safely(() => duration.record(durationMs / 1000, labelsOf(system, binding, errorType)));
      }
      drain();
    },
    snapshotMetrics(): QueryMetricsSnapshot {
      return Object.freeze({ ...totals });
    },
    pool(connections: number, pendingRequests: number, system = defaultSystem) {
      open();
      measurement(connections, true);
      measurement(pendingRequests, true);
      samples.set(count, { value: connections, system });
      samples.set(pending, { value: pendingRequests, system });
    },
    cdcLag(value: number, system = defaultSystem) {
      open();
      samples.set(lag, { value: measurement(value), system });
    },
    useTime(value: number, system = defaultSystem) {
      open();
      const seconds = measurement(value) / 1000;
      safely(() => useTime.record(seconds, commonOf(system)));
    },
    batch(binding: DbOperation, value: number, system = defaultSystem) {
      open();
      measurement(value, true);
      safely(() => size.record(value, labelsOf(system, binding)));
    },
    shutdown(): Promise<void> {
      shutdown ??= Promise.resolve().then(async () => {
        if (active || totals.inFlight) {
          await new Promise<void>((resolve) => {
            resolveDrain = resolve;
          });
        }
        try {
          await port.forceFlush();
        } finally {
          release();
        }
      });
      return shutdown;
    },
  };
}
