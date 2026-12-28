/**
 * Post-effect settlement recovery orchestration for first-party workers (Option 1 with 1i).
 *
 * Handles Case (a) completion handback & redelivery repair, Case (b) durable quarantine,
 * and Case (b) quarantine-write failure latching + native receipt retention across both
 * jobs and tasks.
 *
 * @module
 */

import { isQueueReceiptRetainedError } from '@netscript/queue';
import {
  resolveWorkerIdempotencyKey,
  type WorkerIdempotencyClaim,
  type WorkerIdempotencyInput,
  type WorkerResolvedIdempotencyKey,
} from '@netscript/plugin-workers-core/runtime';
import type { WorkerCompleteExecutionOptions } from '../../worker/worker-options.ts';
import { settleAppliedExecution, SETTLEMENT_FAILURE_CLASS } from './settlement-persistence.ts';
import {
  awaitSettlingEffect,
  boundCompletionForPersistence,
  createWorkerSettlementContext,
  getWorkerSettlementHealth,
  getWorkerSettlementRecoveryTracker,
  isSameReceipt,
  type LatchedUnpersistedEffect,
  logStructuredSettlementError,
  recordMissingExecutionDiagnostics,
  retainedReceiptError,
  type SettlingEffect,
  WORKER_SETTLEMENT_QUARANTINE_REASON,
  type WorkerSettlementContext,
  type WorkerSettlementRecoveryTracker,
} from './settlement-latch.ts';
import {
  attemptQuarantineOrLatch,
  type PostEffectSettlementResult,
  runSerializedLatchedRetry,
} from './settlement-latch-retry.ts';
import {
  type AcquiredDeliveryOutcome,
  acquireOrRecoverDelivery as runAcquireOrRecoverDelivery,
  createDeliveryClaimState,
  type DeliveryClaimState,
  handleQuarantinedClaimOnRedelivery,
  handleUnconfirmedCompletion,
  recoverExistingSettlementBeforeReject as runRecoverExistingBeforeReject,
  repairAppliedExecutionOnRedelivery,
  resolveUnclaimedWorkerDelivery,
} from './settlement-completion-repair.ts';

export {
  type AcquiredDeliveryOutcome,
  createDeliveryClaimState,
  createWorkerSettlementContext,
  type DeliveryClaimState,
  getWorkerSettlementHealth,
  getWorkerSettlementRecoveryTracker,
  handleQuarantinedClaimOnRedelivery,
  type PostEffectSettlementResult,
  repairAppliedExecutionOnRedelivery,
  resolveUnclaimedWorkerDelivery,
  WORKER_SETTLEMENT_QUARANTINE_REASON,
  type WorkerSettlementContext,
  type WorkerSettlementRecoveryTracker,
};

/** Result of pre-claim latch inspection. */
export type LatchedEffectCheckResult =
  | Readonly<{ intercepted: false; resolvedKey: string }>
  | Readonly<{ intercepted: true; outcome: 'completed' | 'quarantined' | 'completion_deferred' }>;

/**
 * Intercept same-process redeliveries for a latched unpersisted effect BEFORE
 * `idempotency.claim()`, retrying settlement/quarantine only so live-claim takeover
 * and provider replay can never occur.
 *
 * In-process shortcuts are receipt-scoped: a latch, in-flight settlement, or pending completion
 * answers only for the queue message that applied the effect. A distinct receipt reusing the
 * caller key may help settle another receipt's latch, but it is never acknowledged from that
 * receipt's state; it falls through to its own claim, or keeps its receipt uncharged.
 */
