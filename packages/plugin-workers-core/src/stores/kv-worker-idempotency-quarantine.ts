import type { AtomicCheck, AtomicMutation, AtomicResult, KvKey } from '@netscript/kv';
import type {
  WorkerIdempotencyQuarantineRecord,
  WorkerIdempotencyQuarantineResult,
} from '../runtime/mod.ts';
import {
  type ActiveClaim,
  type AppliedMarker,
  type SettledReceiptRecord,
  toAlreadyAppliedQuarantineResult,
} from './kv-worker-idempotency-markers.ts';
import type { WorkerIdempotencyKvStore } from './kv-worker-idempotency-store.ts';

/** Durable keys touched when one caller key is quarantined. */
export type QuarantineKeys = Readonly<{
  active: KvKey;
  applied: KvKey;
  pending: KvKey;
  quarantined: KvKey;
  /** Settled-receipt record of the delivery being quarantined, when its message id is known. */
  settledReceipt?: KvKey;
}>;

/**
 * Durably record a quarantine entry when post-effect `markApplied` could not be confirmed.
 * This delivery's settled-receipt record, or a pending or applied marker carrying its claim token,
 * means the effect was confirmed after all, so it is reported as `already_applied` and never
 * quarantined. The
 * commit asserts all of those are still absent, so a peer that settles the same message
 * concurrently cannot be overwritten by a stale quarantine. Quarantine records have no TTL.
 */
export async function writeQuarantine(
  kv: WorkerIdempotencyKvStore,
  keys: QuarantineKeys,
  record: WorkerIdempotencyQuarantineRecord,
  attempts: number,
): Promise<WorkerIdempotencyQuarantineResult> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const [active, settled] = await Promise.all([
      kv.get<ActiveClaim>(keys.active),
      readSettlement(kv, keys, record.token, record.messageId),
    ]);
    if (settled) return settled;

    const checks: AtomicCheck[] = [
      { key: keys.pending, versionstamp: null },
      { key: keys.applied, versionstamp: null },
      { key: keys.quarantined, versionstamp: null },
    ];
    if (keys.settledReceipt) checks.push({ key: keys.settledReceipt, versionstamp: null });
    const mutations: AtomicMutation[] = [
      { type: 'set', key: keys.quarantined, value: record },
    ];
    // Release only this delivery's own active claim; another receipt may hold the key by now.
    const ownsActive = active &&
      (record.token !== undefined
        ? active.value.token === record.token
        : record.messageId !== undefined && active.value.messageId === record.messageId);
    if (active && ownsActive) {
      checks.push({ key: keys.active, versionstamp: active.versionstamp });
      mutations.push({ type: 'delete', key: keys.active });
    }

    let result: AtomicResult;
    try {
      result = await kv.atomic(checks, mutations);
    } catch (error) {
      const verified = await verifyQuarantineAfterError(kv, keys, record.token, record.messageId);
      if (verified) return verified;
      throw error;
    }
    if (result.ok) return { status: 'quarantined', record };
  }
  const settled = await verifyQuarantineAfterError(kv, keys, record.token, record.messageId);
  if (settled) return settled;
  throw new Error('Worker idempotency quarantine conflict');
}

/**
 * Existing settlement for the quarantined delivery, or `null` when none is durable.
 *
 * The delivery's own settled-receipt record is the most specific proof, so it is checked first and
 * reported with `receiptSettled`: its row was already completed by recovery and must not be
 * written again. A pending or applied marker proves this delivery's commit only when it carries
 * this delivery's claim token, or its message id when no token is given. Another receipt's marker is
 * never taken as this delivery's proof,
 * and while it exists the commit below cannot succeed.
 */
async function readSettlement(
  kv: WorkerIdempotencyKvStore,
  keys: QuarantineKeys,
  token: string | undefined,
  messageId: string | undefined,
): Promise<WorkerIdempotencyQuarantineResult | null> {
  const [pending, applied, receipt, quarantined] = await Promise.all([
    kv.get<AppliedMarker>(keys.pending),
    kv.get<AppliedMarker>(keys.applied),
    keys.settledReceipt ? kv.get<SettledReceiptRecord>(keys.settledReceipt) : null,
    kv.get<WorkerIdempotencyQuarantineRecord>(keys.quarantined),
  ]);
  if (receipt) {
    const executionId = receipt.value.executionId;
    return {
      status: 'already_applied',
      receiptSettled: true,
      ...(executionId ? { appliedExecutionId: executionId } : {}),
    };
  }
  // Ownership is the claim token, or the message id for a tokenless request; with neither, no
  // marker can be attributed to this delivery.
  const ownMarker = (entry: { value: AppliedMarker } | null) =>
    entry !== null &&
    (token !== undefined
      ? entry.value.token === token
      : messageId !== undefined && entry.value.messageId === messageId);
  if (ownMarker(pending)) return toAlreadyAppliedQuarantineResult(pending!.value);
  if (ownMarker(applied)) return toAlreadyAppliedQuarantineResult(applied!.value);
  if (quarantined) return { status: 'quarantined', record: quarantined.value };
  return null;
}

/** Read-only verification after an ambiguous quarantine write; `null` when nothing is durable. */
async function verifyQuarantineAfterError(
  kv: WorkerIdempotencyKvStore,
  keys: QuarantineKeys,
  token: string | undefined,
  messageId: string | undefined,
): Promise<WorkerIdempotencyQuarantineResult | null> {
  try {
    return await readSettlement(kv, keys, token, messageId);
  } catch {
    return null;
  }
}
