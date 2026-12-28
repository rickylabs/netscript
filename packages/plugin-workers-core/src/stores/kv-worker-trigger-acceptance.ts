import type { KvKey } from '@netscript/kv';
import type { WorkerIdempotencyInput } from '../runtime/mod.ts';
import type { WorkerIdempotencyKvStore } from './kv-worker-idempotency-store.ts';

const ACCEPT_ATTEMPTS = 3;

/** Identity of one accepted trigger. */
export type WorkerTriggerReceipt = Readonly<{
  /** Id the execution record gets when a worker takes the message. */
  executionId: string;
  /** ISO time of the first acceptance. */
  acceptedAt: string;
}>;

/** Receipt kept under an idempotency key. */
type StoredAcceptance =
  & WorkerTriggerReceipt
  & Readonly<{
    /** Hash of the target and payload, so that a key cannot stand for two different runs. */
    fingerprint: string;
    /** False while it is unknown whether the message reached the queue. */
    enqueued: boolean;
  }>;

/** Everything one keyed acceptance needs from the store that owns the key space. */
export type TriggerAcceptanceContext = Readonly<{
  kv: WorkerIdempotencyKvStore;
  key: KvKey;
  expireIn: number;
  now: () => Date;
  /** Run that already used this key without an acceptance record, for example a quarantined one. */
  findKnownExecution: () => Promise<string | undefined>;
}>;

/** Create the receipt of a trigger that nobody can repeat. */
export function createTriggerReceipt(now: () => Date): WorkerTriggerReceipt {
  return Object.freeze({ executionId: crypto.randomUUID(), acceptedAt: now().toISOString() });
}

/**
 * Accept a keyed trigger once. The receipt is stored before the message is enqueued: a crash in
 * between leaves a receipt that the next call with the same key completes. Two concurrent calls may
 * both enqueue; they carry the same execution id and key, so the worker runs one of them.
 */
export async function acceptKeyedTrigger(
  context: TriggerAcceptanceContext,
  input: WorkerIdempotencyInput,
  enqueue: (receipt: WorkerTriggerReceipt) => Promise<void>,
): Promise<WorkerTriggerReceipt | null> {
  const fingerprint = await triggerFingerprint(input);
  const stored = await reserve(context, fingerprint);
  if (stored.fingerprint !== fingerprint) return null;
  const receipt = Object.freeze({
    executionId: stored.executionId,
    acceptedAt: stored.acceptedAt,
  });
  if (stored.enqueued) return receipt;
  await enqueue(receipt);
  try {
    await context.kv.set(context.key, { ...stored, enqueued: true }, {
      expireIn: context.expireIn,
    });
  } catch {
    // The message is in the queue. Without this mark a repeated call enqueues it again, and the
    // worker drops the second message.
  }
  return receipt;
}

async function reserve(
  context: TriggerAcceptanceContext,
  fingerprint: string,
): Promise<StoredAcceptance> {
  for (let attempt = 0; attempt < ACCEPT_ATTEMPTS; attempt++) {
    const existing = await context.kv.get<StoredAcceptance>(context.key);
    if (existing) return existing.value;
    const known = await context.findKnownExecution();
    const acceptance: StoredAcceptance = {
      ...createTriggerReceipt(context.now),
      ...(known === undefined ? {} : { executionId: known }),
      fingerprint,
      enqueued: known !== undefined,
    };
    const result = await context.kv.atomic(
      [{ key: context.key, versionstamp: null }],
      [{ type: 'set', key: context.key, value: acceptance, expireIn: context.expireIn }],
    );
    if (result.ok) return acceptance;
  }
  throw new Error('Worker trigger acceptance could not be stored.');
}

async function triggerFingerprint(input: WorkerIdempotencyInput): Promise<string> {
  // Key order is no part of a payload: clients may build the same object in another order.
  const json = JSON.stringify(
    [input.concept, input.targetId, input.payload],
    (_key, value: unknown) => {
      if (typeof value === 'bigint') return `${value}n`;
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
      return Object.fromEntries(
        Object.entries(value).sort(([left], [right]) => left < right ? -1 : 1),
      );
    },
  );
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return new Uint8Array(digest).toHex();
}
