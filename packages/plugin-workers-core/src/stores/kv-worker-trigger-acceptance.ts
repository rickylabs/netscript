import type { KvKey } from '@netscript/kv';
import type { WorkerIdempotencyInput } from '../runtime/mod.ts';
import type { AcceptedTrigger, AppliedMarker } from './kv-worker-idempotency-markers.ts';
import type { WorkerIdempotencyKvStore } from './kv-worker-idempotency-store.ts';

const ACCEPT_ATTEMPTS = 3;

/** Identity of one accepted trigger. */
export type WorkerTriggerReceipt = Readonly<{
  /** Id the execution record gets when a worker takes the message. */
  executionId: string;
  /** ISO time of the first acceptance. */
  acceptedAt: string;
  /**
   * ISO time until which the same key returns this receipt. Put it in the message, so that the
   * worker keeps the outcome at least as long. Absent for a trigger without a key.
   */
  acceptedUntil?: string;
}>;

/** What is known about the idempotency key of a trigger. */
export type WorkerTriggerLookup =
  | Readonly<{
    /** The key is free, or its message may not have reached the queue: accept the trigger. */
    status: 'unknown';
  }>
  | Readonly<{
    /** The key belongs to this accepted trigger. */
    status: 'accepted';
    /** Receipt of the first call. */
    receipt: WorkerTriggerReceipt;
  }>
  | Readonly<{
    /** The key belongs to a run with another payload, or to one whose payload is unknown. */
    status: 'conflict';
  }>;

/** Receipt kept under an idempotency key. */
type StoredAcceptance =
  & Required<WorkerTriggerReceipt>
  & Pick<AcceptedTrigger, 'fingerprint'>
  & Readonly<{
    /** False while it is unknown whether the message reached the queue. */
    enqueued: boolean;
  }>;

/** Everything one keyed acceptance needs from the store that owns the key space. */
export type TriggerAcceptanceContext = Readonly<{
  kv: WorkerIdempotencyKvStore;
  key: KvKey;
  now: () => Date;
  /**
   * Settled run that holds the key. It answers after the receipt has expired, and for a key that
   * came to the worker without the API.
   */
  findSettledRun: () => Promise<
    Pick<AppliedMarker, 'executionId' | 'acceptedTrigger'> | undefined
  >;
}>;

/** Create the receipt of a trigger that nobody can repeat. */
export function createTriggerReceipt(now: () => Date): WorkerTriggerReceipt {
  return Object.freeze({ executionId: crypto.randomUUID(), acceptedAt: now().toISOString() });
}

/** Look up a keyed trigger without accepting it. */
export async function findKeyedTrigger(
  context: TriggerAcceptanceContext,
  input: WorkerIdempotencyInput,
): Promise<WorkerTriggerLookup> {
  const fingerprint = await triggerFingerprint(input);
  const entry = await context.kv.get<StoredAcceptance>(context.key);
  if (!entry) return await findSettledTrigger(context, fingerprint);
  if (entry.value.fingerprint !== fingerprint) return { status: 'conflict' };
  return entry.value.enqueued
    ? { status: 'accepted', receipt: toReceipt(entry.value) }
    : { status: 'unknown' };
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
  expireIn: number,
): Promise<WorkerTriggerReceipt | null> {
  const fingerprint = await triggerFingerprint(input);
  for (let attempt = 0; attempt < ACCEPT_ATTEMPTS; attempt++) {
    let entry = await context.kv.get<StoredAcceptance>(context.key);
    if (!entry) {
      const settled = await findSettledTrigger(context, fingerprint);
      if (settled.status !== 'unknown') {
        return settled.status === 'accepted' ? settled.receipt : null;
      }
      const reserved = await reserve(context, fingerprint, expireIn);
      if (!reserved) continue;
      entry = { key: context.key, ...reserved };
    }
    if (entry.value.fingerprint !== fingerprint) return null;
    const receipt = toReceipt(entry.value);
    if (entry.value.enqueued) return receipt;
    await enqueue(receipt);
    await confirm(context, entry);
    return receipt;
  }
  throw new Error('Worker trigger acceptance could not be stored.');
}

async function reserve(
  context: TriggerAcceptanceContext,
  fingerprint: string,
  expireIn: number,
): Promise<Readonly<{ value: StoredAcceptance; versionstamp: string | null }> | undefined> {
  const now = context.now();
  const value: StoredAcceptance = {
    executionId: crypto.randomUUID(),
    acceptedAt: now.toISOString(),
    acceptedUntil: new Date(now.getTime() + expireIn).toISOString(),
    fingerprint,
    enqueued: false,
  };
  const result = await context.kv.atomic(
    [{ key: context.key, versionstamp: null }],
    [{ type: 'set', key: context.key, value, expireIn }],
  );
  return result.ok ? { value, versionstamp: result.versionstamp ?? null } : undefined;
}

/**
 * Note that the message is in the queue, only on the reservation it was sent for: the enqueue may
 * end after the reservation expired, when the key can already belong to a newer trigger.
 */
async function confirm(
  context: TriggerAcceptanceContext,
  { value, versionstamp }: Readonly<{ value: StoredAcceptance; versionstamp: string | null }>,
): Promise<void> {
  const expireIn = Date.parse(value.acceptedUntil) - context.now().getTime();
  if (versionstamp === null || !(expireIn > 0)) return;
  try {
    await context.kv.atomic(
      [{ key: context.key, versionstamp }],
      [{ type: 'set', key: context.key, value: { ...value, enqueued: true }, expireIn }],
    );
  } catch {
    // The message is in the queue. Without this mark a repeated call enqueues it again, and the
    // worker drops the second message.
  }
}

async function findSettledTrigger(
  context: TriggerAcceptanceContext,
  fingerprint: string,
): Promise<WorkerTriggerLookup> {
  const run = await context.findSettledRun();
  if (!run) return { status: 'unknown' };
  if (!run.executionId || run.acceptedTrigger?.fingerprint !== fingerprint) {
    return { status: 'conflict' };
  }
  return {
    status: 'accepted',
    receipt: Object.freeze({
      executionId: run.executionId,
      acceptedAt: run.acceptedTrigger.acceptedAt,
    }),
  };
}

function toReceipt(
  { executionId, acceptedAt, acceptedUntil }: StoredAcceptance,
): WorkerTriggerReceipt {
  return Object.freeze({ executionId, acceptedAt, acceptedUntil });
}

/** Hash of the target and payload, so that one key cannot stand for two different runs. */
export async function triggerFingerprint(input: WorkerIdempotencyInput): Promise<string> {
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
