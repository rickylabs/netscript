/**
 * Server-held **Surface Capability Ledger**, `pendingFunctionCalls` correlator, and single-use
 * atomic **Approval Intent** store for `createA2uiActionHandler`.
 *
 * Prevents forged actions, cross-principal `functionCallId` hijacking, replayed confirmations,
 * mutated approval arguments, and concurrent duplicate side-effect execution.
 *
 * @module
 */

import { computeCanonicalArgsHash, timingSafeEqualString } from './security-guards.ts';

const DEFAULT_INTENT_TTL_MS = 5 * 60_000;

/** Server-held capability record for one rendered A2UI surface. */
export interface A2uiSurfaceCapabilityRecord {
  /** Surface identifier. */
  readonly surfaceId: string;
  /** Authenticated owning principal identifier. */
  readonly principalId: string;
  /** Optional tenant/workspace boundary. */
  readonly tenantId?: string;
  /** Optional chat session/thread boundary. */
  readonly sessionId?: string;
  /** Exact action names actually offered on this surface. */
  readonly offeredActions: readonly string[];
  /** Optional exact agent function names (or `catalogId#name`) offered on this surface. */
  readonly offeredFunctions?: readonly string[];
  /** Optional epoch expiration timestamp in milliseconds. */
  readonly expiresAt?: number;
}

/** Server-held record correlating an outbound `callRendererFunction` (which returns no `surfaceId`). */
export interface A2uiPendingFunctionCallRecord {
  /** Unique `functionCallId` issued by the server. */
  readonly functionCallId: string;
  /** Optional originating surface identifier. */
  readonly surfaceId?: string;
  /** Authenticated owning principal identifier. */
  readonly principalId: string;
  /** Optional tenant/workspace boundary. */
  readonly tenantId?: string;
  /** Optional chat session/thread boundary. */
  readonly sessionId?: string;
  /** Epoch expiration timestamp in milliseconds. */
  readonly expiresAt: number;
}

/** Caller ownership query against {@link A2uiSurfaceCapabilityLedger}. */
export interface A2uiSurfaceOwnershipCheck {
  /** Target surface ID. */
  readonly surfaceId: string;
  /** Authenticated principal ID of the incoming request. */
  readonly principalId: string;
  /** Optional authenticated tenant ID. */
  readonly tenantId?: string;
  /** Optional authenticated session ID. */
  readonly sessionId?: string;
}

/** Action authorization query against {@link A2uiSurfaceCapabilityLedger}. */
export interface A2uiActionCapabilityCheck extends A2uiSurfaceOwnershipCheck {
  /** Incoming `action.event.name`. */
  readonly actionName: string;
}

/** Agent-function authorization query against {@link A2uiSurfaceCapabilityLedger}. */
export interface A2uiFunctionCapabilityCheck extends A2uiSurfaceOwnershipCheck {
  /** Incoming `callAgentFunction.callFunction['@call']`. */
  readonly functionName: string;
  /** Optional incoming `callAgentFunction.callFunction.catalogId`. */
  readonly catalogId?: string;
}

/** Pending `functionCallId` correlation query against {@link A2uiSurfaceCapabilityLedger}. */
export interface A2uiPendingFunctionCallCheck {
  /** Incoming `functionCallId`. */
  readonly functionCallId: string;
  /** Authenticated principal ID of the incoming request. */
  readonly principalId: string;
  /** Optional authenticated tenant ID. */
  readonly tenantId?: string;
  /** Optional authenticated session ID. */
  readonly sessionId?: string;
}

