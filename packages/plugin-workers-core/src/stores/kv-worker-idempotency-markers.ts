import type {
  WorkerIdempotencyAppliedMetadata,
  WorkerIdempotencyClaim,
  WorkerIdempotencyQuarantineRecord,
  WorkerIdempotencyQuarantineResult,
  WorkerResolvedIdempotencyKey,
} from '../runtime/mod.ts';
import type { WorkerIdempotencyKvStore } from './kv-worker-idempotency-store.ts';

const MAX_MARKER_RESULT_BYTES = 16_384;

/** Trigger behind a keyed run. It outlives the receipt, so that the key keeps its meaning. */
export type AcceptedTrigger = Readonly<{
  /** ISO time of the first acceptance. */
  acceptedAt: string;
  /** Hash of the target and payload. */
  fingerprint: string;
}>;

/** Broker generation and owner token retained alongside the active marker. */
export type ActiveClaim = Readonly<{
  claimedAt: string;
  source: string;
  token: string;
  messageId?: string;
  deliveryCount?: number;
  acceptedTrigger?: AcceptedTrigger;
}>;

/** Bounded completion summary retained on an applied marker for stranded-row repair. */
export type AppliedCompletionPayload = Readonly<{
  status?: WorkerIdempotencyAppliedMetadata['status'];
  exitCode?: number;
  result?: Record<string, unknown> | null;
  error?: string | null;
}>;

/** Applied completion marker recording the applying claim owner token and linked execution id. */
export type AppliedMarker = Readonly<{
  appliedAt: string;
  token?: string;
  executionId?: string;
  messageId?: string;
  completion?: AppliedCompletionPayload;
  acceptedTrigger?: AcceptedTrigger;
}>;

/**
 * Bounded proof that one queue message's applied effect was settled by a delivery or recovery pass
 * that did not hold that message's receipt. Keyed by caller key and message ID.
 */
export type SettledReceiptRecord = Readonly<{
  key: string;
  messageId: string;
  executionId?: string;
  settledAt: string;
}>;

/**
 * Build an applied marker with the applying token, the execution id and the bounded completion,
 * and with the message id and trigger of the active claim it replaces.
 */
export function buildAppliedMarker(
  appliedAt: string,
  token: string | undefined,
  metadata: WorkerIdempotencyAppliedMetadata | undefined,
  active?: ActiveClaim,
): AppliedMarker {
  const completion = buildBoundedCompletion(metadata);
  return {
    appliedAt,
    ...(token ? { token } : {}),
    ...(metadata?.executionId ? { executionId: metadata.executionId } : {}),
    ...(active?.messageId ? { messageId: active.messageId } : {}),
    ...(completion ? { completion } : {}),
    ...(active?.acceptedTrigger ? { acceptedTrigger: active.acceptedTrigger } : {}),
  };
}

/** Convert a stored applied marker into a non-claimed `alreadyApplied` claim response. */
export function toAlreadyAppliedClaim(
  resolved: WorkerResolvedIdempotencyKey,
  marker: AppliedMarker,
  pendingCompletionOnly = false,
): WorkerIdempotencyClaim {
  const appliedMetadata = extractAppliedMetadata(marker);
  return {
    ...resolved,
    claimed: false,
    alreadyApplied: true,
    ...(marker.executionId ? { appliedExecutionId: marker.executionId } : {}),
    ...(appliedMetadata ? { appliedMetadata } : {}),
    ...(marker.messageId ? { appliedMessageId: marker.messageId } : {}),
    ...(pendingCompletionOnly ? { pendingCompletionOnly: true } : {}),
  };
}

/** Convert a settled-receipt record into a non-claimed claim that acknowledges without replay. */
export function toReceiptSettledClaim(
  resolved: WorkerResolvedIdempotencyKey,
  record: SettledReceiptRecord,
): WorkerIdempotencyClaim {
  return {
    ...resolved,
    claimed: false,
    alreadyApplied: true,
    receiptSettled: true,
    appliedMessageId: record.messageId,
    ...(record.executionId ? { appliedExecutionId: record.executionId } : {}),
  };
}

