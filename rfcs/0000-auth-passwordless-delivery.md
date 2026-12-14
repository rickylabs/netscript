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

## Summary

This companion RFC defines NetScript's first-class **passwordless sign-in delivery and autofill integration** on top of Layer 1 of [`0000-email-sms-transports-and-channels.md`](0000-email-sms-transports-and-channels.md) (`EmailTransportPort` and `SmsTransportPort`). It adds a thin, additive `./passwordless` subpath to **`@netscript/auth-better-auth`** wrapping `better-auth@1.7.x`'s built-in `magicLink`, `emailOTP`, and `phoneNumber` plugins with security-hardened NetScript defaults:

- Hashed-at-rest verification storage where supported (`storeToken: 'hashed'`, `storeOTP: 'hashed'`), plus an explicit hashed `PhoneOtpStore` seam closing `better-auth`'s upstream plaintext storage gap in `phoneNumber`.
- Detached background dispatch via `better-auth`'s native `ctx.context.runInBackgroundOrAwait` (`advanced.backgroundTasks.handler`) so slow or failing sends cannot become account-enumeration oracles.
- Fragment-carried magic-link confirmation interstitials (`#token=...` + user-gesture `GET` to `/magic-link/verify` with `Referrer-Policy: no-referrer`) defeating corporate email-scanner GET prefetching.
- Opt-out (mandatory-by-default) SMS toll-fraud/pumping guards: required country-dial allowlist with longest-prefix deny ranges (or explicit `allowAllCountries: true`), required per-phone/per-IP send quota, E.164 validation, optional `SmsNumberLookupPort`, and GSM-7 single-segment origin-bound `@host #code` formatting.
- Keyed HMAC-SHA-256 audit digests (`digestPepper`) with `sensitivity: 'auth_secret'` isolation, zero dependency on `@netscript/plugin-notifications-core` or `plugins/notifications`, and a tiny zero-dependency `useWebOtpAutofill` progressive-enhancement hook in **`@netscript/fresh-ui/interactive`** pairing with Fresh UI's shipped `<InputOTP />` (`autoComplete="one-time-code"`).

---

## Motivation

NetScript already ships two halves of passwordless sign-in:

1. **`@netscript/auth-better-auth`** mounts `better-auth` plugins via `createNetscriptBetterAuth({ plugins })` and maps `authVerification` to Prisma (`AUTH_PRISMA_MODEL_NAMES.verification`), while `docs/site/identity-access/better-auth-plugins.md` explicitly lists magic links among interactive `better-auth` plugins.
2. **`@netscript/fresh-ui`** already ships `<InputOTP />` (`packages/fresh-ui/registry/components/ui/input-otp.tsx`) backed by a single native numeric `<input>` with `autoComplete="one-time-code"` and `length?: 4 | 6`.

What is missing is a safe, supported delivery seam connecting `better-auth`'s send callbacks (`sendMagicLink`, `sendVerificationOTP`, `sendOTP`, `sendPasswordResetOTP`) to Email and SMS transports without repeating seven concrete security failures across every NetScript application:

