/**
 * Pure, stateless Layer 1 SMS transport recovery planner (RFC 0021 §4.2, §4.5.3).
 *
 * Encodes the exact retry, tenant/provider wallet hold, and `ambiguous` quarantine/no-failover
 * state machine with zero storage coupling so account-free Layer 1 SMS callers share one tested
 * decision function.
 *
 * @module
 */

import type { SmsTransportOutcome } from './types.ts';

/** Caller-owned durable context supplied to {@linkcode planSmsTransportRecovery}. */
export interface SmsTransportRecoveryContext {
  /** Number of retry budget attempts already consumed (excluding wallet holds). */
  readonly retryBudgetUsed: number;
  /** Maximum retry attempts allowed before settling terminal. */
  readonly maxAttempts: number;
  /** Optional immutable message deadline (if `now >= expiresAt`, no retry is scheduled). */
  readonly expiresAt?: Temporal.Instant;
  /** Base exponential backoff delay in milliseconds (default `5_000`). */
  readonly baseBackoffMs?: number;
  /** Default wallet/quota hold duration in milliseconds when `retryAfter` is absent (default `900_000` = 15 min). */
  readonly defaultWalletHoldMs?: number;
  /** Explicit caller opt-in allowing safe same-key ambiguous retry when verified window holds (default `false`). */
  readonly allowAmbiguousRetry?: boolean;
  /** Previously pinned `routeIdentity` from attempt 1 (if retrying an ambiguous operation). */
  readonly pinnedRouteIdentity?: string;
  /** Previously pinned keyed request fingerprint from attempt 1. */
  readonly pinnedRequestFingerprint?: string;
  /** Current computed keyed request fingerprint for this retry check. */
  readonly currentRequestFingerprint?: string;
  /** First handoff instant (used to compute `idempotencyRetryDeadline = firstHandoffAt + idempotencyWindow`). */
  readonly firstHandoffAt?: Temporal.Instant;
}

/** Deterministic action returned by {@linkcode planSmsTransportRecovery}. */
export type SmsTransportRecoveryDecision =
  | {
    readonly action: 'accepted';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly providerMessageId: string;
    readonly segmentCount: number;
    readonly encoding: 'gsm7' | 'ucs2';
  }
  | {
    readonly action: 'retry_after';
    readonly nextAttemptAt: Temporal.Instant;
    readonly consumeRetryBudget: true;
    readonly sameIdempotencyKeyOnly: boolean;
    readonly reasonCode: string;
  }
  | {
    readonly action: 'hold_tenant_provider';
    readonly holdUntil: Temporal.Instant;
    readonly consumeRetryBudget: false;
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode: 'wallet_exhausted' | 'quota_exhausted';
  }
  | {
    readonly action: 'reconcile_status';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly providerMessageId: string;
    readonly reasonCode: string;
  }
  | {
    readonly action: 'quarantine_ambiguous';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly idempotencyKey: string;
    readonly reasonCode: string;
    readonly quarantineReason:
      | 'manual_or_webhook_only'
      | 'ambiguous_retry_disabled'
      | 'no_verified_idempotency_window'
      | 'idempotency_window_expired'
      | 'route_identity_mismatch'
      | 'request_fingerprint_mismatch'
      | 'retry_budget_exhausted'
      | 'deadline_expired';
    readonly providerMessageId?: string;
  }
  | {
    readonly action: 'terminal_failed';
    readonly reasonCode: string;
    readonly rejectedBy: 'local' | 'provider';
    readonly preHandoff: boolean;
  }
  | {
    readonly action: 'terminal_invalid_config';
    readonly reasonCode: string;
    readonly rejectedBy: 'local' | 'provider';
  };

/**
 * Compute the next deterministic state transition for an SMS transport send outcome without
 * touching storage or performing I/O (RFC 0021 §4.2, §4.5.3).
 */
