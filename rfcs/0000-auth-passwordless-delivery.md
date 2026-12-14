---
rfc: 0000
title: Passwordless Sign-In Delivery & Autofill for @netscript/auth-better-auth (Magic Link, Email OTP, and SMS OTP)
status: Draft
authors: ["@rickylabs"]
created: 2026-12-14
tracking-issue: https://github.com/rickylabs/netscript/issues/2892
target-milestone: Enterprise Auth
---

# Passwordless Sign-In Delivery & Autofill for `@netscript/auth-better-auth` (Magic Link, Email OTP, and SMS OTP)

> **Process note (`rfcs/README.md`):** Issue [`#2892`](https://github.com/rickylabs/netscript/issues/2892) holds the originating feature request and consumer evidence; a dedicated `rfc`-labelled tracking issue under `Enterprise Auth` is opened alongside this RFC PR before Discussion and acceptance.

## Summary

This companion RFC defines NetScript's first-class **passwordless sign-in delivery and autofill integration** on top of Layer 1 of [`0000-email-sms-transports-and-channels.md`](0000-email-sms-transports-and-channels.md) (`EmailTransportPort` and `SmsTransportPort`). It adds a thin, additive `./passwordless` subpath to **`@netscript/auth-better-auth`** wrapping `better-auth`'s built-in `magicLink`, `emailOTP`, and `phoneNumber` plugins (audited against lock-resolved `better-auth@1.7.29`, catalog range `^1.7.28`) with security-hardened NetScript defaults:

- **Strong at-rest token/OTP hashing:** `magicLink` defaults to `storeToken: 'hashed'`; `emailOTP` defaults to a **keyed HMAC-SHA-256 custom hasher** (improving on `better-auth`'s plain unsalted SHA-256 for 4–6 digit codes). For `phoneNumber`, where `better-auth@1.7.29` writes `${code}:0` in plaintext **before** invoking any callback, Phase 2A requires an explicit `acknowledgeUpstreamPlaintextPhoneOtp: true` opt-in (refusing silent plaintext defaults), while true hashed phone OTP storage is deferred to Phase 2B (controlling issuance + verification directly or adopting upstream `storeOTP`).
- **Clean separation of synchronous HTTP admission from asynchronous detached delivery:** E.164/country-prefix/NANP guards and rate/quota checks run synchronously BEFORE OTP issuance and return deterministic HTTP `400`/`429` responses; actual network delivery runs detached via an explicitly required `backgroundTaskHandler` (catching all internal errors so `better-auth`'s inner background logger never prints raw exceptions and transport failures never become account-enumeration oracles).
- **Hardened fragment-carried magic-link confirmation interstitials:** Initial emailed link carries `#token=...` in the URL fragment (never sent on scanner `GET`/`HEAD` requests), backed by strict interstitial CSP, `Referrer-Policy: no-referrer`, `history.replaceState` fragment cleanup, and mandatory ingress/telemetry query-string redaction on the final user-gesture `GET /api/auth/magic-link/verify` navigation.
- **Per-issuance idempotency & captured expiry:** Auth idempotency keys bind a fresh cryptographic `issuanceNonce` (preventing 6-digit OTP collisions within Resend's 24-hour window), and `expiresAt` is captured at issuance and rechecked immediately before handoff.
- **Zero dependency on `@netscript/plugin-notifications-core` or `plugins/notifications`**, plus a ref-stable, zero-dependency `useWebOtpAutofill` progressive-enhancement hook in **`@netscript/fresh-ui/interactive`** pairing with Fresh UI's shipped `<InputOTP />` (`autoComplete="one-time-code"`).

---

## Motivation

NetScript already ships two halves of passwordless sign-in:

1. **`@netscript/auth-better-auth`** mounts `better-auth` plugins via `createNetscriptBetterAuth({ plugins })` and maps `authVerification` to Prisma (`AUTH_PRISMA_MODEL_NAMES.verification`), while `docs/site/identity-access/better-auth-plugins.md` explicitly lists magic links among interactive `better-auth` plugins.
2. **`@netscript/fresh-ui`** already ships `<InputOTP />` (`packages/fresh-ui/registry/components/ui/input-otp.tsx`) backed by a single native numeric `<input>` with `autoComplete="one-time-code"` and `length?: 4 | 6`.

Auditing the lock-resolved `better-auth@1.7.29` runtime surfaced seven concrete pitfalls that every application would otherwise have to rediscover by hand:

1. **Routing auth secrets through the notification pipeline:** Sending OTPs or magic links through `NotificationGateway` risks storing plaintext tokens/URLs in durable inbox/outbox/ledger tables, honoring user mute/quiet-hours settings (locking users out during sign-in), or retrying expired codes past their 5-minute lifetime.
2. **Unsafe `better-auth@1.7.29` storage and validation defaults:**
   - `magicLink` defaults to `storeToken: 'plain'`.
   - `emailOTP` defaults to `storeOTP: 'plain'`, and its built-in `'hashed'` mode (`email-otp/utils.mjs:7–10`) uses plain unsalted SHA-256 over a 4–6 digit OTP (trivially enumerable offline).
   - `phoneNumber` (`phone-number/routes.mjs:71–73,153–166,426–432,514–530`) writes `${code}:0` in plaintext to `authVerification` **before** calling `sendOTP` / `sendPasswordResetOTP` (and even writes a code on missing-user password-reset requests before returning early!), has no `storeOTP` option, and defaults `phoneNumberValidator` to accepting any string.
3. **Timing, error, and background-logging oracles:** In `better-auth@1.7.29`, `emailOTP` (`routes.mjs:88–103`) and `phoneNumber` password reset (`routes.mjs:427–432`) return immediately before calling the send callback when the user does not exist, and `create-context.mjs:216–225` awaits the callback when `advanced.backgroundTasks.handler` is absent AND logs rejected background promises.
4. **Corporate email-scanner prefetching:** Link-scanning proxies routinely issue `HEAD`/`GET` requests to URLs in incoming emails, consuming `better-auth`'s single-use `GET /magic-link/verify` (`magic-link/index.mjs:132–133`) before the user clicks.
5. **Broken SMS autofill & silent UCS-2 billing:** Without an exact origin-bound final line (`@host #code`), iOS/macOS Safari and Android Chrome WebOTP cannot securely autofill the code; without GSM-7 normalization and single-segment enforcement, localized OTP templates silently split into 2–3 UCS-2 segments.
6. **SMS pumping / toll fraud:** `/phone-number/send-otp` accepts arbitrary phone numbers with no existing-user check and only a flat 10/60s built-in rate limit — exposing apps to automated SMS pumping against high-cost international or Caribbean NANP (`+1809`, `+1876`) premium ranges unless guarded synchronously before issuance.
7. **Secret leakage in logs, errors, and sandbox outboxes:** Uncaught exceptions or arbitrary provider reason strings leaking into audit logs expose live OTPs and magic-link tokens.

---

## Guide-Level Explanation

### 1. Wire Magic Link, Email OTP, and SMS OTP on `createNetscriptBetterAuth`

```ts
import {
  createBetterAuthBackend,
  createNetscriptBetterAuth,
} from '@netscript/auth-better-auth';
import {
  createNetscriptEmailOtpPlugin,
  createNetscriptMagicLinkPlugin,
  createNetscriptPhoneOtpPlugin,
} from '@netscript/auth-better-auth/passwordless';
import { createEnvSecretResolver } from '@netscript/channel-email/routing';
import { createResendEmailTransport } from '@netscript/channel-email/resend';
import { createBirdSmsTransport } from '@netscript/channel-sms/bird';

const secrets = createEnvSecretResolver();
const digestPepper = { kind: 'env', name: 'AUTH_AUDIT_DIGEST_PEPPER' } as const;
const otpHashPepper = { kind: 'env', name: 'AUTH_OTP_HASH_PEPPER' } as const;

// Shared detached task runner wired into both better-auth and NetScript passwordless wrappers.
const runDetached = (task: Promise<unknown>) => {
  void task.catch(() => {});
};

const emailTransport = createResendEmailTransport({
  apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
  secrets,
  // Dedicated auth sender domain with click/open tracking disabled at the provider.
  verifiedFromDomains: ['auth.acme.example'],
});

const smsTransport = createBirdSmsTransport({
  region: 'eu1',
  apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
  secrets,
  defaultCategory: 'otp',
  maxSegments: 1,
  allowUcs2: false,
});

export const auth = createNetscriptBetterAuth({
  prisma,
  provider: 'postgresql',
  secret: Deno.env.get('BETTER_AUTH_SECRET')!,
  baseURL: 'https://app.acme.example',
  trustedOrigins: ['https://app.acme.example'],
  betterAuthOptions: {
    advanced: {
      backgroundTasks: { handler: runDetached },
    },
  },
  plugins: [
    createNetscriptMagicLinkPlugin({
      transport: emailTransport,
      from: { email: 'signin@auth.acme.example', name: 'Acme' },
      digestPepper,
      secrets,
      backgroundTaskHandler: runDetached,
      confirmInterstitial: {
        origin: 'https://app.acme.example',
        path: '/auth/magic-link/confirm',
      },
      expiresInSeconds: 300,
      renderMessage: ({ actionUrl, expiresInSeconds, locale }) => ({
        subject: formatSignInSubject(locale),
        text: formatMagicLinkText(locale, actionUrl, expiresInSeconds),
      }),
      onDeliveryOutcome: (event) => auditAuthDelivery(event),
    }),
    createNetscriptEmailOtpPlugin({
      transport: emailTransport,
      from: { email: 'signin@auth.acme.example', name: 'Acme' },
      digestPepper,
      otpHashPepper, // Uses keyed HMAC-SHA-256 instead of upstream unsalted SHA-256
      secrets,
      backgroundTaskHandler: runDetached,
      expiresInSeconds: 300,
      otpLength: 6,
      renderMessage: ({ otp, type, expiresInSeconds, locale }) => ({
        subject: formatOtpSubject(locale, type),
        text: formatOtpText(locale, otp, expiresInSeconds),
      }),
      onDeliveryOutcome: (event) => auditAuthDelivery(event),
    }),
    createNetscriptPhoneOtpPlugin({
      transport: smsTransport,
      from: 'AcmeAuth',
      originHost: 'app.acme.example', // Produces final line: `@app.acme.example #123456`
      digestPepper,
      secrets,
      backgroundTaskHandler: runDetached,
      // Explicit opt-in acknowledging better-auth@1.7.29 writes `${code}:0` in plaintext to authVerification.
      acknowledgeUpstreamPlaintextPhoneOtp: true,
      expiresInSeconds: 300,
      allowedCountryDialCodes: ['+41', '+33', '+49', '+44', '+1'],
      deniedDialPrefixes: ['+1809', '+1829', '+1849', '+1876'],
      checkSendQuota, // Runs synchronously in better-auth `hooks.before` BEFORE issuance
      numberLookup, // Optional VoIP / invalid-line filter (runs synchronously before issuance)
      renderPrefix: ({ code, purpose, locale }) =>
        formatSmsOtpPrefix(locale, purpose, code),
      onDeliveryOutcome: (event) => auditAuthDelivery(event),
    }),
  ],
});

