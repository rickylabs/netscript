---
rfc: 0000
title: Provider-Neutral Email & SMS Transports and Notification Channel Bridges
status: Draft
authors: ["@rickylabs"]
created: 2026-12-14
tracking-issue: https://github.com/rickylabs/netscript/issues/2892
target-milestone: Durable Background Work
---

# Provider-Neutral Email & SMS Transports and Notification Channel Bridges

## Summary

This RFC establishes a **two-layer messaging architecture** for Email and SMS in NetScript, extending RFC 0020 (`rfcs/0020-notifications-push-inbox.md`) without coupling non-notification callers to the notification subsystem:

1. **Layer 1 — Standalone, Provider-Neutral Transports (`@netscript/channel-email`, `@netscript/channel-sms`, Archetype 2 — Integration):** Each package exports a standalone transport port (`EmailTransportPort`, `SmsTransportPort`) as its **primary surface** with **zero dependency** on `@netscript/plugin-notifications-core` or `plugins/notifications`. Both packages share one lossless, safety-first send outcome contract (`provider_accepted`, `transient_error`, `failed`, `invalid_config`, `ambiguous`) with explicit `preHandoff` and `rejectedBy` attribution, mandatory caller-supplied `idempotencyKey`, handle-based `getMessageStatus(ref)` status readback, signed delivery-status webhook verifiers with keyed HMAC-SHA-256 recipient digests and scoped suppression hooks, injected `SecretResolver` / `SecretRef` credentials (zero ambient `Deno.env` inside adapters), strict PII/secret redaction (including `sensitivity: 'auth_secret'` behavior), per-tenant transport routing, and `./testing` capturing adapters and conformance suites. Slice 1 ships `@netscript/channel-email` (pure-Deno TLS SMTP, Resend HTTP v1, Bird Platform API v1); Slice 2 ships `@netscript/channel-sms` (Bird Platform API v1, Twilio REST, GSM-7 normalizer + segment counter/cap, alphanumeric sender ID validation, optional number-lookup hook, and WICG WebOTP `@host #code` formatting).
2. **Layer 2 — Notification Channel Bridges (`@netscript/plugin-notifications-core` + `plugins/notifications`):** Thin additive bridges compose any `EmailTransportPort` or `SmsTransportPort` onto `NotificationContract` (`NotificationChannel` widened additively to `'in_app' | 'push' | 'email' | 'sms'`), introducing a discriminated push-vs-address-channel outbox intent model, recipient address resolution at delivery time, keyed suppression storage, per-channel quiet-hours defaults, and exact `DeliveryOutcome` mapping — while leaving Layer 1 independent for **passwordless auth sign-in** (companion RFC [`0000-auth-passwordless-delivery.md`](0000-auth-passwordless-delivery.md)) and **transactional non-principal mail** (customer invoices, billing reminders, and account-free booking messages).

---

## Motivation

Under NetScript Architecture Doctrine Law 1 (`R-PLUGIN-THIN`), shared infrastructure graduates into `@netscript/*` once multiple independent adopters converge on the same boundary. Three production-track NetScript consumers contributed empirical evidence on `#2892`, and all three converge on the exact same two-layer requirement:

1. **Ledgerline (`rickylabs/ledgerline#173`, RFC 0006 — multi-tenant SaaS billing & operations):**
   - Needs the `email` channel on RFC 0020's `NotificationContract` for operator alerts and future daily digests (`#2894`).
   - Simultaneously sends **transactional customer mail** (invoice issued, payment reminders, receipts, checkout and portal links) to a customer's billing contact who has **no principal, no inbox, and no preferences document**.
   - Serves multiple products/workspaces from one deployment, requiring **per-tenant sender identity and per-tenant provider resolution** (not a process-global singleton), **per-recipient language rendering** outside any HTTP request (`#2911`), **PDF attachments with a typed size limit**, **sandbox email/SMS capture** for outbox inspection, **atomic PostgreSQL outbox commit** with business writes (never blindly retrying ambiguous sends), **signed bounce/complaint/receipt webhooks** feeding a readable suppression list, and **provider-reported SMS segment counts** for metered pack billing.
2. **`eis-etl` (private production SMTP sender):**
   - Hand-built ~420 lines of SMTP + MIME + profile + idempotency glue around pinned `nodemailer`, forced to spawn an isolated child process with a cleared environment and scoped network permission solely to sandbox Node's ambient env/network behavior.
   - Established five concrete production outcome invariants (`sent`, `refused`, `transient`, `permanent`, `delivery-uncertain`), durable pre-handoff claims, secret references in connection profiles, zero raw SMTP server replies or recipient addresses escaping the transport boundary, and zero blind application retries.
3. **Garage Booking (65 files / ~21,000 LoC customer-messaging subsystem probed live against Bird `eu1`):**
   - Sends account-free customer Email and SMS where recipients are booking contacts with no user ID, and consent/opt-out/erasure are bound to the booking record — making standalone transport ports a hard adoption prerequisite.
   - Surfaced field-verified Bird `eu1` probe facts and operational invariants that a shared framework adapter must encode once:
     - **Regional Platform API v1 host** (`https://eu1.platform.bird.com`, `Authorization: Bearer <key>`, no workspace or channel IDs; legacy `api.bird.com` returns `401`, wrong region returns `421 Misdirected Request`).
     - **Verified SMS wire schema & idempotency:** `POST /v1/sms/messages` requires `{ to, from, text, category }` (`body` returns `422`), uses the `Idempotency-Key` HTTP header, returns `202` with message ID at `id` or `data.id`, and reads status via `GET /v1/sms/messages/{id}`; Email uses `POST /v1/email/messages` (and SMTP at `eu1.smtp.bird.com` on 587/2525 STARTTLS or 465 implicit TLS).
     - **`402` wallet-empty semantics:** HTTP `402` sends nothing and charges nothing — it MUST be held at tenant/provider scope without burning delivery attempts, never treated as a permanent failure.
     - **Silent UCS-2 segment trap:** A single non-GSM-7 character (curly quote, `œ`, non-breaking space, `ê`) silently drops SMS capacity from 160 to 70 chars/segment and multiplies carrier billing.
     - **No automatic failover on `ambiguous`:** Switching providers after a timeout or reset risks duplicate delivery when the first provider actually accepted the message.
4. **Passwordless Identity & Access (`@netscript/auth-better-auth`, companion RFC [`0000-auth-passwordless-delivery.md`](0000-auth-passwordless-delivery.md)):**
   - `better-auth`'s `magicLink`, `emailOTP`, and `phoneNumber` plugins take a `send*` callback; NetScript's `@netscript/fresh-ui` `InputOTP` already emits `autoComplete="one-time-code"`. Auth delivery MUST bypass notification preferences and quiet hours, expire quickly, format origin-bound SMS codes (`@host #code`), and keep tokens/OTPs completely out of notification ledgers and telemetry.

### Cost of Not Building Two Layers

- Coupling adapters exclusively to `NotificationChannelAdapterPort` would force Ledgerline's billing mail, Garage Booking's account-free booking messages, and `better-auth`'s magic-link/OTP callbacks to either fake phantom notification principals or build duplicate SMTP/Resend/Bird/Twilio clients outside NetScript.
- Leaving Email and SMS out of `@netscript/plugin-notifications-core` would force adopters who *do* send user notifications over Email/SMS to duplicate quiet hours, preferences, transactional outbox leasing, and audit ledgers.

---

## Guide-Level Explanation

### 1. Layer 1 — Standalone Transactional Email (Non-Principal Billing Mail & Per-Tenant Routing)

Callers that do not target an inbox principal (such as Ledgerline invoices or Garage Booking booking contacts) import `@netscript/channel-email` directly with zero dependency on `@netscript/plugin-notifications-core`.

```ts
import type { EmailTransportPort } from '@netscript/channel-email';
import {
  createEnvSecretResolver,
  createTenantEmailRouter,
} from '@netscript/channel-email/routing';
import { createBirdEmailTransport } from '@netscript/channel-email/bird';
import { createResendEmailTransport } from '@netscript/channel-email/resend';
import { createSmtpEmailTransport } from '@netscript/channel-email/smtp';

// Wire secret resolution once at the composition root (zero ambient Deno.env inside adapters).
const secrets = createEnvSecretResolver();

const emailRouter: EmailTransportPort = createTenantEmailRouter({
  resolve: async (tenantKey) => {
    const cfg = await loadTenantMessagingConfig(tenantKey);
    if (cfg.provider === 'bird') {
      return createBirdEmailTransport({
        region: cfg.birdRegion, // e.g. 'eu1' -> https://eu1.platform.bird.com
        apiKey: cfg.apiKeySecretRef,
        secrets,
        verifiedFromDomains: cfg.verifiedDomains,
      });
    }
    if (cfg.provider === 'resend') {
      return createResendEmailTransport({
        apiKey: cfg.apiKeySecretRef,
        secrets,
        verifiedFromDomains: cfg.verifiedDomains,
      });
    }
    return createSmtpEmailTransport({
      host: cfg.smtpHost,
      port: cfg.smtpPort, // 465 implicit TLS or 587/2525 STARTTLS
      security: cfg.smtpPort === 465 ? 'implicit_tls' : 'starttls',
      auth: { username: cfg.smtpUser, password: cfg.smtpPasswordSecretRef },
      secrets,
      verifiedFromDomains: cfg.verifiedDomains,
    });
  },
});

// Send after committing the invoice + durable witness row in PostgreSQL.
const outcome = await emailRouter.send({
  tenantKey: 'workspace_acme',
  idempotencyKey: `invoice-issued:${invoice.id}:v1`,
  from: { email: 'billing@acme.example', name: 'Acme Billing' },
  to: [{ email: customer.billingEmail, name: customer.billingName }],
  replyTo: { email: 'support@acme.example', name: 'Acme Support' },
  subject: renderSubject(invoice, customer.locale),
  text: renderTextBody(invoice, customer.locale),
  html: renderHtmlBody(invoice, customer.locale),
  headers: {
    'Message-ID': `<inv-${invoice.id}@acme.example>`,
  },
  attachments: [
    {
      filename: `invoice-${invoice.number}.pdf`,
      contentType: 'application/pdf',
      content: pdfBytes,
    },
  ],
}, { signal: AbortSignal.timeout(30_000) });

switch (outcome.status) {
  case 'provider_accepted':
    await recordAccepted(invoice.id, outcome.provider, outcome.providerMessageId);
    break;
  case 'transient_error':
    // Safe to hold and retry under the SAME idempotencyKey (e.g. 429 or Bird 402 wallet_exhausted).
    await scheduleRetry(invoice.id, outcome.reasonCode, outcome.retryAfter);
    break;
  case 'ambiguous':
    // NEVER fail over to another provider or mint a new idempotencyKey.
    // Follow outcome.retryPolicy ('same_idempotency_key_only' | 'reconcile_status_first' | 'manual_or_webhook_only').
    await markAmbiguousForReconciliation(invoice.id, outcome);
    break;
  case 'failed':
  case 'invalid_config':
    await recordTerminalFailure(invoice.id, outcome.reasonCode, outcome.rejectedBy);
    break;
}
```

