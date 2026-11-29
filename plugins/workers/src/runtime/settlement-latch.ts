/**
 * In-process "effect applied, not persisted" latch state, KV-independent
 * settlement health counters, OpenTelemetry emission, and structured error logging.
 *
 * @module
 */

import { type MessageContext, QueueReceiptRetainedError } from '@netscript/queue';
import type {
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
import { WORKER_SETTLEMENT_QUARANTINE_REASON } from './settlement-payload.ts';

export {
  boundCompletionForPersistence,
  boundResultForPersistence,
  buildQuarantinedExecutionUpdate,
  resolveCompletionPayload,
  WORKER_SETTLEMENT_QUARANTINE_REASON,
} from './settlement-payload.ts';

const INITIAL_LATCH_PUMP_DELAY_MS = 150;
const MAX_LATCH_PUMP_DELAY_MS = 2_000;

/** Input shared by pre-claim latch handling and post-effect settlement recovery. */
export interface WorkerSettlementContext {
  readonly workerId: string;
  readonly concept: 'job' | 'task';
  readonly targetId: string;
  readonly idempotency: WorkerIdempotencyPort;
  readonly executionState: WorkerExecutionState;
  readonly queueContext?: MessageContext;
  readonly signal?: AbortSignal;
  readonly shutdownSignal?: AbortSignal;
  /** Resolves when the delivery that owns this context has finished dispatching. */
  readonly deliveryEnded?: Promise<void>;
}

/** Pending Case (a) completion payload retained in-process as fallback for custom stores. */
export interface PendingExecutionCompletion {
  readonly executionId: string;
  readonly completion: WorkerCompleteExecutionOptions;
  /** Queue message whose applied effect produced this pending completion (receipt identity). */
  readonly messageId?: string;
}

/**
 * In-process reservation with receipt identity: either a post-effect settlement reserved before its
 * first await, or a delivery's admission held from the pre-claim check until it finishes.
 */
export interface SettlingEffect {
  readonly promise: Promise<void>;
  /** Queue message that holds the reservation. */
  readonly messageId?: string;
  /** Final settlement outcome, set before `promise` resolves. */
  outcome?: 'completed' | 'completion_deferred' | 'quarantined';
}

/**
 * Whether two receipt identities name the same queue message. Two absent IDs (direct, non-queue
 * dispatch) compare equal so non-queue callers keep caller-key-scoped recovery.
 */
export function isSameReceipt(a: string | undefined, b: string | undefined): boolean {
  return a === b;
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
  appliedMarkerPersisted: boolean;
  quarantineMarkerPersisted: boolean;
  inFlight?: Promise<void>;
  /** Worker and stores that created the latch; any retry settles through them. */
  readonly origin?: Readonly<{
    workerId: string;
    idempotency: WorkerIdempotencyPort;
    executionState: WorkerExecutionState;
  }>;
}

/** Settle a latch against the stores of the worker that created it, whichever worker retries it. */
export function latchOriginContext(
  context: WorkerSettlementContext,
  entry: LatchedUnpersistedEffect,
): WorkerSettlementContext {
  const origin = entry.origin;
  return origin
    ? { ...context, idempotency: origin.idempotency, executionState: origin.executionState }
    : context;
}

/** Per-idempotency-store in-process latch and KV-independent health counter tracker. */
export class WorkerSettlementRecoveryTracker {
  readonly settlingEffects: Map<string, SettlingEffect> = new Map();
  /** Admitted deliveries per key and receipt, so each receipt's redeliveries serialize. */
  readonly admissions: Map<string, Map<string | undefined, SettlingEffect>> = new Map();
  /** Latches keyed by `latchId`: one per claim, so unresolved claims on a key never collide. */
  readonly unpersistedEffects: Map<string, LatchedUnpersistedEffect> = new Map();
  readonly pendingCompletions: Map<string, PendingExecutionCompletion> = new Map();
  readonly inProcessQuarantined: Set<string> = new Set();
  quarantineWriteFailures = 0;
  quarantinedDeliveries = 0;
  repairedCompletions = 0;
  lastIncident: WorkerSettlementIncident | undefined;
  #pumpGeneration = 0;
  #activePumpGen: number | null = null;
  #pumpTimer: ReturnType<typeof setTimeout> | undefined;
  #pumpCleanup: (() => void) | undefined;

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
    this.unpersistedEffects.set(latchId(entry.resolvedKey, entry.claim.token), entry);
    emitSettlementMetrics(workerId, { unpersistedEffectLatches: this.unpersistedEffects.size });
  }

  /** Release the latch held by `claimToken` once its durable completion or quarantine commits. */
  clearLatch(resolvedKey: string, workerId: string, claimToken: string | undefined): void {
    const id = latchId(resolvedKey, claimToken);
    const owner = this.unpersistedEffects.get(id)?.origin?.workerId;
    if (this.unpersistedEffects.delete(id)) {
      // Update the gauge for the clearing worker and for the worker that owns the latch.
      for (const worker of new Set([workerId, owner ?? workerId])) {
        emitSettlementMetrics(worker, { unpersistedEffectLatches: this.unpersistedEffects.size });
      }
    }
    if (this.unpersistedEffects.size === 0) this.disarmPump();
  }

  /** Every latch held for `resolvedKey`, one per unresolved claim. */
  latchesFor(resolvedKey: string): LatchedUnpersistedEffect[] {
    return [...this.unpersistedEffects.values()].filter((entry) =>
      entry.resolvedKey === resolvedKey
    );
  }

  /** Whether `entry` is still the latch held for its claim. */
  holdsLatch(entry: LatchedUnpersistedEffect): boolean {
    return this.unpersistedEffects.get(latchId(entry.resolvedKey, entry.claim.token)) === entry;
  }

  /**
   * Arm a bounded, shutdown-signal-scoped background pump while latches remain active so
   * live workers recover even after native queue retry schedules exhaust.
   * Each arm owns a unique generation so continuations from a disarmed pass can never
   * mutate timers or cleanup belonging to a replacement arm.
   */
  armPump(signal: AbortSignal | undefined, runPass: () => Promise<void>): void {
    if (!signal || signal.aborted || this.#activePumpGen !== null) return;
    const gen = ++this.#pumpGeneration;
    this.#activePumpGen = gen;
    const onAbort = (): void => {
      if (this.#activePumpGen === gen) this.disarmPump();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    this.#pumpCleanup = () => signal.removeEventListener('abort', onAbort);
    const schedule = (delayMs: number): void => {
      if (this.#activePumpGen !== gen || signal.aborted || this.unpersistedEffects.size === 0) {
        if (this.#activePumpGen === gen) this.disarmPump();
        return;
      }
      this.#pumpTimer = setTimeout(() => {
        if (this.#activePumpGen !== gen) return;
        this.#pumpTimer = undefined;
        if (signal.aborted || this.unpersistedEffects.size === 0) {
          this.disarmPump();
          return;
        }
        void runPass().catch(() => undefined).finally(() => {
          if (this.#activePumpGen !== gen) return;
          if (!signal.aborted && this.unpersistedEffects.size > 0) {
            schedule(Math.min(delayMs * 2, MAX_LATCH_PUMP_DELAY_MS));
          } else {
            this.disarmPump();
          }
        });
      }, delayMs);
    };
    schedule(INITIAL_LATCH_PUMP_DELAY_MS);
  }

  /** Drop the in-process pending completion for `key` only when it tracks `executionId`. */
  deletePendingCompletion(key: string, executionId: string): void {
    if (this.pendingCompletions.get(key)?.executionId === executionId) {
      this.pendingCompletions.delete(key);
    }
  }

  /** Synchronously stop any armed background latch recovery timer and listener. */
  disarmPump(): void {
    this.#activePumpGen = null;
    if (this.#pumpTimer !== undefined) {
      clearTimeout(this.#pumpTimer);
      this.#pumpTimer = undefined;
    }
    const cleanup = this.#pumpCleanup;
    this.#pumpCleanup = undefined;
    cleanup?.();
  }

  /** Record a KV-independent settlement incident and increment its metric counter. */
  recordIncident(
    workerId: string,
    incident: Omit<WorkerSettlementIncident, 'timestamp'>,
    metric:
      | 'quarantine_failure'
      | 'quarantined'
      | 'repaired'
      | 'completion_deferred'
      | 'execution_missing',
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
    } else if (metric === 'execution_missing') {
      emitSettlementMetrics(workerId, { settlementExecutionsMissing: 1 });
    }
  }
}

/** Latch map key for one claim on one resolved key. */
function latchId(resolvedKey: string, token: string | undefined): string {
  return `${resolvedKey}\u0000${token ?? ''}`;
}

const trackers = new WeakMap<object, WorkerSettlementRecoveryTracker>();

/**
 * Return the process-local settlement recovery tracker for an idempotency store's recovery scope,
 * so every store over the same durable namespace shares latches and admissions.
 */
export function getWorkerSettlementRecoveryTracker(
  idempotency: WorkerIdempotencyPort,
): WorkerSettlementRecoveryTracker {
  const scope = idempotency.recoveryScope ?? idempotency;
  let tracker = trackers.get(scope);
  if (!tracker) {
    tracker = new WorkerSettlementRecoveryTracker();
    trackers.set(scope, tracker);
  }
  return tracker;
}

/** Return the synchronous, KV-independent settlement health snapshot for an idempotency store. */
export function getWorkerSettlementHealth(
  idempotency: WorkerIdempotencyPort,
): WorkerSettlementHealth {
  return getWorkerSettlementRecoveryTracker(idempotency).snapshot();
}

/** Construct the receipt-retention error propagated to queue adapters when quarantine write fails. */
export function retainedReceiptError(
  context: WorkerSettlementContext,
  executionId: string,
  idempotencyKey: string,
  cause: unknown,
  reason: WorkerSettlementQuarantineReason = WORKER_SETTLEMENT_QUARANTINE_REASON,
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
      reason,
    },
  );
}

/** Best-effort structured operator-visible log (error level by default), independent of KV. */
export function logStructuredSettlementError(
  workerId: string,
  payload: Record<string, unknown>,
  level: 'error' | 'warn' = 'error',
): void {
  try {
    console[level](`[Worker ${workerId}] ${JSON.stringify(payload)}`);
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
  lease: Readonly<{ signal: AbortSignal; ended?: Promise<void> }>,
): WorkerSettlementContext {
  return {
    workerId: context.workerId,
    concept,
    targetId,
    idempotency: context.idempotency,
    executionState: context.executionState,
    queueContext,
    signal: lease.signal,
    shutdownSignal: context.shutdownSignal,
    ...(lease.ended ? { deliveryEnded: lease.ended } : {}),
  };
}

/** Format an unknown thrown value into a concise diagnostic string. */
export function formatSettlementError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Wait for an in-flight post-effect settlement on the same key before checking latch or
 * idempotency state. If `signal` aborts first, throws `retainedReceiptError` so the
 * concurrent delivery never falls through into `idempotency.claim()`.
 */
export async function awaitSettlingEffect(
  pending: Promise<void>,
  context: WorkerSettlementContext,
  resolvedKey: string,
): Promise<void> {
  const signal = context.signal;
  if (!signal) {
    await pending.catch(() => undefined);
    return;
  }
  if (signal.aborted) {
    throw retainedReceiptError(context, 'in-flight', resolvedKey, signal.reason);
  }
  const aborted = Promise.withResolvers<never>();
  const onAbort = (): void =>
    aborted.reject(retainedReceiptError(context, 'in-flight', resolvedKey, signal.reason));
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    await Promise.race([pending.catch(() => undefined), aborted.promise]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Record operator-visible health, metrics, and logs after a quarantine write fails. */
export function recordQuarantineFailureDiagnostics(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
  failureClass: SettlementFailureClass,
  error: unknown,
  reason: WorkerSettlementQuarantineReason,
): void {
  const message = formatSettlementError(error);
  tracker.recordIncident(
    context.workerId,
    {
      concept: entry.concept,
      targetId: entry.targetId,
      executionId: entry.executionId,
      idempotencyKey: entry.claim.key,
      phase: 'quarantine',
      failureClass,
      message,
    },
    'quarantine_failure',
  );
  logStructuredSettlementError(context.workerId, {
    event: 'worker.settlement.quarantine_write_failed',
    concept: entry.concept,
    targetId: entry.targetId,
    executionId: entry.executionId,
    idempotencyKey: entry.claim.key,
    reason,
    initialFailureClass: entry.failureClass,
    quarantineFailureClass: failureClass,
    quarantineWriteFailures: tracker.quarantineWriteFailures,
    unpersistedEffectLatches: tracker.unpersistedEffects.size,
    latchActive: true,
    error: message,
  });
}

/** Record operator-visible health, metrics, and logs after durable quarantine commits. */
export function recordQuarantineSuccessDiagnostics(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
  errorMessage: string,
  reason: WorkerSettlementQuarantineReason,
): void {
  tracker.recordIncident(
    context.workerId,
    {
      concept: entry.concept,
      targetId: entry.targetId,
      executionId: entry.executionId,
      idempotencyKey: entry.claim.key,
      phase: 'quarantine',
      failureClass: entry.failureClass,
      message: errorMessage,
    },
    'quarantined',
  );
  logStructuredSettlementError(context.workerId, {
    event: 'worker.settlement.quarantined',
    concept: entry.concept,
    targetId: entry.targetId,
    executionId: entry.executionId,
    idempotencyKey: entry.claim.key,
    reason,
    failureClass: entry.failureClass,
    quarantinedDeliveries: tracker.quarantinedDeliveries,
    latchActive: false,
    error: errorMessage,
  });
}

/**
 * Record that an applied effect was settled without its execution row, which was removed before it
 * could be completed (retention or deletion). The receipt is fenced as settled and the key released.
 */
export function recordMissingExecutionDiagnostics(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  idempotencyKey: string,
  executionId: string,
): void {
  const { concept, targetId } = context;
  const message = `Execution ${executionId} was removed before completion; settled without it.`;
  const base = { concept, targetId, executionId, idempotencyKey };
  tracker.recordIncident(
    context.workerId,
    { ...base, phase: 'execution_complete', failureClass: 'execution_missing', message },
    'execution_missing',
  );
  logStructuredSettlementError(
    context.workerId,
    { event: 'worker.settlement.execution_missing', ...base, latchActive: false, message },
    'warn',
  );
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