export async function handleLatchedUnpersistedEffect(
  context: WorkerSettlementContext,
  claimInput: WorkerIdempotencyInput,
): Promise<LatchedEffectCheckResult> {
  const resolved = await resolveWorkerIdempotencyKey(claimInput);
  const tracker = getWorkerSettlementRecoveryTracker(context.idempotency);
  const receipt = claimInput.messageId;
  while (true) {
    // Another delivery of this same receipt is still running: wait and take its outcome.
    const admitted = receipt === undefined
      ? undefined
      : tracker.admissions.get(resolved.key)?.get(receipt);
    if (admitted && admitted.promise !== context.deliveryEnded) {
      await awaitSettlingEffect(admitted.promise, context, resolved.key);
      if (admitted.outcome === 'completed') return { intercepted: true, outcome: 'completed' };
      continue;
    }
    const settling = tracker.settlingEffects.get(resolved.key);
    if (settling) {
      await awaitSettlingEffect(settling.promise, context, resolved.key);
      if (isSameReceipt(settling.messageId, receipt) && settling.outcome === 'completed') {
        return { intercepted: true, outcome: 'completed' };
      }
      continue;
    }
    // A key can hold one latch per unresolved claim. This receipt's own latch decides its outcome;
    // otherwise it helps settle another receipt's latch, then re-evaluates.
    const latches = tracker.latchesFor(resolved.key);
    const own = latches.find((entry) => isSameReceipt(entry.messageId, receipt));
    if (own) return await handleOwnLatch(context, tracker, own, resolved);
    if (latches.length > 0) {
      // One bounded pass over every foreign latch: one may be blocked behind another's guard,
      // so settling a later latch can unblock an earlier one on the next pass.
      let firstRetention: unknown;
      let progressed = false;
      for (const foreign of latches) {
        try {
          const outcome = await settleForeignLatch(context, tracker, foreign);
          if (outcome === 'completion_deferred') return { intercepted: true, outcome };
          progressed = true;
        } catch (error) {
          if (!isQueueReceiptRetainedError(error)) throw error;
          firstRetention ??= error;
        }
      }
      if (!progressed) throw firstRetention;
      continue;
    }
    const pending = tracker.pendingCompletions.get(resolved.key);
    if (pending && isSameReceipt(pending.messageId, receipt)) {
      // Durable proof outranks this cached entry: a peer may already have settled the receipt.
      if (await settledDurably(context, claimInput)) {
        tracker.deletePendingCompletion(resolved.key, pending.executionId);
        return { intercepted: true, outcome: 'completed' };
      }
      return { intercepted: true, outcome: await repairOwnPendingCompletion(context, resolved) };
    }
    // An accepted run needs its own outcome; the claim and its stored execution decide.
    if (!context.run && tracker.inProcessQuarantined.has(resolved.key)) {
      logStructuredSettlementError(context.workerId, {
        event: 'worker.settlement.quarantined_skip',
        concept: context.concept,
        targetId: context.targetId,
        idempotencyKey: resolved.key,
        reason: WORKER_SETTLEMENT_QUARANTINE_REASON,
        latchActive: false,
      });
      return { intercepted: true, outcome: 'quarantined' };
    }
    admitDelivery(context, tracker, resolved.key, receipt);
    return { intercepted: false, resolvedKey: resolved.key };
  }
}

/**
 * Reserve this receipt on `key` from admission until the delivery finishes. This runs in the same
 * synchronous turn as the checks above, so another delivery of the same receipt in this process can
 * never pass them, claim with a higher delivery count, and take over a claim whose effect is still
 * running or awaiting settlement. Each receipt has its own reservation, so a distinct receipt
 * admitted first on the key never leaves this receipt's redeliveries unguarded.
 */
function admitDelivery(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  key: string,
  receipt: string | undefined,
): void {
  // Only queue deliveries can take over a claim with a higher delivery count.
  const ended = context.deliveryEnded;
  if (!ended || receipt === undefined) return;
  let byReceipt = tracker.admissions.get(key);
  if (!byReceipt) {
    byReceipt = new Map();
    tracker.admissions.set(key, byReceipt);
  }
  const admission: SettlingEffect = { promise: ended, messageId: receipt };
  byReceipt.set(receipt, admission);
  void ended.then(() => {
    if (byReceipt.get(receipt) !== admission) return;
    byReceipt.delete(receipt);
    if (byReceipt.size === 0 && tracker.admissions.get(key) === byReceipt) {
      tracker.admissions.delete(key);
    }
  });
}

/**
 * Help settle another receipt's latch from a distinct receipt. Returns `'completion_deferred'`
 * only after the in-hand receipt was handed back uncharged; otherwise the latch is gone and the
 * caller re-evaluates. Throws the receipt-retention error while that settlement still fails.
 */
