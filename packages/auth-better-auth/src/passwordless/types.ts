/**
 * Structural Layer 1 transport contracts and RFC 0022 passwordless plugin options for
 * `@netscript/auth-better-auth/passwordless`.
 *
 * Zero dependency on `@netscript/email`, `@netscript/sms`, or `@netscript/plugin-notifications-core`.
 *
 * @module
 */

/** Structural secret reference matching `@netscript/email` & `@netscript/sms` `SecretRef`. */
export type SecretRefLike =
  | { readonly kind: 'env'; readonly name: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'handle'; readonly id: string };

/** Structural secret resolver matching `@netscript/email` & `@netscript/sms` `SecretResolver`. */
export interface SecretResolverLike {
  readonly resolve: (ref: SecretRefLike, signal?: AbortSignal) => Promise<string>;
}

/** Structural clock matching `TransportClockPort`. */
export interface TransportClockLike {
  readonly now: () => Temporal.Instant;
  readonly monotonicMs: () => number;
}

/** Structural email mailbox matching `@netscript/email` `EmailAddress`. */
export interface EmailAddressLike {
  readonly email: string;
  readonly name?: string;
}

/** Structural carrier/line-type lookup port matching `@netscript/sms` `SmsNumberLookupPort`. */
export interface SmsNumberLookupLike {
  readonly lookup: (
    e164Phone: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<
    | {
      readonly valid: true;
      readonly lineType?: 'mobile' | 'landline' | 'voip' | 'unknown';
      readonly countryCode?: string;
    }
    | { readonly valid: false; readonly reason: string }
  >;
}

/** Structural supertype satisfied by both `EmailTransportOutcome` and `SmsTransportOutcome`. */
export type StructuralAuthTransportOutcome =
  | {
    readonly status: 'provider_accepted';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly providerMessageId: string;
    readonly idempotencyKey: string;
    readonly acceptedAt: Temporal.Instant;
    readonly segmentCount?: number;
  }
  | {
    readonly status: 'transient_error';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode: string;
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: true;
  }
  | {
    readonly status: 'failed';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode: string;
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: false;
  }
  | {
    readonly status: 'invalid_config';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode: string;
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: false;
  }
  | {
    readonly status: 'ambiguous';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly idempotencyKey: string;
    readonly reasonCode: string;
    readonly preHandoff: false;
    readonly retryPolicy:
      | 'same_idempotency_key_only'
      | 'reconcile_status_first'
      | 'manual_or_webhook_only';
  };

/** Structural supertype satisfied by `@netscript/email`'s `EmailTransportPort` and `TenantEmailRouter`. */
export interface EmailTransportLike {
  readonly provider: string;
  readonly routeIdentity: string;
  readonly send: (
    message: {
      readonly idempotencyKey: string;
      readonly tenantKey?: string;
      readonly from: EmailAddressLike;
      readonly to: readonly EmailAddressLike[];
      readonly subject: string;
      readonly text: string;
      readonly html?: string;
      readonly locale?: string;
      readonly sensitivity?: 'standard' | 'auth_secret';
      readonly expiresAt?: Temporal.Instant;
    },
    options?: { readonly signal?: AbortSignal },
  ) => Promise<StructuralAuthTransportOutcome>;
}

/** Structural supertype satisfied by `@netscript/sms`'s `SmsTransportPort` and `TenantSmsRouter`. */
export interface SmsTransportLike {
  readonly provider: string;
  readonly routeIdentity: string;
  readonly send: (
    message: {
      readonly idempotencyKey: string;
      readonly tenantKey?: string;
      readonly from: string;
      readonly to: string;
      readonly text: string;
      readonly category: 'transactional' | 'otp' | 'marketing';
      readonly maxSegments?: number;
      readonly allowUcs2?: boolean;
      readonly sensitivity?: 'standard' | 'auth_secret';
      readonly expiresAt?: Temporal.Instant;
    },
    options?: { readonly signal?: AbortSignal },
  ) => Promise<StructuralAuthTransportOutcome>;
}

/** Closed allowlisted audit reason taxonomy (prevents arbitrary provider strings from leaking into logs). */
export type AuthAuditReasonCode =
  | 'rate_limited'
  | 'wallet_exhausted'
  | 'quota_exhausted'
  | 'provider_unavailable'
  | 'network_pre_handoff'
  | 'invalid_recipient'
  | 'expired_before_handoff'
  | 'from_domain_unverified'
  | 'segment_limit_exceeded'
  | 'encoding_rejected'
  | 'invalid_sender_id'
  | 'provider_rejected'
  | 'invalid_config'
  | 'ambiguous_outcome'
  | 'unsupported_country'
  | 'quota_guard_blocked'
  | 'number_lookup_blocked'
  | 'internal_callback_error'
  | 'unknown_reason';

/** Redacted audit event emitted after passwordless delivery attempts (never carries raw email, phone, token, or OTP). */
export interface RedactedAuthDeliveryAuditEvent {
  readonly flow: 'magic_link' | 'email_otp' | 'phone_otp' | 'phone_password_reset_otp';
  readonly channel: 'email' | 'sms';
  /** Allowlisted bounded provider slug (`^[a-z0-9_-]{1,32}$`, else `'custom'`). */
  readonly provider: string;
  /** Keyed HMAC-SHA-256 hex digest of normalized recipient identifier (never raw email/phone). */
  readonly recipientDigest: string;
  readonly outcomeStatus:
    | 'provider_accepted'
    | 'transient_error'
    | 'failed'
    | 'invalid_config'
    | 'ambiguous'
    | 'blocked_by_guard';
  readonly reasonCode?: AuthAuditReasonCode;
  readonly segmentCount?: number;
  readonly recordedAt: Temporal.Instant;
}

/** Per-request context resolved before rendering or selecting a tenant transport. */
export interface AuthDeliveryContext {
  readonly locale: string;
  readonly tenantKey?: string;
  readonly requestHeaders?: Headers;
}

/** Configuration rewriting emailed magic links onto a scanner-safe fragment-carried confirmation interstitial. */
export interface MagicLinkInterstitialConfig {
  /** Exact HTTPS origin (or loopback in tests) hosting the confirmation page; must match trustedOrigins. */
  readonly origin: string;
  /** Strictly relative path starting with `/` (rejects `//`, schemes, query, or fragments). */
  readonly path: string;
}

/** Explicit detached background task runner wired alongside `betterAuthOptions.advanced.backgroundTasks.handler`. */
export type BackgroundTaskHandler = (promise: Promise<unknown>) => void;

/** Options constructing {@linkcode createNetscriptMagicLinkPlugin}. */
export interface NetscriptMagicLinkPluginOptions {
  readonly transport:
    | EmailTransportLike
    | ((ctx: AuthDeliveryContext) => Promise<EmailTransportLike> | EmailTransportLike);
  readonly from: EmailAddressLike | ((ctx: AuthDeliveryContext) => EmailAddressLike);
  readonly digestPepper: SecretRefLike;
  readonly secrets: SecretResolverLike;
  /** Required when `dispatchMode === 'detached'` (default when `disableSignUp: true`). */
  readonly backgroundTaskHandler?: BackgroundTaskHandler;
  readonly dispatchMode?: 'detached' | 'awaited';
  readonly confirmInterstitial?: MagicLinkInterstitialConfig;
  /** Token lifetime in seconds (`60..1800`, default `300`; throws `RangeError` outside range). */
  readonly expiresInSeconds?: number;
  /** Plaintext storage is unrepresentable; defaults to `'hashed'`. */
  readonly storeToken?:
    | 'hashed'
    | { readonly type: 'custom-hasher'; readonly hash: (token: string) => Promise<string> };
  readonly disableSignUp?: boolean;
  readonly sendTimeoutMs?: number;
  readonly resolveLocale?: (headers?: Headers) => string;
  readonly renderMessage: (input: {
    readonly actionUrl: string;
    readonly expiresInSeconds: number;
    readonly locale: string;
    readonly metadata?: Readonly<Record<string, unknown>>;
  }) => { readonly subject: string; readonly text: string; readonly html?: string };
  readonly clock?: TransportClockLike;
  readonly onDeliveryOutcome?: (event: RedactedAuthDeliveryAuditEvent) => Promise<void> | void;
  readonly rateLimit?: { readonly window: number; readonly max: number };
}

/** Options constructing {@linkcode createNetscriptEmailOtpPlugin}. */
export interface NetscriptEmailOtpPluginOptions {
  readonly transport:
    | EmailTransportLike
    | ((ctx: AuthDeliveryContext) => Promise<EmailTransportLike> | EmailTransportLike);
  readonly from: EmailAddressLike | ((ctx: AuthDeliveryContext) => EmailAddressLike);
  readonly digestPepper: SecretRefLike;
  /** Purpose-separated HMAC pepper used by default for `storeOTP` (replaces upstream unsalted SHA-256 on 4–6 digit OTPs). */
  readonly otpHashPepper: SecretRefLike;
  readonly secrets: SecretResolverLike;
  /** Required at initialization unless `allowAwaitedDispatch: true` is explicitly passed. */
  readonly backgroundTaskHandler?: BackgroundTaskHandler;
  readonly allowAwaitedDispatch?: boolean;
  readonly otpLength?: 4 | 6 | 8;
  /** Lifetime in seconds (`60..900`, default `300`; throws `RangeError` outside range). */
  readonly expiresInSeconds?: number;
  /** Attempt cap (`1..5`, default `3`; throws `RangeError` outside range). */
  readonly allowedAttempts?: number;
  /** Plaintext is unrepresentable; defaults to keyed HMAC-SHA-256 using `otpHashPepper`. */
  readonly storeOTP?: { readonly hash: (otp: string) => Promise<string> };
  readonly resendStrategy?: 'rotate';
  readonly disableSignUp?: boolean;
  readonly sendVerificationOnSignUp?: boolean;
  readonly overrideDefaultEmailVerification?: boolean;
  readonly sendTimeoutMs?: number;
  readonly resolveLocale?: (headers?: Headers) => string;
  readonly renderMessage: (input: {
    readonly otp: string;
    readonly type: 'sign-in' | 'email-verification' | 'forget-password' | 'change-email';
    readonly expiresInSeconds: number;
    readonly locale: string;
  }) => { readonly subject: string; readonly text: string; readonly html?: string };
  readonly clock?: TransportClockLike;
  readonly onDeliveryOutcome?: (event: RedactedAuthDeliveryAuditEvent) => Promise<void> | void;
  readonly rateLimit?: { readonly window: number; readonly max: number };
}

/** Longest-prefix E.164 country/NANP dialing policy preventing SMS pumping / toll fraud. */
export type PhoneCountryPolicy =
  | {
    readonly allowedCountryDialCodes: readonly string[];
    readonly deniedDialPrefixes?: readonly string[];
    readonly allowAllCountries?: false;
  }
  | {
    readonly allowAllCountries: true;
    readonly deniedDialPrefixes?: readonly string[];
  };

/** Options constructing {@linkcode createNetscriptPhoneOtpPlugin} (RFC 0022 Phase 2A). */
export type NetscriptPhoneOtpPluginOptions =
  & PhoneCountryPolicy
  & {
    readonly transport:
      | SmsTransportLike
      | ((ctx: AuthDeliveryContext) => Promise<SmsTransportLike> | SmsTransportLike);
    readonly from: string | ((ctx: AuthDeliveryContext) => string);
    readonly originHost: string;
    readonly digestPepper: SecretRefLike;
    readonly secrets: SecretResolverLike;
    readonly backgroundTaskHandler?: BackgroundTaskHandler;
    readonly allowAwaitedDispatch?: boolean;
    /**
     * Mandatory explicit acknowledgement for Phase 2A over `better-auth@1.7.28`/`1.7.29`:
     * upstream `phoneNumber` persists `${code}:0` in plaintext in `authVerification` BEFORE
     * invoking any send callback. Construction throws unless explicitly acknowledged.
     */
    readonly acknowledgeUpstreamPlaintextPhoneOtp: true;
    readonly otpLength?: 4 | 6;
    /** Lifetime in seconds (`60..600`, default `300`; throws `RangeError` outside range). */
    readonly expiresInSeconds?: number;
    readonly enforceSingleSegmentGsm7?: boolean;
    /** Synchronous pre-issuance quota guard executed in Better Auth `hooks.before` (returns HTTP 429 BEFORE issuance). */
    readonly checkSendQuota: (input: {
      readonly phoneDigest: string;
      readonly purpose: 'sign_in' | 'password_reset';
      readonly requestHeaders?: Headers;
      readonly now: Temporal.Instant;
    }) => Promise<
      | { readonly allowed: true }
      | { readonly allowed: false; readonly retryAfterSeconds?: number }
    >;
    /** Optional synchronous pre-issuance number lookup executed in Better Auth `hooks.before`. */
    readonly numberLookup?: SmsNumberLookupLike;
    readonly requireVerification?: boolean;
    readonly signUpOnVerification?: {
      readonly getTempEmail: (phoneNumber: string) => string;
      readonly getTempName?: (phoneNumber: string) => string;
    };
    readonly sendTimeoutMs?: number;
    readonly resolveLocale?: (headers?: Headers) => string;
    readonly renderPrefix?: (input: {
      readonly code: string;
      readonly purpose: 'sign_in' | 'password_reset';
      readonly expiresInSeconds: number;
      readonly locale: string;
    }) => string;
    readonly clock?: TransportClockLike;
    readonly onDeliveryOutcome?: (event: RedactedAuthDeliveryAuditEvent) => Promise<void> | void;
  };
