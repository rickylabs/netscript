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
  clearPendingCompletionBestEffort,
  type ReadableExecutionState,
  requireSettledWrite,
  settleClearPendingCompletion,
  settleExecutionCompletion,
  SETTLEMENT_FAILURE_CLASS,
  type SettlementFailureClass,
  settleWriteWithVerification,
} from './settlement-persistence.ts';
import {
  boundCompletionForPersistence,
  buildQuarantinedExecutionUpdate,
  formatSettlementError,
  getWorkerSettlementRecoveryTracker,
  isSameReceipt,
  logStructuredSettlementError,
  recordMissingExecutionDiagnostics,
  resolveCompletionPayload,
  retainedReceiptError,
  WORKER_SETTLEMENT_QUARANTINE_REASON,
  type WorkerSettlementContext,
  type WorkerSettlementRecoveryTracker,
} from './settlement-latch.ts';
import { deliveryClaimInput } from './settlement-context.ts';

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

/** How a delivery that did not win its claim was resolved without running the provider. */
export type UnclaimedResolution =
  | 'quarantined'
  | 'already_applied_done'
  | 'already_applied_deferred'
  | 'retry_claim'
  | 'active_conflict';

/** Pre-claim latch check and unclaimed-delivery resolution used by claim acquisition. */
export type DeliveryRecoveryHooks = Readonly<{
  checkLatched: (
    ctx: WorkerSettlementContext,
    input: WorkerIdempotencyInput,
  ) => Promise<
    Readonly<{ intercepted: false; resolvedKey: string }> | Readonly<{ intercepted: true }>
  >;
  resolveUnclaimed: (
    ctx: WorkerSettlementContext,
    claim: WorkerIdempotencyClaim,
  ) => Promise<UnclaimedResolution>;
}>;

/** Result of pre-claim latch inspection, atomic claim, and unclaimed recovery handling. */
export type AcquiredDeliveryOutcome =
  | Readonly<{ status: 'claimed'; resolvedKey: string; claim: WorkerIdempotencyClaim }>
  | Readonly<{
    status: 'handled';
    /** The message went back to the queue, because an outcome could not be stored. */
    deferred?: boolean;
  }>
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
  hooks: DeliveryRecoveryHooks,
): Promise<AcquiredDeliveryOutcome> {
  const claimInput = deliveryClaimInput(context, idempotencyKey, payload);
  state.settlementRecoveryFault = true;
  const latched = await hooks.checkLatched(context, claimInput);
  state.settlementRecoveryFault = false;
  if (latched.intercepted) return { status: 'handled' };

  for (let attempt = 0; attempt < 2; attempt++) {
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
    if (unclaimed === 'retry_claim') {
      state.claim = undefined;
      continue;
    }
    if (unclaimed === 'quarantined' || unclaimed === 'already_applied_deferred') {
      return { status: 'handled', deferred: unclaimed === 'already_applied_deferred' };
    }
    return unclaimed === 'active_conflict'
      ? { status: 'conflict', claim }
      : { status: 'skip', claim };
  }
  return { status: 'conflict', claim: state.claim! };
}

/**
 * Check in-process latch/pending state and read-only durable settlement state BEFORE rejecting
 * a missing or disabled job/task registry entry, so an already-applied or quarantined delivery
 * is repaired cleanly instead of falsely dead-lettering or stranding its execution row.
 */
export async function recoverExistingSettlementBeforeReject(
  context: WorkerSettlementContext,
  idempotencyKey: string | undefined,
  payload: Record<string, unknown> | undefined,
  state: DeliveryClaimState,
  hooks: DeliveryRecoveryHooks,
): Promise<boolean> {
  const claimInput = deliveryClaimInput(context, idempotencyKey, payload);
  state.settlementRecoveryFault = true;
  const latched = await hooks.checkLatched(context, claimInput);
  state.settlementRecoveryFault = false;
  if (latched.intercepted) return true;

  if (typeof context.idempotency.inspect !== 'function') return false;
  const inspected = await settleWriteWithVerification(
    () => context.idempotency.inspect!(claimInput),
    { signal: context.signal },
  );
  if (!inspected.settled) {
    state.preEffectPersistenceFailure = true;
    throw inspected.error;
  }
  if (!inspected.value) return false;

  state.settlementRecoveryFault = true;
  const outcome = await hooks.resolveUnclaimed(context, inspected.value);
  state.settlementRecoveryFault = false;
  return outcome !== 'retry_claim';
}

/**
 * Record an unconfirmed `executionState.complete` failure (Case a), retain bounded completion
 * fallback metadata in-process under the receipt that applied the effect (`ownerMessageId`),
 * and hand the in-hand receipt back without charging an attempt.
 */