### 2. Layer 1 — Standalone SMS (Bird Platform API v1, GSM-7 Normalization & Segment Metering)

```ts
import { createEnvSecretResolver } from '@netscript/channel-sms/routing';
import {
  analyzeSmsSegments,
  normalizeToGsm7,
  validateAlphanumericSenderId,
  validateE164PhoneNumber,
} from '@netscript/channel-sms/text';
import { createBirdSmsTransport } from '@netscript/channel-sms/bird';

const secrets = createEnvSecretResolver();

const sms = createBirdSmsTransport({
  region: 'eu1',
  apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
  secrets,
  defaultCategory: 'transactional',
  maxSegments: 1,
  allowUcs2: false,
});

// Prevent silent UCS-2 downgrade ('ê' and '—' are not GSM-7 -> normalized to 'e' and '-').
const normalized = normalizeToGsm7('Votre véhicule est prêt — Garage Léman', {
  transliterateDiacritics: true,
});
// normalized.text === 'Votre véhicule est pret - Garage Léman'
const analysis = analyzeSmsSegments(normalized.text);
// analysis: { encoding: 'gsm7', units: 38, segments: 1 }

const outcome = await sms.send({
  idempotencyKey: `booking-ready:${booking.id}:v1`,
  from: validateAlphanumericSenderId('GarageLeman'),
  to: validateE164PhoneNumber(booking.contactPhone),
  text: normalized.text,
  category: 'transactional',
});

if (outcome.status === 'provider_accepted') {
  // Record provisional local segmentCount; reconcile authoritative carrier count from webhook / getMessageStatus.
  await meterProvisionalSmsUsage(booking.tenantKey, outcome.providerMessageId, outcome.segmentCount);
}
```

### 3. Layer 1 — Capturing Sandbox & Conformance Testing (`./testing`)

```ts
import { createCapturingEmailTransport } from '@netscript/channel-email/testing';

// Sandboxes capture messages without contacting external relays and expose them to an outbox inspector.
const sandboxEmail = createCapturingEmailTransport({
  clock,
  verifiedFromDomains: ['sandbox.acme.example'],
});

// RFC 2606 .invalid addresses are deterministically refused pre-handoff.
const refused = await sandboxEmail.send({
  idempotencyKey: 'test-1',
  from: { email: 'billing@sandbox.acme.example' },
  to: [{ email: 'user@example.invalid' }],
  subject: 'Test',
  text: 'Hello',
});
// refused -> { status: 'failed', reasonCode: 'invalid_recipient', preHandoff: true, rejectedBy: 'local', retryable: false }
```

### 4. Layer 1 — Signed Delivery-Status Webhooks & Keyed Suppression (`./webhooks`)

```ts
import { verifyResendWebhook } from '@netscript/channel-email/webhooks';

const verified = await verifyResendWebhook({
  rawBody: await req.text(),
  headers: req.headers,
  secret: webhookSecretRef,
  digestPepper: suppressionPepperRef,
  secrets,
  now: clock.now(),
  maxSkewSeconds: 300,
});

if (verified.ok) {
  for (const event of verified.events) {
    // Only permanent hard bounces and complaints feed suppression; scope defaults to 'notification' / 'marketing'.
    if (event.type === 'bounced_hard' || event.type === 'complained') {
      await suppressionHook.recordSuppression({
        tenantKey,
        channel: 'email',
        scope: event.type === 'complained' ? 'marketing' : 'transactional',
        addressDigest: event.recipientDigest, // Keyed HMAC-SHA-256 hex digest
        reason: event.type,
        provider: event.provider,
        providerMessageId: event.providerMessageId,
        occurredAt: event.occurredAt,
      });
    }
  }
}
```

### 5. Layer 2 — Notification Channel Bridges on `NotificationContract`

Apps using RFC 0020 notifications compose Layer 1 transports into `@netscript/plugin-notifications-core` at the host composition root. Preferences, quiet/staffed hours, atomic PostgreSQL `withTransactionClient(tx)` commits, archive cancellation, and the redacted ledger work cleanly across `in_app`, `push`, `email`, and `sms`.

```ts
import {
  defineNotificationContract,
  defineNotificationKind,
} from '@netscript/plugin-notifications-core/contract';
import {
  createEmailChannelAdapter,
  createSmsChannelAdapter,
} from '@netscript/plugin-notifications-core/channels';
import {
  createNotificationGateway,
  defineNotificationProjections,
} from '@netscript/plugin-notifications-core/server';
import { z } from 'zod';

const alertKind = defineNotificationKind({
  kind: 'billing.payout_failed',
  category: 'ops_alerts',
  severity: 'urgent',
  payload: z.object({ payoutId: z.string(), amountFormatted: z.string() }),
});

export const opsContract = defineNotificationContract({
  version: 1,
  categories: {
    ops_alerts: {
      label: 'Operations alerts',
      defaultChannels: ['in_app', 'email'],
    },
  },
  kinds: [alertKind] as const,
});

export const opsProjections = defineNotificationProjections(opsContract, {
  'billing.payout_failed': {
    inApp: (p) => ({
      title: 'Payout failed',
      body: `Payout ${p.payoutId} (${p.amountFormatted}) needs attention.`,
      href: `/payouts/${p.payoutId}`,
    }),
    // Rendered using ctx.locale resolved via input -> stored preferences -> address resolver -> default (#2911).
    email: (p, ctx) => ({
      subject: formatAlertSubject(ctx.locale, p.payoutId),
      text: formatAlertBody(ctx.locale, p.payoutId, p.amountFormatted),
    }),
  },
});

const gateway = createNotificationGateway({
  contract: opsContract,
  projections: opsProjections,
  stores,
  providers: pushProviders,
  channelAdapters: [
    createEmailChannelAdapter({
      transport: emailRouter,
      defaultFrom: { email: 'alerts@acme.example', name: 'Acme Alerts' },
      digestPepper,
      suppressionStore,
    }),
    createSmsChannelAdapter({
      transport: sms,
      defaultFrom: 'AcmeAlerts',
      digestPepper,
      suppressionStore,
    }),
  ],
  channelAddressResolver,
  clock,
  appOrigin: 'https://app.acme.example',
});
```

---

## Reference-Level Explanation

### 4.1 Package Topology, Archetypes & Exact Export Budgets

Both new packages follow **Archetype 2 — Integration** (`docs/architecture/doctrine/06-archetypes.md`), organized under Doctrine folder vocabulary (`src/domain/`, `src/ports/`, `src/application/`, `src/adapters/<provider>/`, `src/webhooks/`, `src/testing/`). Each provider adapter lives in its own `src/adapters/<provider>/mod.ts` subpath so apps tree-shake unused providers cleanly while sharing one port package.

| Package | Doctrine Archetype | Primary Purpose | Dependency Invariant |
| --- | --- | --- | --- |
| **`@netscript/channel-email`** (`packages/channel-email`) | Archetype 2 — Integration | Standalone `EmailTransportPort`, SMTP/Resend/Bird adapters, signed webhooks, capturing test adapter & conformance suite | Zero `@netscript/plugin-notifications-core` dep; Web Platform / Deno TLS / `@std/*` only (zero npm runtime deps) |
| **`@netscript/channel-sms`** (`packages/channel-sms`) | Archetype 2 — Integration | Standalone `SmsTransportPort`, Bird/Twilio adapters, GSM-7 normalizer & segment counter, WebOTP formatter, signed webhooks, capturing test adapter & conformance suite | Zero `@netscript/plugin-notifications-core` dep; Web Platform / `@std/*` only (zero npm runtime deps) |
| **`@netscript/plugin-notifications-core`** *(additive)* | Archetype 2 — Integration | Widens `NotificationChannel`, adds `email`/`sms` projections, discriminated push/address outbox intents, `./channels` structural bridges, `RecipientChannelAddressResolverPort`, `NotificationSuppressionStorePort`, and updated `contracts/v1` schemas | Structural compatibility with Layer 1 ports (zero JSR package coupling to optional channel packages) |
| **`plugins/notifications`** *(additive)* | Archetype 5 — Plugin Package | Optional host wiring for email/SMS channels, signed webhook `rawRoutes` helpers, `netscript plugin doctor` checks, and redacted DevTools channel counts | Consumes `@netscript/plugin-notifications-core`; optional peer composition with Layer 1 transports |

**Strict Doctrine F-5 Root Export Budgets (`<= 20` symbols per `mod.ts`):**

- **`@netscript/channel-email` root `.` (`mod.ts`) — 16 exports (`<= 20`):**
  `EmailTransportPort`, `EmailMessage`, `EmailAddress`, `EmailAttachment`, `EmailSendOptions`, `EmailTransportOutcome`, `EmailMessageStatusRef`, `EmailMessageStatusResult`, `EmailSuppressionCheck`, `TransportCapabilities`, `TransportHealth`, `TransportClockPort`, `MessageSensitivity`, `SecretRef`, `SecretResolver`, `DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES`.
  - `./validation`: `validateEmailAddress`, `normalizeEmailAddress`, `digestEmailAddress`, `validateEmailHeaders`, `EmailValidationResult`.
  - `./routing`: `createTenantEmailRouter`, `TenantEmailRouterOptions`, `TenantEmailTransportResolver`, `withEmailTransportResilience`, `EmailTransportResilienceOptions`, `createEnvSecretResolver`.
  - `./smtp`: `createSmtpEmailTransport`, `SmtpEmailTransportOptions`, `SmtpSocketConnector`, `buildRfc5322MimeMessage`.
  - `./resend`: `createResendEmailTransport`, `ResendEmailTransportOptions`.
  - `./bird`: `createBirdEmailTransport`, `BirdEmailTransportOptions`, `BIRD_EMAIL_REGION_HOSTS`.
  - `./webhooks`: `verifyResendWebhook`, `verifyBirdEmailWebhook`, `EmailWebhookVerifier`, `EmailWebhookVerificationResult`, `EmailDeliveryEvent`, `EmailSuppressionScope`, `EmailSuppressionRecord`, `EmailSuppressionHook`.
  - `./testing`: `createCapturingEmailTransport`, `createLoopbackSmtpEmailTransport`, `verifyEmailTransportConformance`, `CapturingEmailTransport`.

