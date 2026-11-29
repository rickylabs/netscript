/**
 * Delivery-facing settlement entry points for the first-party job and task dispatchers.
 *
 * Composes pre-claim latch interception from {@link handleLatchedUnpersistedEffect} with claim
 * acquisition and unclaimed-delivery recovery, and re-exports the per-delivery helpers the
 * dispatchers need, so dispatch code imports settlement behavior from one module.
 *
 * @module
 */

import {
  type AcquiredDeliveryOutcome,
  acquireOrRecoverDelivery as runAcquireOrRecoverDelivery,
  type DeliveryClaimState,
  recoverExistingSettlementBeforeReject as runRecoverExistingBeforeReject,
  resolveUnclaimedWorkerDelivery,
} from './settlement-completion-repair.ts';
import type { WorkerSettlementContext } from './settlement-latch.ts';
import { handleLatchedUnpersistedEffect } from './settlement-recovery.ts';

export {
  createDeliveryClaimState,
  createWorkerSettlementContext,
  settleOrRecoverPostEffect,
} from './settlement-recovery.ts';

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
