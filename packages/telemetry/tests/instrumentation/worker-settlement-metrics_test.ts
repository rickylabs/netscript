import { assertEquals } from '@std/assert';
import { metrics } from '@opentelemetry/api';
import { WorkerAttributes } from '../../src/attributes/mod.ts';
import {
  createWorkerSettlementMetricInstruments,
  recordWorkerSettlementMetrics,
} from '../../src/instrumentation/worker-settlement-metrics.ts';

Deno.test('worker settlement latch gauge keeps workers isolated under netscript.worker.id', () => {
  const callbacks: Array<
    (result: { observe(value: number, attributes?: Record<string, unknown>): void }) => void
  > = [];
  const fakeMeter = {
    createObservableGauge: () => ({
      addCallback: (
        cb: (
          result: { observe(value: number, attributes?: Record<string, unknown>): void },
        ) => void,
      ) => {
        callbacks.push(cb);
      },
    }),
    createCounter: () => ({ add: () => {} }),
  };

  const originalGetMeter = metrics.getMeter;
  (metrics as { getMeter: unknown }).getMeter = () => fakeMeter;
  try {
    createWorkerSettlementMetricInstruments();
    const observe = callbacks.at(-1)!;
    const collect = (): Array<{ value: number; workerId: unknown }> => {
      const observations: Array<{ value: number; workerId: unknown }> = [];
      observe({
        observe(value, attributes) {
          observations.push({
            value,
            workerId: attributes?.[WorkerAttributes.WORKER_ID],
          });
        },
      });
      return observations.sort((a, b) => String(a.workerId).localeCompare(String(b.workerId)));
    };

    recordWorkerSettlementMetrics(
      { unpersistedEffectLatches: 1 },
      { [WorkerAttributes.WORKER_ID]: 'worker-a' },
    );
    recordWorkerSettlementMetrics(
      { unpersistedEffectLatches: 2 },
      { [WorkerAttributes.WORKER_ID]: 'worker-b' },
    );
    assertEquals(collect(), [
      { value: 1, workerId: 'worker-a' },
      { value: 2, workerId: 'worker-b' },
    ]);

    recordWorkerSettlementMetrics(
      { unpersistedEffectLatches: 0 },
      { [WorkerAttributes.WORKER_ID]: 'worker-b' },
    );
    assertEquals(collect(), [
      { value: 1, workerId: 'worker-a' },
    ]);

    recordWorkerSettlementMetrics(
      { unpersistedEffectLatches: 0 },
      { [WorkerAttributes.WORKER_ID]: 'worker-a' },
    );
    assertEquals(collect(), []);
  } finally {
    (metrics as { getMeter: unknown }).getMeter = originalGetMeter;
  }
});

Deno.test('worker settlement counters each add to their own instrument', () => {
  const added: Array<{ name: string; value: number; workerId: unknown }> = [];
  const fakeMeter = {
    createObservableGauge: () => ({ addCallback: () => {} }),
    createCounter: (name: string) => ({
      add: (value: number, attributes?: Record<string, unknown>) =>
        added.push({ name, value, workerId: attributes?.[WorkerAttributes.WORKER_ID] }),
    }),
  };
  const originalGetMeter = metrics.getMeter;
  (metrics as { getMeter: unknown }).getMeter = () => fakeMeter;
  try {
    const instruments = createWorkerSettlementMetricInstruments();
    instruments.settlementExecutionsMissing.add(1, { [WorkerAttributes.WORKER_ID]: 'worker-a' });
    assertEquals(added, [
      { name: 'netscript.worker.settlement.executions_missing', value: 1, workerId: 'worker-a' },
    ]);
  } finally {
    (metrics as { getMeter: unknown }).getMeter = originalGetMeter;
  }
});
