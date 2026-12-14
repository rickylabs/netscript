---
rfc: 0000
title: Passwordless Sign-In Delivery & Autofill for @netscript/auth-better-auth (Magic Link, Email OTP, and SMS OTP)
status: Draft
authors: ["@rickylabs", "Neon (Draft Author)"]
created: 2026-12-14
tracking-issue: https://github.com/rickylabs/netscript/issues/2892
target-milestone: Durable Background Work
---

# Passwordless Sign-In Delivery & Autofill for `@netscript/auth-better-auth` (Magic Link, Email OTP, and SMS OTP)

## Summary

This companion RFC defines NetScript's first-class **passwordless sign-in delivery and autofill integration** on top of Layer 1 of [`0000-email-sms-transports-and-channels.md`](0000-email-sms-transports-and-channels.md) (`EmailTransportPort` from `@netscript/channel-email` and `SmsTransportPort` from `@netscript/channel-sms`). It adds a thin, additive `./passwordless` subpath to **`@netscript/auth-better-auth`** wrapping `better-auth`'s built-in `magicLink`, `emailOTP`, and `phoneNumber` plugins with security-hardened NetScript defaults (`storeToken: 'hashed'`, `storeOTP: 'hashed'`, strict expiry ceilings, E.164 validation, `sensitivity: 'auth_secret'` redaction, timing-attack normalization, email-scanner prefetch protection, SMS toll-fraud/pumping guards, and origin-bound `@host #code` formatting), plus a tiny zero-dependency `useWebOtpAutofill` progressive-enhancement hook in **`@netscript/fresh-ui/interactive`** that pairs with Fresh UI's already-shipped `<InputOtp />` (`autoComplete="one-time-code"`).

Crucially, this integration depends **only** on Layer 1 transports (`EmailTransportPort` / `SmsTransportPort`) and has **zero dependency** on `@netscript/plugin-notifications-core` or `plugins/notifications`, guaranteeing by construction that authentication links and one-time codes bypass notification preferences, quiet/staffed hours, notification outboxes, and delivery ledgers.

---

## Motivation

NetScript already ships two halves of passwordless sign-in:

1. **`@netscript/auth-better-auth`** mounts `better-auth` plugins through `createNetscriptBetterAuth({ plugins })` and maps `authVerification` to Prisma (`AUTH_PRISMA_MODEL_NAMES.verification`), while `docs/site/identity-access/better-auth-plugins.md` explicitly lists magic links among interactive `better-auth` plugins.
2. **`@netscript/fresh-ui`** already ships `<InputOtp />` (`packages/fresh-ui/registry/components/ui/input-otp.tsx`) backed by a single native text input with `autoComplete="one-time-code"` for OS-level OTP autofill.

What is missing is the safe, supported delivery seam connecting `better-auth`'s send callbacks (`sendMagicLink`, `sendVerificationOTP`, `sendOTP`, `sendPasswordResetOTP`) to Email and SMS transports without repeating seven well-known security mistakes in every application:

1. **Routing auth secrets through the notification pipeline:** Sending OTPs or magic links through `NotificationGateway` risks storing plaintext tokens/URLs in durable inbox/outbox/ledger tables, honoring user mute/quiet-hours settings (locking users out during sign-in!), or retrying expired codes after their 5-minute window.
2. **Unsafe `better-auth` defaults:** In `better-auth@1.7.x`, `magicLink` defaults to `storeToken: 'plain'`, `emailOTP` defaults to `storeOTP: 'plain'`, and `phoneNumber` defaults `phoneNumberValidator` to accepting any arbitrary string.
3. **Timing-based account enumeration:** `better-auth`'s own `EmailOTPOptions.sendVerificationOTP` JSDoc warns against awaiting slow SMTP/HTTP sends inline without constant-time mitigation, as response latency differences reveal whether an email/phone exists.
4. **Corporate email scanner prefetching:** Link-scanning security proxies routinely issue `HEAD`/`GET` requests to URLs in incoming emails, silently consuming single-use magic-link tokens before the human user clicks.
5. **Broken SMS autofill & silent UCS-2 billing:** Without an exact origin-bound final line (`@host #code`), iOS/macOS Safari and Android Chrome WebOTP cannot securely bind and autofill the code; without GSM-7 normalization and single-segment enforcement, localized OTP templates silently split into 2–3 UCS-2 segments.
6. **SMS pumping / toll fraud:** Public unauthenticated OTP request endpoints are prime targets for automated SMS pumping against high-cost international prefixes unless guarded by per-IP + per-identifier rate limits, country allowlists, and optional number-lookup hooks.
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
import { createResendEmailTransport } from '@netscript/channel-email/resend';
import { createBirdSmsTransport } from '@netscript/channel-sms/bird';