export async function handleUnconfirmedCompletion(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  claimKey: string,
  executionId: string,
  completion: WorkerCompleteExecutionOptions,
  failureClass: SettlementFailureClass,
  error: unknown,
  ownerMessageId: string | undefined,
): Promise<void> {
  tracker.pendingCompletions.set(claimKey, {
    executionId,
    completion: boundCompletionForPersistence(completion),
    ...(ownerMessageId ? { messageId: ownerMessageId } : {}),
  });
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
  try {
    await context.queueContext.nack({ requeue: true, preserveDeliveryCount: true });
  } catch (nackError) {
    throw retainedReceiptError(context, executionId, claimKey, nackError);
  }
}

/**
 * Finalize a stranded `running` execution row on `alreadyApplied: true` redelivery (Case a)
 * without invoking the external provider. Every guard cleared here records a settled-receipt
 * proof for the message that applied the effect, whichever receipt is in hand.
 */
export async function repairAppliedExecutionOnRedelivery(
  context: WorkerSettlementContext,
  claim: WorkerIdempotencyClaim,
): Promise<Readonly<{ repaired: boolean; deferred: boolean; retryClaim?: boolean }>> {
  const tracker = getWorkerSettlementRecoveryTracker(context.idempotency);
  const tracked = tracker.pendingCompletions.get(claim.key);
  const pending = tracked &&
      (!claim.appliedExecutionId || tracked.executionId === claim.appliedExecutionId)
    ? tracked
    : undefined;
  const targetExecutionId = claim.appliedExecutionId ?? pending?.executionId;
  if (!targetExecutionId) return { repaired: false, deferred: false };
  const owner = claim.appliedMessageId ?? pending?.messageId;

  const completion = resolveCompletionPayload(pending?.completion, claim.appliedMetadata);
  const readable = context.executionState as WorkerExecutionState & ReadableExecutionState;
  const currentMessageId = context.queueContext?.messageId;
  // An accepted run is never new work once it was applied, whichever message brings it.
  const sameRun = context.run?.id === targetExecutionId;
  // A settled (terminal) row is new work for any caller that cannot prove it is the owner.
  const distinctReceipt = !sameRun && Boolean(
    claim.pendingCompletionOnly && (!owner || !currentMessageId || owner !== currentMessageId),
  );
  // A running row is repaired for its owner; only a provably different receipt runs afterwards.
  // Two absent message IDs (direct re-invocation) stay conservative and never replay.
  const provablyDistinctReceipt = !sameRun && Boolean(
    claim.pendingCompletionOnly && !isSameReceipt(owner, currentMessageId),
  );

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
        owner,
      );
      return { repaired: false, deferred: true };
    }
    if (readOutcome.value === null) {
      // Row gone (retention after a peer completed it, or deletion; workers sharing a namespace
      // share its execution store). The guard proves the effect ran, so it is retired with a
      // settled receipt for the message that applied it: that receipt never runs again, and the
      // key is released for new work.
      tracker.deletePendingCompletion(claim.key, targetExecutionId);
      const cleared = await settleClearPendingCompletion(
        context.idempotency,
        claim.key,
        targetExecutionId,
        context.signal,
        true,
        owner, // the claim already names the applying message, even if its marker has expired
      );
      if (!cleared.settled) {
        await handleUnconfirmedCompletion(
          context,
          tracker,
          claim.key,
          targetExecutionId,
          completion,
          cleared.failureClass,
          cleared.error,
          owner,
        );
        return { repaired: false, deferred: true };
      }
      recordMissingExecutionDiagnostics(context, tracker, claim.key, targetExecutionId);
      // Same rule as a row that vanishes inside complete(): only a provably different receipt runs.
      return { repaired: false, deferred: false, retryClaim: provablyDistinctReceipt };
    }
    const status = readOutcome.value?.status;
    if (status !== 'running' && status !== 'pending' && status !== 'queued') {
      tracker.deletePendingCompletion(claim.key, targetExecutionId);
      if (claim.pendingCompletionOnly) {
        const cleared = await settleClearPendingCompletion(
          context.idempotency,
          claim.key,
          targetExecutionId,
          context.signal,
          true,
        );
        if (!cleared.settled) {
          await handleUnconfirmedCompletion(
            context,
            tracker,
            claim.key,
            targetExecutionId,
            completion,
            cleared.failureClass,
            cleared.error,
            owner,
          );
          return { repaired: false, deferred: true };
        }
        return { repaired: false, deferred: false, retryClaim: distinctReceipt };
      }
      await clearPendingCompletionBestEffort(
        context.idempotency,
        claim.key,
        targetExecutionId,
        context.signal,
        true,
      );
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
      owner,
    );
    return { repaired: false, deferred: true };
  }
  // A readable store returns `null` from complete() only when the row vanished during repair.
  const missing = repaired.value === null && typeof readable.get === 'function';

  tracker.deletePendingCompletion(claim.key, targetExecutionId);
  if (provablyDistinctReceipt) {
    const cleared = await settleClearPendingCompletion(
      context.idempotency,
      claim.key,
      targetExecutionId,
      context.signal,
      true,
      owner,
    );
    if (!cleared.settled) {
      await handleUnconfirmedCompletion(
        context,
        tracker,
        claim.key,
        targetExecutionId,
        completion,
        cleared.failureClass,
        cleared.error,
        owner,
      );
      return { repaired: !missing, deferred: true };
    }
  } else {
    await clearPendingCompletionBestEffort(
      context.idempotency,
      claim.key,
      targetExecutionId,
      context.signal,
      true,
      owner,
    );
  }
  if (missing) {
    recordMissingExecutionDiagnostics(context, tracker, claim.key, targetExecutionId);
    return { repaired: false, deferred: false, retryClaim: provablyDistinctReceipt };
  }
  tracker.recordIncident(
    context.workerId,
    {
      concept: context.concept,
      targetId: context.targetId,
      executionId: targetExecutionId,
      idempotencyKey: claim.key,
      phase: 'execution_complete',
      failureClass: 'repaired',
      message:
        `Repaired stranded running execution to ${completion.status} on alreadyApplied redelivery.`,
    },
    'repaired',
  );
  return { repaired: true, deferred: false, retryClaim: provablyDistinctReceipt };
}

