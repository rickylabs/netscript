/**
 * Worker settlement persistence adapters built on {@link settleWriteWithVerification}.
 *
 * Bridges idempotency and execution-state storage ports to the locked bounded transient
 * retry policy and read-only post-error verification.
 *
 * @module
 */

import type {
  WorkerIdempotencyAppliedMetadata,
  WorkerIdempotencyClaim,
  WorkerIdempotencyInput,
  WorkerIdempotencyPort,
} from '@netscript/plugin-workers-core/runtime';
import type { MessageContext } from '@netscript/queue';
import type {
  WorkerCompleteExecutionOptions,
  WorkerCreateExecutionOptions,
  WorkerExecutionRecord,
  WorkerExecutionState,
} from '../../worker/worker-options.ts';
import {
  type FailedSettlementOutcome,
  requireSettledWrite,
  SETTLEMENT_FAILURE_CLASS,
  type SettlementCommitVerification,
  type SettlementOutcome,
  settleWriteWithVerification,
} from './settlement-retry.ts';

export {
  classifySettlementWriteFailure,
  DEFAULT_SETTLEMENT_RETRY_POLICY,
  type FailedSettlementOutcome,
  requireSettledWrite,
  SETTLEMENT_FAILURE_CLASS,
  type SettlementCommitVerification,
  type SettlementFailureClass,
  type SettlementOutcome,
  type SettlementRetryPolicy,
  type SettlementWriteOptions,
  settleWriteWithVerification,
} from './settlement-retry.ts';

/** Internal structural port for read-only execution-state lookups without expanding public types. */
export interface ReadableExecutionState {
  readonly get?: (
    executionId: string,
  ) => Promise<(WorkerExecutionRecord & { readonly status?: string }) | null>;
}

/** Failure phase distinguishing Case (b) (`mark_applied`) from Case (a) (`execution_complete`). */
export type AppliedSettlementPhase = 'mark_applied' | 'execution_complete';

/** Discriminated result of settling both `markApplied` and `executionState.complete`. */
export type AppliedExecutionSettlementOutcome =
  | Readonly<{
    settled: true;
    value: WorkerExecutionRecord | null;
    attempts: number;
    verifiedAfterUnknown: boolean;
    /** The row was removed before completion; the receipt was fenced as settled instead. */
    executionMissing?: boolean;
  }>
  | Readonly<{
    settled: false;
    phase: AppliedSettlementPhase;
    failureClass: FailedSettlementOutcome['failureClass'];
    error: unknown;
    attempts: number;
  }>;

/** Inputs for settling a job or task after its handler reported success. */
export interface SettleAppliedExecutionInput {
  readonly idempotency: WorkerIdempotencyPort;
  readonly executionState: WorkerExecutionState;
  readonly claim: WorkerIdempotencyClaim;
  readonly executionId: string;
  readonly completion: WorkerCompleteExecutionOptions;
  readonly signal?: AbortSignal;
}

/** Build a normalized idempotency claim input for one job or task delivery. */
export function buildWorkerClaimInput(
  concept: 'job' | 'task',
  targetId: string,
  idempotencyKey: string | undefined,
  payload: Record<string, unknown> | undefined,
  queueContext?: MessageContext,
): WorkerIdempotencyInput {
  return {
    concept,
    targetId,
    idempotencyKey,
    messageId: queueContext?.messageId,
    deliveryCount: queueContext?.deliveryCount,
    payload,
  };
}

/**
 * Read-only check for whether an execution row already transitioned to `expectedStatus`.
 */
export async function verifyExecutionStatus(
  executionState: WorkerExecutionState & ReadableExecutionState,
  executionId: string,
  expectedStatus: WorkerCompleteExecutionOptions['status'] | 'running',
): Promise<SettlementCommitVerification<WorkerExecutionRecord | null>> {
  if (typeof executionState.get !== 'function') {
    return { committed: false };
  }
  const existing = await executionState.get(executionId);
  if (existing && existing.status === expectedStatus) {
    return { committed: true, value: existing };
  }
  return { committed: false };
}

/** Create an execution record with bounded retry on transient SQLite lock contention. */
export function createExecutionWithRetry(
  executionState: WorkerExecutionState,
  options: WorkerCreateExecutionOptions,
  signal?: AbortSignal,
  onFailure?: (failure: FailedSettlementOutcome) => void,
): Promise<WorkerExecutionRecord> {
  return requireSettledWrite(() => executionState.create(options), { signal }, onFailure);
}

/**
 * Persist an execution state transition (`start`) with bounded transient retry
 * and read-only status verification on unknown commit outcomes.
 */
export function startExecutionWithVerification(
  executionState: WorkerExecutionState,
  executionId: string,
  signal?: AbortSignal,
  onFailure?: (failure: FailedSettlementOutcome) => void,
): Promise<WorkerExecutionRecord | null> {
  return requireSettledWrite(
    () => executionState.start(executionId),
    {
      signal,
      verifyCommitted: () => verifyExecutionStatus(executionState, executionId, 'running'),
    },
    onFailure,
  );
}

