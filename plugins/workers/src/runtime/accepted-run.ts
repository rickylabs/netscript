/**
 * Runs whose id was given out before a worker took the message.
 *
 * The caller of the workers API already holds such an id, so it stands for exactly one outcome:
 * every delivery of the run claims the same key, every final result is stored under that claim, and
 * a delivery whose outcome cannot be stored goes back to the queue.
 *
 * @module
 */

import type {
  JobMessage,
  TaskMessage,
  WorkerIdempotencyClaim,
} from '@netscript/plugin-workers-core/runtime';
import type {
  WorkerCompleteExecutionOptions,
  WorkerCreateExecutionOptions,
  WorkerExecutionRecord,
  WorkerExecutionState,
} from '../../worker/worker-options.ts';
import {
  buildAppliedMarkerMetadata,
  clearPendingCompletionBestEffort,
  createExecutionWithRetry,
  type ReadableExecutionState,
  requireSettledWrite,
  settleAppliedExecution,
  settleExecutionCompletion,
} from './settlement-persistence.ts';
import type { WorkerSettlementContext } from './settlement-context.ts';

/** A message repeated at the end of its acceptance can still wait in the queue for this time. */
const LATE_MESSAGE_MS = 24 * 60 * 60_000;

/** Identity of a run that was accepted before its delivery. */
export interface AcceptedRun {
  /** Execution id the caller already holds. */
  readonly id: string;
  /** Key of the caller, or the id: deliveries of one run exclude each other through it. */
  readonly claimKey: string;
  /** ISO time until which the outcome has to be known, when the acceptance has an end. */
  readonly keepUntil?: string;
}

/** Stored execution with the fields that describe its result. */
export type StoredExecution =
  & WorkerExecutionRecord
  & Readonly<{
    status?: string;
    exitCode?: number | null;
    result?: Record<string, unknown> | null;
    error?: string | null;
  }>;

/** A run that will never start: its target is missing or disabled, or its key is taken. */
export class RunRefusedError extends Error {
  /** Create the error with the reason that is stored on the execution. */
  constructor(reason: string) {
    super(reason);
    this.name = 'RunRefusedError';
  }
}

/** Read the accepted run of a message; `undefined` when the worker creates the execution id. */
export function acceptedRunOf(message: JobMessage | TaskMessage): AcceptedRun | undefined {
  const { executionId: id, idempotencyKey } = message;
  if (!id) return undefined;
  const acceptedUntil = Date.parse(message.acceptedUntil ?? '');
  return {
    id,
    claimKey: idempotencyKey || `run:${id}`,
    ...(Number.isFinite(acceptedUntil)
      ? { keepUntil: new Date(acceptedUntil + LATE_MESSAGE_MS).toISOString() }
      : {}),
  };
}

/** Whether a stored status is a final result. */
export function isFinalStatus(status: string | undefined): boolean {
  return status !== undefined && status !== 'running' && status !== 'pending' &&
    status !== 'queued';
}

/** Read the execution of an accepted run; `null` also when the state store cannot read. */
export function readRun(
  executionState: WorkerExecutionState,
  id: string,
): Promise<StoredExecution | null> {
  const readable = executionState as WorkerExecutionState & ReadableExecutionState;
  return typeof readable.get === 'function'
    ? requireSettledWrite(() => readable.get!(id))
    : Promise.resolve(null);
}

/**
 * Give a run that will never start a failed result. A run that already has a final result keeps it.
 * Returns the stored execution and throws while nothing could be stored.
 */
export async function refuseRun(
  executionState: WorkerExecutionState,
  record: WorkerCreateExecutionOptions & Readonly<{ id: string }>,
  reason: string,
): Promise<StoredExecution> {
  if (typeof executionState.refuse === 'function') {
    return await requireSettledWrite(() => executionState.refuse!(record, reason));
  }
  const stored = await readRun(executionState, record.id);
  if (isFinalStatus(stored?.status)) return stored!;
  if (!stored) await createExecutionWithRetry(executionState, record);
  const completion = { status: 'failed', exitCode: 1, error: reason } as const;
  const completed = await settleExecutionCompletion(executionState, record.id, completion);
  if (!completed.settled) throw completed.error;
  return { id: record.id, ...completion };
}

/** Close the claim of a run whose execution already has its final result. */
export async function settleStoredRun(
  context: WorkerSettlementContext,
  claim: WorkerIdempotencyClaim,
  stored: StoredExecution,
): Promise<void> {
  const metadata = buildAppliedMarkerMetadata(stored.id, {
    status: stored.status as WorkerCompleteExecutionOptions['status'],
    exitCode: stored.exitCode ?? undefined,
    result: stored.result,
    error: stored.error,
  }, context.run?.keepUntil);
  await requireSettledWrite(() =>
    context.idempotency.markApplied(claim.key, undefined, claim.token, metadata)
  );
  await clearPendingCompletionBestEffort(context.idempotency, claim.key, stored.id);
}

/**
 * Store a failure as the only outcome of an accepted run, and throw while it is not stored.
 *
 * After a handler has run, the marker comes first: only the owner of the claim can write it, and a
 * later delivery completes the execution from it. A run that never started is refused instead.
 */
export async function settleFailedRun(
  context: WorkerSettlementContext,
  claim: WorkerIdempotencyClaim,
  record: WorkerCreateExecutionOptions,
  started: boolean,
  completion: WorkerCompleteExecutionOptions,
): Promise<void> {
  const id = context.run!.id;
  if (!started) {
    const reason = completion.error ?? 'The run was refused.';
    const stored = await refuseRun(context.executionState, { ...record, id }, reason);
    return await settleStoredRun(context, claim, stored);
  }
  const settled = await settleAppliedExecution({
    idempotency: context.idempotency,
    executionState: context.executionState,
    claim,
    executionId: id,
    completion,
    keepUntil: context.run!.keepUntil,
  });
  if (!settled.settled) throw settled.error;
}
