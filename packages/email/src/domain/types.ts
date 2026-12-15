/**
 * Core domain types for `@netscript/email` (RFC 0021).
 *
 * Zero server-runtime globals or notification-package imports.
 *
 * @module
 */

/** Default maximum decoded attachment payload across all attachments in one email (`10 MiB`). */
export const DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES: number = 10 * 1024 * 1024;

/** Maximum HTTP response body bytes buffered from an email provider (`64 KiB`). */
export const MAX_EMAIL_RESPONSE_BYTES: number = 65_536;

/** Default HTTP request timeout in milliseconds (`10_000`). */
export const DEFAULT_EMAIL_TIMEOUT_MS: number = 10_000;

/** Sensitivity classification controlling redaction, tracking suppression, and sandbox capture. */
export type MessageSensitivity = 'standard' | 'auth_secret';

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
  /** Verified provider key-retention window (e.g. `PT24H` for Resend). */
  readonly idempotencyWindow?: Temporal.Duration;
  /** True when `getMessageStatus(ref)` queries remote delivery state. */
  readonly statusReadback: boolean;
  /** True when signed delivery-status webhooks are verified and enabled for this provider. */
  readonly signedWebhooks: boolean;
}

/**
 * Lossless send outcome contract across email transports (RFC 0021 §4.2).
 *
 * - `send()` NEVER returns `'delivered'`; delivery receipt arrives only via `getMessageStatus` or webhooks.
 * - `preHandoff: true` means the provider definitively did NOT take delivery responsibility.
 * - `preHandoff: false` appears ONLY on `'ambiguous'`, where provider acceptance is genuinely unknown.
 */
export type EmailTransportOutcome =
  | {
    readonly status: 'provider_accepted';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly providerMessageId: string;
    readonly idempotencyKey: string;
    readonly acceptedAt: Temporal.Instant;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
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
      | 'smtp_tempfail'
      | 'network_pre_handoff';
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: true;
    readonly holdScope?: 'message' | 'tenant_provider';
    readonly retryAfter?: Temporal.Duration;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
  }
  | {
    readonly status: 'failed';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode:
      | 'invalid_recipient'
      | 'suppressed_recipient'
      | 'expired_before_handoff'
      | 'attachment_too_large'
      | 'header_injection'
      | 'from_domain_unverified'
      | 'idempotency_payload_mismatch'
      | 'policy_rejected'
      | 'provider_rejected';
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: false;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
    readonly actualBytes?: number;
    readonly maxBytes?: number;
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
    readonly smtpCode?: number;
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
      | 'smtp_post_data_disconnect'
      | 'unparseable_success_response'
      | 'conflict_unverified';
    readonly preHandoff: false;
    readonly retryPolicy:
      | 'same_idempotency_key_only'
      | 'reconcile_status_first'
      | 'manual_or_webhook_only';
    readonly idempotencyWindow?: Temporal.Duration;
    readonly providerMessageId?: string;
    readonly clientMessageId?: string;
    readonly httpStatus?: number;
  };

/** Email mailbox with optional display name. */
export interface EmailAddress {
  readonly email: string;
  readonly name?: string;
}

/** Binary attachment included with an email message. */
export interface EmailAttachment {
  readonly filename: string;
  readonly contentType: string;
  readonly content: Uint8Array;
  readonly contentId?: string;
  readonly disposition?: 'attachment' | 'inline';
}

/** Hierarchical suppression scope evaluated before handoff. */
export type EmailSuppressionScope = 'marketing' | 'notification' | 'transactional';

/** Optional pre-handoff suppression check callback wired onto an adapter. */
export type EmailSuppressionCheck = (input: {
  readonly tenantKey?: string;
  readonly email: string;
  readonly scope: EmailSuppressionScope;
  readonly signal?: AbortSignal;
}) => Promise<boolean>;

/** Provider-neutral outbound email message envelope. */
export interface EmailMessage {
  readonly idempotencyKey: string;
  readonly tenantKey?: string;
  readonly from: EmailAddress;
  readonly to: readonly EmailAddress[];
  readonly cc?: readonly EmailAddress[];
  readonly bcc?: readonly EmailAddress[];
  readonly replyTo?: EmailAddress;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly attachments?: readonly EmailAttachment[];
  readonly tags?: Readonly<Record<string, string>>;
  /**
   * Optional BCP-47 language tag (for example `'en-US'` or `'fr-CH'`).
   *
   * Validated pre-handoff and forwarded automatically as the `Content-Language` header across all
   * adapters (`smtp`, `resend`, and `bird`) via `validateEmailMessagePreHandoff` unless the caller
   * explicitly sets `headers['Content-Language']`.
   */
  readonly locale?: string;
  readonly suppressionScope?: EmailSuppressionScope;
  readonly sensitivity?: MessageSensitivity;
  readonly expiresAt?: Temporal.Instant;
  readonly correlationId?: string;
}

