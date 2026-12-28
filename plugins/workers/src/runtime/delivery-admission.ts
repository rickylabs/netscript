/**
 * Decision whether a job or task delivery may start its handler.
 *
 * @module
 */

import type { WorkerIdempotencyClaim } from '@netscript/plugin-workers-core/runtime';
import type { WorkerCreateExecutionOptions } from '../../worker/worker-options.ts';
import {
  isFinalStatus,
  readRun,
  refuseRun,
  RunRefusedError,
  settleStoredRun,
} from './accepted-run.ts';
import {
  acquireOrRecoverDelivery,
  type DeliveryClaimState,
  requireEnabledTargetOrRecover,
  targetRefusal,
  type WorkerSettlementContext,
} from './settlement-recovery.ts';

/** One delivery that asks to start. */
export interface DeliveryAdmissionRequest<T extends { readonly enabled?: boolean }> {
  readonly context: WorkerSettlementContext;
  readonly label: 'Job' | 'Task';
  readonly message: Readonly<{ idempotencyKey?: string; payload?: Record<string, unknown> }>;
  /** Execution to create for the delivery. */
  readonly record: WorkerCreateExecutionOptions;
  readonly state: DeliveryClaimState;
  /** Read the job or task definition. */
  readonly loadTarget: () => Promise<T | undefined>;
  /** Called with the definition once the delivery may ask for its handler. */
  readonly onTarget: (target: T) => void;
}

/** Outcome of an admission. Only `claimed` may start the handler. */
export type DeliveryAdmission<T> =
  | Readonly<{
    status: 'claimed';
    target: T;
    resolvedKey: string;
    claim: WorkerIdempotencyClaim;
  }>
  /** Recovery already answered for the message. */
  | Readonly<{ status: 'handled' }>
  /** The run has its outcome; the message is a repetition. */
  | Readonly<{ status: 'skip'; claim: WorkerIdempotencyClaim }>
  /** Another delivery runs now. */
  | Readonly<{ status: 'conflict'; claim: WorkerIdempotencyClaim }>;

/**
 * Claim a delivery and find its target.
 *
 * A run that was accepted before is claimed first and judged afterwards: only the owner of the
 * claim can tell that it has no outcome yet. A fault while reading any store is no refusal; it is
 * thrown with `preEffectPersistenceFailure` set, so that the message comes back.
 */
export async function admitDelivery<T extends { readonly enabled?: boolean }>(
  request: DeliveryAdmissionRequest<T>,
): Promise<DeliveryAdmission<T>> {
  const { context, message, state } = request;
  const run = context.run;
  if (!run) {
    const target = await requireEnabledTargetOrRecover(
      await retryable(state, request.loadTarget),
      request.label,
      context,
      message,
      state,
    );
    if (!target) return { status: 'handled' };
    request.onTarget(target);
    const acquired = await acquireOrRecoverDelivery(
      context,
      message.idempotencyKey,
      message.payload,
      state,
    );
    return acquired.status === 'claimed' ? { ...acquired, target } : acquired;
  }

  const acquired = await acquireOrRecoverDelivery(context, run.claimKey, message.payload, state);
  if (acquired.status === 'conflict') return acquired;
  if (acquired.status !== 'claimed') {
    const deferred = acquired.status === 'handled' && acquired.deferred === true;
    const holder = deferred ? undefined : otherHolder(state.claim, run.id);
    if (holder) {
      await retryable(
        state,
        () => refuseRun(context.executionState, { ...request.record, id: run.id }, holder),
      );
    }
    return acquired;
  }

  const stored = await retryable(state, () => readRun(context.executionState, run.id));
  if (stored && isFinalStatus(stored.status)) {
    await retryable(state, () => settleStoredRun(context, acquired.claim, stored));
    return { status: 'skip', claim: { ...acquired.claim, alreadyApplied: true } };
  }
  const target = await retryable(state, request.loadTarget);
  if (!target?.enabled) {
    throw new RunRefusedError(targetRefusal(target, request.label, context.targetId));
  }
  request.onTarget(target);
  return { ...acquired, target };
}

/** Reason to refuse `runId` when the settled run behind its key is a different one. */
function otherHolder(
  claim: WorkerIdempotencyClaim | undefined,
  runId: string,
): string | undefined {
  // Without a claim, or with a settled receipt, the answer came from this very message.
  if (!claim || claim.receiptSettled) return undefined;
  const holder = claim.quarantined ? claim.quarantine?.executionId : claim.appliedExecutionId;
  if (holder === runId) return undefined;
  return `The idempotency key already belongs to ${holder ? `run '${holder}'` : 'another run'}.`;
}

async function retryable<T>(state: DeliveryClaimState, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    state.preEffectPersistenceFailure = true;
    throw error;
  }
}