const emailTransport = createResendEmailTransport({
  apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
  verifiedFromDomains: ['auth.acme.example'],
});

const smsTransport = createBirdSmsTransport({
  region: 'eu1',
  apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
  defaultCategory: 'otp',
  maxSegments: 1,
});

export const auth = createNetscriptBetterAuth({
  prisma,
  provider: 'postgresql',
  secret: Deno.env.get('BETTER_AUTH_SECRET')!,
  baseURL: 'https://app.acme.example',
  plugins: [
    createNetscriptMagicLinkPlugin({
      transport: emailTransport,
      from: { email: 'signin@auth.acme.example', name: 'Acme' },
      // Protects single-use tokens from email security scanner GET prefetching:
      // rewrites verification URL to an interstitial page that submits via POST.
      confirmInterstitialPath: '/auth/magic-link/confirm',
      expiresInSeconds: 300,
      renderMessage: ({ actionUrl, expiresInSeconds, locale }) => ({
        subject: formatSignInSubject(locale),
        text: formatMagicLinkText(locale, actionUrl, expiresInSeconds),
      }),
    }),
    createNetscriptEmailOtpPlugin({
      transport: emailTransport,
      from: { email: 'signin@auth.acme.example', name: 'Acme' },
      expiresInSeconds: 300,
      otpLength: 6,
      renderMessage: ({ otp, type, expiresInSeconds, locale }) => ({
        subject: formatOtpSubject(locale, type),
        text: formatOtpText(locale, otp, expiresInSeconds),
      }),
    }),
    createNetscriptPhoneOtpPlugin({
      transport: smsTransport,
      from: 'AcmeAuth',
      originHost: 'app.acme.example', // Produces final line: `@app.acme.example #123456`
      expiresInSeconds: 300,
      allowedCountryDialCodes: ['+41', '+33', '+49', '+44', '+1'],
      numberLookup, // Optional VoIP / invalid-line filter
      renderPrefix: ({ code, purpose, locale }) =>
        formatSmsOtpPrefix(locale, purpose, code),
    }),
  ],
});

// Session verification remains authoritative and cache-bypassed (`disableCookieCache: true`).
export const backend = createBetterAuthBackend({
  auth,
  sessionTokenSecret: Deno.env.get('BETTER_AUTH_SECRET')!,
});
```

### 2. Pair with `<InputOtp />` & Progressive WebOTP Autofill in Fresh UI

On iOS/macOS Safari, `<InputOtp />` already autofills `@app.acme.example #123456` natively via `autoComplete="one-time-code"`. Adding `useWebOtpAutofill` extends the same input to Android Chrome's WebOTP API with zero extra markup or dependencies:

