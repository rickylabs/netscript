/**
 * Bounded completion payloads and execution-row updates used by post-effect settlement recovery.
 *
 * @module
 */

import type {
  WorkerIdempotencyAppliedMetadata,
  WorkerSettlementQuarantineReason,
} from '@netscript/plugin-workers-core/runtime';
import type { WorkerCompleteExecutionOptions } from '../../worker/worker-options.ts';

/** Distinct operator-visible reason persisted on quarantined post-effect deliveries. */
export const WORKER_SETTLEMENT_QUARANTINE_REASON: WorkerSettlementQuarantineReason =
  'post_effect_mark_applied_unconfirmed';

const MAX_REPAIR_RESULT_BYTES = 16_384;

/** Bound a structured result payload to the KV-safe repair/marker size cap. */
export function boundResultForPersistence(
  result: Record<string, unknown> | null | undefined,
): Record<string, unknown> | undefined {
  if (result === undefined || result === null) return undefined;
  try {
    const encoded = new TextEncoder().encode(JSON.stringify(result));
    return encoded.byteLength <= MAX_REPAIR_RESULT_BYTES ? result : undefined;
  } catch {
    return undefined;
  }
}

/** Return completion options whose structured result fits within the KV-safe repair size cap. */
export function boundCompletionForPersistence(
  completion: WorkerCompleteExecutionOptions,
): WorkerCompleteExecutionOptions {
  return {
    status: completion.status,
    exitCode: completion.exitCode,
    result: boundResultForPersistence(completion.result),
    error: completion.error,
  };
}

/** Resolve bounded completion options from durable applied metadata or in-process fallback. */
export function resolveCompletionPayload(
  preferred: WorkerCompleteExecutionOptions | undefined,
  durable: WorkerIdempotencyAppliedMetadata | undefined,
): WorkerCompleteExecutionOptions {
  if (
    durable &&
    (durable.status !== undefined || durable.exitCode !== undefined ||
      durable.result !== undefined || durable.error !== undefined)
  ) {
    const status = durable.status ?? 'completed';
    return {
      status,
      exitCode: durable.exitCode ?? (status === 'completed' ? 0 : 1),
      result: boundResultForPersistence(durable.result),
      error: durable.error ?? undefined,
    };
  }
  if (preferred) return boundCompletionForPersistence(preferred);
  return { status: 'completed', exitCode: 0 };
}

/** Build the execution-row completion options for a durably quarantined post-effect delivery. */
export function buildQuarantinedExecutionUpdate(
  failureClass: string,
  errorMessage: string,
  completion?: WorkerCompleteExecutionOptions,
): WorkerCompleteExecutionOptions {
  return {
    status: 'quarantined',
    exitCode: completion?.exitCode ?? 0,
    result: boundResultForPersistence(completion?.result),
    error: `${WORKER_SETTLEMENT_QUARANTINE_REASON} (${failureClass}): ${errorMessage}`,
  };
}
