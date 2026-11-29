/**
 * In-process "effect applied, not persisted" latch state, KV-independent
 * settlement health counters, OpenTelemetry emission, and structured error logging.
 *
 * @module
 */

import { type MessageContext, QueueReceiptRetainedError } from '@netscript/queue';
import type {
  WorkerIdempotencyAppliedMetadata,
  WorkerIdempotencyClaim,
  WorkerIdempotencyPort,
  WorkerSettlementQuarantineReason,
} from '@netscript/plugin-workers-core/runtime';
import { WorkerAttributes } from '@netscript/telemetry/attributes';
import { recordWorkerSettlementMetrics } from '@netscript/telemetry/instrumentation';
import type {
  WorkerCompleteExecutionOptions,
  WorkerDispatchContext,
  WorkerExecutionState,
  WorkerSettlementHealth,
  WorkerSettlementIncident,
} from '../../worker/worker-options.ts';
import type { SettlementFailureClass } from './settlement-persistence.ts';

/** Distinct operator-visible reason persisted on quarantined post-effect deliveries. */
export const WORKER_SETTLEMENT_QUARANTINE_REASON: WorkerSettlementQuarantineReason =
  'post_effect_mark_applied_unconfirmed';

/** Input shared by pre-claim latch handling and post-effect settlement recovery. */
export interface WorkerSettlementContext {
  readonly workerId: string;
  readonly concept: 'job' | 'task';
  readonly targetId: string;
  readonly idempotency: WorkerIdempotencyPort;
  readonly executionState: WorkerExecutionState;
  readonly queueContext?: MessageContext;
  readonly signal?: AbortSignal;
}

/** Pending Case (a) completion payload retained in-process as fallback for custom stores. */
export interface PendingExecutionCompletion {
  readonly executionId: string;
  readonly completion: WorkerCompleteExecutionOptions;
}

/** Active in-process latch preventing claim takeover or provider replay on same-process redelivery. */
export interface LatchedUnpersistedEffect {
  readonly resolvedKey: string;
  readonly claim: WorkerIdempotencyClaim;
  readonly concept: 'job' | 'task';
  readonly targetId: string;
  readonly executionId: string;
  readonly completion: WorkerCompleteExecutionOptions;
  readonly failureClass: SettlementFailureClass;
  readonly initialError: unknown;
  readonly messageId?: string;
  readonly skipMarkAppliedRetry: boolean;
  quarantineMarkerPersisted: boolean;
  inFlight?: Promise<void>;
}

/** Per-idempotency-store in-process latch and KV-independent health counter tracker. */
export class WorkerSettlementRecoveryTracker {
  readonly unpersistedEffects: Map<string, LatchedUnpersistedEffect> = new Map();
  readonly pendingCompletions: Map<string, PendingExecutionCompletion> = new Map();
  readonly inProcessQuarantined: Set<string> = new Set();
  quarantineWriteFailures = 0;
  quarantinedDeliveries = 0;
  repairedCompletions = 0;
  lastIncident: WorkerSettlementIncident | undefined;

  /** Return a frozen KV-independent health snapshot for operator inspection. */
  snapshot(): WorkerSettlementHealth {
    return Object.freeze({
      unpersistedEffectLatches: this.unpersistedEffects.size,
      quarantineWriteFailures: this.quarantineWriteFailures,
      quarantinedDeliveries: this.quarantinedDeliveries,
      repairedCompletions: this.repairedCompletions,
      ...(this.lastIncident ? { lastIncident: this.lastIncident } : {}),
    });
  }

  /** Activate or retain an in-process "effect applied, not persisted" latch. */
  setLatch(entry: LatchedUnpersistedEffect, workerId: string): void {
    this.unpersistedEffects.set(entry.resolvedKey, entry);
    emitSettlementMetrics(workerId, { unpersistedEffectLatches: this.unpersistedEffects.size });
  }

  /** Release an in-process latch after durable completion or durable quarantine commits. */
  clearLatch(resolvedKey: string, workerId: string): void {
    if (this.unpersistedEffects.delete(resolvedKey)) {
      emitSettlementMetrics(workerId, { unpersistedEffectLatches: this.unpersistedEffects.size });
    }
  }