/** Server-held authorization ledger for A2UI surfaces and outbound renderer function calls. */
export interface A2uiSurfaceCapabilityLedger {
  /** Register or update the offered capabilities of a surface. */
  readonly registerSurface: (record: A2uiSurfaceCapabilityRecord) => void | Promise<void>;
  /** Revoke a deleted or expired surface from the ledger. */
  readonly revokeSurface: (surfaceId: string) => void | Promise<void>;
  /** Verify `{ principalId, tenantId?, sessionId? }` owns an unexpired `surfaceId`. */
  readonly isSurfaceOwned: (check: A2uiSurfaceOwnershipCheck) => boolean | Promise<boolean>;
  /** Verify `surfaceId` is owned by the caller AND `actionName` was offered on that surface. */
  readonly isActionOffered: (check: A2uiActionCapabilityCheck) => boolean | Promise<boolean>;
  /** Verify `surfaceId` is owned by the caller AND `functionName` was offered on that surface. */
  readonly isFunctionOffered: (check: A2uiFunctionCapabilityCheck) => boolean | Promise<boolean>;
  /** Register an outbound `callRendererFunction` correlation entry bound to the caller. */
  readonly registerPendingFunctionCall: (
    record: A2uiPendingFunctionCallRecord,
  ) => void | Promise<void>;
  /**
   * Atomically verify ownership and consume a pending `functionCallId` entry.
   *
   * Returns the consumed record on exact match, or `null` (without deleting another principal's
   * pending record) when unknown, expired, or mismatched.
   */
  readonly consumePendingFunctionCall: (
    check: A2uiPendingFunctionCallCheck,
  ) => A2uiPendingFunctionCallRecord | null | Promise<A2uiPendingFunctionCallRecord | null>;
}

/** Single-use, expiring, atomically-consumed approval intent for side-effecting A2UI actions. */
export interface A2uiApprovalIntent {
  /** Cryptographic intent identifier. */
  readonly intentId: string;
  /** Bound A2UI surface identifier. */
  readonly surfaceId: string;
  /** Bound authenticated principal identifier. */
  readonly principalId: string;
  /** Optional bound tenant/workspace identifier. */
  readonly tenantId?: string;
  /** Optional bound session identifier. */
  readonly sessionId?: string;
  /** Bound operation / action name. */
  readonly operation: string;
  /** Hex SHA-256 hash over canonicalized operation arguments. */
  readonly canonicalArgsHash: string;
  /** Epoch expiration timestamp in milliseconds. */
  readonly expiresAt: number;
  /** Lifecycle state (`pending` -> `consumed` or `cancelled`). */
  readonly state: 'pending' | 'consumed' | 'cancelled';
}

/** Input accepted by {@link mintA2uiApprovalIntent}. */
export interface MintA2uiApprovalIntentInput {
  /** Optional explicit intent ID (defaults to `crypto.randomUUID()`). */
  readonly intentId?: string;
  /** Bound surface identifier. */
  readonly surfaceId: string;
  /** Bound principal identifier. */
  readonly principalId: string;
  /** Optional bound tenant identifier. */
  readonly tenantId?: string;
  /** Optional bound session identifier. */
  readonly sessionId?: string;
  /** Bound operation / action name. */
  readonly operation: string;
  /** Authoritative operation arguments hashed deterministically into `canonicalArgsHash`. */
  readonly args: unknown;
  /** Time-to-live in milliseconds when `expiresAt` is omitted (default `300_000`). */
  readonly ttlMs?: number;
  /** Explicit epoch expiration timestamp in milliseconds. */
  readonly expiresAt?: number;
  /** Clock override for deterministic tests. */
  readonly now?: () => number;
}

/** Atomic consumption request submitted to {@link A2uiApprovalIntentStore.consume}. */
export interface A2uiApprovalIntentConsumeRequest {
  /** Intent identifier presented by the caller. */
  readonly intentId: string;
  /** Surface identifier of the incoming A2UI action. */
  readonly surfaceId: string;
  /** Authenticated principal ID of the incoming request. */
  readonly principalId: string;
  /** Optional authenticated tenant ID. */
  readonly tenantId?: string;
  /** Optional authenticated session ID. */
  readonly sessionId?: string;
  /** Requested operation / action name. */
  readonly operation: string;
  /** Computed SHA-256 canonical hash of the requested operation arguments. */
  readonly canonicalArgsHash: string;
}