```tsx
import { useState } from 'preact/hooks';
import { useWebOtpAutofill } from '@netscript/fresh-ui/interactive';
import { InputOtp } from '@/components/ui/input-otp.tsx';

export function VerifyCodeForm() {
  const [code, setCode] = useState('');

  useWebOtpAutofill({
    enabled: code.length < 6,
    onCode: (received) => setCode(received),
  });

  return (
    <InputOtp
      label="Verification code"
      length="6"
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

### 4.1 Package Placement & Dependency Graph

- **`@netscript/auth-better-auth/passwordless`** (`packages/auth-better-auth/src/passwordless/mod.ts`, additive subpath export on existing Archetype 2 package `packages/auth-better-auth`):
  - Imports **only** structural transport types (`EmailTransportPort`, `SmsTransportPort`) plus pure validation/formatting helpers (`validateE164PhoneNumber`, `formatWebOtpSms`) from Layer 1 — or accepts structural `EmailTransportPort` / `SmsTransportPort` interfaces directly so apps that only use magic link do not even need to install `@netscript/channel-sms`.
  - **ZERO dependency** on `@netscript/plugin-notifications-core` or `plugins/notifications`.
- **`@netscript/fresh-ui/interactive`** (additive hook `useWebOtpAutofill`):
  - Pure browser-only L0 hook (`~40 LoC`, zero CSS/token/DOM-structure impact, zero payload-budget risk for L2/L3).

### 4.2 Public TypeScript Surface (`@netscript/auth-better-auth/passwordless`)

All exported symbols satisfy `--isolatedDeclarations` and use readonly arrow-function port properties:

```ts
export type AuthDispatchMode = 'awaited' | 'constant_time_floor' | 'background';

export interface AuthDeliveryContext {
  readonly locale: string;
  readonly tenantKey?: string;
  readonly requestHeaders?: Headers;
}

export interface NetscriptMagicLinkPluginOptions {
  /** Layer 1 email transport or per-request/tenant resolver. */
  readonly transport:
    | EmailTransportPort
    | ((ctx: AuthDeliveryContext) => Promise<EmailTransportPort> | EmailTransportPort);
  readonly from: EmailAddress | ((ctx: AuthDeliveryContext) => EmailAddress);
  /**
   * Optional application route path (e.g. `'/auth/magic-link/confirm'`) used to wrap better-auth's
   * verification URL in a two-step GET->POST interstitial so corporate email scanners cannot
   * consume the single-use token via GET prefetching.
   */
  readonly confirmInterstitialPath?: string;
  /** Token lifetime in seconds. Default `300`; clamped to `[60, 1800]`. */
  readonly expiresInSeconds?: number;
  /** Default `'hashed'` (overrides better-auth's `'plain'` default). */
  readonly storeToken?: 'hashed' | { readonly type: 'custom-hasher'; readonly hash: (token: string) => Promise<string> };
  readonly disableSignUp?: boolean;
  /** Dispatch timing policy to mitigate account-enumeration latency side channels (default `'constant_time_floor'`). */
  readonly dispatchMode?: AuthDispatchMode;
  /** Minimum response floor in ms when `dispatchMode === 'constant_time_floor'` (default `250`). */
  readonly minResponseFloorMs?: number;
  /** Maximum per-send transport timeout in ms (default `8_000`). */
  readonly sendTimeoutMs?: number;
  readonly resolveLocale?: (headers?: Headers) => string;
  readonly renderMessage: (input: {
    readonly actionUrl: string;
    readonly expiresInSeconds: number;
    readonly locale: string;
    readonly metadata?: Readonly<Record<string, unknown>>;
  }) => { readonly subject: string; readonly text: string; readonly html?: string };
  readonly clock?: TransportClockPort;
  /** Optional redacted audit callback (receives outcome status + address digest ONLY; never token/URL/email). */
  readonly onDeliveryOutcome?: (event: RedactedAuthDeliveryAuditEvent) => Promise<void> | void;
  /** Pass-through better-auth magic-link rate limit (default `{ window: 60, max: 5 }`). */
  readonly rateLimit?: { readonly window: number; readonly max: number };
}

