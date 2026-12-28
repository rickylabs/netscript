/**
 * Settlement-only retries for an in-process "effect applied, not persisted" latch (Case b
 * quarantine-write failure), driven by a same-process redelivery or the background pump.
 *
 * A retry may run while the latched receipt is not in hand (the pump, or a distinct receipt that
 * reuses the caller key). Every pending-completion guard it clears therefore records a
 * settled-receipt proof for the latched message, so that message never replays the provider.
 *
 * @module
 */

import type {
  WorkerIdempotencyQuarantineRecord,
  WorkerIdempotencyQuarantineResult,
  WorkerSettlementQuarantineReason,
} from '@netscript/plugin-workers-core/runtime';
import {
  buildAppliedMarkerMetadata,
  clearPendingCompletionBestEffort,
  isExecutionRowMissing,
  settleExecutionCompletion,
  type SettlementFailureClass,
  settleRecoveredCompletion,
  settleWriteWithVerification,
} from './settlement-persistence.ts';
import {
  boundCompletionForPersistence,
  buildQuarantinedExecutionUpdate,
  formatSettlementError,
  type LatchedUnpersistedEffect,
  latchOriginContext,
  recordQuarantineFailureDiagnostics,
  recordQuarantineSuccessDiagnostics,
  resolveCompletionPayload,
  retainedReceiptError,
  WORKER_SETTLEMENT_QUARANTINE_REASON,
  type WorkerSettlementContext,
  type WorkerSettlementRecoveryTracker,
} from './settlement-latch.ts';
import { handleUnconfirmedCompletion } from './settlement-completion-repair.ts';

/** Quarantine reason when an applied effect's execution row no longer exists. */
const EXECUTION_MISSING: WorkerSettlementQuarantineReason = 'post_effect_execution_missing';

/** Outcome of post-effect settlement or recovery. */
export type PostEffectSettlementResult =
  | Readonly<{ outcome: 'completed' }>
  | Readonly<{ outcome: 'completion_deferred' }>
  | Readonly<{ outcome: 'quarantined' }>;

/** Settlement outcome of one serialized latch retry. */
export type LatchedRetryOutcome = 'completed' | 'quarantined' | 'completion_deferred';

/** Run one latch retry, publishing it as `entry.inFlight` so concurrent callers serialize. */
export async function runSerializedLatchedRetry(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
): Promise<LatchedRetryOutcome> {
  let retryOutcome: LatchedRetryOutcome = 'quarantined';
  const work = (async () => {
    retryOutcome = await retryLatchedSettlement(context, tracker, entry);
  })();
  entry.inFlight = work;
  try {
    await work;
    return retryOutcome;
  } finally {
    if (entry.inFlight === work) entry.inFlight = undefined;
  }
}

/** Background pump pass: retry every idle latch without any queue receipt in hand. */
export async function drainLatchedEntries(
  baseContext: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
): Promise<void> {
  for (const entry of [...tracker.unpersistedEffects.values()]) {
    if (entry.inFlight || baseContext.shutdownSignal?.aborted) continue;
    const pumpContext: WorkerSettlementContext = {
      workerId: baseContext.workerId,
      concept: entry.concept,
      targetId: entry.targetId,
      idempotency: baseContext.idempotency,
      executionState: baseContext.executionState,
      signal: baseContext.shutdownSignal,
      shutdownSignal: baseContext.shutdownSignal,
    };
    await runSerializedLatchedRetry(pumpContext, tracker, entry).catch(() => undefined);
  }
}

async function retryLatchedSettlement(
  helper: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
): Promise<LatchedRetryOutcome> {
  const context = latchOriginContext(helper, entry);
  if (!entry.skipMarkAppliedRetry && !entry.quarantineMarkerPersisted) {
    let appliedSettled = entry.appliedMarkerPersisted;
    if (!appliedSettled) {
      const metadata = buildAppliedMarkerMetadata(
        entry.executionId,
        entry.completion,
        entry.keepUntil,
      );
      const applied = await settleWriteWithVerification(
        () =>
          context.idempotency.markApplied(entry.claim.key, undefined, entry.claim.token, metadata),
        { signal: context.signal },
      );
      appliedSettled = applied.settled;
      if (appliedSettled) entry.appliedMarkerPersisted = true;
    }
    if (appliedSettled) {
      const bounded = boundCompletionForPersistence(entry.completion);
      const completed = await settleRecoveredCompletion(
        context.executionState,
        entry.executionId,
        bounded,
        context.signal,
      );
      if (isExecutionRowMissing(completed)) {
        return (await attemptQuarantineOrLatch(context, tracker, entry, EXECUTION_MISSING)).outcome;
      }
      if (completed.settled) {
        tracker.deletePendingCompletion(entry.claim.key, entry.executionId);
        await clearPendingCompletionBestEffort(
          context.idempotency,
          entry.claim.key,
          entry.executionId,
          undefined,
          true,
        );
        tracker.clearLatch(entry.resolvedKey, context.workerId, entry.claim.token);
        tracker.recordIncident(
          context.workerId,
          {
            concept: entry.concept,
            targetId: entry.targetId,
            executionId: entry.executionId,
            idempotencyKey: entry.claim.key,
            phase: 'mark_applied',
            failureClass: 'repaired',
            message: 'Settled latched unpersisted post-effect delivery on recovery.',
          },
          'repaired',
        );
        return 'completed';
      }
      if (!context.queueContext) return 'completion_deferred';
      tracker.clearLatch(entry.resolvedKey, context.workerId, entry.claim.token);
      await handleUnconfirmedCompletion(
        context,
        tracker,
        entry.claim.key,
        entry.executionId,
        bounded,
        completed.failureClass,
        completed.error,
        entry.messageId,
      );
      return 'completion_deferred';
    }
  }
  return (await attemptQuarantineOrLatch(context, tracker, entry)).outcome;
}

