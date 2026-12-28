import type { AtomicCheck, AtomicMutation, AtomicResult, KvEntry, KvKey } from '@netscript/kv';
import type {
  WorkerIdempotencyQuarantineRecord,
  WorkerIdempotencyQuarantineResult,
} from '../runtime/mod.ts';
import {
  type AcceptedTrigger,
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

/** Quarantine record together with the trigger of the run, when its claim was still known. */
export type StoredQuarantineRecord =
  & WorkerIdempotencyQuarantineRecord
  & Readonly<{ acceptedTrigger?: AcceptedTrigger }>;

type Entry<T> = KvEntry<T> | null;
type Settlement = Readonly<{
  pending: Entry<AppliedMarker>;
  applied: Entry<AppliedMarker>;
  receipt: Entry<SettledReceiptRecord>;
  quarantined: Entry<WorkerIdempotencyQuarantineRecord>;
}>;

/**
 * Durably record a quarantine entry when post-effect settlement cannot be confirmed.
 *
 * For `post_effect_mark_applied_unconfirmed`, this delivery's settled-receipt record, or a pending
 * or applied marker carrying its claim token, means the effect was confirmed after all. It is then
 * reported as `already_applied` and never quarantined.
 *
 * For `post_effect_execution_missing`, the delivery's own markers prove an applied effect whose
 * execution row no longer exists, so they cannot be completed. The quarantine replaces the
 * delivery's own pending guard in the same commit; only a settled-receipt record still wins.
 *
 * Another receipt's marker is never taken as this delivery's proof, and while it exists the
 * commit cannot succeed. Quarantine records have no TTL.
 */
export async function writeQuarantine(
  kv: WorkerIdempotencyKvStore,
  keys: QuarantineKeys,
  record: WorkerIdempotencyQuarantineRecord,
  attempts: number,
): Promise<WorkerIdempotencyQuarantineResult> {
  const vanished = record.reason === 'post_effect_execution_missing';
  const owns = (entry: { value: { token?: string; messageId?: string } } | null) =>
    entry !== null &&
    (record.token !== undefined
      ? entry.value.token === record.token
      : record.messageId !== undefined && entry.value.messageId === record.messageId);

  for (let attempt = 0; attempt < attempts; attempt++) {
    const [active, settlement] = await Promise.all([
      kv.get<ActiveClaim>(keys.active),
      readSettlement(kv, keys),
    ]);
    const settled = settledResult(settlement, owns, vanished);
    if (settled) return settled;

    const trigger = active && owns(active) ? active.value.acceptedTrigger : undefined;
    const stored: StoredQuarantineRecord = trigger
      ? { ...record, acceptedTrigger: trigger }
      : record;
    const checks: AtomicCheck[] = [{ key: keys.quarantined, versionstamp: null }];
    const mutations: AtomicMutation[] = [{ type: 'set', key: keys.quarantined, value: stored }];
    if (keys.settledReceipt) checks.push({ key: keys.settledReceipt, versionstamp: null });
    if (vanished && owns(settlement.pending)) {
      // Retire this delivery's own guard: its execution row is gone and can never complete.
      checks.push({ key: keys.pending, versionstamp: settlement.pending!.versionstamp });
      mutations.push({ type: 'delete', key: keys.pending });
    } else {
      checks.push({ key: keys.pending, versionstamp: null });
    }
    if (vanished && owns(settlement.applied)) {
      checks.push({ key: keys.applied, versionstamp: settlement.applied!.versionstamp });
    } else {
      checks.push({ key: keys.applied, versionstamp: null });
    }
    // Release only this delivery's own active claim; another receipt may hold the key by now.
    if (active && owns(active)) {
      checks.push({ key: keys.active, versionstamp: active.versionstamp });
      mutations.push({ type: 'delete', key: keys.active });
    }

    let result: AtomicResult;
    try {
      result = await kv.atomic(checks, mutations);
    } catch (error) {
      const verified = await verifyQuarantineAfterError(kv, keys, owns, vanished);
      if (verified) return verified;
      throw error;
    }
    if (result.ok) return { status: 'quarantined', record };
  }
  const settled = await verifyQuarantineAfterError(kv, keys, owns, vanished);
  if (settled) return settled;
  throw new Error('Worker idempotency quarantine conflict');
}

async function readSettlement(
  kv: WorkerIdempotencyKvStore,
  keys: QuarantineKeys,
): Promise<Settlement> {
  const [pending, applied, receipt, quarantined] = await Promise.all([
    kv.get<AppliedMarker>(keys.pending),
    kv.get<AppliedMarker>(keys.applied),
    keys.settledReceipt ? kv.get<SettledReceiptRecord>(keys.settledReceipt) : null,
    kv.get<WorkerIdempotencyQuarantineRecord>(keys.quarantined),
  ]);
  return { pending, applied, receipt, quarantined };
}

/**
 * Existing settlement that makes a quarantine unnecessary, or `null`.
 *
 * The delivery's own settled-receipt record is the most specific proof. It is reported with
 * `receiptSettled`, because recovery already completed that row and it must not be written again.
 * Ownership of a marker is the claim token, or the message id for a tokenless request.
 */
function settledResult(
  { pending, applied, receipt, quarantined }: Settlement,
  owns: (entry: { value: { token?: string; messageId?: string } } | null) => boolean,
  vanished: boolean,
): WorkerIdempotencyQuarantineResult | null {
  if (receipt) {
    const executionId = receipt.value.executionId;
    return {
      status: 'already_applied',
      receiptSettled: true,
      ...(executionId ? { appliedExecutionId: executionId } : {}),
    };
  }
  if (!vanished && owns(pending)) return toAlreadyAppliedQuarantineResult(pending!.value);
  if (!vanished && owns(applied)) return toAlreadyAppliedQuarantineResult(applied!.value);
  if (quarantined) return { status: 'quarantined', record: quarantined.value };
  return null;
}

/** Read-only verification after an ambiguous quarantine write; `null` when nothing is durable. */
async function verifyQuarantineAfterError(
  kv: WorkerIdempotencyKvStore,
  keys: QuarantineKeys,
  owns: (entry: { value: { token?: string; messageId?: string } } | null) => boolean,
  vanished: boolean,
): Promise<WorkerIdempotencyQuarantineResult | null> {
  try {
    return settledResult(await readSettlement(kv, keys), owns, vanished);
  } catch {
    return null;
  }
}
