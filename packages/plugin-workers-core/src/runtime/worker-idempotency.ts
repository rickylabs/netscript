import type {
  WorkerIdempotencyAppliedMetadata,
  WorkerIdempotencyClaim,
  WorkerIdempotencyInput,
  WorkerIdempotencySource,
} from '../ports/worker-idempotency-port.ts';

/** Resolved worker idempotency key before a store attempts to claim it. */
export type WorkerResolvedIdempotencyKey = Readonly<
  Pick<WorkerIdempotencyClaim, 'key' | 'source'>
>;

/**
 * Resolve the namespaced worker idempotency key for a delivery. Ill-formed UTF-16 is replaced with
 * U+FFFD, as KV stores encode it, so in-process state and durable keys agree.
 */
export async function resolveWorkerIdempotencyKey(
  input: WorkerIdempotencyInput,
): Promise<WorkerResolvedIdempotencyKey> {
  const resolved = await resolveRawKey(input);
  return Object.freeze({
    // KV stores encode a lone surrogate as U+FFFD; canonicalizing keeps in-process maps aligned.
    key: `${input.concept}:${input.targetId}:${resolved.key}`.toWellFormed(),
    source: resolved.source,
  });
}

/** Lifetime of an applied marker: `ttlMs`, or longer when its run has to be kept until later. */
export function resolveAppliedTtlMs(
  ttlMs: number,
  metadata: WorkerIdempotencyAppliedMetadata | undefined,
  now: Date,
): number {
  const remaining = metadata?.keepUntil === undefined
    ? NaN
    : Date.parse(metadata.keepUntil) - now.getTime();
  return remaining > ttlMs ? remaining : ttlMs;
}

async function resolveRawKey(
  input: WorkerIdempotencyInput,
): Promise<Readonly<{ key: string; source: WorkerIdempotencySource }>> {
  if (input.idempotencyKey !== undefined && input.idempotencyKey.length > 0) {
    return { key: input.idempotencyKey, source: 'caller' };
  }
  if (input.messageId !== undefined && input.messageId.length > 0) {
    return { key: input.messageId, source: 'message-id' };
  }
  return { key: await payloadHash(input.payload), source: 'payload-hash' };
}

async function payloadHash(payload: unknown): Promise<string> {
  const json = JSON.stringify(payload) ?? 'undefined';
  const bytes = new TextEncoder().encode(json);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `sha256:${hex}`;
}
