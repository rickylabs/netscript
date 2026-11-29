/**
 * Case (a) post-effect completion handback and `alreadyApplied` stranded-row repair.
 *
 * When `idempotency.markApplied` succeeded durably (linking the applied marker to the
 * execution id) but `executionState.complete` failed, the delivery preserves its queue
 * receipt without charging an attempt and redelivery finishes the `running` row to
 * `completed` without invoking the external provider.
 *
 * @module
 */

import type {
  WorkerIdempotencyClaim,
  WorkerIdempotencyInput,
} from '@netscript/plugin-workers-core/runtime';
import type {
  WorkerCompleteExecutionOptions,
  WorkerExecutionState,
} from '../../worker/worker-options.ts';
import {
  buildWorkerClaimInput,
  type ReadableExecutionState,
  requireSettledWrite,
  settleExecutionCompletion,
  type SettlementFailureClass,
  settleWriteWithVerification,
} from './settlement-persistence.ts';
import {
  formatSettlementError,
  getWorkerSettlementRecoveryTracker,
  logStructuredSettlementError,
  resolveCompletionPayload,
  type WorkerSettlementContext,
  type WorkerSettlementRecoveryTracker,
} from './settlement-latch.ts';

/** Mutable dispatch tracking flags updated during claim acquisition and recovery. */
export interface DeliveryClaimState {
  claim?: WorkerIdempotencyClaim;
  claimAttempted: boolean;
  preEffectPersistenceFailure: boolean;
  settlementRecoveryFault: boolean;
}

/** Create fresh per-delivery claim and recovery tracking state. */
export function createDeliveryClaimState(): DeliveryClaimState {
  return {
    claim: undefined,
    claimAttempted: false,
    preEffectPersistenceFailure: false,
    settlementRecoveryFault: false,
  };
}

/** Result of pre-claim latch inspection, atomic claim, and unclaimed recovery handling. */
export type AcquiredDeliveryOutcome =
  | Readonly<{ status: 'claimed'; resolvedKey: string; claim: WorkerIdempotencyClaim }>
  | Readonly<{ status: 'handled' }>
  | Readonly<{ status: 'skip'; claim: WorkerIdempotencyClaim }>
  | Readonly<{ status: 'conflict'; claim: WorkerIdempotencyClaim }>;

/**
 * Run pre-claim latch interception, atomic claim acquisition, and unclaimed
 * quarantine / `alreadyApplied` completion repair for one job or task delivery.
 */
export async function acquireOrRecoverDelivery(
  context: WorkerSettlementContext,
  idempotencyKey: string | undefined,
  payload: Record<string, unknown> | undefined,
  state: DeliveryClaimState,
  hooks: Readonly<{
    checkLatched: (
      ctx: WorkerSettlementContext,
      input: WorkerIdempotencyInput,
    ) => Promise<
      Readonly<{ intercepted: false; resolvedKey: string }> | Readonly<{ intercepted: true }>
    >;
    resolveUnclaimed: (
      ctx: WorkerSettlementContext,
      claim: WorkerIdempotencyClaim,
    ) => Promise<
      'quarantined' | 'already_applied_done' | 'already_applied_deferred' | 'active_conflict'
    >;
  }>,
): Promise<AcquiredDeliveryOutcome> {
  const claimInput = buildWorkerClaimInput(
    context.concept,
    context.targetId,
    idempotencyKey,
    payload,
    context.queueContext,
  );
  state.settlementRecoveryFault = true;
  const latched = await hooks.checkLatched(context, claimInput);
  state.settlementRecoveryFault = false;
  if (latched.intercepted) return { status: 'handled' };

  state.claimAttempted = true;
  const claim = await requireSettledWrite(
    () => context.idempotency.claim(claimInput),
    { signal: context.signal },
    () => {
      state.preEffectPersistenceFailure = true;
    },
  );
  state.claim = claim;
  if (claim.claimed) return { status: 'claimed', resolvedKey: latched.resolvedKey, claim };

  state.settlementRecoveryFault = true;
  const unclaimed = await hooks.resolveUnclaimed(context, claim);
  state.settlementRecoveryFault = false;
  if (unclaimed === 'quarantined' || unclaimed === 'already_applied_deferred') {
    return { status: 'handled' };
  }
  return unclaimed === 'active_conflict'
    ? { status: 'conflict', claim }
    : { status: 'skip', claim };
}

