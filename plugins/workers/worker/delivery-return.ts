import { type TriggerType, TriggerTypeSchema } from '@netscript/plugin-workers-core/runtime';
import type { MessageContext } from '@netscript/queue';
import { RunRefusedError } from '../src/runtime/accepted-run.ts';
import type { WorkerSettlementContext } from '../src/runtime/settlement-recovery.ts';
import type { WorkerDeliveryLease } from './delivery-lease.ts';

/** Narrow a wire-supplied `triggeredBy` string to the canonical {@link TriggerType}. */
export function normalizeTriggeredBy(triggeredBy: string): TriggerType {
  return TriggerTypeSchema.parse(triggeredBy);
}

/**
 * Whether an accepted run ended before its handler for another reason than a refusal. Such an end
 * says nothing about the run, so its message has to come back.
 */
export function endedWithoutOutcome(
  settlement: WorkerSettlementContext,
  executionId: string | undefined,
  error: unknown,
): boolean {
  return settlement.run !== undefined && executionId === undefined &&
    !(error instanceof RunRefusedError);
}

/** Return the message to its queue. A direct call without a queue gets the error instead. */
export async function requeueOrThrow(
  queueContext: MessageContext | undefined,
  lease: WorkerDeliveryLease,
  error: unknown,
  attemptFailed: boolean,
): Promise<void> {
  if (!queueContext) throw error;
  const shutdown = !attemptFailed && error === lease.signal.reason &&
    error instanceof Error && error.name === 'ShutdownError';
  await queueContext.nack({ requeue: true, ...(shutdown ? { preserveDeliveryCount: true } : {}) });
}