async function settleForeignLatch(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  latched: LatchedUnpersistedEffect,
): Promise<'completed' | 'quarantined' | 'completion_deferred'> {
  if (latched.inFlight) {
    // Another delivery or the pump is already retrying: wait, then let the caller re-evaluate.
    await awaitSettlingEffect(latched.inFlight, context, latched.resolvedKey);
    return 'completed';
  }
  const outcome = await runSerializedLatchedRetry(context, tracker, latched);
  if (
    outcome !== 'completion_deferred' &&
    tracker.holdsLatch(latched)
  ) {
    throw retainedReceiptError(
      context,
      latched.executionId,
      latched.claim.key,
      latched.initialError,
    );
  }
  return outcome;
}

async function handleOwnLatch(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  latched: LatchedUnpersistedEffect,
  resolved: WorkerResolvedIdempotencyKey,
): Promise<LatchedEffectCheckResult> {
  if (!latched.inFlight) {
    return {
      intercepted: true,
      outcome: await runSerializedLatchedRetry(context, tracker, latched),
    };
  }
  await awaitSettlingEffect(latched.inFlight, context, resolved.key);
  if (tracker.holdsLatch(latched)) {
    throw retainedReceiptError(
      context,
      latched.executionId,
      latched.claim.key,
      latched.initialError,
    );
  }
  // The latch was settled by this receipt's concurrent delivery or the pump: the effect behind
  // this receipt is applied, so it is acknowledged without provider replay.
  const pending = tracker.pendingCompletions.get(resolved.key);
  if (pending && isSameReceipt(pending.messageId, latched.messageId)) {
    return { intercepted: true, outcome: await repairOwnPendingCompletion(context, resolved) };
  }
  return { intercepted: true, outcome: 'quarantined' };
}

/** Whether durable state already records this exact receipt as settled. */
async function settledDurably(
  context: WorkerSettlementContext,
  claimInput: WorkerIdempotencyInput,
): Promise<boolean> {
  if (typeof context.idempotency.inspect !== 'function') return false;
  try {
    return (await context.idempotency.inspect(claimInput))?.receiptSettled === true;
  } catch {
    return false;
  }
}

/** Repair the in-process pending completion that this same receipt left behind. */
async function repairOwnPendingCompletion(
  context: WorkerSettlementContext,
  resolved: WorkerResolvedIdempotencyKey,
): Promise<'completed' | 'completion_deferred'> {
  const tracker = getWorkerSettlementRecoveryTracker(context.idempotency);
  const pending = tracker.pendingCompletions.get(resolved.key);
  const repair = await repairAppliedExecutionOnRedelivery(context, {
    ...resolved,
    claimed: false,
    alreadyApplied: true,
    ...(pending ? { appliedExecutionId: pending.executionId } : {}),
    ...(pending?.messageId ? { appliedMessageId: pending.messageId } : {}),
  });
  return repair.deferred ? 'completion_deferred' : 'completed';
}

/**
 * Settle a delivery after its external effect succeeded and lease ownership passed.
 * Synchronously reserves `resolvedKey` before awaiting persistence so concurrent same-process
 * redeliveries serialize behind settlement/quarantine and can never steal the claim.
 */
export function settleOrRecoverPostEffect(
  context: WorkerSettlementContext,
  resolvedKey: string,
  claim: WorkerIdempotencyClaim,
  executionId: string,
  completion: WorkerCompleteExecutionOptions,
): Promise<PostEffectSettlementResult> {
  const tracker = getWorkerSettlementRecoveryTracker(context.idempotency);
  const admitted = tracker.admissions.get(resolvedKey)?.get(context.queueContext?.messageId);
  const ownAdmission = admitted?.promise === context.deliveryEnded ? admitted : undefined;
  const settling = Promise.withResolvers<void>();
  const reservation: SettlingEffect = {
    promise: settling.promise,
    messageId: context.queueContext?.messageId,
  };
  tracker.settlingEffects.set(resolvedKey, reservation);
  return runSettleOrRecoverPostEffect(context, tracker, resolvedKey, claim, executionId, completion)
    .then((result) => {
      reservation.outcome = result.outcome;
      if (ownAdmission) ownAdmission.outcome = result.outcome;
      return result;
    })
    .finally(() => {
      if (tracker.settlingEffects.get(resolvedKey) === reservation) {
        tracker.settlingEffects.delete(resolvedKey);
      }
      settling.resolve();
    });
}