/**
 * Persist an execution state transition (`complete`) with bounded transient retry
 * and read-only status verification on unknown commit outcomes.
 */
export function settleExecutionCompletion(
  executionState: WorkerExecutionState,
  executionId: string,
  completion: WorkerCompleteExecutionOptions,
  signal?: AbortSignal,
): Promise<SettlementOutcome<WorkerExecutionRecord | null>> {
  return settleWriteWithVerification(
    () => executionState.complete(executionId, completion),
    {
      signal,
      verifyCommitted: () => verifyExecutionStatus(executionState, executionId, completion.status),
    },
  );
}

/** The execution row a recovery path would complete no longer exists in its execution store. */
export class ExecutionRowMissingError extends Error {
  /** Create the error for one missing execution row. */
  constructor(readonly executionId: string) {
    super(`Execution ${executionId} no longer exists`);
    this.name = 'ExecutionRowMissingError';
  }
}

/** Whether a recovery completion failed because its execution row no longer exists. */
export function isExecutionRowMissing(outcome: SettlementOutcome<unknown>): boolean {
  return !outcome.settled && outcome.error instanceof ExecutionRowMissingError;
}

/**
 * Complete an execution from a recovery path unless it already reached a terminal status. A peer
 * may have completed the row while this process still held a latch or a cached applied state, and
 * `complete` rewrites `completedAt` and `duration`, so a terminal row is reported settled as is.
 */
export async function settleRecoveredCompletion(
  executionState: WorkerExecutionState,
  executionId: string,
  completion: WorkerCompleteExecutionOptions,
  signal?: AbortSignal,
): Promise<SettlementOutcome<WorkerExecutionRecord | null>> {
  const readable = executionState as WorkerExecutionState & ReadableExecutionState;
  if (typeof readable.get === 'function') {
    const read = await settleWriteWithVerification(() => readable.get!(executionId), { signal });
    // An unread status cannot rule out a terminal row: defer rather than risk rewriting it.
    if (!read.settled) return read;
    if (read.value === null) return missingRow(executionId);
    const status = read.value?.status;
    if (status && status !== 'running' && status !== 'pending' && status !== 'queued') {
      return {
        settled: true,
        value: read.value,
        attempts: 0,
        verifiedAfterUnknown: false,
      };
    }
  }
  const done = await settleExecutionCompletion(executionState, executionId, completion, signal);
  // A store that can read rows returns `null` from complete() only when the row is gone.
  if (done.settled && done.value === null && typeof readable.get === 'function') {
    return missingRow(executionId);
  }
  return done;
}

function missingRow(executionId: string): SettlementOutcome<WorkerExecutionRecord | null> {
  return {
    settled: false,
    failureClass: SETTLEMENT_FAILURE_CLASS.UNKNOWN_COMMIT_OUTCOME,
    error: new ExecutionRowMissingError(executionId),
    attempts: 0,
  };
}

/** Build bounded applied-marker metadata linking a durable applied marker to its execution row. */
export function buildAppliedMarkerMetadata(
  executionId: string,
  completion: WorkerCompleteExecutionOptions,
): WorkerIdempotencyAppliedMetadata {
  return {
    executionId,
    exitCode: completion.exitCode,
    result: completion.result,
    error: completion.error,
  };
}

/**
 * Clear the no-TTL pending-completion guard with bounded transient retry. Recovery paths pass
 * `recordSettledReceipt` so the guarded message keeps durable receipt-scoped proof, and
 * `settledMessageId` when they already know the message that applied the effect.
 */
export async function settleClearPendingCompletion(
  idempotency: WorkerIdempotencyPort,
  key: string,
  executionId?: string,
  signal?: AbortSignal,
  recordSettledReceipt = false,
  settledMessageId?: string,
): Promise<SettlementOutcome<void>> {
  if (typeof idempotency.clearPendingCompletion !== 'function') {
    return { settled: true, value: undefined, attempts: 0, verifiedAfterUnknown: false };
  }
  const options = recordSettledReceipt
    ? { recordSettledReceipt: true, settledMessageId }
    : undefined;
  return await settleWriteWithVerification(
    () => idempotency.clearPendingCompletion!(key, executionId, options),
    { signal },
  );
}

/** Best-effort removal of the no-TTL pending-completion guard after execution completion commits. */
export async function clearPendingCompletionBestEffort(
  idempotency: WorkerIdempotencyPort,
  key: string,
  executionId?: string,
  signal?: AbortSignal,
  recordSettledReceipt = false,
  settledMessageId?: string,
): Promise<void> {
  try {
    await settleClearPendingCompletion(
      idempotency,
      key,
      executionId,
      signal,
      recordSettledReceipt,
      settledMessageId,
    );
  } catch {
    // Remaining pending markers carry messageId provenance and are cleared on the next delivery.
  }
}

/**
 * Persist post-effect settlement (`markApplied` followed by `executionState.complete`)
 * using bounded transient retries and read-only verification on ambiguous outcomes.
 *
 * Returns the exact failed phase (`mark_applied` vs `execution_complete`) so callers
 * can distinguish Case (a) completion repair from Case (b) quarantine.
 */
