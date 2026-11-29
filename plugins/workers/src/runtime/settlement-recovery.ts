/**
 * Post-effect settlement recovery orchestration for first-party workers (Option 1 with 1i).
 *
 * Handles Case (a) completion handback & redelivery repair, Case (b) durable quarantine,
 * and Case (b) quarantine-write failure latching + native receipt retention across both
 * jobs and tasks.
 *
 * @module
 */

import {
  resolveWorkerIdempotencyKey,
  type WorkerIdempotencyClaim,
  type WorkerIdempotencyInput,
  type WorkerIdempotencyQuarantineRecord,
  type WorkerIdempotencyQuarantineResult,
} from '@netscript/plugin-workers-core/runtime';
import type { WorkerCompleteExecutionOptions } from '../../worker/worker-options.ts';
import {
  buildAppliedMarkerMetadata,
  clearPendingCompletionBestEffort,
  settleAppliedExecution,
  settleExecutionCompletion,
  SETTLEMENT_FAILURE_CLASS,
  type SettlementFailureClass,
  settleWriteWithVerification,
} from './settlement-persistence.ts';
import {
  awaitSettlingEffect,
  boundCompletionForPersistence,
  buildQuarantinedExecutionUpdate,
  createWorkerSettlementContext,
  formatSettlementError,
  getWorkerSettlementHealth,
  getWorkerSettlementRecoveryTracker,
  type LatchedUnpersistedEffect,
  logStructuredSettlementError,
  recordQuarantineFailureDiagnostics,
  recordQuarantineSuccessDiagnostics,
  resolveCompletionPayload,
  retainedReceiptError,
  WORKER_SETTLEMENT_QUARANTINE_REASON,
  type WorkerSettlementContext,
  type WorkerSettlementRecoveryTracker,
} from './settlement-latch.ts';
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

/** Outcome of post-effect settlement or recovery. */
export type PostEffectSettlementResult =
  | Readonly<{ outcome: 'completed' }>
  | Readonly<{ outcome: 'completion_deferred' }>
  | Readonly<{ outcome: 'quarantined' }>;

/**
 * Intercept same-process redeliveries for a latched unpersisted effect BEFORE
 * `idempotency.claim()`, retrying settlement/quarantine only so live-claim takeover
 * and provider replay can never occur.
 */