- **`@netscript/channel-sms` root `.` (`mod.ts`) — 16 exports (`<= 20`):**
  `SmsTransportPort`, `SmsMessage`, `SmsCategory`, `SmsSendOptions`, `SmsTransportOutcome`, `SmsMessageStatusRef`, `SmsMessageStatusResult`, `SmsSegmentAnalysis`, `SmsNumberLookupPort`, `SmsSuppressionCheck`, `TransportCapabilities`, `TransportHealth`, `TransportClockPort`, `MessageSensitivity`, `SecretRef`, `SecretResolver`.
  - `./text`: `validateE164PhoneNumber`, `normalizeE164PhoneNumber`, `digestPhoneNumber`, `validateAlphanumericSenderId`, `normalizeToGsm7`, `NormalizeGsm7Options`, `NormalizeGsm7Result`, `analyzeSmsSegments`, `formatWebOtpSms`, `FormatWebOtpSmsInput`, `FormatWebOtpSmsResult`.
  - `./routing`: `createTenantSmsRouter`, `TenantSmsRouterOptions`, `TenantSmsTransportResolver`, `withSmsTransportResilience`, `SmsTransportResilienceOptions`, `createEnvSecretResolver`.
  - `./bird`: `createBirdSmsTransport`, `BirdSmsTransportOptions`, `BIRD_SMS_REGION_HOSTS`.
  - `./twilio`: `createTwilioSmsTransport`, `TwilioSmsTransportOptions`.
  - `./webhooks`: `verifyBirdSmsWebhook`, `verifyTwilioWebhook`, `SmsWebhookVerifier`, `SmsWebhookVerificationResult`, `SmsDeliveryEvent`, `SmsSuppressionScope`, `SmsSuppressionRecord`, `SmsSuppressionHook`.
  - `./testing`: `createCapturingSmsTransport`, `verifySmsTransportConformance`, `CapturingSmsTransport`.

Every root and subpath export compiles under `--isolatedDeclarations`, uses readonly arrow-function properties on ports (zero method-parameter bivariance), uses zero `as unknown as` casts, and takes an injectable `TransportClockPort` (zero ambient `Date.now()` / `new Date()`).

---

### 4.2 Unified Outcome Contract, Idempotency & Status Readback

#### Core Shared Types (Structurally Identical Across Both Transport Packages)

```ts
/** Sensitivity classification controlling redaction, tracking suppression, and sandbox capture. */
export type MessageSensitivity = 'standard' | 'auth_secret';

/** Serializable secret reference data (never embeds raw secret values or functions). */
export type SecretRef =
  | { readonly kind: 'env'; readonly name: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'handle'; readonly id: string };

/** Injectable secret resolver wired at the host composition root (zero ambient Deno.env inside adapters). */
export interface SecretResolver {
  readonly resolve: (ref: SecretRef, signal?: AbortSignal) => Promise<string>;
}

/** Injectable clock port (zero ambient Date calls). */
export interface TransportClockPort {
  readonly now: () => Temporal.Instant;
  readonly monotonicMs: () => number;
}

/** Optional readiness/diagnostic probe result consumed by `plugin doctor` and service health checks. */
export interface TransportHealth {
  readonly ok: boolean;
  readonly provider: string;
  readonly details?: string;
}

/** Static provider capability flags inspected by callers and diagnostics. */
export interface TransportCapabilities {
  /** True when the remote API natively deduplicates retries carrying the same `Idempotency-Key` header (Resend, Bird). */
  readonly providerIdempotencyKey: boolean;
  /** Maximum duration the provider retains idempotency keys (e.g. `PT24H` for Resend); callers MUST NOT key-retry past it. */
  readonly idempotencyWindow?: Temporal.Duration;
  /** True when `getMessageStatus(ref)` queries remote provider delivery state. */
  readonly statusReadback: boolean;
  /** True when signed delivery-status webhooks are supported for this provider. */
  readonly signedWebhooks: boolean;
}

/**
 * Lossless send outcome contract across Email and SMS transports.
 *
 * Invariants:
 * - `send()` NEVER returns `'delivered'`; delivery receipt arrives only via `getMessageStatus` or signed webhooks.
 * - `preHandoff: true` means the provider definitively did NOT take delivery responsibility.
 * - `preHandoff: false` appears ONLY on `'ambiguous'`, where provider acceptance is genuinely unknown.
 * - `rejectedBy: 'local' | 'provider'` separates pre-send validation/policy refusals from remote refusals.
 */
export type TransportSendOutcome<TExtra extends Record<string, unknown> = Record<never, never>> =
  | ({
    /** Relay accepted the handoff (HTTP 2xx with valid ID, or SMTP 250 OK). NOT proof of inbox/handset receipt. */
    readonly status: 'provider_accepted';
    readonly provider: string;
    readonly providerMessageId: string;
    readonly idempotencyKey: string;
    readonly acceptedAt: Temporal.Instant;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
    readonly idempotencyReplayed?: boolean;
  } & TExtra)
  | {
    /** Temporary refusal where the provider definitively did not accept the message. */
    readonly status: 'transient_error';
    readonly provider: string;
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
    /** Scope hint for callers/processors: `'tenant_provider'` (e.g. Bird `402` or daily quota) holds at tenant/provider scope without burning attempts. */
    readonly holdScope?: 'message' | 'tenant_provider';
    readonly retryAfter?: Temporal.Duration;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
  }
  | {
    /** Permanent refusal; MUST NOT be retried. */
    readonly status: 'failed';
    readonly provider: string;
    readonly reasonCode:
      | 'invalid_recipient'
      | 'suppressed_recipient'
      | 'expired_before_handoff'
      | 'attachment_too_large'
      | 'header_injection'
      | 'from_domain_unverified'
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
    readonly smtpCode?: number;
    readonly actualBytes?: number;
    readonly maxBytes?: number;
    readonly segmentCount?: number;
    readonly maxSegments?: number;
  }
  | {
    /** Credential, region, endpoint, sender-verification, or TLS defect; non-retryable until operator fixes config. */
    readonly status: 'invalid_config';
    readonly provider: string;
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
    /**
     * Network/server state is unknown after request bytes may have left the process.
     * INVARIANT: NEVER auto-fail over to another provider and NEVER retry with a new `idempotencyKey`.
     */
    readonly status: 'ambiguous';
    readonly provider: string;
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
    /**
     * Per-outcome recovery contract (drives retries even behind multi-tenant routers):
     * - `'same_idempotency_key_only'`: provider supports `Idempotency-Key` (Resend, Bird); caller may retry under the exact same key while within `idempotencyWindow`.
     * - `'reconcile_status_first'`: provider supports status readback on a known `providerMessageId`.
     * - `'manual_or_webhook_only'`: no provider idempotency key and no `providerMessageId` (SMTP, Twilio); stays quarantined until webhook receipt or operator resolution.
     */
    readonly retryPolicy:
      | 'same_idempotency_key_only'
      | 'reconcile_status_first'
      | 'manual_or_webhook_only';
    /** Optional maximum window during which `'same_idempotency_key_only'` retry is permitted. */
    readonly idempotencyWindow?: Temporal.Duration;
    /** Optional client-generated correlation handle (e.g. deterministic RFC 5322 `Message-ID` on SMTP). */
    readonly clientMessageId?: string;
    readonly httpStatus?: number;
  };
```

#### Mandatory Cross-Provider Invariants

1. **Consumer Taxonomy Alignment:**
   - `eis-etl`: `sent` → `provider_accepted`, `refused` → `failed` (`rejectedBy: 'local'`), `permanent` → `failed` (`rejectedBy: 'provider'`), `transient` → `transient_error`, `delivery-uncertain` → `ambiguous`, config error → `invalid_config`.
   - Garage Booking: `provider_accepted`, `delivered` (exclusively on `MessageStatusResult` and webhook `*DeliveryEvent`, never fabricated by `send()`), `failed` (`preHandoff: true`, `retryable: false`), `transient_error` (`preHandoff: true`, `retryable: true`, including `402` `wallet_exhausted` with `holdScope: 'tenant_provider'`), `ambiguous` (`preHandoff: false`, zero failover, driven by per-outcome `retryPolicy`).
2. **Idempotency & HTTP `409` Semantics:**
   - Every `send()` REQUIRES a non-empty `idempotencyKey` (`1..255` printable ASCII chars; empty/oversized/control-char keys fail pre-handoff with `failed / policy_rejected / rejectedBy: 'local'`).
   - HTTP `409` responses are parsed per provider into:
     - `failed` (`idempotency_payload_mismatch`, `rejectedBy: 'provider'`) when the provider indicates the key was previously used with a different payload;
     - `transient_error` (`idempotency_in_flight`, `rejectedBy: 'provider'`) when the provider indicates a concurrent in-flight request for the same key;
     - `ambiguous` (`conflict_unverified`) when the `409` body cannot be classified safely.
   - Adapters NEVER fabricate `provider_accepted` from a `409` without a verified matching provider message ID.
3. **Default HTTP Status Classification (Applies to All HTTP Adapters):**
   - `401` / `403` (unless provider explicitly signals unverified sender domain → `misconfigured_sender`): `invalid_config` (`auth_failed`).
   - `402`: `transient_error` (`wallet_exhausted`, `holdScope: 'tenant_provider'`).
   - `408`: `ambiguous` (`http_408`).
   - `413`: `failed` (`attachment_too_large` / `policy_rejected`, `rejectedBy: 'provider'`).
   - `421`: `invalid_config` (`wrong_region`).
   - `429`: `transient_error` (`rate_limited` or `quota_exhausted`, parsed `Retry-After`).
   - Any other `4xx`: `failed` (`provider_rejected`, `preHandoff: true`, `rejectedBy: 'provider'`).
   - Any `5xx` (`500`, `502`, `503`, `504`, etc.): `ambiguous` (`http_5xx`, `preHandoff: false`), because once request bytes have been written over HTTP, a `5xx` cannot guarantee non-acceptance unless the provider's contract explicitly proves pre-handoff refusal.
   - Pre-write DNS/TCP/TLS connect error or pre-write abort: `transient_error` (`network_pre_handoff`, `preHandoff: true`, `rejectedBy: 'local'`).
   - Post-write timeout, connection reset, abort, or `2xx` with missing/unparseable provider message ID: `ambiguous` (`preHandoff: false`).
4. **Handle-Based Status Readback (`getMessageStatus`):**
   - `EmailMessageStatusRef` / `SmsMessageStatusRef`: `{ readonly tenantKey?: string; readonly provider?: string; readonly providerMessageId: string }`.
   - Allows `createTenantEmailRouter` / `createTenantSmsRouter` to route `getMessageStatus` to the correct tenant's configured transport and fail closed (`status: 'unknown'`, `reason: 'provider_mismatch'`) if `ref.provider` disagrees with the resolved transport.
5. **Hardened HTTP Defaults & Keyed PII Redaction:**
   - `redirect: 'error'`, bounded response reads capped at `64 KiB` (`65_536` bytes), explicit `AbortSignal` (default `10_000 ms` HTTP timeout), strict `Retry-After` parsing (delta-seconds & HTTP-date via `Temporal.Instant`), HTTPS-only default endpoint allowlists, and zero secrets, raw provider replies, recipient addresses, subjects, bodies, or attachments in errors, outcomes, or telemetry.
   - **Keyed HMAC-SHA-256 PII Digests (replacing unsalted SHA-256):** Because phone numbers (~10¹⁰ values) and emails are enumerable under unsalted SHA-256, both packages export canonical normalizers and keyed digesters (`digestEmailAddress(email, pepper)`, `digestPhoneNumber(e164, pepper)` using WebCrypto `HMAC-SHA-256` with a host-supplied `digestPepper` `SecretRef`). Suppression stores, webhook verifiers, notification ledgers, and auth audit events all use this exact keyed digest so lookups match byte-for-byte without exposing reversible PII hashes.