  /** Record a KV-independent settlement incident and increment its metric counter. */
  recordIncident(
    workerId: string,
    incident: Omit<WorkerSettlementIncident, 'timestamp'>,
    metric: 'quarantine_failure' | 'quarantined' | 'repaired' | 'completion_deferred',
  ): void {
    this.lastIncident = Object.freeze({ timestamp: new Date().toISOString(), ...incident });
    if (metric === 'quarantine_failure') {
      this.quarantineWriteFailures += 1;
      emitSettlementMetrics(workerId, {
        settlementQuarantineFailures: 1,
        unpersistedEffectLatches: this.unpersistedEffects.size,
      });
    } else if (metric === 'quarantined') {
      this.quarantinedDeliveries += 1;
      emitSettlementMetrics(workerId, {
        settlementQuarantined: 1,
        unpersistedEffectLatches: this.unpersistedEffects.size,
      });
    } else if (metric === 'repaired') {
      this.repairedCompletions += 1;
      emitSettlementMetrics(workerId, { settlementCompletionsRepaired: 1 });
    }
  }
}

const trackers = new WeakMap<WorkerIdempotencyPort, WorkerSettlementRecoveryTracker>();

/** Return the process-local settlement recovery tracker scoped to one idempotency store. */
export function getWorkerSettlementRecoveryTracker(
  idempotency: WorkerIdempotencyPort,
): WorkerSettlementRecoveryTracker {
  let tracker = trackers.get(idempotency);
  if (!tracker) {
    tracker = new WorkerSettlementRecoveryTracker();
    trackers.set(idempotency, tracker);
  }
  return tracker;
}

/** Return the synchronous, KV-independent settlement health snapshot for an idempotency store. */
export function getWorkerSettlementHealth(
  idempotency: WorkerIdempotencyPort,
): WorkerSettlementHealth {
  return getWorkerSettlementRecoveryTracker(idempotency).snapshot();
}

/** Resolve completion options from an in-process pending payload or durable applied metadata. */
export function resolveCompletionPayload(
  preferred: WorkerCompleteExecutionOptions | undefined,
  durable: WorkerIdempotencyAppliedMetadata | undefined,
): WorkerCompleteExecutionOptions {
  if (preferred) return preferred;
  return {
    status: 'completed',
    exitCode: durable?.exitCode ?? 0,
    result: durable?.result ?? undefined,
    error: durable?.error ?? undefined,
  };
}

/** Build the execution-row completion options for a durably quarantined post-effect delivery. */
export function buildQuarantinedExecutionUpdate(
  failureClass: string,
  errorMessage: string,
  completion?: WorkerCompleteExecutionOptions,
): WorkerCompleteExecutionOptions {
  return {
    status: 'quarantined',
    exitCode: completion?.exitCode ?? 0,
    result: completion?.result ?? undefined,
    error: `${WORKER_SETTLEMENT_QUARANTINE_REASON} (${failureClass}): ${errorMessage}`,
  };
}

/** Construct the receipt-retention error propagated to queue adapters when quarantine write fails. */
export function retainedReceiptError(
  context: WorkerSettlementContext,
  executionId: string,
  idempotencyKey: string,
  cause: unknown,
): QueueReceiptRetainedError {
  return new QueueReceiptRetainedError(
    `Retaining native receipt for ${context.concept} '${context.targetId}' after unconfirmed post-effect quarantine write: ${
      formatSettlementError(cause)
    }`,
    cause,
    {
      workerId: context.workerId,
      concept: context.concept,
      targetId: context.targetId,
      executionId,
      idempotencyKey,
      reason: WORKER_SETTLEMENT_QUARANTINE_REASON,
    },
  );
}

/** Best-effort structured operator-visible error log independent of the KV store. */
export function logStructuredSettlementError(
  workerId: string,
  payload: Record<string, unknown>,
): void {
  try {
    console.error(`[Worker ${workerId}] ${JSON.stringify(payload)}`);
  } catch {
    // Secondary diagnostic sink errors must never alter settlement outcomes.
  }
}

/** Build the per-delivery settlement context shared by job and task dispatchers. */
export function createWorkerSettlementContext(
  context: WorkerDispatchContext,
  concept: 'job' | 'task',
  targetId: string,
  queueContext: MessageContext | undefined,
  signal: AbortSignal,
): WorkerSettlementContext {
  return {
    workerId: context.workerId,
    concept,
    targetId,
    idempotency: context.idempotency,
    executionState: context.executionState,
    queueContext,
    signal,
  };
}

/** Format an unknown thrown value into a concise diagnostic string. */
export function formatSettlementError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emitSettlementMetrics(
  workerId: string,
  values: Parameters<typeof recordWorkerSettlementMetrics>[0],
): void {
  try {
    recordWorkerSettlementMetrics(values, { [WorkerAttributes.WORKER_ID]: workerId });
  } catch {
    // Telemetry sink faults must never alter settlement or receipt-retention outcomes.
  }
}