/**
 * Record an unconfirmed `executionState.complete` failure (Case a), retain completion
 * fallback metadata in-process, and hand the receipt back without charging an attempt.
 */
export async function handleUnconfirmedCompletion(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  claimKey: string,
  executionId: string,
  completion: WorkerCompleteExecutionOptions,
  failureClass: SettlementFailureClass,
  error: unknown,
): Promise<void> {
  tracker.pendingCompletions.set(claimKey, { executionId, completion });
  tracker.recordIncident(
    context.workerId,
    {
      concept: context.concept,
      targetId: context.targetId,
      executionId,
      idempotencyKey: claimKey,
      phase: 'execution_complete',
      failureClass,
      message: formatSettlementError(error),
    },
    'completion_deferred',
  );
  logStructuredSettlementError(context.workerId, {
    event: 'worker.settlement.completion_unconfirmed',
    concept: context.concept,
    targetId: context.targetId,
    executionId,
    idempotencyKey: claimKey,
    failureClass,
    latchActive: false,
    error: formatSettlementError(error),
  });
  if (!context.queueContext) throw error;
  await context.queueContext.nack({ requeue: true, preserveDeliveryCount: true });
}

/**
 * Finalize a stranded `running` execution row on `alreadyApplied: true` redelivery (Case a)
 * without invoking the external provider.
 */
export async function repairAppliedExecutionOnRedelivery(
  context: WorkerSettlementContext,
  claim: WorkerIdempotencyClaim,
): Promise<Readonly<{ repaired: boolean; deferred: boolean }>> {
  const tracker = getWorkerSettlementRecoveryTracker(context.idempotency);
  const pending = tracker.pendingCompletions.get(claim.key);
  const targetExecutionId = claim.appliedExecutionId ?? pending?.executionId;
  if (!targetExecutionId) return { repaired: false, deferred: false };

  const completion = resolveCompletionPayload(pending?.completion, claim.appliedMetadata);
  const readable = context.executionState as WorkerExecutionState & ReadableExecutionState;

  if (typeof readable.get === 'function') {
    const readOutcome = await settleWriteWithVerification(
      () => readable.get!(targetExecutionId),
      { signal: context.signal },
    );
    if (!readOutcome.settled) {
      await handleUnconfirmedCompletion(
        context,
        tracker,
        claim.key,
        targetExecutionId,
        completion,
        readOutcome.failureClass,
        readOutcome.error,
      );
      return { repaired: false, deferred: true };
    }
    const status = readOutcome.value?.status;
    if (status !== 'running' && status !== 'pending' && status !== 'queued') {
      tracker.pendingCompletions.delete(claim.key);
      return { repaired: false, deferred: false };
    }
  } else if (!pending) {
    return { repaired: false, deferred: false };
  }

  const repaired = await settleExecutionCompletion(
    context.executionState,
    targetExecutionId,
    completion,
    context.signal,
  );
  if (!repaired.settled) {
    await handleUnconfirmedCompletion(
      context,
      tracker,
      claim.key,
      targetExecutionId,
      completion,
      repaired.failureClass,
      repaired.error,
    );
    return { repaired: false, deferred: true };
  }

  tracker.pendingCompletions.delete(claim.key);
  tracker.recordIncident(
    context.workerId,
    {
      concept: context.concept,
      targetId: context.targetId,
      executionId: targetExecutionId,
      idempotencyKey: claim.key,
      phase: 'execution_complete',
      failureClass: 'repaired',
      message: 'Repaired stranded running execution to completed on alreadyApplied redelivery.',
    },
    'repaired',
  );
  return { repaired: true, deferred: false };
}
