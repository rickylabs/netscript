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
import type {
  WorkerCompleteExecutionOptions,
  WorkerExecutionState,
} from '../../worker/worker-options.ts';
import {
  buildAppliedMarkerMetadata,
  type ReadableExecutionState,
  settleAppliedExecution,
  settleExecutionCompletion,
  SETTLEMENT_FAILURE_CLASS,
  type SettlementFailureClass,
  settleWriteWithVerification,
} from './settlement-persistence.ts';
import {
  buildQuarantinedExecutionUpdate,
  createWorkerSettlementContext,
  formatSettlementError,
  getWorkerSettlementHealth,
  getWorkerSettlementRecoveryTracker,
  type LatchedUnpersistedEffect,
  logStructuredSettlementError,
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
  handleUnconfirmedCompletion,
  repairAppliedExecutionOnRedelivery,
} from './settlement-completion-repair.ts';

export {
  type AcquiredDeliveryOutcome,
  createDeliveryClaimState,
  createWorkerSettlementContext,
  type DeliveryClaimState,
  getWorkerSettlementHealth,
  getWorkerSettlementRecoveryTracker,
  repairAppliedExecutionOnRedelivery,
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
  const latched = tracker.unpersistedEffects.get(resolved.key);

  if (!latched) {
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
    await latched.inFlight.catch(() => undefined);
    if (!tracker.unpersistedEffects.has(resolved.key)) {
      return { intercepted: true, outcome: 'quarantined' };
    }
    throw retainedReceiptError(
      context,
      latched.executionId,
      latched.claim.key,
      latched.initialError,
    );
  }

  let retryOutcome: 'completed' | 'quarantined' | 'completion_deferred' = 'quarantined';
  const work = (async () => {
    retryOutcome = await retryLatchedSettlement(context, tracker, latched);
  })();
  latched.inFlight = work;
  try {
    await work;
    return { intercepted: true, outcome: retryOutcome };
  } finally {
    if (latched.inFlight === work) latched.inFlight = undefined;
  }
}

/**
 * Settle a delivery after its external effect succeeded and lease ownership passed.
 * Handles Case (a) completion handback, Case (b) durable quarantine, and Case (b)
 * quarantine-write failure with in-process latch and native receipt retention.
 */
export async function settleOrRecoverPostEffect(
  context: WorkerSettlementContext,
  resolvedKey: string,
  claim: WorkerIdempotencyClaim,
  executionId: string,
  completion: WorkerCompleteExecutionOptions,
): Promise<PostEffectSettlementResult> {
  const tracker = getWorkerSettlementRecoveryTracker(context.idempotency);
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
    completion,
    failureClass: settled.failureClass,
    initialError: settled.error,
    messageId: context.queueContext?.messageId,
    skipMarkAppliedRetry: settled.failureClass === SETTLEMENT_FAILURE_CLASS.CAS_CONFLICT,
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

/**
 * Resolve a non-claimed delivery: finalize quarantined or stranded `alreadyApplied` rows
 * without calling the provider, or return `'active_conflict'` when another worker holds the claim.
 */
export async function resolveUnclaimedWorkerDelivery(
  context: WorkerSettlementContext,
  claim: WorkerIdempotencyClaim,
): Promise<
  'quarantined' | 'already_applied_done' | 'already_applied_deferred' | 'active_conflict'
> {
  if (claim.quarantined) {
    await handleQuarantinedClaimOnRedelivery(context, claim);
    return 'quarantined';
  }
  if (claim.alreadyApplied) {
    const repair = await repairAppliedExecutionOnRedelivery(context, claim);
    return repair.deferred ? 'already_applied_deferred' : 'already_applied_done';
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

async function retryLatchedSettlement(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
): Promise<'completed' | 'quarantined' | 'completion_deferred'> {
  if (!entry.skipMarkAppliedRetry && !entry.quarantineMarkerPersisted) {
    const metadata = buildAppliedMarkerMetadata(entry.executionId, entry.completion);
    const applied = await settleWriteWithVerification(
      () =>
        context.idempotency.markApplied(entry.claim.key, undefined, entry.claim.token, metadata),
      { signal: context.signal },
    );
    if (applied.settled) {
      tracker.clearLatch(entry.resolvedKey, context.workerId);
      const completed = await settleExecutionCompletion(
        context.executionState,
        entry.executionId,
        entry.completion,
        context.signal,
      );
      if (completed.settled) {
        tracker.pendingCompletions.delete(entry.claim.key);
        tracker.recordIncident(
          context.workerId,
          {
            concept: entry.concept,
            targetId: entry.targetId,
            executionId: entry.executionId,
            idempotencyKey: entry.claim.key,
            phase: 'mark_applied',
            failureClass: 'repaired',
            message: 'Settled latched unpersisted post-effect delivery on same-process redelivery.',
          },
          'repaired',
        );
        return 'completed';
      }
      await handleUnconfirmedCompletion(
        context,
        tracker,
        entry.claim.key,
        entry.executionId,
        entry.completion,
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
    tracker.recordIncident(
      context.workerId,
      {
        concept: entry.concept,
        targetId: entry.targetId,
        executionId: entry.executionId,
        idempotencyKey: entry.claim.key,
        phase: 'quarantine',
        failureClass: quarantineFailure.failureClass,
        message: formatSettlementError(quarantineFailure.error),
      },
      'quarantine_failure',
    );
    logStructuredSettlementError(context.workerId, {
      event: 'worker.settlement.quarantine_write_failed',
      concept: entry.concept,
      targetId: entry.targetId,
      executionId: entry.executionId,
      idempotencyKey: entry.claim.key,
      reason: WORKER_SETTLEMENT_QUARANTINE_REASON,
      initialFailureClass: entry.failureClass,
      quarantineFailureClass: quarantineFailure.failureClass,
      quarantineWriteFailures: tracker.quarantineWriteFailures,
      unpersistedEffectLatches: tracker.unpersistedEffects.size,
      latchActive: true,
      error: formatSettlementError(quarantineFailure.error),
    });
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
    reason: WORKER_SETTLEMENT_QUARANTINE_REASON,
    failureClass: entry.failureClass,
    quarantinedDeliveries: tracker.quarantinedDeliveries,
    latchActive: false,
    error: errorMessage,
  });
  if (!context.queueContext) throw entry.initialError;
  return { outcome: 'quarantined' };
}

async function finishLateAppliedDiscovery(
  context: WorkerSettlementContext,
  tracker: WorkerSettlementRecoveryTracker,
  entry: LatchedUnpersistedEffect,
  discovered: Extract<WorkerIdempotencyQuarantineResult, { readonly status: 'already_applied' }>,
): Promise<PostEffectSettlementResult> {
  tracker.clearLatch(entry.resolvedKey, context.workerId);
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
    return { outcome: 'completed' };
  }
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
