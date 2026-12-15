/**
 * Self-contained cryptographic, E.164/NANP prefix-policy, WebOTP formatting, and fragment-carried
 * magic-link interstitial utilities for `@netscript/auth-better-auth/passwordless` (RFC 0022).
 *
 * @module
 */

import type {
  AuthAuditReasonCode,
  AuthDeliveryContext,
  MagicLinkInterstitialConfig,
  PhoneCountryPolicy,
  RedactedAuthDeliveryAuditEvent,
  SecretRefLike,
  SecretResolverLike,
  StructuralAuthTransportOutcome,
  TransportClockLike,
} from './types.ts';

const E164_RE = /^\+[1-9]\d{6,14}$/;
const DIAL_PREFIX_RE = /^\+[1-9]\d{0,6}$/;
const ORIGIN_HOST_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^localhost$/;
const PROVIDER_SLUG_RE = /^[a-z0-9_-]{1,32}$/;

const KNOWN_AUDIT_REASONS: ReadonlyMap<string, AuthAuditReasonCode> = new Map<
  string,
  AuthAuditReasonCode
>([
  ['rate_limited', 'rate_limited'],
  ['wallet_exhausted', 'wallet_exhausted'],
  ['quota_exhausted', 'quota_exhausted'],
  ['provider_unavailable', 'provider_unavailable'],
  ['network_pre_handoff', 'network_pre_handoff'],
  ['invalid_recipient', 'invalid_recipient'],
  ['expired_before_handoff', 'expired_before_handoff'],
  ['from_domain_unverified', 'from_domain_unverified'],
  ['segment_limit_exceeded', 'segment_limit_exceeded'],
  ['encoding_rejected', 'encoding_rejected'],
  ['invalid_sender_id', 'invalid_sender_id'],
  ['provider_rejected', 'provider_rejected'],
  ['invalid_config', 'invalid_config'],
  ['ambiguous_outcome', 'ambiguous_outcome'],
  ['unsupported_country', 'unsupported_country'],
  ['quota_guard_blocked', 'quota_guard_blocked'],
  ['number_lookup_blocked', 'number_lookup_blocked'],
  ['internal_callback_error', 'internal_callback_error'],
  ['unknown_reason', 'unknown_reason'],
]);

/** Default clock backed by `Temporal.Now.instant()` and `performance.now()`. */
export function defaultAuthClock(): TransportClockLike {
  return {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };
}

/** Validate strict E.164 phone number (`+<country><subscriber>`, 7–15 digits). */
export function isValidE164(phone: string): boolean {
  return E164_RE.test(phone.trim());
}

/** Normalize an email address for keyed HMAC-SHA-256 digesting. */
export function normalizeEmailForDigest(email: string): string {
  return email.trim().toLowerCase();
}

/** Validate `PhoneCountryPolicy` dial prefixes at plugin construction time. */
export function validatePhoneCountryPolicy(policy: PhoneCountryPolicy): void {
  if (!policy.allowAllCountries) {
    if (policy.allowedCountryDialCodes.length === 0) {
      throw new RangeError(
        'PhoneCountryPolicy requires at least one allowedCountryDialCodes entry or allowAllCountries: true.',
      );
    }
    for (const prefix of policy.allowedCountryDialCodes) {
      if (!DIAL_PREFIX_RE.test(prefix.trim())) {
        throw new RangeError(`Invalid allowedCountryDialCodes prefix "${prefix}".`);
      }
    }
  }
  for (const prefix of policy.deniedDialPrefixes ?? []) {
    if (!DIAL_PREFIX_RE.test(prefix.trim())) {
      throw new RangeError(`Invalid deniedDialPrefixes prefix "${prefix}".`);
    }
  }
}

/**
 * Evaluate a phone number against longest-prefix allow/deny dial policies (RFC 0022 §4.3).
 *
 * Denied prefixes override shorter allowed prefixes (for example `+1809` denied while `+1` is
 * allowed), and equal-length ties fail closed (deny wins).
 */
export function isPhoneAllowedByCountryPolicy(
  e164Phone: string,
  policy: PhoneCountryPolicy,
): boolean {
  const normalized = e164Phone.trim();
  if (!E164_RE.test(normalized)) return false;

  let longestAllow = policy.allowAllCountries ? 1 : 0;
  if (!policy.allowAllCountries) {
    for (const raw of policy.allowedCountryDialCodes) {
      const prefix = raw.trim();
      if (normalized.startsWith(prefix) && prefix.length > longestAllow) {
        longestAllow = prefix.length;
      }
    }
  }
  if (longestAllow === 0) return false;

  let longestDeny = 0;
  for (const raw of policy.deniedDialPrefixes ?? []) {
    const prefix = raw.trim();
    if (normalized.startsWith(prefix) && prefix.length > longestDeny) {
      longestDeny = prefix.length;
    }
  }
  return longestDeny < longestAllow;
}

/** Validate an origin host for WebOTP (`@<originHost> #<code>`) formatting. */
export function assertValidOriginHost(originHost: string): string {
  const host = originHost.trim();
  if (!ORIGIN_HOST_RE.test(host)) {
    throw new RangeError(
      `Invalid WebOTP originHost "${originHost}": expected a lowercase hostname.`,
    );
  }
  return host;
}

/** Format an origin-bound WebOTP SMS body whose final line is strictly `@<originHost> #<code>`. */
export function formatWebOtpCode(input: {
  readonly prefix: string;
  readonly originHost: string;
  readonly code: string;
}): string {
  const host = assertValidOriginHost(input.originHost);
  const code = input.code.trim();
  if (!/^\d{4,8}$/.test(code)) {
    throw new RangeError('WebOTP code must be 4..8 ASCII digits.');
  }
  const cleanPrefix = input.prefix.trim();
  const finalLine = `@${host} #${code}`;
  return cleanPrefix.length > 0 ? `${cleanPrefix}\n\n${finalLine}` : finalLine;
}

