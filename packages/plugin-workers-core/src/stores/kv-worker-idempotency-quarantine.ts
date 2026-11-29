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
 * An applied or pending marker, or a settled-receipt record for the same message, means the effect
 * was confirmed after all, so it is reported as `already_applied` and never quarantined. The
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
      readSettlement(kv, keys),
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
    if (active && (record.token === undefined || active.value.token === record.token)) {
      checks.push({ key: keys.active, versionstamp: active.versionstamp });
      mutations.push({ type: 'delete', key: keys.active });
    }

    let result: AtomicResult;
    try {
      result = await kv.atomic(checks, mutations);
    } catch (error) {
      const verified = await verifyQuarantineAfterError(kv, keys);
      if (verified) return verified;
      throw error;
    }
    if (result.ok) return { status: 'quarantined', record };
  }
  const settled = await verifyQuarantineAfterError(kv, keys);
  if (settled) return settled;
  throw new Error('Worker idempotency quarantine conflict');
}

/** Existing settlement for the key or the quarantined message, or `null` when none is durable. */
async function readSettlement(
  kv: WorkerIdempotencyKvStore,
  keys: QuarantineKeys,
): Promise<WorkerIdempotencyQuarantineResult | null> {
  const [pending, applied, receipt, quarantined] = await Promise.all([
    kv.get<AppliedMarker>(keys.pending),
    kv.get<AppliedMarker>(keys.applied),
    keys.settledReceipt ? kv.get<SettledReceiptRecord>(keys.settledReceipt) : null,
    kv.get<WorkerIdempotencyQuarantineRecord>(keys.quarantined),
  ]);
  if (pending) return toAlreadyAppliedQuarantineResult(pending.value);
  if (applied) return toAlreadyAppliedQuarantineResult(applied.value);
  if (receipt) {
    const executionId = receipt.value.executionId;
    return {
      status: 'already_applied',
      ...(executionId ? { appliedExecutionId: executionId } : {}),
    };
  }
  if (quarantined) return { status: 'quarantined', record: quarantined.value };
  return null;
}

/** Read-only verification after an ambiguous quarantine write; `null` when nothing is durable. */
async function verifyQuarantineAfterError(
  kv: WorkerIdempotencyKvStore,
  keys: QuarantineKeys,
): Promise<WorkerIdempotencyQuarantineResult | null> {
  try {
    return await readSettlement(kv, keys);
  } catch {
    return null;
  }
}