export const backend = createBetterAuthBackend({
  auth,
  sessionTokenSecret: Deno.env.get('BETTER_AUTH_SECRET')!,
});
```

### 2. Pair with `<InputOTP />` & Progressive WebOTP Autofill in Fresh UI

On iOS/macOS Safari, `<InputOTP />` already autofills `@app.acme.example #123456` natively via `autoComplete="one-time-code"`. Adding `useWebOtpAutofill` extends the same input to Android Chrome's WebOTP API with zero extra markup or dependencies (requires HTTPS secure context and `Permissions-Policy: otp-credentials=(self)` when embedded):

```tsx
import { useState } from 'preact/hooks';
import { useWebOtpAutofill } from '@netscript/fresh-ui/interactive';
import { InputOTP } from '@/components/ui/input-otp.tsx';

export function VerifyCodeForm() {
  const [code, setCode] = useState('');

  useWebOtpAutofill({
    enabled: code.length < 6,
    onCode: (received) => setCode(received),
  });

  return (
    <InputOTP
      label="Verification code"
      length={6}
      value={code}
      onValueChange={setCode}
    />
  );
}
```

---

## Reference-Level Explanation

### 4.1 Package Placement & Locked Dependency Model

- **`@netscript/auth-better-auth/passwordless`** (`packages/auth-better-auth/src/passwordless/mod.ts`, additive subpath export on existing Archetype 2 package `packages/auth-better-auth`):
  - **Locked structural dependency model:** Declares complete structural interfaces (`EmailTransportLike`, `SmsTransportLike`, `SecretRefLike`, `SecretResolverLike`, `TransportClockLike`, `EmailAddressLike`, `SmsNumberLookupLike`) matching `@netscript/channel-email` and `@netscript/channel-sms` with open `reasonCode: string` (verified by workspace `strictFunctionTypes` + `isolatedDeclarations` assignability tests with zero casts).
  - Embeds the tiny (~45 LoC) self-contained E.164 validator, longest-prefix dial matcher, and WebOTP `@host #code` formatter locally so `@netscript/auth-better-auth` adds **zero mandatory JSR dependency** on `@netscript/channel-email` or `@netscript/channel-sms`.
  - **ZERO dependency** on `@netscript/plugin-notifications-core` or `plugins/notifications`.