export interface NetscriptEmailOtpPluginOptions {
  readonly transport:
    | EmailTransportPort
    | ((ctx: AuthDeliveryContext) => Promise<EmailTransportPort> | EmailTransportPort);
  readonly from: EmailAddress | ((ctx: AuthDeliveryContext) => EmailAddress);
  /** OTP length (`4 | 6 | 8`, default `6`, matching Fresh UI `InputOtp` `4 | 6` lengths). */
  readonly otpLength?: 4 | 6 | 8;
  /** Lifetime in seconds. Default `300`; clamped to `[60, 900]`. */
  readonly expiresInSeconds?: number;
  /** Default `3`; clamped to `[1, 5]`. */
  readonly allowedAttempts?: number;
  /** Default `'hashed'` (never `'plain'` in production). */
  readonly storeOTP?: 'hashed' | { readonly hash: (otp: string) => Promise<string> };
  /** Default `'rotate'` (always rotates OTP on resend). */
  readonly resendStrategy?: 'rotate';
  readonly disableSignUp?: boolean;
  readonly sendVerificationOnSignUp?: boolean;
  readonly overrideDefaultEmailVerification?: boolean;
  readonly dispatchMode?: AuthDispatchMode;
  readonly minResponseFloorMs?: number;
  readonly sendTimeoutMs?: number;
  readonly resolveLocale?: (headers?: Headers) => string;
  readonly renderMessage: (input: {
    readonly otp: string;
    readonly type: 'sign-in' | 'email-verification' | 'forget-password' | 'change-email';
    readonly expiresInSeconds: number;
    readonly locale: string;
  }) => { readonly subject: string; readonly text: string; readonly html?: string };
  readonly clock?: TransportClockPort;
  readonly onDeliveryOutcome?: (event: RedactedAuthDeliveryAuditEvent) => Promise<void> | void;
  /** Pass-through better-auth rate limit (default `{ window: 60, max: 3 }`). */
  readonly rateLimit?: { readonly window: number; readonly max: number };
}

export interface NetscriptPhoneOtpPluginOptions {
  readonly transport:
    | SmsTransportPort
    | ((ctx: AuthDeliveryContext) => Promise<SmsTransportPort> | SmsTransportPort);
  /** Validated E.164 or alphanumeric sender ID (1–11 ASCII alnum w/ >=1 letter). */
  readonly from: string | ((ctx: AuthDeliveryContext) => string);
  /**
   * Required lowercase RFC 3986 hostname (e.g. `'app.acme.example'`) bound into the final
   * WebOTP / Apple Domain-Bound line: `@<originHost> #<code>`.
   */
  readonly originHost: string;
  readonly otpLength?: 4 | 6;
  /** Lifetime in seconds. Default `300`; clamped to `[60, 600]`. */
  readonly expiresInSeconds?: number;
  /** Default `true` (enforces GSM-7 single-segment OTPs so autofill messages never split into UCS-2). */
  readonly enforceSingleSegmentGsm7?: boolean;
  /** Optional SMS-pumping defense: restrict outbound OTPs to approved E.164 country dial prefixes (e.g. `['+41', '+33']`). */
  readonly allowedCountryDialCodes?: readonly string[];
  /** Optional SMS-pumping defense: pre-send line-type / validity check (e.g. reject VoIP / invalid numbers). */
  readonly numberLookup?: SmsNumberLookupPort;
  /** Optional per-phone / per-IP abuse guard invoked before calling the SMS transport. */
  readonly checkSendQuota?: (input: {
    readonly phoneDigest: string;
    readonly purpose: 'sign_in' | 'password_reset';
    readonly requestHeaders?: Headers;
    readonly now: Temporal.Instant;
  }) => Promise<{ readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds?: number }>;
  readonly requireVerification?: boolean;
  readonly signUpOnVerification?: {
    readonly getTempEmail: (phoneNumber: string) => string;
    readonly getTempName?: (phoneNumber: string) => string;
  };
  readonly sendTimeoutMs?: number;
  readonly resolveLocale?: (headers?: Headers) => string;
  /** Render the human-readable lines BEFORE the automatically appended `@originHost #code` line. */
  readonly renderPrefix?: (input: {
    readonly code: string;
    readonly purpose: 'sign_in' | 'password_reset';
    readonly expiresInSeconds: number;
    readonly locale: string;
  }) => string;
  readonly clock?: TransportClockPort;
  readonly onDeliveryOutcome?: (event: RedactedAuthDeliveryAuditEvent) => Promise<void> | void;
}

