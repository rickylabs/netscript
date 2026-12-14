/**
 * Security, authority, schedule, presence, rate-budget, circuit-breaker ports, and shared
 * SSRF/URL allowlist & redaction utilities.
 *
 * @module
 */

import type { NotificationChannel } from '../../contract/types.ts';
import type { DeliveryWindowSchedule } from '../../domain/delivery/types.ts';
import type { AddressChannelOwner, NotificationBindingRecord } from '../../domain/target/types.ts';

/** Authoritative live verifier invoked before protected address-channel (`email` / `sms`) dispatch (RFC 0021 §4.5.2). */
export interface RecipientAuthorityVerifierPort {
  readonly verifyRecipientAuthority: (
    input: {
      readonly tenantKey: string;
      readonly owner: AddressChannelOwner;
      readonly channel: 'email' | 'sms';
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<
    | { readonly authorized: true; readonly effectiveExpiresAt?: Temporal.Instant }
    | {
      readonly authorized: false;
      readonly reason:
        | 'session_revoked'
        | 'session_expired'
        | 'membership_removed'
        | 'grant_revoked'
        | 'authority_unavailable';
    }
  >;
}

/** Versioned, verified channel address returned by {@linkcode RecipientChannelAddressResolverPort}. */
export interface ResolvedChannelAddress {
  readonly address: string;
  readonly displayName?: string;
  readonly locale?: string;
  /** Must be `true` for the email/SMS channel to deliver (unverified settles `address_unverified`). */
  readonly verified: boolean;
  /** Opaque ownership version (e.g. from `@netscript/email/verification`) used to detect drift across retries. */
  readonly ownershipVersion?: string;
}

/** Host-supplied resolver mapping a principal or capability owner to a verified email or phone address (RFC 0021 §4.5.2). */
export interface RecipientChannelAddressResolverPort {
  readonly resolveRecipientChannelAddress: (
    input: {
      readonly tenantKey: string;
      readonly owner: AddressChannelOwner;
      readonly channel: 'email' | 'sms';
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<ResolvedChannelAddress | undefined>;
}

/** Authoritative live verifier invoked before protected push dispatch and SSE rechecks. */
export interface TargetAuthorityVerifierPort {
  readonly verifyBindingAuthority: (
    binding: NotificationBindingRecord,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly authorized: true; readonly effectiveExpiresAt?: Temporal.Instant }
    | {
      readonly authorized: false;
      readonly reason:
        | 'session_revoked'
        | 'session_expired'
        | 'membership_removed'
        | 'grant_revoked'
        | 'authority_unavailable';
    }
  >;
}

/** Revocation event emitted by an optional durable invalidation source. */
export type NotificationRevocationEvent =
  | {
    readonly kind: 'session';
    readonly tenantKey: string;
    readonly sessionId: string;
    readonly revokedAt: Temporal.Instant;
  }
  | {
    readonly kind: 'principal';
    readonly tenantKey: string;
    readonly principalId: string;
    readonly revokedAt: Temporal.Instant;
  }
  | {
    readonly kind: 'grant';
    readonly tenantKey: string;
    readonly capabilityScope: string;
    readonly grantId: string;
    readonly revokedAt: Temporal.Instant;
  };

/** Optional durable invalidation source for immediate session, principal, or grant revocation. */
export interface NotificationRevocationSourcePort {
  readonly subscribe: (
    onRevocation: (event: NotificationRevocationEvent) => Promise<void>,
    signal?: AbortSignal,
  ) => () => void;
}

/** Replay-bounded, effect-bound verifier for account-free capability POST proofs. */
export interface CapabilityProofVerifierPort {
  readonly verifyCapabilityProof: (
    input: {
      readonly capabilityScope: string;
      readonly operation: 'status' | 'register' | 'revoke';
      readonly audience: string;
      readonly proof: string;
      readonly nonce: string;
      readonly targetDigest?: string;
      readonly bindingId?: string;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<
    | {
      readonly valid: true;
      readonly tenantKey: string;
      readonly grantId: string;
      readonly grantExpiresAt?: Temporal.Instant;
    }
    | {
      readonly valid: false;
      readonly reason: 'invalid_proof' | 'expired_proof' | 'replayed_proof' | 'effect_mismatch';
    }
  >;
}

/** Optional tenant-level staffed-hours schedule provider (distinct from user quiet hours). */
export interface TenantSchedulePort {
  readonly getStaffedHoursSchedule: (
    tenantKey: string,
    category?: string,
    signal?: AbortSignal,
  ) => Promise<DeliveryWindowSchedule | undefined>;
}

/** Optional presence provider enabling visible-surface push suppression. */
export interface RecipientPresencePort {
  readonly isSurfaceVisible: (
    scope: {
      readonly tenantKey: string;
      readonly principalId: string;
      readonly href?: string;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<boolean>;
}

/** Rate-budget enforcement port (aligns with RFC 0008 rolling service quotas). */
export interface NotificationRateBudgetPort {
  readonly checkAndConsume: (
    input: {
      readonly tenantKey: string;
      readonly recipientKey: string;
      readonly channel: NotificationChannel;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<
    | { readonly allowed: true }
    | { readonly allowed: false; readonly retryAfter?: Temporal.Duration }
  >;
}

/** Scoped circuit-breaker key isolating failures to one `(provider, credentialId, relayOrigin)`. */
export interface CircuitBreakerScope {
  readonly provider: string;
  readonly credentialId: string;
  readonly relayOrigin: string;
}

/** Snapshot of one scoped circuit breaker. */
export interface CircuitBreakerSnapshot {
  readonly scope: CircuitBreakerScope;
  readonly state: 'closed' | 'open' | 'half_open';
  readonly failureCount: number;
  readonly openedAt?: Temporal.Instant;
  readonly cooldownUntil?: Temporal.Instant;
}

/** Shared circuit-breaker port (implemented on `@netscript/kv` for cross-process visibility). */
export interface NotificationCircuitBreakerPort {
  readonly checkAdmission: (
    scope: CircuitBreakerScope,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly allowed: true; readonly halfOpenLeaseToken?: string }
    | { readonly allowed: false; readonly retryAfter?: Temporal.Duration }
  >;
  readonly recordSuccess: (
    scope: CircuitBreakerScope,
    now: Temporal.Instant,
    halfOpenLeaseToken?: string,
    signal?: AbortSignal,
  ) => Promise<{ readonly transitionedFromOpen: boolean }>;
  readonly recordCredentialFailure: (
    scope: CircuitBreakerScope,
    activeEndpointsInScope: number,
    now: Temporal.Instant,
    halfOpenLeaseToken?: string,
    signal?: AbortSignal,
  ) => Promise<CircuitBreakerSnapshot>;
  readonly listSnapshots: (signal?: AbortSignal) => Promise<readonly CircuitBreakerSnapshot[]>;
}

const IPV4_LITERAL_RE = /^(\d{1,3}\.){3}\d{1,3}$/;

function isIpLiteral(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower.startsWith('[') && lower.endsWith(']')) return true;
  if (lower.includes(':')) return true;
  if (IPV4_LITERAL_RE.test(lower)) return true;
  // Reject integer/hex IP encodings like 2130706433 or 0x7f000001
  if (/^(0x[0-9a-f]+|\d+)$/.test(lower)) return true;
  return false;
}

/**
 * Match a hostname against DNS label-boundary allowlist entries (`example.com` exact or
 * `*.example.com` strict subdomain boundary; never bare `*` or suffix collisions like
 * `evilexample.com`).
 */
export function matchesHostAllowlist(
  hostname: string,
  allowlist: readonly string[],
): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  if (normalized.length === 0) return false;
  for (const rawRule of allowlist) {
    const rule = rawRule.trim().toLowerCase().replace(/\.$/, '');
    if (rule.length === 0 || rule === '*' || rule === '*.*') continue;
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(2);
      if (suffix.length === 0 || suffix.includes('*')) continue;
      if (normalized.length > suffix.length + 1 && normalized.endsWith(`.${suffix}`)) {
        return true;
      }
    } else if (!rule.includes('*') && normalized === rule) {
      return true;
    }
  }
  return false;
}

/** Validate a push relay endpoint URL against strict HTTPS/port-443/SSRF/allowlist policy. */
export function validatePushEndpointUrl(
  rawUrl: string,
  options: {
    readonly allowedHosts: readonly string[];
    readonly allowLoopbackForTesting?: boolean;
  },
):
  | { readonly valid: true; readonly url: URL; readonly origin: string }
  | { readonly valid: false; readonly reason: string } {
  // Reject backslashes and ASCII control characters before WHATWG URL normalization
  // (prevents host/authority parser-differential SSRF vectors like https://allowed.com\@evil.com)
  // deno-lint-ignore no-control-regex
  if (/[\x00-\x1f\x7f\\]/.test(rawUrl)) {
    return { valid: false, reason: 'forbidden_url_characters' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'invalid_url' };
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return { valid: false, reason: 'userinfo_forbidden' };
  }
  if (parsed.hash.length > 0) {
    return { valid: false, reason: 'fragment_forbidden' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host.endsWith('.')) {
    return { valid: false, reason: 'trailing_dot_host_forbidden' };
  }
  if (options.allowLoopbackForTesting === true) {
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (host === '127.0.0.1' || host === 'localhost' || host === '[::1]')
    ) {
      return { valid: true, url: parsed, origin: parsed.origin };
    }
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'https_required' };
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    return { valid: false, reason: 'port_443_required' };
  }
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return { valid: false, reason: 'private_host_forbidden' };
  }
  if (isIpLiteral(host)) {
    return { valid: false, reason: 'ip_literal_forbidden' };
  }
  if (!matchesHostAllowlist(host, options.allowedHosts)) {
    return { valid: false, reason: 'host_not_allowlisted' };
  }

  return { valid: true, url: parsed, origin: parsed.origin };
}

/**
 * Resolve and validate a navigation/href/icon URL against an allowlisted `appOrigin`, rejecting
 * unsafe schemes (`javascript:`, `data:`), embedded credentials, and off-origin redirects.
 */
export function resolveSafeAppUrl(
  rawUrl: string,
  appOrigin: string,
): { readonly valid: true; readonly href: string } | {
  readonly valid: false;
  readonly reason: string;
} {
  let base: URL;
  try {
    base = new URL(appOrigin);
  } catch {
    return { valid: false, reason: 'invalid_app_origin' };
  }
  let resolved: URL;
  try {
    resolved = new URL(rawUrl, base);
  } catch {
    return { valid: false, reason: 'invalid_url' };
  }
  if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') {
    return { valid: false, reason: 'unsafe_scheme' };
  }
  if (resolved.username.length > 0 || resolved.password.length > 0) {
    return { valid: false, reason: 'userinfo_forbidden' };
  }
  if (resolved.origin !== base.origin) {
    return { valid: false, reason: 'off_origin_forbidden' };
  }
  return { valid: true, href: resolved.toString() };
}

/** Produce a full lowercase SHA-256 hex digest suitable for logs, telemetry, and indexes. */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