- **`@netscript/fresh-ui/interactive`** (additive L0 hook `useWebOtpAutofill`):
  - Pure browser-only hook (`~45 LoC`, zero CSS/token/DOM-structure impact, zero Fresh UI payload-budget impact).

### 4.2 Complete Structural & Plugin TypeScript Declarations (`@netscript/auth-better-auth/passwordless`)

All exported symbols satisfy `--isolatedDeclarations` and `strictFunctionTypes`, fail closed at construction (`RangeError` on invalid bounds, never silent clamping), and return `BetterAuthPlugin` from `better-auth`:

```ts
import type { BetterAuthPlugin } from 'better-auth';

export type SecretRefLike =
  | { readonly kind: 'env'; readonly name: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'handle'; readonly id: string };

export interface SecretResolverLike {
  readonly resolve: (ref: SecretRefLike, signal?: AbortSignal) => Promise<string>;
}

export interface TransportClockLike {
  readonly now: () => Temporal.Instant;
  readonly monotonicMs: () => number;
}

export interface EmailAddressLike {
  readonly email: string;
  readonly name?: string;
}

export interface SmsNumberLookupLike {
  readonly lookup: (
    e164Phone: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<
    | { readonly valid: true; readonly lineType?: 'mobile' | 'landline' | 'voip' | 'unknown'; readonly countryCode?: string }
    | { readonly valid: false; readonly reason: string }
  >;
}

export type StructuralAuthTransportOutcome =
  | { readonly status: 'provider_accepted'; readonly provider: string; readonly routeIdentity: string; readonly providerMessageId: string; readonly idempotencyKey: string; readonly acceptedAt: Temporal.Instant; readonly segmentCount?: number }
  | { readonly status: 'transient_error'; readonly provider: string; readonly routeIdentity: string; readonly reasonCode: string; readonly preHandoff: true; readonly rejectedBy: 'local' | 'provider'; readonly retryable: true }
  | { readonly status: 'failed'; readonly provider: string; readonly routeIdentity: string; readonly reasonCode: string; readonly preHandoff: true; readonly rejectedBy: 'local' | 'provider'; readonly retryable: false }
  | { readonly status: 'invalid_config'; readonly provider: string; readonly routeIdentity: string; readonly reasonCode: string; readonly preHandoff: true; readonly rejectedBy: 'local' | 'provider'; readonly retryable: false }
  | { readonly status: 'ambiguous'; readonly provider: string; readonly routeIdentity: string; readonly idempotencyKey: string; readonly reasonCode: string; readonly preHandoff: false; readonly retryPolicy: 'same_idempotency_key_only' | 'reconcile_status_first' | 'manual_or_webhook_only' };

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

/** Closed allowlisted audit reason taxonomy (prevents arbitrary external/provider strings from entering logs). */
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

export interface AuthDeliveryContext {
  readonly locale: string;
  readonly tenantKey?: string;
  readonly requestHeaders?: Headers;
}

export interface MagicLinkInterstitialConfig {
  /** Exact HTTPS origin (or loopback in tests) hosting the confirmation page; must match trustedOrigins. */
  readonly origin: string;
  /** Strictly relative path starting with `/` (rejects `//`, schemes, query, or fragments). */
  readonly path: string;
}