/** Failure codes returned by {@link A2uiApprovalIntentStore.consume}. */
export type A2uiApprovalIntentRejectReason =
  | 'not_found'
  | 'already_consumed'
  | 'expired'
  | 'principal_mismatch'
  | 'surface_mismatch'
  | 'operation_mismatch'
  | 'args_hash_mismatch';

/** Result returned by {@link A2uiApprovalIntentStore.consume}. */
export type A2uiApprovalIntentConsumeResult =
  | { readonly ok: true; readonly intent: A2uiApprovalIntent }
  | { readonly ok: false; readonly reason: A2uiApprovalIntentRejectReason };

/** Atomic single-use store for {@link A2uiApprovalIntent} records. */
export interface A2uiApprovalIntentStore {
  /** Persist a newly minted `'pending'` approval intent. */
  readonly create: (intent: A2uiApprovalIntent) => void | Promise<void>;
  /**
   * Atomically validate binding + expiration and transition `pending -> consumed`.
   *
   * Must guarantee at-most-once `{ ok: true }` even under concurrent duplicate requests.
   */
  readonly consume: (
    request: A2uiApprovalIntentConsumeRequest,
  ) => A2uiApprovalIntentConsumeResult | Promise<A2uiApprovalIntentConsumeResult>;
  /** Cancel an unconsumed intent. */
  readonly cancel?: (intentId: string) => void | Promise<void>;
}

function ownerMatches(
  record: {
    readonly principalId: string;
    readonly tenantId?: string;
    readonly sessionId?: string;
  },
  caller: {
    readonly principalId: string;
    readonly tenantId?: string;
    readonly sessionId?: string;
  },
): boolean {
  if (record.principalId !== caller.principalId) return false;
  if (record.tenantId !== undefined && record.tenantId !== caller.tenantId) return false;
  if (record.sessionId !== undefined && record.sessionId !== caller.sessionId) return false;
  return true;
}

/** Create an in-memory server-held {@link A2uiSurfaceCapabilityLedger}. */
export function createInMemoryA2uiCapabilityLedger(
  options: { readonly now?: () => number } = {},
): A2uiSurfaceCapabilityLedger {
  const now = options.now ?? Date.now;
  const surfaces = new Map<string, A2uiSurfaceCapabilityRecord>();
  const pendingCalls = new Map<string, A2uiPendingFunctionCallRecord>();

  const getActiveSurface = (surfaceId: string): A2uiSurfaceCapabilityRecord | null => {
    const rec = surfaces.get(surfaceId);
    if (!rec) return null;
    if (rec.expiresAt !== undefined && rec.expiresAt <= now()) {
      surfaces.delete(surfaceId);
      return null;
    }
    return rec;
  };

  return {
    registerSurface(record: A2uiSurfaceCapabilityRecord): void {
      surfaces.set(record.surfaceId, {
        ...record,
        offeredActions: Object.freeze([...new Set(record.offeredActions)]),
        ...(record.offeredFunctions
          ? { offeredFunctions: Object.freeze([...new Set(record.offeredFunctions)]) }
          : {}),
      });
    },
    revokeSurface(surfaceId: string): void {
      surfaces.delete(surfaceId);
    },
    isSurfaceOwned(check: A2uiSurfaceOwnershipCheck): boolean {
      const rec = getActiveSurface(check.surfaceId);
      return rec !== null && ownerMatches(rec, check);
    },
    isActionOffered(check: A2uiActionCapabilityCheck): boolean {
      const rec = getActiveSurface(check.surfaceId);
      if (!rec || !ownerMatches(rec, check)) return false;
      return rec.offeredActions.includes(check.actionName);
    },
    isFunctionOffered(check: A2uiFunctionCapabilityCheck): boolean {
      const rec = getActiveSurface(check.surfaceId);
      if (!rec || !ownerMatches(rec, check) || !rec.offeredFunctions) return false;
      const qualified = check.catalogId ? `${check.catalogId}#${check.functionName}` : undefined;
      return rec.offeredFunctions.includes(check.functionName) ||
        (qualified !== undefined && rec.offeredFunctions.includes(qualified));
    },
    registerPendingFunctionCall(record: A2uiPendingFunctionCallRecord): void {
      pendingCalls.set(record.functionCallId, { ...record });
    },
    consumePendingFunctionCall(
      check: A2uiPendingFunctionCallCheck,
    ): A2uiPendingFunctionCallRecord | null {
      const rec = pendingCalls.get(check.functionCallId);
      if (!rec) return null;
      if (rec.expiresAt <= now()) {
        pendingCalls.delete(check.functionCallId);
        return null;
      }
      if (!ownerMatches(rec, check)) {
        // Do NOT delete the pending entry on cross-principal attempt so attackers cannot DoS it.
        return null;
      }
      pendingCalls.delete(check.functionCallId);
      return rec;
    },
  };
}

