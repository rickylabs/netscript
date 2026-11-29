import type {
  WorkerIdempotencyAppliedMetadata,
  WorkerIdempotencyClaim,
  WorkerIdempotencyQuarantineRecord,
  WorkerIdempotencyQuarantineResult,
  WorkerResolvedIdempotencyKey,
} from '../runtime/mod.ts';
import type { WorkerIdempotencyKvStore } from './kv-worker-idempotency-store.ts';

const MAX_MARKER_RESULT_BYTES = 16_384;

/** Broker generation and owner token retained alongside the active marker. */
export type ActiveClaim = Readonly<{
  claimedAt: string;
  source: string;
  token: string;
  messageId?: string;
  deliveryCount?: number;
}>;

/** Bounded completion summary retained on an applied marker for stranded-row repair. */
export type AppliedCompletionPayload = Readonly<{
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
}>;

/** Build an applied marker storing the applying token, execution id, message id, and bounded completion. */
export function buildAppliedMarker(
  appliedAt: string,
  token: string | undefined,
  metadata: WorkerIdempotencyAppliedMetadata | undefined,
  messageId?: string,
): AppliedMarker {
  const completion = buildBoundedCompletion(metadata);
  return {
    appliedAt,
    ...(token ? { token } : {}),
    ...(metadata?.executionId ? { executionId: metadata.executionId } : {}),
    ...(messageId ? { messageId } : {}),
    ...(completion ? { completion } : {}),
  };
}

/** Convert a stored applied marker into a non-claimed `alreadyApplied` claim response. */
export function toAlreadyAppliedClaim(
  resolved: WorkerResolvedIdempotencyKey,
  marker: AppliedMarker,
  pendingCompletionOnly = false,
  receiptApplied = false,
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
    ...(receiptApplied ? { receiptApplied: true } : {}),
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
  const required: readonly (keyof WorkerIdempotencyKvStore)[] = ['get', 'set', 'delete', 'has'];
  for (const method of required) {
    if (typeof kv[method] !== 'function') {
      throw new TypeError(`Worker idempotency KV store is missing ${method}().`);
    }
  }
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
  if (metadata.exitCode === undefined && result === undefined && metadata.error === undefined) {
    return undefined;
  }
  return {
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