export type BackgroundTaskHandler = (promise: Promise<unknown>) => void;

export interface NetscriptMagicLinkPluginOptions {
  readonly transport:
    | EmailTransportLike
    | ((ctx: AuthDeliveryContext) => Promise<EmailTransportLike> | EmailTransportLike);
  readonly from: EmailAddressLike | ((ctx: AuthDeliveryContext) => EmailAddressLike);
  readonly digestPepper: SecretRefLike;
  readonly secrets: SecretResolverLike;
  /** Required when `dispatchMode === 'detached'` (default when `disableSignUp: true`); explicitly schedules detached magic-link sends. */
  readonly backgroundTaskHandler?: BackgroundTaskHandler;
  readonly dispatchMode?: 'detached' | 'awaited';
  readonly confirmInterstitial?: MagicLinkInterstitialConfig;
  /** Token lifetime in seconds (`60..1800`, default `300`; throws `RangeError` outside range). */
  readonly expiresInSeconds?: number;
  /** Plaintext storage is unrepresentable; defaults to `'hashed'`. */
  readonly storeToken?: 'hashed' | { readonly type: 'custom-hasher'; readonly hash: (token: string) => Promise<string> };
  readonly disableSignUp?: boolean;
  readonly sendTimeoutMs?: number; // default 8_000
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

export interface NetscriptEmailOtpPluginOptions {
  readonly transport:
    | EmailTransportLike
    | ((ctx: AuthDeliveryContext) => Promise<EmailTransportLike> | EmailTransportLike);
  readonly from: EmailAddressLike | ((ctx: AuthDeliveryContext) => EmailAddressLike);
  readonly digestPepper: SecretRefLike;
  /** Purpose-separated HMAC pepper used by default for `storeOTP` (replaces upstream unsalted SHA-256 on 4–6 digit OTPs). */
  readonly otpHashPepper: SecretRefLike;
  readonly secrets: SecretResolverLike;
  /** Required at initialization (paired with `betterAuthOptions.advanced.backgroundTasks.handler`) unless `allowAwaitedDispatch: true` is explicitly passed. */
  readonly backgroundTaskHandler?: BackgroundTaskHandler;
  readonly allowAwaitedDispatch?: boolean;
  readonly otpLength?: 4 | 6 | 8; // default 6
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
  readonly sendTimeoutMs?: number; // default 8_000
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
     * Mandatory explicit acknowledgement for Phase 2A over `better-auth@1.7.29`:
     * upstream `phoneNumber` (`routes.mjs:514–530`) persists `${code}:0` in plaintext in `authVerification`
     * BEFORE invoking any callback (including on missing-user password-reset requests).
     * Construction throws unless explicitly acknowledged; Phase 2B delivers true hashed phone OTP issuance.
     */
    readonly acknowledgeUpstreamPlaintextPhoneOtp: true;
    readonly otpLength?: 4 | 6; // default 6
    /** Lifetime in seconds (`60..600`, default `300`; throws `RangeError` outside range). */
    readonly expiresInSeconds?: number;
    readonly enforceSingleSegmentGsm7?: boolean; // default true
    /** Required synchronous pre-issuance quota guard executed in Better Auth `hooks.before` (returns HTTP 429 BEFORE issuance/send). */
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
    readonly sendTimeoutMs?: number; // default 8_000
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

export declare function createNetscriptMagicLinkPlugin(
  options: NetscriptMagicLinkPluginOptions,
): BetterAuthPlugin;

export declare function createNetscriptEmailOtpPlugin(
  options: NetscriptEmailOtpPluginOptions,
): BetterAuthPlugin;

export declare function createNetscriptPhoneOtpPlugin(
  options: NetscriptPhoneOtpPluginOptions,
): BetterAuthPlugin;
```

### 4.3 Security & Operational Invariants

| Threat / Failure Mode | Mandatory Defense | Verification Gate |
| --- | --- | --- |
| **Auth secret persisted in notification ledger, logs, or audit events** | Every call sets `sensitivity: 'auth_secret'` and calls Layer 1 directly (zero `NotificationGateway`, zero outbox, zero ledger). Every background callback catches ALL errors (renderer, secret resolver, transport, audit hook) inside the wrapper so the promise ALWAYS resolves (never hitting `better-auth`'s inner `create-context.mjs:216` error logger!). External reason codes & provider names are mapped strictly into closed `AuthAuditReasonCode` + bounded slug regex. | Inject exceptions in renderer, secret resolver, number lookup, transport, and audit hook; assert `0` occurrences of token, OTP, URL, raw email, raw phone, or raw provider text in logs, spans, or audit callbacks. |
| **At-rest token/OTP protection (honest `1.7.29` boundary)** | `magicLink` enforces `storeToken: 'hashed'` (or custom hasher); `emailOTP` defaults to keyed `HMAC-SHA-256(otpHashPepper, 'email_otp:' + otp)` (closing `email-otp/utils.mjs:7`'s weak unsalted SHA-256 on 4–6 digit codes). For `phoneNumber`, `better-auth@1.7.29` (`routes.mjs:71,153,426,514`) writes plaintext `${code}:0` BEFORE any callback (including missing-user resets); Phase 2A therefore requires explicit `acknowledgeUpstreamPlaintextPhoneOtp: true` (never falsely claiming callback-side hashing prevents the plaintext write), while Phase 2B delivers true hashed issuance+verification (either upstream `storeOTP` or a NetScript-owned issuance plugin with strict purpose separation). | Compile-time negative tests rejecting `'plain'`, `emailOTP` keyed-HMAC DB inspection tests, and `phoneNumber` DB inspection tests documenting exact `authVerification` rows across existing-user, missing-user, failed-send, and cross-purpose paths. |
| **Synchronous admission vs detached async delivery** | Synchronous guards execute BEFORE issuance: `phoneNumberValidator` validates E.164 + longest-prefix country/NANP allow/deny (HTTP `400` with zero DB write/SMS); Better Auth `hooks.before` on `/phone-number/send-otp` and `/phone-number/request-password-reset` runs `checkSendQuota` + optional `numberLookup` synchronously (HTTP `429`/`400` BEFORE `issuePhoneNumberOTP` or background task). Missing-user vs existing-user password-reset requests return uniform `{ status: true }` responses. Detached dispatch is enforced at initialization (`backgroundTaskHandler` required unless `allowAwaitedDispatch: true` is passed; `magicLink` schedules explicitly onto `backgroundTaskHandler` in `'detached'` mode). | Integration tests proving synchronous `400`/`429` before DB write, uniform responses on missing vs existing reset targets, and zero rejected background promises. |
| **Per-issuance idempotency & captured expiry** | At callback entry (before detaching), wrapper generates a fresh cryptographic `issuanceNonce = crypto.randomUUID()` and captures `expiresAt = clock.now().add({ seconds: expiresInSeconds })`. `idempotencyKey = hmacSha256Hex(digestPepper, `${flow}:${tenantKey}:${recipientDigest}:${issuanceNonce}`)` — guaranteeing two 6-digit OTPs with the same digits inside Resend's 24h window NEVER collide! Immediately before calling `transport.send()`, the detached task re-checks `remainingMs = expiresAt - clock.now()`; if `<= 0` it aborts pre-handoff (`expired_before_handoff`), otherwise passes `AbortSignal.timeout(Math.min(sendTimeoutMs, remainingMs))`. Zero retries on `ambiguous`. | Same-OTP-digits repeat test within 24h verifying distinct `idempotencyKey`s; delayed-background-queue test verifying `0` sends past `expiresAt` and timeout clamping. |
| **Email-scanner GET prefetch & final verify URL hardening** | `better-auth@1.7.29` `/magic-link/verify` is `method: "GET"` only (`magic-link/index.mjs:132–133`). With `confirmInterstitial`, the emailed URL carries `#token=...&callbackURL=...&newUserCallbackURL=...&errorCallbackURL=...` in the **URL fragment** (zero token in initial GET query string or `Referer`). The interstitial page MUST serve `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, and a strict script-restricted CSP (`default-src 'none'; script-src 'self'`, zero third-party scripts/analytics), clear the fragment via `history.replaceState` after extraction, construct a canonical same-origin verify URL preserving all three callback parameters, and trigger user-gesture `GET` navigation. Because that final `GET /api/auth/magic-link/verify?token=...` carries `token` in the query string, deployments MUST redact query strings on `/magic-link/verify` in reverse-proxy access logs and telemetry spans. | Initial interstitial URL tests (fragment placement, zero query token, all 3 callback params preserved, untrusted origin rejected) + documented ingress redaction checklist & CSP test. |
| **SMS autofill & GSM-7 single-segment cap** | Validates `originHost` at construction, appends exact final line `@<originHost> #<code>`, enforces numeric `otpLength: 4 | 6` matching `<InputOTP />`, and enforces `maxSegments: 1, allowUcs2: false` when `enforceSingleSegmentGsm7` is true (default). | Golden WebOTP format tests + non-GSM-7 prefix rejection/normalization tests. |
| **Session revocation consistency** | Sessions minted by all three plugins flow through `/api/auth/*` and are verified authoritatively via `getAuthoritativeSession` (`disableCookieCache: true`). | Integration test verifying passwordless session minting and immediate `revokeSubjectSessions` invalidation. |

### 4.4 Fresh UI `useWebOtpAutofill` Specification (`@netscript/fresh-ui/interactive`)

```ts
export interface UseWebOtpAutofillOptions {
  /** Enable listening when an OTP input is mounted and awaiting a code (default `true`). */
  readonly enabled?: boolean;
  /** Invoked with the sanitized numeric OTP code delivered by WebOTP (stored internally in a ref so inline closures never restart the request). */
  readonly onCode: (code: string) => void;
  /** Optional external AbortSignal to cancel the credential request early. */
  readonly signal?: AbortSignal;
}
```

- Feature-detects `globalThis.isSecureContext === true && 'OTPCredential' in globalThis && typeof navigator?.credentials?.get === 'function'`. No-ops cleanly on SSR, HTTP non-secure contexts, Desktop, Firefox, and Safari (where iOS/macOS Safari natively autofills `<InputOTP />` via `autoComplete="one-time-code"`).
- Stores `onCode` in a `useRef` so inline JSX arrow callbacks never trigger effect cleanup/re-invocation on render.
- Links an internal `AbortController` to unmount, `enabled === false`, and external `signal`, swallowing `AbortError`/`NotAllowedError`.
- Documents `Permissions-Policy: otp-credentials=(self)` for embedded/iframe origins.

### 4.5 Prisma Schema, Version Pinning & `plugins/auth` Diagnostics

- **`magicLink` and `emailOTP`:** Reuse `authVerification` (`AUTH_PRISMA_MODEL_NAMES.verification`) — zero new tables.
- **`phoneNumber`:** Requires `phoneNumber` and `phoneNumberVerified` fields on `authUser` via consumer Prisma migration (`docs/site/identity-access/better-auth-plugins.md`).
- **Catalog range vs audited runtime:** Root `deno.json` declares catalog range `"better-auth": "^1.7.28"`, while the audited runtime behavior in this RFC was verified against lock-resolved **`better-auth@1.7.29`**. Automated regression tests MUST execute against the lock-resolved `better-auth` version on every dependency update (asserting `magicLinkVerify` method, `emailOTP` custom hasher invocation, `runInBackgroundOrAwait` behavior, and `phoneNumber` verification writes).
- **`netscript plugin doctor` (for `plugins/auth`):** Warns when raw `better-auth` `magicLink`/`emailOTP`/`phoneNumber` plugins are mounted without NetScript's wrappers, when `originHost` or `confirmInterstitial.origin` diverges from `baseURL`/`trustedOrigins`, or when auth rate limits are absent.

---

## Drawbacks

1. **Thin wrapper maintenance against `better-auth` plugin internals:** Bounded by regression tests pinned to the lock-resolved `better-auth` version on every catalog upgrade.
2. **Phase 2A `phoneNumber` plaintext storage limitation:** Because `better-auth@1.7.29` writes `${code}:0` before callbacks, Phase 2A can only enforce explicit opt-in acknowledgement + short TTL (`<= 300s`) until Phase 2B delivers controlled hashed issuance (or upstream `better-auth` adds `storeOTP` to `phoneNumber`).
3. **Interactive plugin mounting still uses `better-auth`'s `/api/auth/*` handler:** Per `docs/site/identity-access/better-auth-plugins.md` (`arch-debt:seamless-auth-roadmap`), interactive sign-in flows mount `auth.handler(request)` directly rather than NetScript's `signin`/`callback` oRPC endpoints.

---

## Rationale and Alternatives

| Alternative | Why Considered | Why Rejected |
| --- | --- | --- |
| **Send magic links / OTPs via `NotificationGateway` with an `urgent` bypass flag** | Single outbound path. | Wrong security boundary: pulls `@netscript/plugin-notifications-core`, outbox, preferences, and ledger into authentication; couples `plugins/auth` to `plugins/notifications`. |
| **Populate a separate `hashedOtpStore` from inside `phoneNumber`'s `sendOTP` callback** | Appears to close plaintext phone OTP storage. | Proven unsound against `better-auth@1.7.29` (`phone-number/routes.mjs:71,153,426,514`): upstream writes plaintext `${code}:0` BEFORE `sendOTP` and even on missing-user password resets where no callback runs, and `verifyOTP` has no reliable purpose discriminator. Explicit Phase 2A acknowledgement + Phase 2B controlled issuance is honest and sound. |
| **Use `better-auth`'s built-in `storeOTP: 'hashed'` on `emailOTP`** | One-word option. | `email-otp/utils.mjs:7` uses plain unsalted SHA-256, which is trivially brute-forceable over 4–6 digit OTPs. Keyed HMAC-SHA-256 via `otpHashPepper` closes offline cracking. |
| **Mitigate timing enumeration via an inside-callback sleep floor** | Simple inside `send*`. | Impossible against `better-auth@1.7.29`: `email-otp/routes.mjs:88–92` and `phone-number/routes.mjs:427` return before calling the callback when the user is missing. Detached dispatch via `backgroundTaskHandler` + synchronous admission hooks closes the oracle cleanly. |

---

## Breaking Changes and Migration

- **Breaking changes:** **None.** All additions live under the new `@netscript/auth-better-auth/passwordless` subpath and additive `useWebOtpAutofill` export in `@netscript/fresh-ui/interactive`.
- **Migration for apps using raw `better-auth` `magicLink`/`emailOTP`/`phoneNumber`:** Swap plugin constructors to NetScript's wrappers, wire `backgroundTaskHandler` into `betterAuthOptions.advanced.backgroundTasks.handler` and the wrappers, configure `otpHashPepper` + `digestPepper`, and migrate to hashed storage (in-flight 5-minute plain tokens expire naturally within 5 minutes).

---

## Prior Art

- **Standards:** [WICG WebOTP API](https://wicg.github.io/web-otp/), [Apple Domain-Bound Codes](https://developer.apple.com/news/?id=z0i801mg) (`@host #code`), HTML `autocomplete="one-time-code"`, OWASP Authentication Cheat Sheet.
- **NetScript Precedents:** `@netscript/auth-better-auth` (`getAuthoritativeSession` with `disableCookieCache: true`), `@netscript/fresh-ui` `<InputOTP />`, companion RFC [`0000-email-sms-transports-and-channels.md`](0000-email-sms-transports-and-channels.md).

---

## Phased Delivery & Verification Plan

1. **RFC Ratification:** Reviewed alongside companion RFC [`0000-email-sms-transports-and-channels.md`](0000-email-sms-transports-and-channels.md) before owner acceptance and RFC numbering.
2. **Phase 1 (after Slice 1 `@netscript/channel-email`):** Ship `createNetscriptMagicLinkPlugin` and `createNetscriptEmailOtpPlugin` under `@netscript/auth-better-auth/passwordless`, with keyed-HMAC `emailOTP` tests, fragment interstitial URL + CSP tests, per-issuance nonce + captured-expiry tests, detached-dispatch non-enumeration + zero-leak exception tests, workspace structural assignability tests, and `better-auth` runtime regression tests.
3. **Phase 2A (after Slice 2 `@netscript/channel-sms`):** Ship `createNetscriptPhoneOtpPlugin` (explicit plaintext opt-in, synchronous `phoneNumberValidator` + `hooks.before` quota/lookup admission, longest-prefix country/NANP deny, WebOTP `@host #code`, GSM-7 single-segment cap) and `useWebOtpAutofill` (`@netscript/fresh-ui/interactive`).
4. **Phase 2B (Hashed Phone OTP Issuance):** Either adopt upstream `better-auth` `phoneNumber` hashed `storeOTP` once released, or ship a NetScript-owned issuance+verification `BetterAuthPlugin` storing only purpose-separated keyed HMAC digests without calling `issuePhoneNumberOTP`.

---

## Unresolved Questions

1. **Phase 2B phone OTP strategy:** Should NetScript wait for upstream `better-auth` `phoneNumber` `storeOTP` support (shipping Phase 2A with explicit `acknowledgeUpstreamPlaintextPhoneOtp: true` in the meantime), or build a small NetScript-owned issuance+verification `BetterAuthPlugin` directly in Phase 2B?
2. **Magic-link interstitial Fresh route helper:** Should `@netscript/auth-better-auth/passwordless` only rewrite the emailed URL to `confirmInterstitial` (plus a documented CSP-hardened Fresh route pattern), or also ship a scaffolded route in `plugins/auth`?
3. **Optional endpoint-level DB-timing normalization middleware:** Detached dispatch eliminates transport latency from HTTP responses; should `plugins/auth` also offer an optional outer middleware normalizing DB-lookup timing across user-found vs user-missing paths?

---

## Future Possibilities

- **Passkey + Email/SMS fallback flows:** Combining `better-auth`'s passkey plugin with Email OTP recovery over the same Layer 1 transport.
- **Email verification & password-reset callbacks on `createNetscriptBetterAuth`:** Reusing the same redacted `EmailTransportLike` wrapper for `emailVerification.sendVerificationEmail` and `emailAndPassword.sendResetPassword`.
- **Localized auth email/SMS template catalogues (`#2911`):** Plugging NetScript's upcoming typed i18n catalogues directly into `renderMessage` / `renderPrefix`.