async function runSettleOrRecoverPostEffect(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  resolvedKey: string,
  claim: WorkerIdempotencyClaim,
  executionId: string,
  completion: WorkerCompleteExecutionOptions,
): Promise<PostEffectSettlementResult> {
  const settled = await settleAppliedExecution({
    idempotency: context.idempotency,
    executionState: context.executionState,
    claim,
    executionId,
    completion,
    keepUntil: context.run?.keepUntil,
    signal: context.signal,
  });
  if (settled.settled) {
    tracker.deletePendingCompletion(claim.key, executionId);
    tracker.clearLatch(resolvedKey, context.workerId, claim.token);
    if (settled.executionMissing) {
      recordMissingExecutionDiagnostics(context, tracker, claim.key, executionId);
    }
    return { outcome: 'completed' };
  }
  if (settled.phase === 'execution_complete') {
    await handleUnconfirmedCompletion(
      context,
      tracker,
      claim.key,
      executionId,
      completion,
      settled.failureClass,
      settled.error,
      context.queueContext?.messageId,
    );
    return { outcome: 'completion_deferred' };
  }
  const entry: LatchedUnpersistedEffect = {
    resolvedKey,
    claim,
    concept: context.concept,
    targetId: context.targetId,
    executionId,
    completion: boundCompletionForPersistence(completion),
    failureClass: settled.failureClass,
    initialError: settled.error,
    messageId: context.queueContext?.messageId,
    keepUntil: context.run?.keepUntil,
    skipMarkAppliedRetry: settled.failureClass === SETTLEMENT_FAILURE_CLASS.CAS_CONFLICT,
    appliedMarkerPersisted: false,
    quarantineMarkerPersisted: false,
    origin: {
      workerId: context.workerId,
      idempotency: context.idempotency,
      executionState: context.executionState,
    },
  };
  return await attemptQuarantineOrLatch(context, tracker, entry);
}

/**
 * Run pre-claim latch interception, atomic claim acquisition, and unclaimed
 * quarantine / `alreadyApplied` completion repair for one job or task delivery.
 */
export function acquireOrRecoverDelivery(
  context: WorkerSettlementContext,
  idempotencyKey: string | undefined,
  payload: Record<string, unknown> | undefined,
  state: DeliveryClaimState,
): Promise<AcquiredDeliveryOutcome> {
  return runAcquireOrRecoverDelivery(context, idempotencyKey, payload, state, {
    checkLatched: handleLatchedUnpersistedEffect,
    resolveUnclaimed: resolveUnclaimedWorkerDelivery,
  });
}

/** Check in-process and durable settlement state before rejecting a missing/disabled definition. */
export function recoverExistingSettlementBeforeReject(
  context: WorkerSettlementContext,
  idempotencyKey: string | undefined,
  payload: Record<string, unknown> | undefined,
  state: DeliveryClaimState,
): Promise<boolean> {
  return runRecoverExistingBeforeReject(context, idempotencyKey, payload, state, {
    checkLatched: handleLatchedUnpersistedEffect,
    resolveUnclaimed: resolveUnclaimedWorkerDelivery,
  });
}

/**
 * Return `def` when present and enabled; otherwise recover any existing settlement state or
 * throw the standard missing/disabled error for a fresh delivery.
 */
export async function requireEnabledTargetOrRecover<T extends { readonly enabled?: boolean }>(
  def: T | undefined,
  label: 'Job' | 'Task',
  context: WorkerSettlementContext,
  message: Readonly<{ idempotencyKey?: string; payload?: Record<string, unknown> }>,
  state: DeliveryClaimState,
): Promise<T | null> {
  if (def && def.enabled) return def;
  if (
    await recoverExistingSettlementBeforeReject(
      context,
      message.idempotencyKey,
      message.payload,
      state,
    )
  ) return null;
  throw new Error(targetRefusal(def, label, context.targetId));
}

/** Reason why a delivery cannot start: its definition is disabled or missing. */
export function targetRefusal(def: unknown, label: 'Job' | 'Task', targetId: string): string {
  return def
    ? `${label} '${targetId}' is disabled`
    : `${label} '${targetId}' not found in registry`;
}