/**
 * Durably quarantine a latched effect, or keep the latch, arm the pump, and retain the receipt
 * when the quarantine write fails on the same failing store.
 */
export async function attemptQuarantineOrLatch(
  helper: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
  reason: WorkerSettlementQuarantineReason = WORKER_SETTLEMENT_QUARANTINE_REASON,
): Promise<PostEffectSettlementResult> {
  const context = latchOriginContext(helper, entry);
  const errorMessage = formatSettlementError(entry.initialError);
  const record: WorkerIdempotencyQuarantineRecord = {
    key: entry.claim.key,
    concept: entry.concept,
    targetId: entry.targetId,
    executionId: entry.executionId,
    reason,
    failureClass: entry.failureClass,
    errorMessage,
    quarantinedAt: new Date().toISOString(),
    token: entry.claim.token,
    messageId: entry.messageId,
  };
  let quarantineFailure: Readonly<{ failureClass: SettlementFailureClass; error: unknown }> | null =
    null;

  if (!entry.quarantineMarkerPersisted && typeof context.idempotency.quarantine === 'function') {
    const markerOutcome = await settleWriteWithVerification<WorkerIdempotencyQuarantineResult>(
      () => context.idempotency.quarantine!(record),
      {
        verifyCommitted: typeof context.idempotency.getQuarantined === 'function'
          ? async () => {
            const existing = await context.idempotency.getQuarantined!(record.key);
            return existing
              ? { committed: true, value: { status: 'quarantined', record: existing } }
              : { committed: false };
          }
          : undefined,
      },
    );
    if (!markerOutcome.settled) {
      quarantineFailure = { failureClass: markerOutcome.failureClass, error: markerOutcome.error };
    } else if (markerOutcome.value.status === 'already_applied') {
      return await finishLateAppliedDiscovery(context, tracker, entry, markerOutcome.value);
    } else {
      entry.quarantineMarkerPersisted = true;
    }
  }

  // A vanished execution row has nothing to update; the durable quarantine record is the evidence.
  if (!quarantineFailure && reason !== EXECUTION_MISSING) {
    const rowOutcome = await settleExecutionCompletion(
      context.executionState,
      entry.executionId,
      buildQuarantinedExecutionUpdate(entry.failureClass, errorMessage, entry.completion),
    );
    if (!rowOutcome.settled) {
      quarantineFailure = { failureClass: rowOutcome.failureClass, error: rowOutcome.error };
    }
  }

  if (quarantineFailure) {
    tracker.setLatch(entry, context.workerId);
    tracker.armPump(context.shutdownSignal, () => drainLatchedEntries(context, tracker));
    recordQuarantineFailureDiagnostics(
      context,
      tracker,
      entry,
      quarantineFailure.failureClass,
      quarantineFailure.error,
      reason,
    );
    if (!context.queueContext) throw entry.initialError;
    throw retainedReceiptError(
      context,
      entry.executionId,
      entry.claim.key,
      quarantineFailure.error,
      reason,
    );
  }

  if (typeof context.idempotency.quarantine !== 'function') {
    tracker.inProcessQuarantined.add(entry.resolvedKey);
  }
  tracker.clearLatch(entry.resolvedKey, context.workerId, entry.claim.token);
  recordQuarantineSuccessDiagnostics(context, tracker, entry, errorMessage, reason);
  if (!context.queueContext && !context.shutdownSignal) throw entry.initialError;
  return { outcome: 'quarantined' };
}

async function finishLateAppliedDiscovery(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
  discovered: Extract<WorkerIdempotencyQuarantineResult, { readonly status: 'already_applied' }>,
): Promise<PostEffectSettlementResult> {
  entry.appliedMarkerPersisted = true;
  if (discovered.receiptSettled) {
    // Recovery already completed this receipt's row and retired its guard: release the latch
    // without rewriting the row or touching any guard that another receipt may now hold.
    tracker.deletePendingCompletion(entry.claim.key, entry.executionId);
    tracker.clearLatch(entry.resolvedKey, context.workerId, entry.claim.token);
    return { outcome: 'completed' };
  }
  const targetId = discovered.appliedExecutionId ?? entry.executionId;
  const targetCompletion = resolveCompletionPayload(entry.completion, discovered.appliedMetadata);
  const completed = await settleRecoveredCompletion(
    context.executionState,
    targetId,
    targetCompletion,
    context.signal,
  );
  if (isExecutionRowMissing(completed)) {
    return await attemptQuarantineOrLatch(context, tracker, entry, EXECUTION_MISSING);
  }
  if (completed.settled) {
    tracker.deletePendingCompletion(entry.claim.key, targetId);
    await clearPendingCompletionBestEffort(
      context.idempotency,
      entry.claim.key,
      targetId,
      undefined,
      true,
    );
    tracker.clearLatch(entry.resolvedKey, context.workerId, entry.claim.token);
    return { outcome: 'completed' };
  }
  if (!context.queueContext) return { outcome: 'completion_deferred' };
  tracker.clearLatch(entry.resolvedKey, context.workerId, entry.claim.token);
  await handleUnconfirmedCompletion(
    context,
    tracker,
    entry.claim.key,
    targetId,
    targetCompletion,
    completed.failureClass,
    completed.error,
    entry.messageId,
  );
  return { outcome: 'completion_deferred' };
}