export async function handleLatchedUnpersistedEffect(
  context: WorkerSettlementContext,
  claimInput: WorkerIdempotencyInput,
): Promise<LatchedEffectCheckResult> {
  const resolved = await resolveWorkerIdempotencyKey(claimInput);
  const tracker = getWorkerSettlementRecoveryTracker(context.idempotency);
  while (tracker.settlingEffects.has(resolved.key)) {
    await awaitSettlingEffect(tracker.settlingEffects.get(resolved.key)!, context, resolved.key);
  }
  const latched = tracker.unpersistedEffects.get(resolved.key);
  if (!latched) {
    if (tracker.pendingCompletions.has(resolved.key)) {
      const repair = await repairAppliedExecutionOnRedelivery(context, {
        ...resolved,
        claimed: false,
        alreadyApplied: true,
      });
      return { intercepted: true, outcome: repair.deferred ? 'completion_deferred' : 'completed' };
    }
    if (tracker.inProcessQuarantined.has(resolved.key)) {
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
    return { intercepted: false, resolvedKey: resolved.key };
  }

  if (latched.inFlight) {
    await awaitSettlingEffect(latched.inFlight, context, resolved.key);
    if (!tracker.unpersistedEffects.has(resolved.key)) {
      if (tracker.pendingCompletions.has(resolved.key)) {
        const repair = await repairAppliedExecutionOnRedelivery(context, {
          ...resolved,
          claimed: false,
          alreadyApplied: true,
        });
        return {
          intercepted: true,
          outcome: repair.deferred ? 'completion_deferred' : 'completed',
        };
      }
      return { intercepted: true, outcome: 'quarantined' };
    }
    throw retainedReceiptError(
      context,
      latched.executionId,
      latched.claim.key,
      latched.initialError,
    );
  }

  return { intercepted: true, outcome: await runSerializedLatchedRetry(context, tracker, latched) };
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
  const settling = Promise.withResolvers<void>();
  tracker.settlingEffects.set(resolvedKey, settling.promise);
  return runSettleOrRecoverPostEffect(context, tracker, resolvedKey, claim, executionId, completion)
    .finally(() => {
      if (tracker.settlingEffects.get(resolvedKey) === settling.promise) {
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
    signal: context.signal,
  });
  if (settled.settled) {
    tracker.pendingCompletions.delete(claim.key);
    tracker.clearLatch(resolvedKey, context.workerId);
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
    skipMarkAppliedRetry: settled.failureClass === SETTLEMENT_FAILURE_CLASS.CAS_CONFLICT,
    appliedMarkerPersisted: false,
    quarantineMarkerPersisted: false,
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
  throw new Error(
    def
      ? `${label} '${context.targetId}' is disabled`
      : `${label} '${context.targetId}' not found in registry`,
  );
}

async function runSerializedLatchedRetry(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
): Promise<'completed' | 'quarantined' | 'completion_deferred'> {
  let retryOutcome: 'completed' | 'quarantined' | 'completion_deferred' = 'quarantined';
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

async function drainLatchedEntries(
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
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
): Promise<'completed' | 'quarantined' | 'completion_deferred'> {
  if (!entry.skipMarkAppliedRetry && !entry.quarantineMarkerPersisted) {
    let appliedSettled = entry.appliedMarkerPersisted;
    if (!appliedSettled) {
      const metadata = buildAppliedMarkerMetadata(entry.executionId, entry.completion);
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
      const completed = await settleExecutionCompletion(
        context.executionState,
        entry.executionId,
        bounded,
        context.signal,
      );
      if (completed.settled) {
        tracker.pendingCompletions.delete(entry.claim.key);
        await clearPendingCompletionBestEffort(
          context.idempotency,
          entry.claim.key,
          entry.executionId,
        );
        tracker.clearLatch(entry.resolvedKey, context.workerId);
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
      tracker.clearLatch(entry.resolvedKey, context.workerId);
      await handleUnconfirmedCompletion(
        context,
        tracker,
        entry.claim.key,
        entry.executionId,
        bounded,
        completed.failureClass,
        completed.error,
      );
      return 'completion_deferred';
    }
  }
  return (await attemptQuarantineOrLatch(context, tracker, entry)).outcome;
}

async function attemptQuarantineOrLatch(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
): Promise<PostEffectSettlementResult> {
  const errorMessage = formatSettlementError(entry.initialError);
  const record: WorkerIdempotencyQuarantineRecord = {
    key: entry.claim.key,
    concept: entry.concept,
    targetId: entry.targetId,
    executionId: entry.executionId,
    reason: WORKER_SETTLEMENT_QUARANTINE_REASON,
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

  if (!quarantineFailure) {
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
    );
    if (!context.queueContext) throw entry.initialError;
    throw retainedReceiptError(
      context,
      entry.executionId,
      entry.claim.key,
      quarantineFailure.error,
    );
  }

  if (typeof context.idempotency.quarantine !== 'function') {
    tracker.inProcessQuarantined.add(entry.resolvedKey);
  }
  tracker.clearLatch(entry.resolvedKey, context.workerId);
  recordQuarantineSuccessDiagnostics(context, tracker, entry, errorMessage);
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
  const targetId = discovered.appliedExecutionId ?? entry.executionId;
  const targetCompletion = resolveCompletionPayload(entry.completion, discovered.appliedMetadata);
  const completed = await settleExecutionCompletion(
    context.executionState,
    targetId,
    targetCompletion,
    context.signal,
  );
  if (completed.settled) {
    tracker.pendingCompletions.delete(entry.claim.key);
    await clearPendingCompletionBestEffort(context.idempotency, entry.claim.key, targetId);
    tracker.clearLatch(entry.resolvedKey, context.workerId);
    return { outcome: 'completed' };
  }
  if (!context.queueContext) return { outcome: 'completion_deferred' };
  tracker.clearLatch(entry.resolvedKey, context.workerId);
  await handleUnconfirmedCompletion(
    context,
    tracker,
    entry.claim.key,
    targetId,
    targetCompletion,
    completed.failureClass,
    completed.error,
  );
  return { outcome: 'completion_deferred' };
}