1. **Routing auth secrets through the notification pipeline:** Sending OTPs or magic links through `NotificationGateway` risks storing plaintext tokens/URLs in durable inbox/outbox/ledger tables, honoring user mute/quiet-hours settings (locking users out during sign-in), or retrying expired codes past their 5-minute lifetime.
2. **Unsafe `better-auth@1.7.x` storage and validation defaults:** Verified in `better-auth@1.7.29`: `magicLink` defaults to `storeToken: 'plain'`; `emailOTP` defaults to `storeOTP: 'plain'`; `phoneNumber` (`routes.mjs:517`) has **no** `storeOTP` option at all and writes `${code}:0` in plaintext to `authVerification`, and defaults `phoneNumberValidator` to accepting any string.
3. **Timing & error-based account enumeration:** In `better-auth@1.7.29`, `emailOTP` (`routes.mjs:88–92`) and `phoneNumber` password reset (`routes.mjs:427`) return `{ success/status: true }` immediately **before** invoking the send callback when the user does not exist. Any awaited transport call or surfaced transport error inside the send callback therefore creates a direct latency or error oracle revealing whether an account exists.
4. **Corporate email-scanner prefetching:** Link-scanning security proxies routinely issue `HEAD`/`GET` requests to URLs in incoming emails, silently consuming `better-auth`'s single-use `GET /magic-link/verify` token before the human clicks.
5. **Broken SMS autofill & silent UCS-2 billing:** Without an exact origin-bound final line (`@host #code`), iOS/macOS Safari and Android Chrome WebOTP cannot securely bind and autofill the code; without GSM-7 normalization and single-segment enforcement, localized OTP templates silently split into 2–3 UCS-2 segments.
6. **SMS pumping / toll fraud:** `better-auth`'s `/phone-number/send-otp` accepts any phone number with no existing-user check and only a flat 10/60s built-in rate limit — a prime target for automated SMS pumping to high-cost international or Caribbean NANP (`+1809`, `+1876`, etc.) premium ranges unless guarded by default.
7. **Secret leakage in logs, errors, and sandbox outboxes:** Throwing raw provider errors or logging message payloads exposes live OTPs and magic-link tokens in observability backends.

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
    // Wire backgroundTasks.handler so emailOTP / phoneNumber dispatch detached via runInBackgroundOrAwait
    // without leaking account existence through send latency.
    advanced: {
      backgroundTasks: {
        handler: (promise) => {
          void promise.catch(() => {});
        },
      },
    },
  },
  plugins: [
    createNetscriptMagicLinkPlugin({
      transport: emailTransport,
      from: { email: 'signin@auth.acme.example', name: 'Acme' },
      digestPepper,
      secrets,
      // Rewrites verification link to a same-origin interstitial carrying #token=... in the URL fragment.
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
      secrets,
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
      hashedOtpStore, // Closes better-auth 1.7.x plaintext phone OTP storage via verifyOTP seam
      expiresInSeconds: 300,
      allowedCountryDialCodes: ['+41', '+33', '+49', '+44', '+1'],
      deniedDialPrefixes: ['+1809', '+1829', '+1849', '+1876'], // Block high-cost Caribbean NANP ranges
      checkSendQuota,
      numberLookup, // Optional VoIP / invalid-line filter
      renderPrefix: ({ code, purpose, locale }) =>
        formatSmsOtpPrefix(locale, purpose, code),
      onDeliveryOutcome: (event) => auditAuthDelivery(event),
    }),
  ],
});

// Session verification remains authoritative and cache-bypassed (`disableCookieCache: true`).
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

### 3. Testing in Local Dev & Sandboxes Without Leaking Live Secrets

```ts
import { createCapturingEmailTransport } from '@netscript/channel-email/testing';

// Explicit test-only opt-in required to inspect `sensitivity: 'auth_secret'` payloads.
const testEmail = createCapturingEmailTransport({
  verifiedFromDomains: ['auth.acme.example'],
  allowInspectAuthSecrets: true,
});
```

---

## Reference-Level Explanation

### 4.1 Package Placement & Locked Dependency Model

- **`@netscript/auth-better-auth/passwordless`** (`packages/auth-better-auth/src/passwordless/mod.ts`, additive subpath export on existing Archetype 2 package `packages/auth-better-auth`):
  - **Locked structural dependency model:** Accepts structural `EmailTransportLike` and `SmsTransportLike` interfaces matching `@netscript/channel-email`'s `EmailTransportPort` and `@netscript/channel-sms`'s `SmsTransportPort` with open `reasonCode: string` (verified by workspace compile-time assignability tests).
  - Embeds the tiny (~40 LoC) self-contained E.164 validator, longest-prefix dial matcher, and WebOTP `@host #code` formatter locally so `@netscript/auth-better-auth` adds **zero mandatory JSR dependency** on `@netscript/channel-email` or `@netscript/channel-sms` (an app using magic links only never pulls SMS packages).
  - **ZERO dependency** on `@netscript/plugin-notifications-core` or `plugins/notifications`.
- **`@netscript/fresh-ui/interactive`** (additive L0 hook `useWebOtpAutofill`):
  - Pure browser-only hook (`~45 LoC`, zero CSS/token/DOM-structure impact, zero Fresh UI payload-budget impact).

### 4.2 Public TypeScript Surface (`@netscript/auth-better-auth/passwordless`)

