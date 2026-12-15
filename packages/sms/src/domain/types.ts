/**
 * Core domain types for `@netscript/sms` (RFC 0021 §4.4).
 *
 * Zero server-runtime globals or notification-package imports.
 *
 * @module
 */

/** Default maximum concatenated SMS segments allowed before rejecting pre-handoff (`4`). */
export const DEFAULT_MAX_SMS_SEGMENTS: number = 4;

/** Maximum HTTP response body bytes buffered from an SMS provider (`64 KiB`). */
export const MAX_SMS_RESPONSE_BYTES: number = 65_536;

/** Default HTTP request timeout in milliseconds (`10_000`). */
export const DEFAULT_SMS_TIMEOUT_MS: number = 10_000;

/** Sensitivity classification controlling redaction and sandbox capture behavior. */
export type MessageSensitivity = 'standard' | 'auth_secret';

/** Outbound SMS traffic category declared on provider requests. */
export type SmsCategory = 'transactional' | 'otp' | 'marketing';

/** Serializable secret reference data (never embeds raw secret values or functions). */
export type SecretRef =
  | { readonly kind: 'env'; readonly name: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'handle'; readonly id: string };

/** Injectable secret resolver wired at the host composition root. */
export interface SecretResolver {
  readonly resolve: (ref: SecretRef, signal?: AbortSignal) => Promise<string>;
}

/** Injectable clock port (zero ambient `Date` calls). */
export interface TransportClockPort {
  readonly now: () => Temporal.Instant;
  readonly monotonicMs: () => number;
}

/** Optional readiness/diagnostic probe result. */
export interface TransportHealth {
  readonly ok: boolean;
  readonly provider: string;
  readonly details?: string;
}

/** Static provider capability flags inspected by callers and diagnostics. */
export interface TransportCapabilities {
  /** True when the remote API natively deduplicates retries carrying `Idempotency-Key`. */
  readonly providerIdempotencyKey: boolean;
  /** Verified provider key-retention window (e.g. `PT3H` for Bird Platform API v1). */
  readonly idempotencyWindow?: Temporal.Duration;
  /** True when `getMessageStatus(ref)` queries remote delivery state. */
  readonly statusReadback: boolean;
  /** True when signed delivery-status webhooks are verified and enabled for this provider. */
  readonly signedWebhooks: boolean;
}

/** Local pre-send GSM-7 vs UCS-2 encoding and segment count analysis. */
export interface SmsSegmentAnalysis {
  readonly encoding: 'gsm7' | 'ucs2';
  readonly units: number;
  readonly segments: number;
  readonly nonGsm7Chars?: readonly string[];
}

/**
 * Lossless send outcome contract across SMS transports (RFC 0021 §4.2, §4.4).
 *
 * - `send()` NEVER returns `'delivered'`; delivery receipt arrives only via `getMessageStatus` or webhooks.
 * - `preHandoff: true` means the provider definitively did NOT take delivery responsibility.
 * - `preHandoff: false` appears ONLY on `'ambiguous'`, where provider acceptance is genuinely unknown.
 */
export type SmsTransportOutcome =
  | {
    readonly status: 'provider_accepted';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly providerMessageId: string;
    readonly idempotencyKey: string;
    readonly acceptedAt: Temporal.Instant;
    /** Provisional local segment count at send time; provider-reported count is authoritative for billing. */
    readonly segmentCount: number;
    readonly encoding: 'gsm7' | 'ucs2';
    readonly httpStatus?: number;
    readonly idempotencyReplayed?: boolean;
  }
  | {
    readonly status: 'transient_error';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode:
      | 'rate_limited'
      | 'wallet_exhausted'
      | 'quota_exhausted'
      | 'idempotency_in_flight'
      | 'provider_unavailable'
      | 'network_pre_handoff';
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: true;
    readonly holdScope?: 'message' | 'tenant_provider';
    readonly retryAfter?: Temporal.Duration;
    readonly httpStatus?: number;
  }
  | {
    readonly status: 'failed';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode:
      | 'invalid_recipient'
      | 'suppressed_recipient'
      | 'expired_before_handoff'
      | 'segment_limit_exceeded'
      | 'encoding_rejected'
      | 'invalid_sender_id'
      | 'idempotency_payload_mismatch'
      | 'policy_rejected'
      | 'provider_rejected';
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: false;
    readonly httpStatus?: number;
    readonly segmentCount?: number;
    readonly maxSegments?: number;
  }
  | {
    readonly status: 'invalid_config';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode:
      | 'missing_secret'
      | 'auth_failed'
      | 'wrong_region'
      | 'invalid_endpoint'
      | 'tls_required'
      | 'misconfigured_sender';
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: false;
    readonly httpStatus?: number;
  }
  | {
    readonly status: 'ambiguous';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly idempotencyKey: string;
    readonly reasonCode:
      | 'connection_reset_after_write'
      | 'response_timeout'
      | 'aborted'
      | 'http_408'
      | 'http_5xx'
      | 'unparseable_success_response'
      | 'conflict_unverified';
    readonly preHandoff: false;
    readonly retryPolicy:
      | 'same_idempotency_key_only'
      | 'reconcile_status_first'
      | 'manual_or_webhook_only';
    readonly idempotencyWindow?: Temporal.Duration;
    readonly providerMessageId?: string;
    readonly httpStatus?: number;
  };