export function planSmsTransportRecovery(
  outcome: SmsTransportOutcome,
  context: SmsTransportRecoveryContext,
  now: Temporal.Instant,
): SmsTransportRecoveryDecision {
  const baseBackoffMs = Math.max(250, context.baseBackoffMs ?? 5_000);
  const defaultWalletHoldMs = Math.max(1_000, context.defaultWalletHoldMs ?? 900_000);

  if (outcome.status === 'provider_accepted') {
    return {
      action: 'accepted',
      provider: outcome.provider,
      routeIdentity: outcome.routeIdentity,
      providerMessageId: outcome.providerMessageId,
      segmentCount: outcome.segmentCount,
      encoding: outcome.encoding,
    };
  }

  if (outcome.status === 'failed') {
    return {
      action: 'terminal_failed',
      reasonCode: outcome.reasonCode,
      rejectedBy: outcome.rejectedBy,
      preHandoff: outcome.preHandoff,
    };
  }

  if (outcome.status === 'invalid_config') {
    return {
      action: 'terminal_invalid_config',
      reasonCode: outcome.reasonCode,
      rejectedBy: outcome.rejectedBy,
    };
  }

  const isExpiredAt = (target: Temporal.Instant): boolean =>
    context.expiresAt !== undefined && Temporal.Instant.compare(target, context.expiresAt) >= 0;

  if (outcome.status === 'transient_error') {
    if (
      outcome.holdScope === 'tenant_provider' &&
      (outcome.reasonCode === 'wallet_exhausted' || outcome.reasonCode === 'quota_exhausted')
    ) {
      const delayMs = outcome.retryAfter
        ? Math.max(1_000, outcome.retryAfter.total({ unit: 'milliseconds' }))
        : defaultWalletHoldMs;
      const holdUntil = now.add({ milliseconds: Math.round(delayMs) });
      if (isExpiredAt(holdUntil)) {
        return {
          action: 'terminal_failed',
          reasonCode: 'expired_before_handoff',
          rejectedBy: 'local',
          preHandoff: true,
        };
      }
      return {
        action: 'hold_tenant_provider',
        holdUntil,
        consumeRetryBudget: false,
        provider: outcome.provider,
        routeIdentity: outcome.routeIdentity,
        reasonCode: outcome.reasonCode,
      };
    }

    if (context.retryBudgetUsed + 1 >= context.maxAttempts) {
      return {
        action: 'terminal_failed',
        reasonCode: outcome.reasonCode,
        rejectedBy: outcome.rejectedBy,
        preHandoff: true,
      };
    }
    const expMs = Math.min(300_000, baseBackoffMs * Math.pow(2, context.retryBudgetUsed));
    const retryAfterMs = outcome.retryAfter
      ? Math.max(0, outcome.retryAfter.total({ unit: 'milliseconds' }))
      : 0;
    const nextAttemptAt = now.add({ milliseconds: Math.round(Math.max(expMs, retryAfterMs)) });
    if (isExpiredAt(nextAttemptAt)) {
      return {
        action: 'terminal_failed',
        reasonCode: 'expired_before_handoff',
        rejectedBy: 'local',
        preHandoff: true,
      };
    }
    return {
      action: 'retry_after',
      nextAttemptAt,
      consumeRetryBudget: true,
      sameIdempotencyKeyOnly: true,
      reasonCode: outcome.reasonCode,
    };
  }

  // outcome.status === 'ambiguous' — strict no-failover & pinned-identity gate
  const quarantine = (
    quarantineReason: Extract<
      SmsTransportRecoveryDecision,
      { readonly action: 'quarantine_ambiguous' }
    >['quarantineReason'],
  ): SmsTransportRecoveryDecision => ({
    action: 'quarantine_ambiguous',
    provider: outcome.provider,
    routeIdentity: outcome.routeIdentity,
    idempotencyKey: outcome.idempotencyKey,
    reasonCode: outcome.reasonCode,
    quarantineReason,
    ...(outcome.providerMessageId ? { providerMessageId: outcome.providerMessageId } : {}),
  });

  if (outcome.retryPolicy === 'reconcile_status_first' && outcome.providerMessageId) {
    return {
      action: 'reconcile_status',
      provider: outcome.provider,
      routeIdentity: outcome.routeIdentity,
      providerMessageId: outcome.providerMessageId,
      reasonCode: outcome.reasonCode,
    };
  }

  if (outcome.retryPolicy !== 'same_idempotency_key_only') {
    return quarantine('manual_or_webhook_only');
  }
  if (!context.allowAmbiguousRetry) {
    return quarantine('ambiguous_retry_disabled');
  }
  if (!outcome.idempotencyWindow) {
    return quarantine('no_verified_idempotency_window');
  }
  if (
    context.pinnedRouteIdentity !== undefined &&
    context.pinnedRouteIdentity !== outcome.routeIdentity
  ) {
    return quarantine('route_identity_mismatch');
  }
  if (
    context.pinnedRequestFingerprint !== undefined &&
    context.currentRequestFingerprint !== undefined &&
    context.pinnedRequestFingerprint !== context.currentRequestFingerprint
  ) {
    return quarantine('request_fingerprint_mismatch');
  }
  if (context.retryBudgetUsed + 1 >= context.maxAttempts) {
    return quarantine('retry_budget_exhausted');
  }

  const expMs = Math.min(300_000, baseBackoffMs * Math.pow(2, context.retryBudgetUsed));
  const nextAttemptAt = now.add({ milliseconds: Math.round(expMs) });
  if (isExpiredAt(nextAttemptAt)) {
    return quarantine('deadline_expired');
  }

  const windowStart = context.firstHandoffAt ?? now;
  const windowMs = Math.max(0, outcome.idempotencyWindow.total({ unit: 'milliseconds' }));
  const windowDeadline = windowStart.add({ milliseconds: Math.round(windowMs) });
  if (Temporal.Instant.compare(nextAttemptAt, windowDeadline) >= 0) {
    return quarantine('idempotency_window_expired');
  }

  return {
    action: 'retry_after',
    nextAttemptAt,
    consumeRetryBudget: true,
    sameIdempotencyKeyOnly: true,
    reasonCode: outcome.reasonCode,
  };
}