All exported symbols satisfy `--isolatedDeclarations`, fail closed at construction (throwing `RangeError` on out-of-bounds `expiresInSeconds` or `allowedAttempts`, never silently clamping), and use readonly arrow-function port properties:

```ts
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

/**
 * Hashed phone OTP store closing better-auth@1.7.29's plaintext `${code}:0` storage in `phoneNumber`.
 * Stores only keyed HMAC-SHA-256(pepper, code) + atomic attempt counter + expiry.
 */
export interface PhoneOtpHashStore {
  readonly store: (input: {
    readonly phoneDigest: string;
    readonly purpose: 'sign_in' | 'password_reset';
    readonly codeHash: string;
    readonly expiresAt: Temporal.Instant;
    readonly maxAttempts: number;
  }) => Promise<void>;
  readonly verifyAndConsume: (input: {
    readonly phoneDigest: string;
    readonly purpose: 'sign_in' | 'password_reset';
    readonly codeHash: string;
    readonly now: Temporal.Instant;
  }) => Promise<boolean>;
}

export interface NetscriptMagicLinkPluginOptions {
  readonly transport:
    | EmailTransportLike
    | ((ctx: AuthDeliveryContext) => Promise<EmailTransportLike> | EmailTransportLike);
  readonly from: EmailAddressLike | ((ctx: AuthDeliveryContext) => EmailAddressLike);
  /** Keyed HMAC-SHA-256 pepper used for redacted audit digests and idempotency-key derivation. */
  readonly digestPepper: SecretRefLike;
  readonly secrets: SecretResolverLike;
  /**
   * Recommended production defense against email-scanner GET prefetching.
   * Rewrites the email link to `${origin}${path}#token=...&callbackURL=...` so the token stays in the
   * URL fragment until a human click navigates to better-auth's `GET /magic-link/verify`.
   */
  readonly confirmInterstitial?: MagicLinkInterstitialConfig;
  /** Token lifetime in seconds (`60..1800`, default `300`; throws `RangeError` outside range). */
  readonly expiresInSeconds?: number;
  /** Plaintext storage is unrepresentable on this wrapper; defaults to `'hashed'`. */
  readonly storeToken?: 'hashed' | { readonly type: 'custom-hasher'; readonly hash: (token: string) => Promise<string> };
  readonly disableSignUp?: boolean;
  /**
   * `'detached'` (default when `disableSignUp: true`): schedules send via `backgroundTasks` and never
   * surfaces transport errors to the HTTP response. `'awaited'` (default when sign-up is open): awaits
   * send within `sendTimeoutMs` and reports failures via `onDeliveryOutcome`.
   */
  readonly dispatchMode?: 'detached' | 'awaited';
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
  readonly secrets: SecretResolverLike;
  /** Default `6` (matching Fresh UI `<InputOTP length={6} />`; `4 | 6` for InputOTP, `8` for backend-only callers). */
  readonly otpLength?: 4 | 6 | 8;
  /** Lifetime in seconds (`60..900`, default `300`; throws `RangeError` outside range). */
  readonly expiresInSeconds?: number;
  /** Attempt cap (`1..5`, default `3`; throws `RangeError` outside range). */
  readonly allowedAttempts?: number;
  /** Plaintext storage is unrepresentable on this wrapper; defaults to `'hashed'`. */
  readonly storeOTP?: 'hashed' | { readonly hash: (otp: string) => Promise<string> };
  readonly resendStrategy?: 'rotate';
  readonly disableSignUp?: boolean;
  readonly sendVerificationOnSignUp?: boolean;
  readonly overrideDefaultEmailVerification?: boolean;
  /**
   * Detached background dispatch is the default (`better-auth` invokes `runInBackgroundOrAwait`, so
   * pairing with `betterAuthOptions.advanced.backgroundTasks.handler` prevents account-existence timing oracles).
   */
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
    /** Longest-prefix allowed E.164 dial prefixes (e.g. `['+41', '+33', '+1']`). */
    readonly allowedCountryDialCodes: readonly string[];
    /** Optional more-specific denied prefixes overriding broader allows (e.g. `['+1809', '+1876']` under `'+1'`). */
    readonly deniedDialPrefixes?: readonly string[];
    readonly allowAllCountries?: false;
  }
  | {
    /** Explicit opt-out acknowledging global SMS toll-fraud exposure. */
    readonly allowAllCountries: true;
    readonly deniedDialPrefixes?: readonly string[];
  };