/** Per-send invocation options. */
export interface EmailSendOptions {
  readonly signal?: AbortSignal;
}

/** Handle identifying a provider message for status readback across single or multi-tenant routers. */
export interface EmailMessageStatusRef {
  readonly tenantKey?: string;
  readonly provider?: string;
  readonly routeIdentity?: string;
  readonly providerMessageId: string;
}

/** Normalized delivery status returned by `getMessageStatus`. */
export interface EmailMessageStatusResult {
  readonly provider: string;
  readonly providerMessageId: string;
  readonly status:
    | 'queued'
    | 'provider_accepted'
    | 'delivered'
    | 'bounced_hard'
    | 'bounced_soft'
    | 'complained'
    | 'deferred'
    | 'failed'
    | 'unknown'
    | 'unsupported';
  readonly updatedAt?: Temporal.Instant;
  readonly reasonCode?: string;
}

/** Normalized delivery-status webhook event. */
export interface EmailDeliveryEvent {
  readonly eventId: string;
  readonly provider: string;
  readonly providerMessageId: string;
  /** Keyed HMAC-SHA-256 hex digest of the attributed recipient email when unambiguously attributable. */
  readonly recipientDigest?: string;
  /** `'exact'` when attributed to one recipient; `'ambiguous_multi_recipient'` when a multi-recipient bounce lacks attribution. */
  readonly recipientAttribution: 'exact' | 'ambiguous_multi_recipient';
  readonly type:
    | 'provider_accepted'
    | 'delivered'
    | 'bounced_hard'
    | 'bounced_soft'
    | 'complained'
    | 'deferred'
    | 'failed';
  readonly occurredAt: Temporal.Instant;
  readonly reasonCode?: string;
}

/** Result of verifying an inbound email provider webhook. */
export type EmailWebhookVerificationResult =
  | { readonly ok: true; readonly provider: string; readonly events: readonly EmailDeliveryEvent[] }
  | {
    readonly ok: false;
    readonly reason:
      | 'missing_signature'
      | 'invalid_signature'
      | 'timestamp_out_of_window'
      | 'invalid_payload';
  };

/** Signed webhook verifier contract for email providers. */
export interface EmailWebhookVerifier {
  readonly provider: string;
  readonly verify: (input: {
    readonly rawBody: string;
    readonly headers: Headers;
    readonly secret: SecretRef;
    readonly digestPepper: SecretRef;
    readonly secrets: SecretResolver;
    readonly now: Temporal.Instant;
    readonly maxSkewSeconds?: number;
    readonly signal?: AbortSignal;
  }) => Promise<EmailWebhookVerificationResult>;
}

/** Persisted email suppression record keyed by tenant, scope, and HMAC address digest. */
export interface EmailSuppressionRecord {
  readonly tenantKey: string;
  readonly channel: 'email';
  readonly scope: EmailSuppressionScope;
  readonly addressDigest: string;
  readonly reason: 'bounced_hard' | 'complained' | 'manual';
  readonly provider?: string;
  readonly providerMessageId?: string;
  readonly occurredAt: Temporal.Instant;
}

/** Suppression store hook satisfied structurally by Layer 2 `NotificationSuppressionStorePort`. */
export interface EmailSuppressionHook {
  readonly isSuppressed: (input: {
    readonly tenantKey: string;
    readonly scope: EmailSuppressionScope;
    readonly addressDigest: string;
    readonly signal?: AbortSignal;
  }) => Promise<boolean>;
  readonly recordSuppression: (
    record: EmailSuppressionRecord,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly listSuppressions: (query: {
    readonly tenantKey: string;
    readonly scope?: EmailSuppressionScope;
    readonly cursor?: string | null;
    readonly limit?: number;
    readonly signal?: AbortSignal;
  }) => Promise<
    { readonly items: readonly EmailSuppressionRecord[]; readonly nextCursor: string | null }
  >;
  readonly removeSuppression: (input: {
    readonly tenantKey: string;
    readonly scope: EmailSuppressionScope;
    readonly addressDigest: string;
    readonly signal?: AbortSignal;
  }) => Promise<boolean>;
}
