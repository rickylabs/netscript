import type { AtomicCheck, AtomicMutation, AtomicResult, KvKey } from '@netscript/kv';
import type {
  WorkerIdempotencyQuarantineRecord,
  WorkerIdempotencyQuarantineResult,
} from '../runtime/mod.ts';
import {
  type ActiveClaim,
  type AppliedMarker,
  toAlreadyAppliedQuarantineResult,
} from './kv-worker-idempotency-markers.ts';
import type { WorkerIdempotencyKvStore } from './kv-worker-idempotency-store.ts';

/** Durable keys touched when one caller key is quarantined. */
export type QuarantineKeys = Readonly<{
  active: KvKey;
  applied: KvKey;
  pending: KvKey;
  quarantined: KvKey;
}>;

/**
 * Durably record a quarantine entry when post-effect `markApplied` could not be confirmed.
 * Checks for an already-committed applied or pending marker first and stores quarantine without TTL.
 */
export async function writeQuarantine(
  kv: WorkerIdempotencyKvStore,
  keys: QuarantineKeys,
  record: WorkerIdempotencyQuarantineRecord,
  attempts: number,
): Promise<WorkerIdempotencyQuarantineResult> {
  if (kv.atomic) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const [active, pending, applied, existing] = await Promise.all([
        kv.get<ActiveClaim>(keys.active),
        kv.get<AppliedMarker>(keys.pending),
        kv.get<AppliedMarker>(keys.applied),
        kv.get<WorkerIdempotencyQuarantineRecord>(keys.quarantined),
      ]);
      if (pending) return toAlreadyAppliedQuarantineResult(pending.value);
      if (applied) return toAlreadyAppliedQuarantineResult(applied.value);
      if (existing) return { status: 'quarantined', record: existing.value };

      const checks: AtomicCheck[] = [
        { key: keys.pending, versionstamp: null },
        { key: keys.applied, versionstamp: null },
        { key: keys.quarantined, versionstamp: null },
      ];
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

  const [pending, applied, existing] = await Promise.all([
    kv.get<AppliedMarker>(keys.pending),
    kv.get<AppliedMarker>(keys.applied),
    kv.get<WorkerIdempotencyQuarantineRecord>(keys.quarantined),
  ]);
  if (pending) return toAlreadyAppliedQuarantineResult(pending.value);
  if (applied) return toAlreadyAppliedQuarantineResult(applied.value);
  if (existing) return { status: 'quarantined', record: existing.value };
  try {
    await kv.set(keys.quarantined, record);
  } catch (error) {
    const verified = await verifyQuarantineAfterError(kv, keys);
    if (verified) return verified;
    throw error;
  }
  const active = await kv.get<ActiveClaim>(keys.active);
  if (active && (record.token === undefined || active.value.token === record.token)) {
    await kv.delete(keys.active);
  }
  return { status: 'quarantined', record };
}

/** Read-only verification after an ambiguous quarantine write; `null` when nothing is durable. */
async function verifyQuarantineAfterError(
  kv: WorkerIdempotencyKvStore,
  keys: QuarantineKeys,
): Promise<WorkerIdempotencyQuarantineResult | null> {
  try {
    const [pending, applied, quarantined] = await Promise.all([
      kv.get<AppliedMarker>(keys.pending),
      kv.get<AppliedMarker>(keys.applied),
      kv.get<WorkerIdempotencyQuarantineRecord>(keys.quarantined),
    ]);
    if (pending) return toAlreadyAppliedQuarantineResult(pending.value);
    if (applied) return toAlreadyAppliedQuarantineResult(applied.value);
    if (quarantined) return { status: 'quarantined', record: quarantined.value };
    return null;
  } catch {
    return null;
  }
}
