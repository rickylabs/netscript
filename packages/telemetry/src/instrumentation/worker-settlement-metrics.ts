/**
 * KV-independent OpenTelemetry metric counters and gauges for post-effect
 * worker settlement recovery (completion repair, quarantine, and in-process
 * unpersisted-effect latches).
 *
 * @module
 */

import { metrics } from '@opentelemetry/api';
import type { Attributes } from '../application/mod.ts';
import { WorkerAttributes } from '../attributes/mod.ts';
import type { Counter, ObservableCallback, ObservableGauge } from '../ports/mod.ts';

/** Settlement recovery metric values emitted through shared telemetry instruments. */
export interface WorkerSettlementMetricValues {
  /** Number of active in-process "effect applied, not persisted" latches on this worker. */
  readonly unpersistedEffectLatches?: number;
  /** Increment for deliveries durably quarantined after unconfirmed markApplied. */
  readonly settlementQuarantined?: number;
  /** Increment for post-effect quarantine-write failures (independent of KV). */
  readonly settlementQuarantineFailures?: number;
  /** Increment for stranded running executions repaired on redelivery (Case a). */
  readonly settlementCompletionsRepaired?: number;
  /** Increment for applied effects settled without their execution row, which had been removed. */
  readonly settlementExecutionsMissing?: number;
}

/** OpenTelemetry instruments reporting worker post-effect settlement health. */
export interface WorkerSettlementMetricInstruments {
  /** Gauge reporting active in-process unpersisted-effect latches. */
  readonly unpersistedEffectLatches: ObservableGauge;
  /** Counter for deliveries durably quarantined after unconfirmed markApplied. */
  readonly settlementQuarantined: Counter;
  /** Counter for quarantine-write failures when the backing KV store refuses writes. */
  readonly settlementQuarantineFailures: Counter;
  /** Counter for stranded running executions repaired to completed on redelivery. */
  readonly settlementCompletionsRepaired: Counter;
  /** Counter for applied effects whose receipt was settled after their execution row was removed. */
  readonly settlementExecutionsMissing: Counter;
}

interface UnpersistedLatchObservation {
  readonly value: number;
  readonly attributes: Attributes;
}

let sharedSettlementInstruments: WorkerSettlementMetricInstruments | null = null;
const latchObservationsByWorker = new Map<string, UnpersistedLatchObservation>();

const observeUnpersistedLatches: ObservableCallback = (result) => {
  for (const observation of latchObservationsByWorker.values()) {
    result.observe(observation.value, observation.attributes);
  }
};

/** Create shared worker settlement recovery metric instruments. */
export function createWorkerSettlementMetricInstruments(): WorkerSettlementMetricInstruments {
  const meter = metrics.getMeter('@netscript/worker', '1.0.0');
  const unpersistedEffectLatches = meter.createObservableGauge(
    'netscript.worker.settlement.unpersisted_latches',
    {
      description:
        'Active in-process post-effect latches awaiting durable settlement or quarantine.',
      unit: '{delivery}',
    },
  );
  unpersistedEffectLatches.addCallback(observeUnpersistedLatches);
  return {
    unpersistedEffectLatches,
    settlementQuarantined: meter.createCounter('netscript.worker.settlement.quarantined', {
      description: 'Worker deliveries durably quarantined after unconfirmed markApplied.',
      unit: '{delivery}',
    }),
    settlementQuarantineFailures: meter.createCounter(
      'netscript.worker.settlement.quarantine_failures',
      {
        description: 'Worker post-effect quarantine write failures retained on native receipt.',
        unit: '{failure}',
      },
    ),
    settlementCompletionsRepaired: meter.createCounter(
      'netscript.worker.settlement.completions_repaired',
      {
        description: 'Stranded running worker executions finalized to completed on redelivery.',
        unit: '{execution}',
      },
    ),
    settlementExecutionsMissing: meter.createCounter(
      'netscript.worker.settlement.executions_missing',
      {
        description: 'Applied worker effects settled after their execution row was removed.',
        unit: '{execution}',
      },
    ),
  };
}

/** Return process-shared worker settlement recovery metric instruments. */
export function getWorkerSettlementMetricInstruments(): WorkerSettlementMetricInstruments {
  if (!sharedSettlementInstruments) {
    sharedSettlementInstruments = createWorkerSettlementMetricInstruments();
  }
  return sharedSettlementInstruments;
}

/** Emit worker settlement recovery metrics independent of the KV store. */
export function recordWorkerSettlementMetrics(
  values: WorkerSettlementMetricValues,
  attributes: Attributes = {},
): void {
  const instruments = getWorkerSettlementMetricInstruments();
  if (values.unpersistedEffectLatches !== undefined) {
    const rawWorkerId = attributes[WorkerAttributes.WORKER_ID] ?? attributes['worker.id'];
    const workerKey = typeof rawWorkerId === 'string' ? rawWorkerId : 'default';
    if (values.unpersistedEffectLatches <= 0) {
      latchObservationsByWorker.delete(workerKey);
    } else {
      latchObservationsByWorker.set(workerKey, {
        value: values.unpersistedEffectLatches,
        attributes: { ...attributes },
      });
    }
  }
  if (values.settlementQuarantined !== undefined) {
    instruments.settlementQuarantined.add(values.settlementQuarantined, attributes);
  }
  if (values.settlementQuarantineFailures !== undefined) {
    instruments.settlementQuarantineFailures.add(values.settlementQuarantineFailures, attributes);
  }
  if (values.settlementCompletionsRepaired !== undefined) {
    instruments.settlementCompletionsRepaired.add(
      values.settlementCompletionsRepaired,
      attributes,
    );
  }
  if (values.settlementExecutionsMissing !== undefined) {
    instruments.settlementExecutionsMissing.add(values.settlementExecutionsMissing, attributes);
  }
}