export interface RedactedAuthDeliveryAuditEvent {
  readonly flow: 'magic_link' | 'email_otp' | 'phone_otp' | 'phone_password_reset_otp';
  readonly channel: 'email' | 'sms';
  readonly provider: string;
  /** Full SHA-256 hex digest of normalized recipient identifier (never raw email/phone). */
  readonly recipientDigest: string;
  readonly outcomeStatus:
    | 'provider_accepted'
    | 'delivered'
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
| **Auth secret persisted in notification ledger or logs** | Every call sets `sensitivity: 'auth_secret'` and calls Layer 1 directly (zero `NotificationGateway`, zero outbox, zero ledger). `idempotencyKey` is derived via SHA-256 over `(flow, recipientDigest, tokenDigest)` — NEVER containing the raw token, OTP, or URL. `RedactedAuthDeliveryAuditEvent` carries only `recipientDigest` and status. | Capture all logs, errors, OTel spans, and audit callbacks during magic-link/OTP flows and assert `0` occurrences of token, OTP, URL, email, or phone. |
| **Plaintext token/OTP storage in DB** | Wrappers default `storeToken: 'hashed'` and `storeOTP: 'hashed'`, overriding `better-auth`'s `'plain'` defaults, and reject `'plain'` in production (`NODE_ENV`/`NETSCRIPT_ENV === 'production'`). | Unit tests asserting resolved `better-auth` plugin options use hashed storage and fail closed on `'plain'` in production. |
| **Delayed delivery of expired auth secret** | Every Layer 1 message carries `expiresAt = clock.now().add({ seconds: expiresInSeconds })` and a tight `AbortSignal` (`sendTimeoutMs`, default `8_000 ms`). Transport refuses pre-handoff if expired; wrappers NEVER retry `ambiguous` or expired OTPs. | Clock-skew & timeout tests proving zero sends after `expiresAt` and zero automatic retries. |
| **Email scanner prefetch consuming magic link** | When `confirmInterstitialPath` is configured, `actionUrl` points to the app's same-origin confirmation page (passing `token` via fragment or query to a page that executes `POST` / explicit button click to `/api/auth/magic-link/verify` rather than mutating state on `GET`). Documented as the recommended production configuration; validates `confirmInterstitialPath` is strictly relative (`/`-prefixed, no `//`, no scheme). | Interstitial URL construction & open-redirect rejection tests. |
| **Timing-based account enumeration** | `dispatchMode: 'constant_time_floor'` (default) enforces a minimum elapsed floor (`minResponseFloorMs`, default `250 ms`) on both fast-path and transport-path returns, and maps provider transport errors to a generic non-enumerating auth error. `background` mode supports serverless `waitUntil` hooks without blocking the HTTP response. | Latency-floor & error-normalization unit tests. |
| **SMS autofill mismatch & silent UCS-2 split** | `createNetscriptPhoneOtpPlugin` validates `originHost` at construction (matching `baseURL` / `trustedOrigins` in `plugin doctor`), formats messages via `formatWebOtpSms` so the final line is strictly `@<originHost> #<code>`, normalizes prefix text with `normalizeToGsm7`, and enforces `maxSegments: 1` when `enforceSingleSegmentGsm7` is true (default). | Golden tests for iOS/macOS/Android WebOTP format + non-GSM-7 prefix rejection/normalization tests. |
| **SMS pumping / toll fraud** | Wires `phoneNumberValidator: validateE164PhoneNumber` by default, supports `allowedCountryDialCodes`, `SmsNumberLookupPort`, and `checkSendQuota` before any provider call, and integrates with `plugins/auth`'s `auth.rateLimit.customRules`. | Blocked country prefix, VoIP lookup refusal, and quota-exceeded tests proving `0` calls to `SmsTransportPort.send`. |
| **Session revocation consistency** | Sessions minted by `magicLink`, `emailOTP`, and `phoneNumber` flow through `better-auth`'s `/api/auth/*` handlers and are verified authoritatively by `@netscript/auth-better-auth`'s `getAuthoritativeSession` (`disableCookieCache: true`). | Integration test verifying passwordless session establishment and immediate `revokeSubjectSessions` invalidation. |

### 4.4 Fresh UI `useWebOtpAutofill` Specification (`@netscript/fresh-ui/interactive`)

```ts
export interface UseWebOtpAutofillOptions {
  /** Enable listening when an OTP input is mounted and awaiting a code (default `true`). */
  readonly enabled?: boolean;
  /** Invoked with the sanitized OTP code string delivered by the browser WebOTP API. */
  readonly onCode: (code: string) => void;
  /** Optional external AbortSignal to cancel the credential request early. */
  readonly signal?: AbortSignal;
}
```

- Feature-detects `'OTPCredential' in globalThis && typeof navigator?.credentials?.get === 'function'`. No-ops cleanly on SSR, Desktop, Firefox, and Safari (where iOS/macOS Safari natively autofills `<InputOtp />` via `autoComplete="one-time-code"` without calling `navigator.credentials.get`).
- Creates an internal `AbortController` linked to unmount, `enabled === false`, and any caller `signal`; silently ignores `AbortError` / `NotAllowedError` so cancellation or unsupported browsers never surface unhandled promise rejections.
- Extracts digits/code cleanly and passes it to `onCode`.

### 4.5 Prisma Schema & `plugins/auth` Interactions

- **`magicLink` and `emailOTP`:** Reuse `better-auth`'s `verification` model, already mapped by `@netscript/auth-better-auth` to `authVerification` (`AUTH_PRISMA_MODEL_NAMES.verification`) — **zero new database tables required**.
- **`phoneNumber`:** Requires `phoneNumber` and `phoneNumberVerified` fields on `authUser` via consumer Prisma migration (consistent with `docs/site/identity-access/better-auth-plugins.md`).
- **`netscript plugin doctor` (for `plugins/auth`):** Adds diagnostic checks warning when passwordless plugins are mounted without explicit `rateLimit` / `auth.rateLimit.customRules`, when `originHost` diverges from `baseURL`/`trustedOrigins`, or when plaintext token/OTP storage is detected.

---

## Drawbacks

1. **Wrapper maintenance against `better-auth` plugin option evolution:** Pinning `better-auth` in the root workspace catalog (`^1.7.28`) keeps option drift bounded, and wrappers remain thin (~150–250 LoC total) forwarding directly to `better-auth/plugins`.
2. **Interactive plugin mounting still uses `better-auth`'s `/api/auth/*` handler:** Per `docs/site/identity-access/better-auth-plugins.md` (`arch-debt:seamless-auth-roadmap`), interactive sign-in flows continue to mount `auth.handler(request)` directly rather than routing through NetScript's `signin`/`callback` oRPC endpoints. This RFC intentionally builds on that existing contract rather than reopening `auth-better-auth`'s core backend seam.

---

## Rationale and Alternatives

| Alternative | Why Considered | Why Rejected |
| --- | --- | --- |
| **Send magic links / OTPs via `NotificationGateway` with an `urgent` bypass flag** | Single outbound path for all messages. | Wrong security boundary: pulls `@netscript/plugin-notifications-core`, KV/PostgreSQL outbox, preferences, and ledger into authentication; risks persisting or retrying sensitive tokens and creates a circular dependency between `plugins/auth` and `plugins/notifications`. |
| **Leave apps to wire `better-auth` callbacks directly with raw docs snippets only** | Zero new code in `@netscript/auth-better-auth`. | Every NetScript app would independently repeat `storeToken: 'hashed'`, `storeOTP: 'hashed'`, timing-attack floors, email-scanner interstitials, E.164 validation, SMS-pumping checks, GSM-7 single-segment OTP enforcement, and `@host #code` formatting — and inevitably miss at least one. |
| **Build a custom NetScript OTP/magic-link token store instead of wrapping `better-auth`** | Full framework control. | Reinvents battle-tested verification, session minting, and Prisma schema handling already shipped in `better-auth` (violates Doctrine A7 / "wrap, do not reinvent"). |

---

## Breaking Changes and Migration

- **Breaking changes:** **None.** All additions live under the new `@netscript/auth-better-auth/passwordless` subpath and additive `useWebOtpAutofill` export in `@netscript/fresh-ui/interactive`.
- **Migration for apps using raw `better-auth` `magicLink`/`emailOTP`/`phoneNumber`:** Swap plugin constructors to `createNetscriptMagicLinkPlugin` / `createNetscriptEmailOtpPlugin` / `createNetscriptPhoneOtpPlugin`, wire a Layer 1 transport, and switch `storeToken`/`storeOTP` to `'hashed'` (existing in-flight 5-minute plain tokens expire naturally within 5 minutes of rollout).

---

## Prior Art

- **Standards:** [WICG WebOTP API](https://wicg.github.io/web-otp/), [Apple Domain-Bound Codes](https://developer.apple.com/news/?id=z0i801mg) (`@host #code`), HTML `autocomplete="one-time-code"`, OWASP Authentication Cheat Sheet (constant-time responses, hashed ephemeral tokens, email prefetch mitigation, SMS pumping controls).
- **NetScript Precedents:** `@netscript/auth-better-auth` (`getAuthoritativeSession` with `disableCookieCache: true`), `@netscript/fresh-ui` `input-otp` (`autoComplete="one-time-code"`), companion RFC [`0000-email-sms-transports-and-channels.md`](0000-email-sms-transports-and-channels.md).

---

## Phased Delivery & Verification Plan

1. **RFC Ratification (paired with [`0000-email-sms-transports-and-channels.md`](0000-email-sms-transports-and-channels.md)):** Review under owner routing (`Fable 5.2` → `Astra 6.3` → `Hydrogen` if needed, max 3 loops) before owner acceptance and RFC numbering.
2. **Phase 1 (lands after Slice 1 `@netscript/channel-email`):** Ship `createNetscriptMagicLinkPlugin` and `createNetscriptEmailOtpPlugin` under `@netscript/auth-better-auth/passwordless`, with redaction, hashed-storage, interstitial-URL, expiry, and constant-time-floor tests.
3. **Phase 2 (lands after Slice 2 `@netscript/channel-sms`):** Ship `createNetscriptPhoneOtpPlugin` (WebOTP `@host #code`, E.164, GSM-7 single-segment enforcement, country/lookup/quota SMS-pumping guards) and `useWebOtpAutofill` in `@netscript/fresh-ui/interactive` + browser unit tests.

---

## Unresolved Questions

1. **Magic-link interstitial helper ownership:** Should `@netscript/auth-better-auth/passwordless` only rewrite the email link to `confirmInterstitialPath` (leaving the Fresh route to the app/scaffold), or also ship a small Fresh route handler helper in `@netscript/fresh` / `plugins/auth`? *(Proposed default: link-rewriting + documented 15-line Fresh route pattern in Phase 1; optional scaffold helper later.)*
2. **Email OTP `otpLength` default vs Fresh UI `<InputOtp />`:** Fresh UI's `<InputOtp />` supports `length: '4' | '6'`. Should `createNetscriptEmailOtpPlugin` allow `8` for backend-only callers while defaulting to `6` to match `<InputOtp />`? *(Proposed default: default `6`, allow `4 | 6 | 8`.)*

---

## Future Possibilities

- **Passkey + Email/SMS fallback flows:** Combining `better-auth`'s passkey plugin with Email OTP recovery over the same Layer 1 transport.
- **Email verification & password-reset callbacks on `createNetscriptBetterAuth`:** Reusing the same redacted `EmailTransportPort` wrapper for `emailVerification.sendVerificationEmail` and `emailAndPassword.sendResetPassword`.
- **Localized auth email/SMS template catalogues (`#2911`):** Plugging NetScript's upcoming typed i18n catalogues directly into `renderMessage` / `renderPrefix`.