export async function settleAppliedExecution(
  input: SettleAppliedExecutionInput,
): Promise<AppliedExecutionSettlementOutcome> {
  const metadata = buildAppliedMarkerMetadata(input.executionId, input.completion);
  const applied = await settleWriteWithVerification(
    () => input.idempotency.markApplied(input.claim.key, undefined, input.claim.token, metadata),
    { signal: input.signal },
  );
  if (!applied.settled) {
    return { ...applied, phase: 'mark_applied' };
  }

  const completed = await settleExecutionCompletion(
    input.executionState,
    input.executionId,
    input.completion,
    input.signal,
  );
  if (!completed.settled) {
    return { ...completed, phase: 'execution_complete' };
  }
  // A readable store returns `null` from complete() only when the row is gone. The applied mark
  // proves the effect ran, so the guard is cleared with a settled receipt that fences redelivery.
  const executionMissing = completed.value === null &&
    typeof (input.executionState as ReadableExecutionState).get === 'function';
  await clearPendingCompletionBestEffort(
    input.idempotency,
    input.claim.key,
    input.executionId,
    undefined,
    executionMissing,
  );
  return executionMissing ? { ...completed, executionMissing } : completed;
}

/**
 * Release an uncommitted active idempotency claim with bounded transient busy retry.
 *
 * Intentionally omits an already-aborted shutdown signal so shutdown cleanup can still
 * free the active marker for replacement workers.
 */
export async function releaseClaimWithRetry(
  idempotency: WorkerIdempotencyPort,
  key: string,
  token?: string,
): Promise<void> {
  const outcome = await settleWriteWithVerification(() => idempotency.release(key, token));
  if (!outcome.settled) {
    throw outcome.error;
  }
}

/** Log and best-effort persist a job failure, timeout, or cancellation status. */
export async function recordJobFailureBestEffort(
  workerId: string,
  jobId: string,
  topic: string | undefined,
  executionState: WorkerExecutionState,
  executionId: string | undefined,
  error: unknown,
): Promise<void> {
  const errorMessage = error instanceof Error ? error.message : String(error);
  const cause = error instanceof Error ? error.name : undefined;
  const status = cause === 'TimeoutError'
    ? 'timeout'
    : cause === 'ShutdownError' || cause === 'AbortError'
    ? 'cancelled'
    : 'failed';
  console.error(`[Worker ${workerId}] Job '${jobId}' ${status}:`, errorMessage);
  if (topic) {
    await recordExecutionFailureBestEffort(
      workerId,
      'job failure state',
      executionState,
      executionId,
      {
        status,
        exitCode: 1,
        error: errorMessage,
      },
    );
  }
}

/**
 * Leave a failed record for a delivery that ended before its execution started, such as a job that
 * was disabled meanwhile. The caller who triggered it already holds this id and has to find out.
 */
export async function recordRefusedExecutionBestEffort(
  workerId: string,
  executionState: WorkerExecutionState,
  options: WorkerCreateExecutionOptions,
  error: unknown,
): Promise<void> {
  if (options.id === undefined) return;
  try {
    await createExecutionWithRetry(executionState, options);
  } catch (stateError) {
    console.error(
      `[Worker ${workerId}] Failed to record refused execution:`,
      stateError instanceof Error ? stateError.message : String(stateError),
    );
    return;
  }
  await recordExecutionFailureBestEffort(
    workerId,
    'refused execution',
    executionState,
    options.id,
    {
      status: 'failed',
      exitCode: 1,
      error: error instanceof Error ? error.message : String(error),
    },
  );
}

/**
 * Best-effort reporting for post-effect settlement or diagnostic faults.
 *
 * Diagnostic sink failures are swallowed so reporting can never convert a settled
 * delivery into a callback rejection or counted nack.
 */
export function logPostEffectSettlementFailure(
  workerId: string,
  concept: 'Job' | 'Task',
  id: string,
  failure: FailedSettlementOutcome | undefined,
  error: unknown,
): void {
  try {
    const classification = failure?.failureClass ?? 'post_success_error';
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[Worker ${workerId}] ${concept} '${id}' settlement failed (${classification}) after successful execution:`,
      message,
    );
  } catch {
    // Secondary diagnostic sink errors must never alter a settled delivery outcome.
  }
}

/**
 * Best-effort persistence of a failure/timeout/cancelled execution status without
 * throwing secondary persistence errors over the primary failure path.
 */
export async function recordExecutionFailureBestEffort(
  workerId: string,
  label: string,
  executionState: WorkerExecutionState,
  executionId: string | undefined,
  completion: WorkerCompleteExecutionOptions,
): Promise<void> {
  if (!executionId) return;
  try {
    const outcome = await settleExecutionCompletion(executionState, executionId, completion);
    if (!outcome.settled) {
      console.error(
        `[Worker ${workerId}] Failed to record ${label}:`,
        outcome.error instanceof Error ? outcome.error.message : String(outcome.error),
      );
    }
  } catch (stateError) {
    console.error(
      `[Worker ${workerId}] Failed to record ${label}:`,
      stateError instanceof Error ? stateError.message : String(stateError),
    );
  }
}