/** Convert a stored quarantine record into a non-claimed `quarantined` claim response. */
export function toQuarantinedClaim(
  resolved: WorkerResolvedIdempotencyKey,
  quarantine: WorkerIdempotencyQuarantineRecord,
): WorkerIdempotencyClaim {
  return {
    ...resolved,
    claimed: false,
    alreadyApplied: false,
    quarantined: true,
    quarantine,
  };
}

/** Convert a stored applied marker into an `already_applied` quarantine check outcome. */
export function toAlreadyAppliedQuarantineResult(
  marker: AppliedMarker,
): WorkerIdempotencyQuarantineResult {
  const appliedMetadata = extractAppliedMetadata(marker);
  return {
    status: 'already_applied',
    ...(marker.executionId ? { appliedExecutionId: marker.executionId } : {}),
    ...(appliedMetadata ? { appliedMetadata } : {}),
  };
}

/** Validate the minimal KV methods required by {@link KvWorkerIdempotencyStore}. */
export function assertDurableKv(kv: WorkerIdempotencyKvStore): void {
  const required: readonly (keyof WorkerIdempotencyKvStore)[] = [
    'get',
    'set',
    'delete',
    'has',
    'atomic',
  ];
  for (const method of required) {
    if (typeof kv[method] !== 'function') {
      throw new TypeError(`Worker idempotency KV store is missing ${method}().`);
    }
  }
}

/** Longest expiry accepted: a safe integer, so `now + expiry` stays exact and within Redis range. */
export const MAX_EXPIRY_MS: number = Number.MAX_SAFE_INTEGER;

/**
 * Validate a millisecond expiry and round it up to whole milliseconds. Throws for negative,
 * non-finite, or out-of-range values so an expiry an adapter would reject never reaches a commit.
 */
export function expiryMs(name: string, value: number): number {
  const whole = Math.ceil(value);
  if (!Number.isFinite(value) || value < 0 || whole > MAX_EXPIRY_MS) {
    throw new TypeError(
      `${name} must be a finite millisecond value between 0 and ${MAX_EXPIRY_MS}.`,
    );
  }
  return whole;
}

/** Read a non-negative finite millisecond TTL from the environment if permitted. */
export function readTtlEnv(name: string): number | undefined {
  try {
    const value = Deno.env.get(name);
    if (value === undefined || value.length === 0) return undefined;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new TypeError(`${name} must be a non-negative finite millisecond value.`);
    }
    return parsed;
  } catch (error) {
    if (error instanceof Deno.errors.PermissionDenied) return undefined;
    throw error;
  }
}

function buildBoundedCompletion(
  metadata: WorkerIdempotencyAppliedMetadata | undefined,
): AppliedCompletionPayload | undefined {
  if (!metadata) return undefined;
  const result = boundResultPayload(metadata.result);
  if (
    metadata.status === undefined && metadata.exitCode === undefined && result === undefined &&
    metadata.error === undefined
  ) {
    return undefined;
  }
  return {
    ...(metadata.status !== undefined ? { status: metadata.status } : {}),
    ...(metadata.exitCode !== undefined ? { exitCode: metadata.exitCode } : {}),
    ...(result !== undefined ? { result } : {}),
    ...(metadata.error !== undefined ? { error: metadata.error } : {}),
  };
}

function boundResultPayload(
  result: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null | undefined {
  if (result === undefined || result === null) return result;
  try {
    const encoded = new TextEncoder().encode(JSON.stringify(result));
    return encoded.byteLength <= MAX_MARKER_RESULT_BYTES ? result : undefined;
  } catch {
    return undefined;
  }
}

function extractAppliedMetadata(
  marker: AppliedMarker,
): WorkerIdempotencyAppliedMetadata | undefined {
  if (!marker.executionId && !marker.completion) return undefined;
  return {
    ...(marker.executionId ? { executionId: marker.executionId } : {}),
    ...(marker.completion ?? {}),
  };
}