export type PhoneOtpStoragePolicy =
  | {
    /** Recommended: closes better-auth@1.7.29's plaintext phone OTP storage via `verifyOTP` hook. */
    readonly hashedOtpStore: PhoneOtpHashStore;
    readonly allowUpstreamPlaintextPhoneOtp?: false;
  }
  | {
    /** Explicit acknowledgement that better-auth@1.7.29 persists `${code}:0` in plaintext in `authVerification`. */
    readonly allowUpstreamPlaintextPhoneOtp: true;
    readonly hashedOtpStore?: undefined;
  };

export type NetscriptPhoneOtpPluginOptions =
  & PhoneCountryPolicy
  & PhoneOtpStoragePolicy
  & {
    readonly transport:
      | SmsTransportLike
      | ((ctx: AuthDeliveryContext) => Promise<SmsTransportLike> | SmsTransportLike);
    readonly from: string | ((ctx: AuthDeliveryContext) => string);
    /** Required lowercase RFC 3986 hostname bound into final WebOTP line `@<originHost> #<code>`. */
    readonly originHost: string;
    readonly digestPepper: SecretRefLike;
    readonly secrets: SecretResolverLike;
    /** Numeric OTP length matching Fresh UI `<InputOTP length={4 | 6} />` (default `6`). */
    readonly otpLength?: 4 | 6;
    /** Lifetime in seconds (`60..600`, default `300`; throws `RangeError` outside range). */
    readonly expiresInSeconds?: number;
    readonly enforceSingleSegmentGsm7?: boolean; // default true
    /** Required per-phone / per-IP abuse guard invoked before calling the SMS transport. */
    readonly checkSendQuota: (input: {
      readonly phoneDigest: string;
      readonly purpose: 'sign_in' | 'password_reset';
      readonly requestHeaders?: Headers;
      readonly now: Temporal.Instant;
    }) => Promise<
      | { readonly allowed: true }
      | { readonly allowed: false; readonly retryAfterSeconds?: number }
    >;
    readonly numberLookup?: SmsNumberLookupLike;
    /**
     * Behavior when a toll-fraud/quota guard blocks a send:
     * - Country-prefix refusal defaults to `'reject'` (400/403 non-enumerating error so legitimate users know a region is unsupported).
     * - Quota/lookup refusal defaults to `'silent'` on password-reset (preventing enumeration) and `'rate_limited'` (429) on sign-in OTP.
     */
    readonly guardRejectionMode?: {
      readonly unsupportedCountry?: 'reject' | 'silent';
      readonly quotaExceeded?: 'rate_limited' | 'silent';
      readonly lookupRejected?: 'reject' | 'silent';
    };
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

export interface RedactedAuthDeliveryAuditEvent {
  readonly flow: 'magic_link' | 'email_otp' | 'phone_otp' | 'phone_password_reset_otp';
  readonly channel: 'email' | 'sms';
  readonly provider: string;
  /** Keyed HMAC-SHA-256 hex digest of the normalized recipient identifier (never raw email/phone). */
  readonly recipientDigest: string;
  readonly outcomeStatus:
    | 'provider_accepted'
    | 'transient_error'
    | 'failed'
    | 'invalid_config'
    | 'ambiguous'
    | 'blocked_by_guard';
  readonly reasonCode?: string;
  readonly segmentCount?: number;
  readonly recordedAt: Temporal.Instant;
}
```

### 4.3 Security & Operational Invariants

| Threat / Failure Mode | Mandatory Defense | Verification Gate |
| --- | --- | --- |
| **Auth secret persisted in notification ledger or logs** | Every send sets `sensitivity: 'auth_secret'` and calls Layer 1 directly (zero `NotificationGateway`, zero outbox, zero ledger). `idempotencyKey` is derived via keyed HMAC-SHA-256 over `(flow, recipientDigest, tokenOrOtp)` — NEVER containing the raw token, OTP, or URL. `RedactedAuthDeliveryAuditEvent` carries only keyed `recipientDigest` and status. | Capture all logs, errors, OTel spans, and audit callbacks during magic-link/OTP flows; assert `0` occurrences of token, OTP, URL, raw email, or raw phone. |
| **Plaintext token/OTP storage at rest** | `createNetscriptMagicLinkPlugin` and `createNetscriptEmailOtpPlugin` make `'plain'` unrepresentable in their TypeScript options and default to `'hashed'`. Because `better-auth@1.7.29`'s `phoneNumber` (`routes.mjs:517`) persists `${code}:0` in plaintext with no `storeOTP`, `createNetscriptPhoneOtpPlugin` requires **either** a `hashedOtpStore` (wired into `verifyOTP`) **or** an explicit `allowUpstreamPlaintextPhoneOtp: true` acknowledgement. | Compile-time negative type tests rejecting `'plain'` + runtime tests proving `hashedOtpStore` stores only HMAC digests and enforces atomic single-use consumption. |
| **Timing & error account-enumeration oracles** | Because `better-auth@1.7.29` returns early before `sendVerificationOTP` (`email-otp/routes.mjs:88–92`) and `sendPasswordResetOTP` (`phone-number/routes.mjs:427`) when a user does not exist, wrappers NEVER rely on an inside-callback sleep floor and NEVER throw transport errors back to the HTTP response as an oracle. Detached execution runs through `better-auth`'s `ctx.context.runInBackgroundOrAwait` (`betterAuthOptions.advanced.backgroundTasks.handler`), reporting outcomes exclusively via `onDeliveryOutcome`. Any latency floor MUST be applied as an outer HTTP endpoint middleware covering both user-found and user-missing paths. | Integration tests proving missing-user vs existing-user and failing-transport responses return identical HTTP status/body shapes with detached dispatch. |
| **Email-scanner GET prefetch consuming magic link** | `better-auth@1.7.29` `/magic-link/verify` is `method: "GET"` only (`magic-link/index.mjs:132–133`). When `confirmInterstitial` is set, the emailed link carries `#token=...` plus `better-auth`'s own `callbackURL`/`newUserCallbackURL`/`errorCallbackURL` in the **URL fragment** (never sent in HTTP `GET`/`HEAD` requests or `Referer`). The interstitial page serves `Referrer-Policy: no-referrer` and `Cache-Control: no-store`, and performs a user-gesture `GET` navigation to `${authBaseURL}/magic-link/verify?...` (where `better-auth`'s own `originCheck` validates callback URLs — zero free-form `next=` parameter). | URL rewrite tests verifying fragment placement, preservation of all three callback params, rejection of untrusted origins/protocol-relative paths, and `0` token characters in query string. |
| **Delayed delivery of expired auth secret** | Every Layer 1 message carries `expiresAt = clock.now().add({ seconds: expiresInSeconds })` and a tight `AbortSignal` (`sendTimeoutMs`, default `8_000 ms`). Wrappers NEVER retry `ambiguous` or expired auth sends. | Clock-skew & timeout tests proving `0` sends after `expiresAt` and `0` automatic retries. |
| **SMS autofill mismatch & silent UCS-2 split** | `createNetscriptPhoneOtpPlugin` validates `originHost` at construction, formats messages so the final line is strictly `@<originHost> #<code>`, enforces numeric `otpLength` (`4 | 6`, matching `<InputOTP />`), and enforces GSM-7 single-segment cap when `enforceSingleSegmentGsm7` is true (default). | Golden tests for iOS/macOS/Android WebOTP format + non-GSM-7 prefix handling tests. |
| **SMS pumping / toll fraud** | Opt-out by construction: requires `allowedCountryDialCodes` (with longest-prefix `deniedDialPrefixes`, e.g. blocking Caribbean NANP premium prefixes under `'+1'`) OR explicit `allowAllCountries: true`, AND requires `checkSendQuota` (plus optional `numberLookup` and `validateE164PhoneNumber` as `phoneNumberValidator`). | Blocked country prefix, longest-prefix NANP deny override, VoIP lookup refusal, and quota-exceeded tests proving `0` calls to `SmsTransportLike.send`. |
| **Session revocation consistency** | Sessions minted by `magicLink`, `emailOTP`, and `phoneNumber` flow through `better-auth`'s `/api/auth/*` handlers and are verified authoritatively by `@netscript/auth-better-auth`'s `getAuthoritativeSession` (`disableCookieCache: true`). | Integration test verifying passwordless session establishment and immediate `revokeSubjectSessions` invalidation. |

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

- Feature-detects `globalThis.isSecureContext === true && 'OTPCredential' in globalThis && typeof navigator?.credentials?.get === 'function'`. No-ops cleanly on SSR, HTTP non-secure contexts, Desktop, Firefox, and Safari (where iOS/macOS Safari natively autofills `<InputOTP />` via `autoComplete="one-time-code"` without calling `navigator.credentials.get`).
- Holds `onCode` in a `useRef` so inline JSX arrow callbacks (`onCode={(c) => setCode(c)}`) never trigger effect cleanup/re-invocation on re-render.
- Links an internal `AbortController` to unmount, `enabled === false`, and any external `signal`, silently swallowing `AbortError` / `NotAllowedError`.
- Documents `Permissions-Policy: otp-credentials=(self)` for embedded/iframe origins.

### 4.5 Prisma Schema & `plugins/auth` Diagnostics

- **`magicLink` and `emailOTP`:** Reuse `better-auth`'s `verification` model, already mapped by `@netscript/auth-better-auth` to `authVerification` (`AUTH_PRISMA_MODEL_NAMES.verification`) — zero new tables.
- **`phoneNumber`:** Requires `phoneNumber` and `phoneNumberVerified` fields on `authUser` via consumer Prisma migration (consistent with `docs/site/identity-access/better-auth-plugins.md`).
- **`netscript plugin doctor` (for `plugins/auth`):** Warns when raw `better-auth` `magicLink`/`emailOTP`/`phoneNumber` plugins are mounted without NetScript's wrappers, when `betterAuthOptions.advanced.backgroundTasks.handler` is missing alongside `emailOTP`/`phoneNumber`, when `originHost` or `confirmInterstitial.origin` diverges from `baseURL`/`trustedOrigins`, or when auth rate limits are absent.

---

## Drawbacks

1. **Thin wrapper maintenance against `better-auth` option changes:** Bounded by pinning `better-auth` in the root workspace catalog (`^1.7.28`), with wrappers kept thin (~200–280 LoC total).
2. **`phoneNumber` upstream plaintext storage gap:** Until `better-auth` adds native `storeOTP` to `phoneNumber`, deployments wanting hashed-at-rest phone OTPs must pass a `hashedOtpStore` (e.g. a 25-line KV or PostgreSQL implementation) or explicitly opt into `allowUpstreamPlaintextPhoneOtp: true`.
3. **Interactive plugin mounting still uses `better-auth`'s `/api/auth/*` handler:** Per `docs/site/identity-access/better-auth-plugins.md` (`arch-debt:seamless-auth-roadmap`), interactive sign-in flows continue to mount `auth.handler(request)` directly rather than routing through NetScript's `signin`/`callback` oRPC endpoints.

---

## Rationale and Alternatives

| Alternative | Why Considered | Why Rejected |
| --- | --- | --- |
| **Send magic links / OTPs via `NotificationGateway` with an `urgent` bypass flag** | Single outbound path for all messages. | Wrong security boundary: pulls `@netscript/plugin-notifications-core`, KV/PostgreSQL outbox, preferences, and ledger into authentication; risks persisting or retrying sensitive tokens and couples `plugins/auth` to `plugins/notifications`. |
| **Mitigate timing enumeration via an inside-callback sleep floor** | Seems simple inside `send*` wrappers. | Proven impossible against `better-auth@1.7.29`: `email-otp/routes.mjs:88–92` and `phone-number/routes.mjs:427` return before calling the callback when the user is missing. Detached dispatch via `runInBackgroundOrAwait` + `backgroundTasks.handler` closes the oracle cleanly. |
| **Leave apps to wire `better-auth` callbacks directly with docs snippets only** | Zero new code in `@netscript/auth-better-auth`. | Forces every NetScript app to independently re-implement hashed defaults, fragment interstitials, detached dispatch, E.164 validation, longest-prefix NANP toll-fraud guards, GSM-7 single-segment enforcement, and `@host #code` formatting. |
| **Build a custom NetScript OTP/magic-link token engine** | Full framework control. | Reinvents verification, session minting, and Prisma schema handling already shipped in `better-auth` (violates Doctrine A7). |

---

## Breaking Changes and Migration

- **Breaking changes:** **None.** All additions live under the new `@netscript/auth-better-auth/passwordless` subpath and additive `useWebOtpAutofill` export in `@netscript/fresh-ui/interactive`.
- **Migration for apps using raw `better-auth` `magicLink`/`emailOTP`/`phoneNumber`:** Swap plugin constructors to `createNetscriptMagicLinkPlugin` / `createNetscriptEmailOtpPlugin` / `createNetscriptPhoneOtpPlugin`, wire `betterAuthOptions.advanced.backgroundTasks.handler` and a Layer 1 transport, and switch to hashed storage (existing in-flight 5-minute plain tokens expire naturally within 5 minutes of rollout).

---

## Prior Art

- **Standards:** [WICG WebOTP API](https://wicg.github.io/web-otp/), [Apple Domain-Bound Codes](https://developer.apple.com/news/?id=z0i801mg) (`@host #code`), HTML `autocomplete="one-time-code"`, OWASP Authentication Cheat Sheet (detached dispatch, hashed ephemeral tokens, email prefetch mitigation, SMS pumping controls).
- **NetScript Precedents:** `@netscript/auth-better-auth` (`getAuthoritativeSession` with `disableCookieCache: true`), `@netscript/fresh-ui` `<InputOTP />` (`autoComplete="one-time-code"`), companion RFC [`0000-email-sms-transports-and-channels.md`](0000-email-sms-transports-and-channels.md).

---

## Phased Delivery & Verification Plan

1. **RFC Ratification:** Reviewed alongside companion RFC [`0000-email-sms-transports-and-channels.md`](0000-email-sms-transports-and-channels.md) before owner acceptance and RFC numbering.
2. **Phase 1 (lands after Slice 1 `@netscript/channel-email`):** Ship `createNetscriptMagicLinkPlugin` and `createNetscriptEmailOtpPlugin` under `@netscript/auth-better-auth/passwordless`, with hashed-storage negative type tests, fragment interstitial URL tests, detached-dispatch non-enumeration tests, redaction tests, and workspace structural assignability tests.
3. **Phase 2 (lands after Slice 2 `@netscript/channel-sms`):** Ship `createNetscriptPhoneOtpPlugin` (`hashedOtpStore` + longest-prefix country/NANP deny + required quota + WebOTP `@host #code` + E.164 + GSM-7 single-segment guard) and `useWebOtpAutofill` (`@netscript/fresh-ui/interactive`) with ref-stable callback & secure-context tests.

---

## Unresolved Questions

1. **Phone OTP `hashedOtpStore` built-in adapter:** Should `@netscript/auth-better-auth/passwordless` ship a tiny built-in `createKvPhoneOtpHashStore` / `createPrismaPhoneOtpHashStore` helper alongside the `PhoneOtpHashStore` interface, or keep the store implementation in consumer/plugin code until upstream `better-auth` adds `storeOTP` to `phoneNumber`?
2. **Magic-link interstitial Fresh route helper:** Should `@netscript/auth-better-auth/passwordless` only rewrite the emailed URL to `confirmInterstitial` (plus a documented 15-line Fresh route pattern with `Referrer-Policy: no-referrer`), or also ship a scaffolded route in `plugins/auth`?
3. **Optional endpoint-level constant-time middleware:** Detached dispatch via `backgroundTasks.handler` removes transport latency from the response; should `plugins/auth` also offer an optional outer middleware normalizing DB-lookup latency across user-found vs user-missing paths?

---

## Future Possibilities

- **Passkey + Email/SMS fallback flows:** Combining `better-auth`'s passkey plugin with Email OTP recovery over the same Layer 1 transport.
- **Email verification & password-reset callbacks on `createNetscriptBetterAuth`:** Reusing the same redacted `EmailTransportLike` wrapper for `emailVerification.sendVerificationEmail` and `emailAndPassword.sendResetPassword`.
- **Localized auth email/SMS template catalogues (`#2911`):** Plugging NetScript's typed i18n catalogues directly into `renderMessage` / `renderPrefix`.