/** Mint a new `'pending'` {@link A2uiApprovalIntent} with deterministic SHA-256 `canonicalArgsHash`. */
export async function mintA2uiApprovalIntent(
  input: MintA2uiApprovalIntentInput,
): Promise<A2uiApprovalIntent> {
  const now = input.now ?? Date.now;
  const expiresAt = input.expiresAt ?? (now() + (input.ttlMs ?? DEFAULT_INTENT_TTL_MS));
  const canonicalArgsHash = await computeCanonicalArgsHash(input.args);
  return Object.freeze({
    intentId: input.intentId && input.intentId.trim().length > 0
      ? input.intentId
      : crypto.randomUUID(),
    surfaceId: input.surfaceId,
    principalId: input.principalId,
    ...(input.tenantId !== undefined ? { tenantId: input.tenantId } : {}),
    ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
    operation: input.operation,
    canonicalArgsHash,
    expiresAt,
    state: 'pending',
  });
}

/**
 * Create an in-memory atomic single-use {@link A2uiApprovalIntentStore}.
 *
 * Performs synchronous compare-and-set (`pending -> consumed`) so concurrent duplicate requests
 * yield at most one `{ ok: true }` consumption.
 */
export function createInMemoryApprovalIntentStore(
  options: { readonly now?: () => number } = {},
): A2uiApprovalIntentStore {
  const now = options.now ?? Date.now;
  const intents = new Map<string, A2uiApprovalIntent>();

  return {
    create(intent: A2uiApprovalIntent): void {
      intents.set(intent.intentId, { ...intent, state: 'pending' });
    },
    consume(request: A2uiApprovalIntentConsumeRequest): A2uiApprovalIntentConsumeResult {
      const current = intents.get(request.intentId);
      if (!current) return { ok: false, reason: 'not_found' };
      if (current.state !== 'pending') return { ok: false, reason: 'already_consumed' };
      if (current.expiresAt <= now()) return { ok: false, reason: 'expired' };
      if (!ownerMatches(current, request)) return { ok: false, reason: 'principal_mismatch' };
      if (current.surfaceId !== request.surfaceId) return { ok: false, reason: 'surface_mismatch' };
      if (current.operation !== request.operation) {
        return { ok: false, reason: 'operation_mismatch' };
      }
      if (!timingSafeEqualString(current.canonicalArgsHash, request.canonicalArgsHash)) {
        return { ok: false, reason: 'args_hash_mismatch' };
      }
      const consumed: A2uiApprovalIntent = Object.freeze({ ...current, state: 'consumed' });
      intents.set(current.intentId, consumed);
      return { ok: true, intent: consumed };
    },
    cancel(intentId: string): void {
      const current = intents.get(intentId);
      if (current && current.state === 'pending') {
        intents.set(intentId, Object.freeze({ ...current, state: 'cancelled' }));
      }
    },
  };
}
