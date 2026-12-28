/**
 * What the settlement of one job or task delivery needs to know about it.
 *
 * @module
 */

import type { MessageContext } from '@netscript/queue';
import type {
  JobMessage,
  TaskMessage,
  WorkerIdempotencyInput,
  WorkerIdempotencyPort,
} from '@netscript/plugin-workers-core/runtime';
import type { WorkerDispatchContext, WorkerExecutionState } from '../../worker/worker-options.ts';
import { type AcceptedRun, acceptedRunOf } from './accepted-run.ts';

/** Input shared by pre-claim latch handling and post-effect settlement recovery. */
export interface WorkerSettlementContext {
  readonly workerId: string;
  readonly concept: 'job' | 'task';
  readonly targetId: string;
  readonly idempotency: WorkerIdempotencyPort;
  readonly executionState: WorkerExecutionState;
  readonly queueContext?: MessageContext;
  readonly signal?: AbortSignal;
  readonly shutdownSignal?: AbortSignal;
  /** Resolves when the delivery that owns this context has finished dispatching. */
  readonly deliveryEnded?: Promise<void>;
  /** Run that was accepted before this delivery; its id already stands for one outcome. */
  readonly run?: AcceptedRun;
  /** ISO time of the trigger. */
  readonly acceptedAt?: string;
}

/** Build the per-delivery settlement context shared by job and task dispatchers. */
export function createWorkerSettlementContext(
  context: WorkerDispatchContext,
  concept: 'job' | 'task',
  targetId: string,
  queueContext: MessageContext | undefined,
  lease: Readonly<{ signal: AbortSignal; ended?: Promise<void> }>,
  message: JobMessage | TaskMessage,
): WorkerSettlementContext {
  const run = acceptedRunOf(message);
  return {
    workerId: context.workerId,
    concept,
    targetId,
    idempotency: context.idempotency,
    executionState: context.executionState,
    queueContext,
    signal: lease.signal,
    shutdownSignal: context.shutdownSignal,
    ...(lease.ended ? { deliveryEnded: lease.ended } : {}),
    ...(run ? { run } : {}),
    ...(message.triggeredAt ? { acceptedAt: message.triggeredAt } : {}),
  };
}

/** Build the claim input of the delivery that owns `context`. */
export function deliveryClaimInput(
  context: WorkerSettlementContext,
  idempotencyKey: string | undefined,
  payload: Record<string, unknown> | undefined,
): WorkerIdempotencyInput {
  return {
    concept: context.concept,
    targetId: context.targetId,
    idempotencyKey,
    messageId: context.queueContext?.messageId,
    deliveryCount: context.queueContext?.deliveryCount,
    payload,
    ...(context.acceptedAt ? { acceptedAt: context.acceptedAt } : {}),
  };
}