6. **`sensitivity: 'auth_secret'` Concrete Adapter Behavior:**
   - On production HTTP adapters that expose per-message tracking flags, disables click/open tracking so providers never rewrite magic links through tracking redirects; for providers configured at domain/account level (Resend, Bird, SMTP relays), documentation and `plugin doctor` require tracking-disabled dedicated auth sender domains.
   - On Email adapters, automatically adds `Auto-Submitted: auto-generated` and `X-Auto-Response-Suppress: All` to suppress out-of-office auto-responders echoing auth links/codes.
   - Suppresses optional metadata tags/subjects from any adapter debug hook; documents transparently that remote email/SMS providers still transiently process content under their own retention policies.
   - On `./testing` capturing adapters, redacts `text`/`html`/URLs/codes from inspection results unless constructed with explicit test-only `{ allowInspectAuthSecrets: true }`.
7. **Routing & Standalone Resilience (`./routing`):**
   - `createTenantEmailRouter({ resolve, cacheTtlMs? })` and `createTenantSmsRouter({ resolve, cacheTtlMs? })` resolve one transport per `tenantKey` deterministically. Neither router EVER fails over to a secondary provider on `ambiguous`.
   - `withEmailTransportResilience` / `withSmsTransportResilience` provide optional `429` pacing (`Retry-After`) and per-`(provider, tenantKey)` circuit-breaking **for standalone Layer 1 callers only**. Layer 2 callers MUST NOT stack this wrapper inside `createNotificationProcessor`, which already owns RFC 0020's circuit breaker and rate budget.

---

### 4.3 `@netscript/channel-email` Contract & Adapters (Slice 1)

#### Port, Message, Status, Webhook & Suppression Contracts

```ts
export interface EmailAddress {
  readonly email: string;
  readonly name?: string;
}

export interface EmailAttachment {
  readonly filename: string;
  readonly contentType: string;
  readonly content: Uint8Array;
  readonly contentId?: string;
  readonly disposition?: 'attachment' | 'inline';
}

export type EmailSuppressionScope = 'marketing' | 'notification' | 'transactional';

export type EmailSuppressionCheck = (input: {
  readonly tenantKey?: string;
  readonly email: string;
  readonly scope: EmailSuppressionScope;
  readonly signal?: AbortSignal;
}) => Promise<boolean>;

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
  readonly locale?: string;
  /** Suppression scope evaluated when an optional `suppressionCheck` is configured (default `'transactional'`). */
  readonly suppressionScope?: EmailSuppressionScope;
  readonly sensitivity?: MessageSensitivity; // default 'standard'
  readonly expiresAt?: Temporal.Instant;
  readonly correlationId?: string;
}

export interface EmailSendOptions {
  readonly signal?: AbortSignal;
}

export type EmailTransportOutcome = TransportSendOutcome;

export interface EmailMessageStatusRef {
  readonly tenantKey?: string;
  readonly provider?: string;
  readonly providerMessageId: string;
}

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

export interface EmailTransportPort {
  readonly provider: string;
  readonly capabilities: TransportCapabilities;
  readonly send: (
    message: EmailMessage,
    options?: EmailSendOptions,
  ) => Promise<EmailTransportOutcome>;
  readonly getMessageStatus: (
    ref: EmailMessageStatusRef,
    options?: EmailSendOptions,
  ) => Promise<EmailMessageStatusResult>;
  readonly health?: (options?: EmailSendOptions) => Promise<TransportHealth>;
}

export interface EmailDeliveryEvent {
  readonly eventId: string;
  readonly provider: string;
  readonly providerMessageId: string;
  /** Keyed HMAC-SHA-256 hex digest of the normalized recipient email address. */
  readonly recipientDigest: string;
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
  }) => Promise<{ readonly items: readonly EmailSuppressionRecord[]; readonly nextCursor: string | null }>;
  readonly removeSuppression: (input: {
    readonly tenantKey: string;
    readonly scope: EmailSuppressionScope;
    readonly addressDigest: string;
    readonly signal?: AbortSignal;
  }) => Promise<boolean>;
}
```

#### Mandatory Email Pre-Handoff Validation Rules

1. **Header & Field Injection Defense (`validateEmailHeaders` / `validateEmailAddress`):**
   - Header names MUST match RFC 5322 `ftext` grammar (`^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$`).
   - Case-insensitive forbidden override blocklist: `from`, `sender`, `to`, `cc`, `bcc`, `subject`, `date`, `mime-version`, `content-type`, `content-transfer-encoding`, `return-path`, `received`, `dkim-signature`, `reply-to`. Allowed headers include `List-Unsubscribe`, `List-Unsubscribe-Post`, `Message-ID`, `In-Reply-To`, `References`, `Auto-Submitted`, `X-*`.
   - Reject CR (`\r`), LF (`\n`), and NUL (`\0`) across `subject`, `from`/`to`/`cc`/`bcc`/`replyTo` addresses and display names, `attachment.filename`, `attachment.contentType`, `attachment.contentId`, `tags` keys/values, and all custom `headers` keys/values → `failed` (`header_injection`, `preHandoff: true`, `rejectedBy: 'local'`).
2. **ASCII/Punycode Address Policy (Phase 1):** Local-parts MUST be printable ASCII (`SMTPUTF8` deferred); IDN domains MUST be punycode ASCII (`xn--...`). Malformed addresses or RFC 2606 `.invalid` domains fail pre-handoff with `invalid_recipient`.
3. **Verified `fromDomain` Guard:** All adapters accept `verifiedFromDomains: readonly string[]` (required unless `allowUnverifiedFromDomain: true` is explicitly passed); mismatched `from.email` domains fail pre-handoff with `from_domain_unverified`.
4. **Attachment Size Cap:** `DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES = 10 * 1024 * 1024` (10 MiB total decoded payload across all attachments, configurable lower per adapter/tenant). Exceeding cap returns `failed` (`attachment_too_large`, `preHandoff: true`, `rejectedBy: 'local'`, `actualBytes`, `maxBytes`).
5. **Optional Pre-Handoff Suppression Check:** When an adapter is constructed with `suppressionCheck`, it is invoked for every recipient before contacting the provider (skipped when `sensitivity === 'auth_secret'`); suppressed recipients fail pre-handoff with `failed` (`suppressed_recipient`, `preHandoff: true`, `rejectedBy: 'local'`).
6. **Pre-Handoff Expiry:** If `expiresAt` is set and `clock.now() >= expiresAt`, fails pre-handoff with `failed` (`expired_before_handoff`, `preHandoff: true`, `rejectedBy: 'local'`).

#### Email Adapters