/**
 * Resolve a non-claimed delivery: finalize quarantined or stranded `alreadyApplied` rows
 * without calling the provider, or return `'active_conflict'` when another worker holds the claim.
 */
export async function resolveUnclaimedWorkerDelivery(
  context: WorkerSettlementContext,
  claim: WorkerIdempotencyClaim,
): Promise<UnclaimedResolution> {
  // Durable receipt-scoped proof: this exact message's effect was already applied and settled.
  if (claim.receiptSettled) return 'already_applied_done';
  if (claim.quarantined) {
    await handleQuarantinedClaimOnRedelivery(context, claim);
    return 'quarantined';
  }
  if (claim.alreadyApplied) {
    const repair = await repairAppliedExecutionOnRedelivery(context, claim);
    if (repair.deferred) return 'already_applied_deferred';
    return repair.retryClaim ? 'retry_claim' : 'already_applied_done';
  }
  return 'active_conflict';
}

/**
 * Handle a redelivery whose idempotency key is durably quarantined (Case b).
 * Finishes any stranded `running` execution row to `quarantined` without calling the provider.
 */
export async function handleQuarantinedClaimOnRedelivery(
  context: WorkerSettlementContext,
  claim: WorkerIdempotencyClaim,
): Promise<void> {
  const quarantine = claim.quarantine;
  const reason = quarantine?.reason;
  const targetExecutionId = quarantine?.executionId;
  const readable = context.executionState as WorkerExecutionState & ReadableExecutionState;
  if (targetExecutionId && typeof readable.get === 'function') {
    const readOutcome = await settleWriteWithVerification(() => readable.get!(targetExecutionId));
    if (!readOutcome.settled) {
      throw retainedReceiptError(context, targetExecutionId, claim.key, readOutcome.error, reason);
    }
    const status = readOutcome.value?.status;
    if (status === 'running' || status === 'pending' || status === 'queued') {
      const finalized = await settleExecutionCompletion(
        context.executionState,
        targetExecutionId,
        buildQuarantinedExecutionUpdate(
          quarantine?.failureClass ?? SETTLEMENT_FAILURE_CLASS.UNKNOWN_COMMIT_OUTCOME,
          quarantine?.errorMessage ?? 'Post-effect markApplied unconfirmed',
        ),
      );
      if (!finalized.settled) {
        throw retainedReceiptError(context, targetExecutionId, claim.key, finalized.error, reason);
      }
    }
  }
  logStructuredSettlementError(context.workerId, {
    event: 'worker.settlement.quarantined_skip',
    concept: context.concept,
    targetId: context.targetId,
    executionId: targetExecutionId,
    idempotencyKey: claim.key,
    reason: reason ?? WORKER_SETTLEMENT_QUARANTINE_REASON,
    failureClass: quarantine?.failureClass,
    latchActive: false,
  });
}