/** Hierarchical suppression scope evaluated before handoff. */
export type SmsSuppressionScope = 'marketing' | 'notification' | 'transactional';

/** Optional pre-handoff suppression check callback wired onto an adapter. */
export type SmsSuppressionCheck = (input: {
  readonly tenantKey?: string;
  readonly phoneE164: string;
  readonly scope: SmsSuppressionScope;
  readonly signal?: AbortSignal;
}) => Promise<boolean>;

/** Provider-neutral outbound SMS message envelope. */
export interface SmsMessage {
  readonly idempotencyKey: string;
  readonly tenantKey?: string;
  /** Optional sender (E.164 phone number or alphanumeric sender ID); falls back to adapter default when omitted. */
  readonly from?: string;
  /** Destination subscriber phone number in strict E.164 format (`+<country><subscriber>`). */
  readonly to: string;
  /** Plain-text SMS body (never mapped to `body` on Bird Platform API v1). */
  readonly text: string;
  /** Outbound SMS category (defaults to adapter `defaultCategory` or `'transactional'`). */
  readonly category?: SmsCategory;
  /** Maximum permitted segments before rejecting pre-handoff (defaults to adapter setting or `4`). */
  readonly maxSegments?: number;
  /** Whether non-GSM-7 UCS-2 messages are permitted (defaults to adapter setting or `true`). */
  readonly allowUcs2?: boolean;
  readonly suppressionScope?: SmsSuppressionScope;
  readonly sensitivity?: MessageSensitivity;
  readonly expiresAt?: Temporal.Instant;
  readonly correlationId?: string;
}

/** Per-send invocation options. */
export interface SmsSendOptions {
  readonly signal?: AbortSignal;
}

/** Handle identifying a provider SMS message for status readback across single or multi-tenant routers. */
export interface SmsMessageStatusRef {
  readonly tenantKey?: string;
  readonly provider?: string;
  readonly routeIdentity?: string;
  readonly providerMessageId: string;
}

/** Normalized delivery status returned by `getMessageStatus`. */
export interface SmsMessageStatusResult {
  readonly provider: string;
  readonly providerMessageId: string;
  readonly status:
    | 'queued'
    | 'provider_accepted'
    | 'delivered'
    | 'undelivered'
    | 'failed'
    | 'expired'
    | 'unknown'
    | 'unsupported';
  /** Authoritative provider-reported billed segment count when available. */
  readonly segmentCount?: number;
  readonly updatedAt?: Temporal.Instant;
  readonly reasonCode?: string;
}

/** Normalized SMS delivery-status or inbound opt-out webhook event. */
export interface SmsDeliveryEvent {
  readonly eventId: string;
  readonly provider: string;
  readonly providerMessageId: string;
  /** Keyed HMAC-SHA-256 hex digest of the subscriber's E.164 phone number. */
  readonly recipientDigest: string;
  /** Keyed HMAC-SHA-256 hex digest of the tenant's sender number/ID (enables tenant correlation on inbound STOP). */
  readonly senderDigest?: string;
  readonly type:
    | 'queued'
    | 'provider_accepted'
    | 'delivered'
    | 'undelivered'
    | 'failed'
    | 'opt_out';
  /** Authoritative provider-reported billed segment count when available. */
  readonly segmentCount?: number;
  readonly occurredAt: Temporal.Instant;
  readonly reasonCode?: string;
}

/** Result returned by a signed SMS delivery-status webhook verifier. */
export type SmsWebhookVerificationResult =
  | {
    readonly ok: true;
    readonly provider: string;
    readonly events: readonly SmsDeliveryEvent[];
  }
  | {
    readonly ok: false;
    readonly reason:
      | 'missing_signature'
      | 'invalid_signature'
      | 'timestamp_out_of_window'
      | 'invalid_payload';
  };

/** Signed SMS webhook verifier interface accepted by Layer 1 hosts and Layer 2 webhook routes. */
export interface SmsWebhookVerifier {
  readonly provider: string;
  readonly verify: (input: {
    readonly rawBody: string;
    readonly headers: Headers;
    readonly secret: SecretRef;
    readonly digestPepper: SecretRef;
    readonly secrets: SecretResolver;
    readonly now: Temporal.Instant;
    readonly maxSkewSeconds?: number;
    /** Exact canonical request URL required by `X-Twilio-Signature` verification. */
    readonly requestUrl?: string;
    readonly signal?: AbortSignal;
  }) => Promise<SmsWebhookVerificationResult>;
}

/** Structural suppression hook contract bridging Layer 1 SMS webhooks into Layer 2 suppression stores. */
export interface SmsSuppressionHook {
  readonly recordSuppression: (record: {
    readonly tenantKey: string;
    readonly recipientDigest: string;
    readonly reason: 'carrier_stop' | 'unsubscribe' | 'manual';
    readonly scope:
      | { readonly level: 'all_channels' }
      | { readonly level: 'channel'; readonly channel: 'sms' }
      | { readonly level: 'category'; readonly channel: 'sms'; readonly category: string };
    readonly sourceProvider?: string;
    readonly sourceEventId?: string;
    readonly createdAt: Temporal.Instant;
  }) => Promise<void>;
  readonly isSuppressed: (query: {
    readonly tenantKey: string;
    readonly recipientDigest: string;
    readonly category?: string;
  }) => Promise<boolean>;
}