1. **Pure-Deno TLS SMTP (`@netscript/channel-email/smtp`):**
   - Implemented directly over `Deno.connectTls` (`security: 'implicit_tls'`, e.g. port `465`) and `Deno.connect` + `Deno.startTls` (`security: 'starttls'`, e.g. ports `587`/`2525`) with **zero npm runtime dependencies** and an injectable `SmtpSocketConnector` for deterministic testing.
   - **TLS-only default:** Production `createSmtpEmailTransport` refuses plaintext SMTP (`invalid_config` / `tls_required`), verifies server certificate & hostname via `Deno.startTls(conn, { hostname })` / `Deno.connectTls({ hostname, port })` with zero insecure opt-out, **strictly discards any buffered plaintext bytes prior to `220 Ready to start TLS`** (preventing STARTTLS plaintext command injection), and requires a fresh `EHLO` after TLS upgrade before `AUTH PLAIN`/`AUTH LOGIN`. Unencrypted localhost SMTP is exposed ONLY in `@netscript/channel-email/testing` (`createLoopbackSmtpEmailTransport`).
   - **RFC 5321/5322 Canonicalization & Anti-Smuggling:**
     - Every line break in `text`/`html` is normalized (`\r\n`, bare `\r`, bare `\n` → `\r\n`) BEFORE transfer-encoding and dot-stuffing, preventing `\n.\n` SMTP smuggling.
     - `text/plain` and `text/html` MIME parts use `Content-Transfer-Encoding: quoted-printable` (lines strictly `<= 76` octets, well below RFC 5321's 998-octet ceiling); attachments use `base64` (76-char CRLF-wrapped lines); non-ASCII `Subject` and display names use RFC 2047 UTF-8 B/Q encoding.
     - **`Bcc` isolation:** `bcc` addresses appear ONLY in SMTP `RCPT TO` commands and NEVER inside RFC 5322 `DATA` headers.
     - **Deterministic `Message-ID`:** If caller omits `Message-ID`, derives `<${sha256Hex(idempotencyKey).slice(0, 32)}@${fromDomain}>` so retries and relay logs remain correlatable (and returns it as `clientMessageId` on `ambiguous`).
     - **All-or-nothing multi-recipient `RCPT TO`:** If any `RCPT TO` returns `4xx`/`5xx`, the adapter sends `RSET` and aborts before `DATA`, returning `transient_error` (`smtp_tempfail`) or `failed` (`provider_rejected`) with `preHandoff: true` — preventing silent partial delivery.
   - **Per-Phase Timeouts:** `connectTimeoutMs` (default `10_000`), `commandTimeoutMs` (default `15_000`), `dataTransferTimeoutMs` (default `60_000` for up to 10 MiB attachments), and `postDataReplyTimeoutMs` (default `30_000` per RFC 5321 §4.5.3.2.6), intersected with any caller `AbortSignal`.
   - **Exact SMTP Outcome Boundaries:**
     - Disconnect/timeout/abort **before** writing the final `\r\n.\r\n` terminator → `transient_error` (`network_pre_handoff`, `preHandoff: true`, `rejectedBy: 'local'`).
     - `4xx` reply before or after `.` → `transient_error` (`smtp_tempfail`, `preHandoff: true`, `rejectedBy: 'provider'`).
     - `5xx` reply (`535` → `invalid_config/auth_failed`; `550`–`554` → `failed/provider_rejected`, `preHandoff: true`, `rejectedBy: 'provider'`).
     - `250` reply after `.` → `provider_accepted` (`providerMessageId: messageId`, `smtpCode: 250`).
     - Disconnect/timeout/abort **after** writing `\r\n.\r\n` before receiving a complete reply → `ambiguous` (`smtp_post_data_disconnect`, `preHandoff: false`, `retryPolicy: 'manual_or_webhook_only'`, `clientMessageId: messageId`).
   - `getMessageStatus` returns `{ provider: 'smtp', providerMessageId, status: 'unsupported' }`.
   - `capabilities`: `{ providerIdempotencyKey: false, statusReadback: false, signedWebhooks: false }`.

2. **Resend HTTP v1 (`@netscript/channel-email/resend`):**
   - `POST https://api.resend.com/emails`, `Authorization: Bearer <secret>`, `Idempotency-Key: <message.idempotencyKey>`, `redirect: 'error'`, 64 KiB cap, injectable `fetch`.
   - `capabilities`: `{ providerIdempotencyKey: true, idempotencyWindow: Temporal.Duration.from({ hours: 24 }) /* confirm in Slice 1 */, statusReadback: true, signedWebhooks: true }`.
   - Status mapping: `403` domain-not-verified → `invalid_config` (`misconfigured_sender`), other `401`/`403` → `invalid_config` (`auth_failed`), `429` daily/monthly quota → `transient_error` (`quota_exhausted`, `holdScope: 'tenant_provider'`), `429` rate limit → `transient_error` (`rate_limited`, parsed `Retry-After`), `409` → split into `failed` (`idempotency_payload_mismatch`) vs `transient_error` (`idempotency_in_flight`) vs `ambiguous` (`conflict_unverified`), `5xx`/post-write abort → `ambiguous` (`same_idempotency_key_only`, `idempotencyWindow: PT24H`).
   - `getMessageStatus` queries `GET https://api.resend.com/emails/{encodeURIComponent(id)}` and normalizes `last_event`.

3. **Bird Platform API v1 Email (`@netscript/channel-email/bird`):**
   - Regional host (`region: 'eu1'` verified live → `https://eu1.platform.bird.com`; other regions configurable via allowlisted `*.platform.bird.com` host; legacy `api.bird.com` rejected at construction).
   - `Authorization: Bearer <secret>`, `POST /v1/email/messages`, `Idempotency-Key` header; parses `id` or `data.id` on `202` *(exact Bird Email payload schema, `200` vs `202`, `GET /v1/email/messages/{id}` status endpoint, and `429` `Retry-After` header are flagged in Unresolved Questions for confirmation against Bird v1 docs / `eu1` probe in Slice 1)*.
   - Verified Bird status mapping: `421` → `invalid_config` (`wrong_region`), `401`/`403` → `invalid_config` (`auth_failed`), `402` → `transient_error` (`wallet_exhausted`, `holdScope: 'tenant_provider'`, `preHandoff: true`), `429` → `transient_error` (`rate_limited`), `400`/`422` → `failed` (`provider_rejected`), `5xx`/post-write abort → `ambiguous` (`same_idempotency_key_only`).
   - Bird SMTP (`eu1.smtp.bird.com`, 587/2525 STARTTLS or 465 implicit TLS) uses `@netscript/channel-email/smtp` directly.

#### Email Delivery-Status Webhooks (`@netscript/channel-email/webhooks`)

- **`verifyResendWebhook`:** Verifies Svix `svix-id`, `svix-timestamp`, `svix-signature` (`whsec_...` HMAC-SHA-256 via `crypto.subtle`, constant-time byte compare, default `300s` replay skew tolerance). Because one Resend webhook payload carries `data.to: string[]`, emits **one `EmailDeliveryEvent` per recipient** in `events: readonly EmailDeliveryEvent[]`, each with its keyed HMAC-SHA-256 `recipientDigest` (computed via `digestPepper`) and unique `eventId` (`${svixId}:${index}`). Distinguishes Resend bounce subtype (`Permanent` → `bounced_hard` eligible for suppression vs `Transient` → `bounced_soft` NOT suppressed).
- **`verifyBirdEmailWebhook`:** Verifies Bird HMAC-SHA-256 signature + replay timestamp skew via `crypto.subtle` constant-time compare *(exact Bird header names and payload envelope confirmed against Bird v1 webhook docs in Slice 1; see Unresolved Questions)* and emits normalized `EmailDeliveryEvent[]` with keyed `recipientDigest`.
- **Per-Tenant Routing & Replay Dedupe:** Both verifiers accept a `SecretRef` + `SecretResolver` so hosts can resolve per-tenant webhook secrets from route parameters (`/webhooks/notifications/email/:provider/:tenantKey`) or provider account metadata, and return stable `eventId` values for idempotent replay deduplication.

---

### 4.4 `@netscript/channel-sms` Contract & Adapters (Slice 2)

#### Port, Message, Text/GSM-7 & Webhook Contracts

```ts
export type SmsCategory = 'transactional' | 'otp' | 'marketing';

export type SmsSuppressionScope = 'marketing' | 'notification' | 'transactional';

export type SmsSuppressionCheck = (input: {
  readonly tenantKey?: string;
  readonly phoneE164: string;
  readonly scope: SmsSuppressionScope;
  readonly signal?: AbortSignal;
}) => Promise<boolean>;

export interface SmsMessage {
  readonly idempotencyKey: string;
  readonly tenantKey?: string;
  /** Validated E.164 sender number, verified alphanumeric sender ID (1–11 ASCII alnum w/ >=1 letter), or provider messaging service ID. */
  readonly from: string;
  /** Validated E.164 destination number (`+[1-9][0-9]{6,14}`). */
  readonly to: string;
  readonly text: string;
  /** Required by Bird Platform API v1 (`transactional` | `otp` | `marketing`). */
  readonly category: SmsCategory;
  readonly maxSegments?: number;
  /** When `false`, refuses UCS-2 messages pre-handoff with `encoding_rejected` (default `true`; OTP/strict adapters may default `false`). */
  readonly allowUcs2?: boolean;
  readonly suppressionScope?: SmsSuppressionScope;
  readonly sensitivity?: MessageSensitivity; // default 'standard'
  readonly expiresAt?: Temporal.Instant;
  readonly correlationId?: string;
}

export interface SmsSendOptions {
  readonly signal?: AbortSignal;
}

export interface SmsSegmentAnalysis {
  readonly encoding: 'gsm7' | 'ucs2';
  /** Number of 7-bit septets (GSM-7, counting extension-table chars as 2) or UTF-16 code units (UCS-2). */
  readonly units: number;
  readonly segments: number;
  /** Unique offending characters when `encoding === 'ucs2'` (for authoring diagnostics; never logged with recipient PII). */
  readonly nonGsm7Chars?: readonly string[];
}

export type SmsTransportOutcome = TransportSendOutcome<{
  /** Provisional local segment count at send time (authoritative carrier count comes from `getMessageStatus` or status webhook). */
  readonly segmentCount: number;
  readonly encoding: 'gsm7' | 'ucs2';
}>;

export interface SmsMessageStatusRef {
  readonly tenantKey?: string;
  readonly provider?: string;
  readonly providerMessageId: string;
}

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
  /** Authoritative carrier/provider segment count when reported by the provider. */
  readonly segmentCount?: number;
  readonly updatedAt?: Temporal.Instant;
  readonly reasonCode?: string;
}

/** Optional host/provider number-lookup hook (requested by Garage Booking & RFC B toll-fraud guard; no built-in lookup adapter in Slice 2). */
export interface SmsNumberLookupPort {
  readonly lookup: (
    e164Phone: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<
    | { readonly valid: true; readonly lineType?: 'mobile' | 'landline' | 'voip' | 'unknown'; readonly countryCode?: string }
    | { readonly valid: false; readonly reason: string }
  >;
}

export interface SmsTransportPort {
  readonly provider: string;
  readonly capabilities: TransportCapabilities;
  readonly send: (
    message: SmsMessage,
    options?: SmsSendOptions,
  ) => Promise<SmsTransportOutcome>;
  readonly getMessageStatus: (
    ref: SmsMessageStatusRef,
    options?: SmsSendOptions,
  ) => Promise<SmsMessageStatusResult>;
  readonly health?: (options?: SmsSendOptions) => Promise<TransportHealth>;
}

export interface NormalizeGsm7Options {
  /** Transliterate non-GSM-7 Latin diacritics (`ê`/`î`/`ô`/`û`/`ç` -> `e`/`i`/`o`/`u`/`c`); default `true`. */
  readonly transliterateDiacritics?: boolean;
  /** Map lowercase `ç` (non-GSM-7) to `'c'` (default, readable) or `'Ç'` (GSM-7 `0x09`). */
  readonly lowercaseCedillaPolicy?: 'c' | 'C_cedilla';
}

export interface NormalizeGsm7Result {
  readonly text: string;
  readonly changed: boolean;
  readonly analysis: SmsSegmentAnalysis;
}
```

#### Mandatory SMS Text, GSM-7 & WebOTP Rules (`@netscript/channel-sms/text`)

1. **`validateE164PhoneNumber`:** Strict `^\+[1-9]\d{6,14}$` validation (no spaces, dashes, or control chars).
2. **`validateAlphanumericSenderId`:** Validates `^[A-Za-z0-9]{1,11}$` containing at least one ASCII letter (`[A-Za-z]`).
3. **`normalizeToGsm7` & `analyzeSmsSegments`:**
   - Exact 3GPP TS 23.038 basic table (128 code points, including `é`, `è`, `à`, `ù`, `Ç`, `ä`, `ö`, `ü`, `ß`) + 9-character extension table (`^ { } \ [ ~ ] | €`, 2 septets each).
   - **Boundary-aware multipart counting:**
     - GSM-7: single segment `<= 160` septets; multipart segments pack `<= 153` septets each while **never splitting a 2-septet extension char across a segment boundary** (if 152 septets used and next char costs 2, it starts the next segment).
     - UCS-2: single segment `<= 70` UTF-16 code units; multipart segments pack `<= 67` UTF-16 code units while **never splitting a UTF-16 surrogate pair** across a 67-unit boundary (if 66 units used and next code point is a 2-unit surrogate pair, it starts the next segment).
   - Deterministic normalization: curly quotes `‘’“”` → `'`/`"`, em/en dashes `—`/`–` → `-`, non-breaking/narrow spaces (`\u00A0`, `\u202F`) → `' '`, ellipsis `…` → `...`, ligatures `œ`/`Œ` → `oe`/`OE`; non-GSM-7 lowercase `ç` defaults to `'c'` (or `'Ç'` via `lowercaseCedillaPolicy: 'C_cedilla'`).
   - **Billing accuracy rule:** Local `segmentCount` on `SmsTransportOutcome` is a pre-send guard and provisional estimate; carrier/provider smart-encoding can differ, so **provider-reported `segmentCount`** from `getMessageStatus` or status webhooks is authoritative for billing metering (Ledgerline).
4. **`formatWebOtpSms({ messagePrefix, originHost, code, allowAlphanumericCode? })`:**
   - Formats origin-bound SMS per [WICG WebOTP](https://wicg.github.io/web-otp/) and Apple Domain-Bound Codes: final line is strictly `@${originHost} #${code}` with zero trailing whitespace or punctuation.
   - Validates `originHost` is a lowercase RFC 3986 hostname (no scheme, path, port, whitespace, or `@`) and `code` is `4..8` ASCII digits by default (matching Fresh UI `InputOTP`'s numeric input; `allowAlphanumericCode: true` allows `4..12` ASCII alphanumerics for non-`InputOTP` callers). Returns `{ text, analysis }`.

#### SMS Adapters & Webhooks

1. **Bird Platform API v1 SMS (`@netscript/channel-sms/bird`):**
   - Verified `eu1` host (`https://eu1.platform.bird.com`), `Authorization: Bearer <key>`, rejects legacy `api.bird.com`.
   - `POST /v1/sms/messages` with `{ to, from, text, category }` (**strictly `text`, never `body`**) and `Idempotency-Key` header.
   - Accepts `202` (extracting ID from `id` or `data.id`; missing ID → `ambiguous / unparseable_success_response`).
   - `GET /v1/sms/messages/{encodeURIComponent(id)}` for `getMessageStatus` (reading authoritative segment count when provided).
   - `402` → `transient_error` (`wallet_exhausted`, `holdScope: 'tenant_provider'`, `preHandoff: true`), `421` → `invalid_config` (`wrong_region`), `401`/`403` → `invalid_config` (`auth_failed`), `429` → `transient_error` (`rate_limited`), `400`/`422` → `failed` (`provider_rejected`), `5xx`/post-write abort → `ambiguous` (`same_idempotency_key_only`).
   - `capabilities`: `{ providerIdempotencyKey: true, statusReadback: true, signedWebhooks: true }`.
2. **Twilio REST SMS (`@netscript/channel-sms/twilio`):**
   - `POST https://api.twilio.com/2010-04-01/Accounts/{accountSid}/Messages.json` (HTTP Basic via `SecretRef`, `From` or `MessagingServiceSid`, `To`, `Body`, optional `StatusCallback`).
   - **Complete Twilio Error Mapping:**
     - `401`/`403` → `invalid_config` (`auth_failed`).
     - `429` → `transient_error` (`rate_limited`, parsed `Retry-After`).
     - Twilio error `21211` (invalid `To` number) → `failed` (`invalid_recipient`, `preHandoff: true`, `rejectedBy: 'provider'`).
     - Twilio error `21610` (recipient previously replied `STOP`) → `failed` (`suppressed_recipient`, `preHandoff: true`, `rejectedBy: 'provider'`).
     - Twilio error `21408` (geo-permission disabled) or `21606` (invalid `From`) → `invalid_config` (`misconfigured_sender`, `rejectedBy: 'provider'`).
     - Other `4xx` → `failed` (`provider_rejected`, `preHandoff: true`, `rejectedBy: 'provider'`); `5xx` / post-write abort → `ambiguous` (`retryPolicy: 'manual_or_webhook_only'` because Twilio does not honor `Idempotency-Key` and returns no SID on timeout!).
   - `num_segments` may be unset/null on initial `201` accept; adapter returns local `analyzeSmsSegments().segments` on `send()` and reads authoritative `num_segments` on `getMessageStatus` (`GET .../Messages/{Sid}.json`) and status callback webhooks.
   - `capabilities`: `{ providerIdempotencyKey: false, statusReadback: true, signedWebhooks: true }`.
3. **SMS Webhooks (`@netscript/channel-sms/webhooks`):**
   - **`verifyBirdSmsWebhook`:** HMAC-SHA-256 + timestamp skew window *(header/payload schema confirmed in Slice 2)*; emits `SmsDeliveryEvent[]` with keyed `recipientDigest` and optional `segmentCount`.
   - **`verifyTwilioWebhook`:** Standard `X-Twilio-Signature` HMAC-SHA-1 over exact canonical URL + lexically sorted POST form parameters via `crypto.subtle` constant-time compare. Explicitly documents that signature verification requires the **account `AuthToken`** (even when REST sending uses an API Key SID + Secret). Handles BOTH **status callbacks** (`MessageStatus`: `queued`, `sent`→`provider_accepted`, `delivered`, `undelivered`, `failed`, with `NumSegments` when present) AND **inbound opt-out webhooks** (`OptOutType === 'STOP'` or `Body` matching standard STOP keywords → `type: 'opt_out'`, since Twilio delivers STOP opt-outs on inbound webhooks rather than status callbacks). Accepts an optional `seenEventIds` replay-dedupe hook alongside `eventId` (`${MessageSid}:${MessageStatus}`).

---

### 4.5 Layer 2 — Notification Channel Bridges (`@netscript/plugin-notifications-core` & `plugins/notifications`)

#### 4.5.1 Discriminated Outbox Intent Model, Processor Path, KV Codec v2, PG DDL & Erasure

RFC 0020's `DeliveryIntentRecord` was push-binding-centric (`bindingId`, `endpointId`, `endpointGeneration`, `payload: PushProjection`, `urgency`). To support `email` and `sms` cleanly without colliding with push binding checks in `processor.ts`:

```ts
/** Common lease-fenced delivery intent fields shared by all durable outbox channels. */
export interface BaseDeliveryIntentRecord {
  readonly schemaVersion?: 1 | 2;
  readonly deliveryId: string;
  readonly notificationId: string;
  readonly idempotencyKey: string;
  readonly tenantKey: string;
  readonly recipientKey: string;
  readonly provider: string;
  readonly correlationId?: string;
  readonly expiresAt: Temporal.Instant;
  readonly respectQuietHours: boolean;
  readonly respectTenantSchedule: boolean;
  readonly deferOutsideWindow: boolean;
  readonly allowAmbiguousRetry: boolean;
  readonly status: DeliveryIntentStatus;
  readonly attemptVersion: number;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly leaseToken?: string;
  readonly leaseExpiresAt?: Temporal.Instant;
  readonly nextAttemptAt: Temporal.Instant;
  readonly lastOutcome?: DeliveryOutcome;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** Discriminated durable delivery intent: push (binding-pinned) vs email/sms (recipient-resolved). */
export type DeliveryIntentRecord =
  | (BaseDeliveryIntentRecord & {
    readonly channel?: 'push'; // omitted on legacy v1 rows -> defaults to 'push'
    readonly bindingId: string;
    readonly bindingVersion: number;
    readonly endpointId: string;
    readonly endpointGeneration: number;
    readonly credentialVersion: string;
    readonly payload: PushProjection;
    readonly urgency: PushUrgency;
    readonly collapseKey?: string;
    readonly transitSkewAllowanceSeconds: number;
  })
  | (BaseDeliveryIntentRecord & {
    readonly channel: 'email';
    readonly recipientOwner:
      | { readonly type: 'principal'; readonly principalId: string; readonly sessionId?: string }
      | { readonly type: 'capability'; readonly capabilityScope: string; readonly grantId: string };
    /** Rendered text/html/subject (cleared upon terminal/accepted settlement; NO inline Uint8Array attachments in Slice 1). */
    readonly channelPayload?: EmailProjection;
    readonly clientMessageId?: string;
  })
  | (BaseDeliveryIntentRecord & {
    readonly channel: 'sms';
    readonly recipientOwner:
      | { readonly type: 'principal'; readonly principalId: string; readonly sessionId?: string }
      | { readonly type: 'capability'; readonly capabilityScope: string; readonly grantId: string };
    readonly channelPayload?: SmsProjection;
  });
```

- **No inline attachments in Layer 2 (Slice 1):** `EmailProjection` carries `{ subject, text, html?, replyTo?, headers?, tags? }` — NO `Uint8Array` attachments (KV caps values at 64 KiB; binary attachments belong on Layer 1 direct calls or a future delivery-time `attachmentRef`).
- **Mandatory resolve-at-delivery PII policy:** Raw recipient email addresses and phone numbers are **NEVER** stored in `DeliveryIntentRecord` (KV or PostgreSQL). At delivery time, `createNotificationProcessor` resolves the recipient's live address via `RecipientChannelAddressResolverPort`.
- **Payload scrubbing & erasure:** Upon settling an email/SMS intent into `accepted` or `terminal`, `channelPayload` is scrubbed (`undefined`) so subject/body PII is not retained in outbox rows beyond active delivery. On `eraseRecipient(scope)`, `NotificationOutboxStorePort.cancelPendingForRecipient(tenantKey, recipientKey)` cancels all pending/deferred push, email, and SMS intents and clears their `channelPayload` atomically.
- **KV Codec v2 (`packages/plugin-notifications-core/src/adapters/kv/codecs.ts`):** Legacy v1 push rows deserialize with `channel: 'push'` and `recipientKey` derived if absent. Enqueueing any intent writes an additional pending recipient index key `['ns_notif', 'outbox_rcpt', tenantKey, recipientKey, deliveryId]` cleaned up on settlement and used by `cancelPendingForRecipient`.
- **PostgreSQL Additive DDL (`packages/plugin-notifications-core/src/adapters/postgres/schema.ts`):**
  ```sql
  ALTER TABLE <outbox> ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'push';
  ALTER TABLE <outbox> ADD COLUMN IF NOT EXISTS recipient_key TEXT;
  ALTER TABLE <outbox> ALTER COLUMN binding_id DROP NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_<prefix>outbox_recipient_pending
    ON <outbox> (tenant_key, recipient_key) WHERE status IN ('pending', 'deferred');
  CREATE TABLE IF NOT EXISTS <suppressions> (
    tenant_key TEXT NOT NULL,
    channel TEXT NOT NULL,
    scope TEXT NOT NULL,
    address_digest TEXT NOT NULL,
    reason TEXT NOT NULL,
    provider TEXT,
    provider_message_id TEXT,
    occurred_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (tenant_key, channel, scope, address_digest)
  );
  ```
- **Address-Channel Processor Execution Path (`processor.ts`):**
  When `intent.channel === 'email' || intent.channel === 'sms'`:
  1. Check archived-notification guard (`#2908`) and `expiresAt`.
  2. Verify live recipient authority via `RecipientAuthorityVerifierPort.verifyRecipientAuthority(intent.recipientOwner, now, signal)` (optional extension on `TargetAuthorityVerifierPort` — no push `NotificationBindingRecord` required; fails closed to `suppressed/session_or_grant_expired` or `authority_unavailable`).
  3. Resolve recipient address via `RecipientChannelAddressResolverPort.resolveAddress(intent.tenantKey, intent.recipientOwner, intent.channel, signal)`: missing → `suppressed/address_unavailable`; unverified when `requireVerifiedAddress !== false` → `suppressed/address_unverified`.
  4. Check `NotificationSuppressionStorePort.isSuppressed({ tenantKey, channel, scope: 'notification', addressDigest: hmacDigest })` → if suppressed, settle terminal as `suppressed/recipient_suppressed`.
  5. Evaluate quiet hours (when `intent.recipientOwner.type === 'principal' && intent.respectQuietHours`) and tenant staffed hours (`intent.respectTenantSchedule`).
  6. Check tenant/provider wallet hold (`holdScope: 'tenant_provider'`) and scoped circuit breaker `(channel, provider, tenantKey)`. If wallet-held, defer to hold expiry **without incrementing `attemptCount`** (if `expiresAt` passes while held, settle `suppressed/ttl_expired`).
  7. Check `NotificationRateBudgetPort`.
  8. Transition `leased → sending` atomically, derive a bounded 64-char ASCII idempotency key `sha256Hex(`${tenantKey}:${channel}:${recipientKey}:${intent.idempotencyKey}`)` (guarantees `<= 255` chars even for long topic fan-out keys!), invoke the registered channel adapter, map outcome, scrub `channelPayload` on settlement, and append a redacted `DeliveryLedgerEntry`.

#### 4.5.2 Per-Channel Quiet Hours & Deferral Defaults

| Channel | Default `respectQuietHours` | Default `deferOutsideWindow` | Rationale |
| --- | :---: | :---: | --- |
| `push` | `true` | `false` | Preserves RFC 0020 behavior verbatim (clamps TTL / suppresses late wake). |
| `email` | `false` | `true` (when opted into quiet hours) | Emails do not wake sleeping devices; opting a category/dispatch into quiet hours defers to the next open window rather than dropping silently. |
| `sms` | `true` | `true` | SMS wakes phones like push, so default behavior defers until the next open window rather than dropping silently. |

#### 4.5.3 Exact `TransportSendOutcome` → `DeliveryOutcome` Mapping & `DeliveryOutcome` Deltas

Required additive deltas to `DeliveryOutcome` (`packages/plugin-notifications-core/src/domain/delivery/types.ts`):
- On `accepted`: make `httpStatus?: number` and `relayOrigin?: string` optional; add optional `smtpCode?: number`, `segmentCount?: number`, `encoding?: 'gsm7' | 'ucs2'`.
- On `transient_error`: add optional `holdScope?: 'message' | 'tenant_provider'` and `smtpCode?: number`.
- On `ambiguous_outcome.reasonCode`: widen union with `'http_408' | 'http_5xx' | 'smtp_post_data_disconnect' | 'unparseable_success_response' | 'conflict_unverified' | 'unknown_transport_status'`; add optional `retryPolicy` and `clientMessageId`.
- On `suppressed.reason`: widen union with `'recipient_suppressed' | 'address_unavailable' | 'address_unverified' | 'provider_wallet_hold'`.
- On `DeliveryLedgerEntry`: add optional `providerMessageId?: string` and `segmentCount?: number` (ledger remains strictly append-only; delivery webhooks append correlated status events and update `NotificationSuppressionStorePort`, never mutating prior ledger rows).

| Layer 1 `TransportSendOutcome` | Layer 2 `DeliveryOutcome` | Outbox Transition |
| --- | --- | --- |
| `provider_accepted` | `accepted` (`providerMessageId`, `httpStatus?`, `smtpCode?`, `segmentCount?`, `encoding?`) | `accepted` (scrub `channelPayload`) |
| `transient_error` (`rate_limited`) | `rate_limited` (`httpStatus: 429`, `retryAfter?`) | Retry w/ backoff (same key) |
| `transient_error` (`wallet_exhausted` / `quota_exhausted`) | `transient_error` (`reasonCode`, `holdScope: 'tenant_provider'`, `retryAfter?`) | Defer under scoped tenant/provider hold **without incrementing `attemptCount`** (expires cleanly at `expiresAt`) |
| `transient_error` (`idempotency_in_flight` / `smtp_tempfail` / `network_pre_handoff` / `provider_unavailable`) | `transient_error` (`reasonCode`, `retryAfter?`, `httpStatus?`, `smtpCode?`) | Retry w/ backoff (same key) |
| `failed` (`suppressed_recipient`) | `suppressed` (`reason: 'recipient_suppressed'`) | `terminal` |
| `failed` (`expired_before_handoff`) | `suppressed` (`reason: 'ttl_expired'`) | `terminal` |
| `failed` (`attachment_too_large`) | `payload_too_large` (`actualBytes`, `maxBytes`) | `terminal` |
| `failed` (`invalid_recipient` / `provider_rejected` / `policy_rejected` / `idempotency_payload_mismatch`) | `invalid_target` (`attribution: 'target'`, `reasonCode`) | `terminal` |
| `failed` (`segment_limit_exceeded` / `encoding_rejected` / `header_injection` / `invalid_sender_id`) | `invalid_target` (`attribution: 'payload'`, `reasonCode`) | `terminal` |
| `failed` (`from_domain_unverified`) | `invalid_config` (`attribution: 'credential'`, `reasonCode`) | `terminal` + breaker |
| `invalid_config` (`*`) | `invalid_config` (`attribution: 'credential'`, `reasonCode`) | `terminal` + breaker |
| `ambiguous` (`*`) | `ambiguous_outcome` (`reasonCode`, `retryPolicy`, `clientMessageId?`) | Quarantine in `ambiguous`. Retry under same key ONLY when `outcome.retryPolicy === 'same_idempotency_key_only' && intent.allowAmbiguousRetry && now < createdAt + idempotencyWindow`. NEVER auto-fail over; `'manual_or_webhook_only'` never auto-retries. |
| Unknown future Layer 1 status | `ambiguous_outcome` (`reasonCode: 'unknown_transport_status'`) | Quarantine in `ambiguous` |

#### 4.5.4 Forward-Compatible Structural Bridges (`@netscript/plugin-notifications-core/channels`)

To prevent Layer 1 `reasonCode` additions from breaking compilation against an older `@netscript/plugin-notifications-core` under non-bivariant arrow properties:
- `EmailTransportLike` and `SmsTransportLike` accept `reasonCode: string` (open string) and map unrecognized future statuses conservatively to `ambiguous_outcome` (`unknown_transport_status`).
- A workspace compile-time type-test asserts `EmailTransportPort` is assignable to `EmailTransportLike` and `SmsTransportPort` is assignable to `SmsTransportLike`.
- `channelAdapters` on `CreateNotificationGatewayOptions` and `CreateNotificationProcessorOptions` takes `readonly RegisteredChannelAdapter[]` where `type RegisteredChannelAdapter = EmailChannelAdapter | SmsChannelAdapter` (non-generic discriminated union, avoiding contravariant generic array conflicts). **At most one adapter per channel** (`'email'` / `'sms'`) is permitted; duplicate channels throw at construction (per-tenant provider selection lives inside `createTenantEmailRouter` / `createTenantSmsRouter`).

#### 4.5.5 Complete `contracts/v1` Wire Schema & Preferences Inventory

Every closed `['in_app', 'push']` schema in `packages/plugin-notifications-core/src/contracts/v1/schemas.ts` is updated consistently:
1. `WireInboxItemSchema.deliveredChannels` → `z.array(z.enum(['in_app', 'push', 'email', 'sms']))`.
2. `PreferencesOutputSchema.channels` & `.categories` → `{ in_app: z.boolean(), push: z.boolean(), email: z.boolean().optional(), sms: z.boolean().optional() }` (populated for channels declared on the active contract).
3. `UpdatePreferencesInputSchema.channels` & `.categories` → `{ in_app: z.boolean().optional(), push: z.boolean().optional(), email: z.boolean().optional(), sms: z.boolean().optional() }` so legacy clients sending `{ in_app, push }` remain valid AND new clients sending `email`/`sms` are preserved (never stripped!).
4. `ListLedgerInputSchema.channel` & `ListLedgerOutputSchema.entries[].channel` → `z.enum(['in_app', 'push', 'email', 'sms'])` (plus optional `providerMessageId` and `segmentCount` on output entries).
5. `DispatchInputSchema.channels` → `z.array(z.enum(['in_app', 'push', 'email', 'sms'])).optional()`.

**Consistent Missing-Key Preference Semantics (matching existing `gateway.ts:531`):**
- When a channel key (`email` or `sms`) is absent in a persisted `InboxPreferencesDocument` (e.g. a legacy v1 record containing only `{ in_app, push }`), it is treated as **no explicit opt-out** (`!== false`), preserving exact parity with `gateway.ts:531`:
  - Default channel set still comes from `category.defaultChannels` (so existing categories with `defaultChannels: ['in_app', 'push']` never start emailing users unexpectedly).
  - An explicit `dispatch({ channels: ['email'] })` is suppressed ONLY if `globalMuted === true`, `channels.email === false`, or `categories[cat].email === false`.
- **Locale Resolution Precedence (preserving `gateway.ts:487`):** `input.locale ?? storedPreferences.locale ?? channelAddressResolver.locale ?? tenantDefaultLocale` (explicit dispatch locale wins, then the user's explicit notification preference, then the directory/record locale `#2911`, then tenant default).

---

### 4.6 Conformance Testing Kits (`./testing`)

- **`verifyEmailTransportConformance(factory)`:** Verifies required `idempotencyKey`, RFC 5322 `ftext` + case-insensitive forbidden headers + CR/LF/NUL rejection across all fields, `.invalid` refusal (`preHandoff: true`, `rejectedBy: 'local'`), `verifiedFromDomains` enforcement, attachment size cap (`actualBytes`, `maxBytes`), `expiresAt` pre-handoff refusal, `402` (`wallet_exhausted`, `holdScope: 'tenant_provider'`), `409` payload-mismatch vs in-flight vs unverified, `421` (`wrong_region`), `429` `Retry-After`, `301`/`302`/`307`/`308` redirect trap (`0` redirected requests), 64 KiB cap, pre-write abort (`network_pre_handoff`) vs post-write abort (`ambiguous`), zero provider failover on `ambiguous`, zero raw secret/email/body leakage in errors/outcomes, and `sensitivity: 'auth_secret'` capture redaction.
- **`verifySmsTransportConformance(factory)`:** Verifies E.164 validation, alphanumeric sender ID (1–11 ASCII alnum w/ >=1 letter), GSM-7 normalization (`ê`, `—`, `œ`, `ç` policy, nbsp) + extension-table boundary splitting (`152+2` → 2 segments) + UCS-2 surrogate-pair boundary splitting (`66+2` → 2 segments), `allowUcs2: false` (`encoding_rejected`), `maxSegments` (`segment_limit_exceeded`), WebOTP `@host #code` formatting, Bird `text` (never `body`) & `Idempotency-Key` wire contract, Twilio `21211`/`21610`/`21408` + `X-Twilio-Signature` + inbound `STOP` opt-out, `402`/`421`/`429`/redirect/64 KiB/ambiguous invariants, and keyed HMAC-SHA-256 redaction.

---

## Drawbacks

1. **Two new JSR packages to provision and maintain:** `@netscript/channel-email` and `@netscript/channel-sms` require one-time JSR package creation and GitHub OIDC workflow linking before canary publication, plus ongoing maintenance against Resend, Bird, and Twilio APIs.
2. **In-house pure-Deno SMTP client (~450–550 LoC):** Requires rigorous adherence to RFC 5321/5322/3207/4954 (STARTTLS buffer discard, line canonicalization before dot-stuffing, quoted-printable/base64 MIME, multiline reply parsing, per-phase timeouts). Mitigated by scoping to outbound TLS relay submission and testing against both deterministic `SmtpSocketConnector` fixtures and a real local SMTP sink.
3. **Small shared type surface (~70 LoC) across both transport packages:** Keeping `@netscript/channel-email` and `@netscript/channel-sms` independent avoids introducing a 3rd micro-package, at the cost of verifying structural alignment via workspace type-tests.

---

## Rationale and Alternatives

| Alternative | Why Considered | Why Rejected (or Deferred) |
| --- | --- | --- |
| **Tie Email/SMS adapters directly to `NotificationChannelAdapterPort`** | Smaller initial API surface (`#2892`'s original sketch). | Rejected by all three consumers: blocks Better-Auth passwordless sign-in, Ledgerline non-principal billing mail, and Garage Booking account-free customer messages from adopting the transports. |
| **One package per provider (`@netscript/email-smtp`, `@netscript/email-resend`, `@netscript/email-bird`, `@netscript/sms-bird`, `@netscript/sms-twilio`)** | Matches `@netscript/push-webpush` / `@netscript/push-fcm` per-provider split. | Push protocols are self-contained cryptographic stacks (RFC 8291 VAPID vs FCM OAuth2 RS256); email/SMS HTTP adapters are thin ~180 LoC fetch clients sharing one port, validator, MIME/GSM-7 engine, and conformance kit. Shipping 2 packages with tree-shakeable provider subpaths (`./smtp`, `./resend`, `./bird`, `./twilio`) avoids provisioning and versioning 5–7 JSR packages while preserving identical tree-shaking. |
| **Type-only JSR import from `plugin-notifications-core` to `@netscript/channel-*` instead of structural bridges** | Direct nominal type reuse without `*Like` interfaces. | Couples `plugin-notifications-core`'s JSR dependency metadata to optional channel packages and breaks forward compatibility when Layer 1 adds a `reasonCode`. Structural `*Like` interfaces with open `reasonCode: string` + workspace assignability tests keep `plugin-notifications-core` standalone and forward-compatible. |
| **Add a 3rd shared package `@netscript/messaging-core`** | Eliminates ~70 LoC of shared outcome/secret-ref types. | Premature micro-package under Doctrine Archetype 2; TypeScript structural typing makes the two outcome unions interoperable directly, and 2 JSR packages are simpler to provision than 3. |
| **Wrap `npm:nodemailer` for SMTP** | Mature Node library. | Pulls heavy Node compatibility shims (`net`, `tls`, `dns`, `fs`, `child_process`), reads ambient `process.env`, uses ambient `Date`, and forced `eis-etl` into a subprocess sandbox. Pure Deno TLS preserves `--allow-net=<relay>:<port>` and zero npm runtime deps. |
| **Automatic live failover on `ambiguous`** | High-availability intuition. | Explicitly prohibited by Garage Booking and `eis-etl`: an `ambiguous` timeout/reset may already have been accepted by Provider A; failing over duplicates customer invoices, booking alerts, or SMS charges. |
| **Ship Slack / Teams / Discord / Telegram / Webhook in this RFC** | Listed in `#2892` long-term scope. | Zero immediate consumer evidence compared to Email & SMS; remains deferred. |

---

## Breaking Changes and Migration

- **Breaking changes for existing runtime applications:** **None** when continuing to use `in_app` and `push` only.
- **Additive TypeScript / Wire Union Widenings (impacting strict exhaustive consumers):**
  - `NotificationChannel` widens from `'in_app' | 'push'` to `'in_app' | 'push' | 'email' | 'sms'`.
  - `DeliveryOutcome` widens `accepted` (`httpStatus?`, `relayOrigin?`), `ambiguous_outcome.reasonCode`, and `suppressed.reason`.
  - `DeliveryIntentRecord` becomes a discriminated union over `channel?: 'push' | 'email' | 'sms'` (legacy v1 push rows without `channel` remain valid).
  - `contracts/v1` output schemas (`WireInboxItemSchema.deliveredChannels`, `ListLedgerOutputSchema.entries[].channel`) widen enum outputs to include `'email'` and `'sms'`; strict older API clients validating closed response enums should upgrade before a server enables `email`/`sms` channels.
  - PostgreSQL schema applies idempotent additive DDL (`ADD COLUMN IF NOT EXISTS`, `ALTER COLUMN binding_id DROP NOT NULL`, `CREATE TABLE IF NOT EXISTS ..._suppressions`).
- **Consumer migration paths:**
  - **Ledgerline (`#173`):** Adopt `@netscript/channel-email` directly for customer billing mail (`createTenantEmailRouter`, PostgreSQL outbox witness, attachment cap, `createCapturingEmailTransport`), Layer 2 `createEmailChannelAdapter` for RFC 0020 operator alerts/digests, and `@netscript/channel-sms` provider-reported `segmentCount` for metered billing.
  - **`eis-etl`:** Replace its subprocess-sandboxed `nodemailer` sender with `@netscript/channel-email/smtp` under native Deno `--allow-net=<smtp-host>:<port>`.
  - **Garage Booking:** Replace custom Bird HTTP/SMTP adapters, GSM-7 normalizer, webhook verifiers, and test sinks with `@netscript/channel-email` and `@netscript/channel-sms`, keeping booking-level consent, erasure, and domain quotas in application code.

---

## Prior Art

- **Standards:** [RFC 5321](https://www.rfc-editor.org/rfc/rfc5321.html) (SMTP), [RFC 5322](https://www.rfc-editor.org/rfc/rfc5322.html) (IMF), [RFC 3207](https://www.rfc-editor.org/rfc/rfc3207.html) (STARTTLS), [RFC 4954](https://www.rfc-editor.org/rfc/rfc4954.html) (SMTP AUTH), [RFC 2047](https://www.rfc-editor.org/rfc/rfc2047.html) (MIME Header Encoding), [RFC 2606](https://www.rfc-editor.org/rfc/rfc2606.html) (`.invalid`), ITU-T E.164, 3GPP TS 23.038 (GSM-7), [WICG WebOTP](https://wicg.github.io/web-otp/) & Apple Domain-Bound Codes (`@host #code`).
- **Provider APIs:** Bird Platform API v1 (`eu1.platform.bird.com/v1/{email,sms}/messages`), Resend HTTP API v1 + Svix webhooks, Twilio Programmable Messaging REST API + `X-Twilio-Signature`.
- **NetScript Precedents:** RFC 0020 (`rfcs/0020-notifications-push-inbox.md`), `@netscript/push-webpush`, `@netscript/plugin-notifications-core/postgres` (`#2902`), `#2908` (archive cancellation), `#2911` (locale outside request).

---

## Phased Delivery & Verification Plan

1. **RFC Ratification:** Review alongside companion RFC [`0000-auth-passwordless-delivery.md`](0000-auth-passwordless-delivery.md) (including consumer review from Ledgerline and Garage Booking) before owner acceptance and RFC numbering.
2. **Slice 1 — Email (`@netscript/channel-email` + Layer 2 email bridge + `#2912`):**
   - Implement `@netscript/channel-email` (`.`, `./validation`, `./routing`, `./smtp`, `./resend`, `./bird`, `./webhooks`, `./testing`), `@netscript/plugin-notifications-core` discriminated outbox intents / KV codec v2 / PG additive DDL / suppression store / `./channels` email bridge / `contracts/v1` schema updates, and `#2912` PG-only service fix.
   - Verify with `verifyEmailTransportConformance`, real loopback TLS SMTP test, Resend/Bird wire/402/409/421/redirect/64 KiB/ambiguous tests, PG atomic `withTransactionClient` + erasure tests, workspace structural assignability tests, `deno task arch:check`, `deno task quality:scan`, and `deno task publish:dry-run`.
   - One-time owner JSR package provisioning + OIDC link for `@netscript/channel-email`, followed by coordinated OIDC canary cut.
3. **Slice 2 — SMS (`@netscript/channel-sms` + Layer 2 SMS bridge):**
   - Implement `@netscript/channel-sms` (`.`, `./text`, `./routing`, `./bird`, `./twilio`, `./webhooks`, `./testing`) and Layer 2 SMS bridge.
   - Verify with `verifySmsTransportConformance`, GSM-7 extension-table & UCS-2 surrogate-pair boundary tests, WebOTP `@host #code` tests, Bird `text`/`Idempotency-Key`/`202`/`402`/`421` & Twilio `21211`/`21610`/`X-Twilio-Signature`/inbound `STOP` tests, `arch:check`, and `publish:dry-run`.
   - One-time owner JSR package provisioning + OIDC link for `@netscript/channel-sms`, followed by coordinated OIDC canary cut.

---

## Unresolved Questions

1. **Exact package names before JSR provisioning:** Confirm `@netscript/channel-email` and `@netscript/channel-sms` (aligned with `#2892` and Garage Booking's request) versus shorter standalone names `@netscript/email` and `@netscript/sms` (since Layer 1's primary surface is standalone transport rather than a notification channel).
2. **Bird `402` idempotency-key caching:** Confirm via live Bird `eu1` probe whether a `402` (wallet empty) response is cached by Bird against `Idempotency-Key` or leaves the key unconsumed for retry after wallet top-up.
3. **Bird Email v1 & Webhook wire details (not yet live-probed in `#2892`):** Confirm against Bird Platform API v1 docs / `eu1` probe before freezing Slice 1/2 adapters: exact `POST /v1/email/messages` JSON body schema, `200` vs `202` response code, `GET /v1/email/messages/{id}` status path, `Retry-After` presence on Bird `429`, available non-`eu1` regional hostnames, and exact Bird webhook HMAC signature headers & payload envelope.
4. **Resend idempotency window & `409` error codes:** Confirm Resend's exact `Idempotency-Key` TTL (documented ~24 h) and distinct `409` error codes for payload mismatch vs concurrent in-flight retry against live Resend API docs in Slice 1.
5. **Local SMTP DKIM signing (`RFC 6376`):** Proposed default is relay-side DKIM in Slice 1 (matching all three consumers), leaving optional local DKIM signing for a future additive option.

---

## Future Possibilities

- **Passwordless Auth Sign-In & Autofill:** Companion RFC [`0000-auth-passwordless-delivery.md`](0000-auth-passwordless-delivery.md) consuming Layer 1 directly for `better-auth` `magicLink`, `emailOTP`, and `phoneNumber` + Fresh UI `InputOTP` WebOTP autofill.
- **Additional Providers & Delivery-Time Attachment Refs:** Postmark, AWS SES (pure WebCrypto SigV4), Mailgun, Vonage, local DKIM signing, and delivery-time `attachmentRef` resolution for Layer 2 notifications.
- **Chat & Outbound Webhook Channels (`#2892` deferred scope):** `@netscript/channel-webhook`, `@netscript/channel-slack`, `@netscript/channel-teams`, `@netscript/channel-discord`, `@netscript/channel-telegram`.
- **Multi-Step Escalation Sagas (`#2893`) & Digest Aggregation (`#2894`):** Composing `in_app` → `push` → `email` → `sms` escalation workflows via `@netscript/plugin-sagas-core` and daily email digests via `@netscript/plugin-workers-core`.