/** Validate a {@linkcode MagicLinkInterstitialConfig} at construction time. */
export function assertValidInterstitialConfig(
  config: MagicLinkInterstitialConfig,
): { readonly origin: string; readonly path: string } {
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(config.origin);
  } catch {
    throw new RangeError(`Invalid confirmInterstitial.origin "${config.origin}".`);
  }
  const host = parsedOrigin.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
  if (parsedOrigin.protocol !== 'https:' && !(isLoopback && parsedOrigin.protocol === 'http:')) {
    throw new RangeError(
      'confirmInterstitial.origin must use https: (or http: loopback in tests).',
    );
  }
  if (parsedOrigin.pathname !== '/' || parsedOrigin.search || parsedOrigin.hash) {
    throw new RangeError(
      'confirmInterstitial.origin must be a bare origin without path/query/hash.',
    );
  }
  const path = config.path.trim();
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.includes('?') ||
    path.includes('#') ||
    path.includes('://')
  ) {
    throw new RangeError(
      `confirmInterstitial.path "${config.path}" must be a relative path starting with "/".`,
    );
  }
  return { origin: parsedOrigin.origin, path };
}

/**
 * Rewrite a Better Auth magic-link verification URL onto a scanner-safe confirmation interstitial
 * carrying `#token=...` and callback parameters exclusively in the URL fragment (RFC 0022 §4.3).
 */
export function buildMagicLinkInterstitialUrl(
  rawVerifyUrl: string,
  interstitial: MagicLinkInterstitialConfig,
): string {
  const validated = assertValidInterstitialConfig(interstitial);
  const parsed = new URL(rawVerifyUrl);
  const fragmentParams = new URLSearchParams();
  const token = parsed.searchParams.get('token');
  if (token) fragmentParams.set('token', token);
  for (const key of ['callbackURL', 'newUserCallbackURL', 'errorCallbackURL'] as const) {
    const val = parsed.searchParams.get(key);
    if (val) fragmentParams.set(key, val);
  }
  return `${validated.origin}${validated.path}#${fragmentParams.toString()}`;
}

/** Compute a keyed HMAC-SHA-256 hex digest using WebCrypto. */
export async function hmacSha256Hex(pepper: string, message: string): Promise<string> {
  if (pepper.trim().length === 0) {
    throw new RangeError('HMAC pepper must be non-empty.');
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pepper),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Sanitize a provider name into a bounded slug (`^[a-z0-9_-]{1,32}$`, else `'custom'`). */
export function sanitizeProviderSlug(raw: string): string {
  const clean = raw.trim().toLowerCase();
  return PROVIDER_SLUG_RE.test(clean) ? clean : 'custom';
}

/** Map any Layer 1 transport reason string strictly into the closed `AuthAuditReasonCode` allowlist. */
export function mapToAuthAuditReason(
  outcome: StructuralAuthTransportOutcome,
): AuthAuditReasonCode | undefined {
  if (outcome.status === 'provider_accepted') return undefined;
  if (outcome.status === 'ambiguous') return 'ambiguous_outcome';
  if (outcome.status === 'invalid_config') return 'invalid_config';
  return KNOWN_AUDIT_REASONS.get(outcome.reasonCode) ?? 'unknown_reason';
}

/** Resolve locale from request headers or fallback to `'en'`. */
export function resolveAuthLocale(
  headers: Headers | undefined,
  resolver?: (headers?: Headers) => string,
): string {
  if (resolver) {
    try {
      const resolved = resolver(headers)?.trim();
      if (resolved) return resolved;
    } catch {
      // Fallback safely without leaking errors
    }
  }
  const accept = headers?.get('accept-language')?.split(',')[0]?.split(';')[0]?.trim();
  return accept && accept.length > 0 ? accept : 'en';
}

/** Build a delivery context from optional request headers. */
export function buildAuthDeliveryContext(
  headers: Headers | undefined,
  resolveLocale?: (headers?: Headers) => string,
): AuthDeliveryContext {
  const tenantHeader = headers?.get('x-tenant-key')?.trim();
  return {
    locale: resolveAuthLocale(headers, resolveLocale),
    ...(tenantHeader ? { tenantKey: tenantHeader } : {}),
    ...(headers ? { requestHeaders: headers } : {}),
  };
}

/** Resolve a secret reference and return `undefined` without throwing raw secret details on failure. */
export async function resolvePepperSafely(
  ref: SecretRefLike,
  secrets: SecretResolverLike,
): Promise<string | undefined> {
  try {
    const val = (await secrets.resolve(ref)).trim();
    return val.length > 0 ? val : undefined;
  } catch {
    return undefined;
  }
}

/** Invoke `onDeliveryOutcome` safely, swallowing callback errors so secrets never leak to console loggers. */
export async function emitRedactedAuditEvent(
  hook: ((event: RedactedAuthDeliveryAuditEvent) => Promise<void> | void) | undefined,
  event: RedactedAuthDeliveryAuditEvent,
): Promise<void> {
  if (!hook) return;
  try {
    await hook(event);
  } catch {
    // Intentionally swallowed: audit hook errors must never bubble into better-auth's logger.
  }
}

/** Compose an AbortSignal bounded by `Math.min(sendTimeoutMs, remainingMs)`. */
export function createBoundedSendSignal(
  sendTimeoutMs: number,
  remainingMs: number,
): { readonly signal: AbortSignal; readonly cleanup: () => void } {
  const controller = new AbortController();
  const timeout = Math.max(1, Math.min(sendTimeoutMs, remainingMs));
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Auth delivery timed out', 'TimeoutError'));
  }, timeout);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  };
}
