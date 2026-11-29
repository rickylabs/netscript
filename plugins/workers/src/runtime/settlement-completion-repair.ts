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
  WorkerResolvedIdempotencyKey,
} from '@netscript/plugin-workers-core/runtime';
import type {
  WorkerCompleteExecutionOptions,
  WorkerExecutionState,
} from '../../worker/worker-options.ts';
import {
  buildWorkerClaimInput,
  clearPendingCompletionBestEffort,
  type ReadableExecutionState,
  requireSettledWrite,
  settleClearPendingCompletion,
  settleExecutionCompletion,
  SETTLEMENT_FAILURE_CLASS,
  type SettlementFailureClass,
  type SettlementOutcome,
  settleWriteWithVerification,
} from './settlement-persistence.ts';
import {
  boundCompletionForPersistence,
  buildQuarantinedExecutionUpdate,
  formatSettlementError,
  getWorkerSettlementRecoveryTracker,
  logStructuredSettlementError,
  resolveCompletionPayload,
  retainedReceiptError,
  WORKER_SETTLEMENT_QUARANTINE_REASON,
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
      | 'quarantined'
      | 'already_applied_done'
      | 'already_applied_deferred'
      | 'retry_claim'
      | 'active_conflict'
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
      return { status: 'handled' };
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
      | 'quarantined'
      | 'already_applied_done'
      | 'already_applied_deferred'
      | 'retry_claim'
      | 'active_conflict'
    >;
  }>,
): Promise<boolean> {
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
 * True when the current delivery is the queue receipt named by `ownerMessageId`. An unqueued
 * invocation cannot be told apart from its owner and keeps the in-process shortcut.
 */
export function ownsReceipt(context: WorkerSettlementContext, ownerMessageId?: string): boolean {
  const current = context.queueContext?.messageId;
  return current === undefined || current === ownerMessageId;
}

/**
 * Message id whose durable applied proof this delivery may consume: only its own receipt's, and
 * never from the background pump, which settles without the original receipt in hand.
 */
export function consumableReceipt(
  context: WorkerSettlementContext,
  ownerMessageId?: string,
): string | undefined {
  const current = context.queueContext?.messageId;
  return current !== undefined && current === ownerMessageId ? current : undefined;
}

/**
 * Repair a same-process Case (a) pending completion only for the receipt that applied it.
 * A distinct receipt returns `null` and falls through to the durable claim path, so it is never
 * acknowledged on the strength of another receipt's settlement.
 */
export async function interceptOwnedPendingCompletion(
  context: WorkerSettlementContext,
  resolved: WorkerResolvedIdempotencyKey,
): Promise<'completed' | 'completion_deferred' | null> {
  const pending = getWorkerSettlementRecoveryTracker(context.idempotency).pendingCompletions.get(
    resolved.key,
  );
  if (!pending || !ownsReceipt(context, pending.messageId)) return null;
  const repair = await repairAppliedExecutionOnRedelivery(context, {
    ...resolved,
    claimed: false,
    alreadyApplied: true,
    appliedExecutionId: pending.executionId,
    ...(pending.messageId ? { appliedMessageId: pending.messageId } : {}),
  });
  return repair.deferred ? 'completion_deferred' : 'completed';
}

/**
 * Record an unconfirmed `executionState.complete` failure (Case a), retain bounded completion
 * fallback metadata in-process, and hand the receipt back without charging an attempt.
 * `ownerMessageId` names the receipt that applied `executionId`, which may differ from the
 * receipt being handed back.
 */
export async function handleUnconfirmedCompletion(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  claimKey: string,
  executionId: string,
  completion: WorkerCompleteExecutionOptions,
  failureClass: SettlementFailureClass,
  error: unknown,
  ownerMessageId?: string,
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
 * without invoking the external provider.
 */
export async function repairAppliedExecutionOnRedelivery(
  context: WorkerSettlementContext,
  claim: WorkerIdempotencyClaim,
): Promise<Readonly<{ repaired: boolean; deferred: boolean; retryClaim?: boolean }>> {
  const tracker = getWorkerSettlementRecoveryTracker(context.idempotency);
  const tracked = tracker.pendingCompletions.get(claim.key);
  // In-process fallback is only valid for the execution this claim names.
  const pending = tracked &&
      (!claim.appliedExecutionId || tracked.executionId === claim.appliedExecutionId)
    ? tracked
    : undefined;
  const targetExecutionId = claim.appliedExecutionId ?? pending?.executionId;
  if (!targetExecutionId) return { repaired: false, deferred: false };

  const completion = resolveCompletionPayload(pending?.completion, claim.appliedMetadata);
  const readable = context.executionState as WorkerExecutionState & ReadableExecutionState;
  const currentMessageId = context.queueContext?.messageId;
  const ownerMessageId = claim.appliedMessageId ?? pending?.messageId;
  const distinctReceipt = Boolean(
    claim.pendingCompletionOnly &&
      (!claim.appliedMessageId || !currentMessageId || claim.appliedMessageId !== currentMessageId),
  );
  const distinctQueuedReceipt = Boolean(
    claim.pendingCompletionOnly && claim.appliedMessageId && currentMessageId &&
      claim.appliedMessageId !== currentMessageId,
  );
  const forgetPending = (): void => {
    if (tracker.pendingCompletions.get(claim.key)?.executionId === targetExecutionId) {
      tracker.pendingCompletions.delete(claim.key);
    }
  };
  const defer = (failureClass: SettlementFailureClass, error: unknown): Promise<void> =>
    handleUnconfirmedCompletion(
      context,
      tracker,
      claim.key,
      targetExecutionId,
      completion,
      failureClass,
      error,
      ownerMessageId,
    );
  // The store consumes the receipt proof only when it links `targetExecutionId`, so a distinct
  // receipt repairing another receipt's row can never erase that receipt's proof.
  const clearGuard = (): Promise<SettlementOutcome<void>> =>
    settleClearPendingCompletion(
      context.idempotency,
      claim.key,
      targetExecutionId,
      currentMessageId,
      context.signal,
    );

  if (typeof readable.get === 'function') {
    const readOutcome = await settleWriteWithVerification(
      () => readable.get!(targetExecutionId),
      { signal: context.signal },
    );
    if (!readOutcome.settled) {
      await defer(readOutcome.failureClass, readOutcome.error);
      return { repaired: false, deferred: true };
    }
    const status = readOutcome.value?.status;
    if (status !== 'running' && status !== 'pending' && status !== 'queued') {
      forgetPending();
      if (claim.pendingCompletionOnly) {
        const cleared = await clearGuard();
        if (!cleared.settled) {
          await defer(cleared.failureClass, cleared.error);
          return { repaired: false, deferred: true };
        }
        return { repaired: false, deferred: false, retryClaim: distinctReceipt };
      }
      await clearPendingCompletionBestEffort(
        context.idempotency,
        claim.key,
        targetExecutionId,
        currentMessageId,
        context.signal,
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
    await defer(repaired.failureClass, repaired.error);
    return { repaired: false, deferred: true };
  }

  forgetPending();
  if (distinctQueuedReceipt) {
    const cleared = await clearGuard();
    if (!cleared.settled) {
      await defer(cleared.failureClass, cleared.error);
      return { repaired: true, deferred: true };
    }
  } else {
    await clearPendingCompletionBestEffort(
      context.idempotency,
      claim.key,
      targetExecutionId,
      currentMessageId,
      context.signal,
    );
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
      message: 'Repaired stranded running execution to completed on alreadyApplied redelivery.',
    },
    'repaired',
  );
  return { repaired: true, deferred: false, retryClaim: distinctQueuedReceipt };
}

/**
 * Resolve a non-claimed delivery: finalize quarantined or stranded `alreadyApplied` rows
 * without calling the provider, or return `'active_conflict'` when another worker holds the claim.
 */
export async function resolveUnclaimedWorkerDelivery(
  context: WorkerSettlementContext,
  claim: WorkerIdempotencyClaim,
): Promise<
  | 'quarantined'
  | 'already_applied_done'
  | 'already_applied_deferred'
  | 'retry_claim'
  | 'active_conflict'
> {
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
  const targetExecutionId = quarantine?.executionId;
  const readable = context.executionState as WorkerExecutionState & ReadableExecutionState;
  if (targetExecutionId && typeof readable.get === 'function') {
    const readOutcome = await settleWriteWithVerification(() => readable.get!(targetExecutionId));
    if (!readOutcome.settled) {
      throw retainedReceiptError(context, targetExecutionId, claim.key, readOutcome.error);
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
        throw retainedReceiptError(context, targetExecutionId, claim.key, finalized.error);
      }
    }
  }
  logStructuredSettlementError(context.workerId, {
    event: 'worker.settlement.quarantined_skip',
    concept: context.concept,
    targetId: context.targetId,
    executionId: targetExecutionId,
    idempotencyKey: claim.key,
    reason: quarantine?.reason ?? WORKER_SETTLEMENT_QUARANTINE_REASON,
    failureClass: quarantine?.failureClass,
    latchActive: false,
  });
}
