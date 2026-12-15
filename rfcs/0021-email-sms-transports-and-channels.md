---
rfc: 0021
title: Provider-Neutral Email & SMS Transports and Notification Channel Bridges
status: Accepted
authors: ["@rickylabs"]
created: 2026-12-14
tracking-issue: https://github.com/rickylabs/netscript/issues/2892
target-milestone: Durable Background Work
---

# Provider-Neutral Email & SMS Transports and Notification Channel Bridges

## Summary

This RFC establishes a **two-layer messaging architecture** for Email and SMS in NetScript, extending RFC 0020 (`rfcs/0020-notifications-push-inbox.md`) without coupling non-notification callers to the notification subsystem:

1. **Layer 1 — Standalone, Provider-Neutral Transports (`@netscript/email`, `@netscript/sms`, Archetype 2 — Integration):** Each package exports a standalone transport port (`EmailTransportPort`, `SmsTransportPort`) as its **primary surface** with **zero dependency** on `@netscript/plugin-notifications-core` or `plugins/notifications`. Both packages share one lossless, safety-first send outcome contract (`provider_accepted`, `transient_error`, `failed`, `invalid_config`, `ambiguous`) with explicit `preHandoff` and `rejectedBy` attribution, stable non-secret `routeIdentity`, mandatory caller-supplied `idempotencyKey`, handle-based `getMessageStatus(ref)` status readback, signed delivery-status webhook verifiers with keyed HMAC-SHA-256 recipient digests and hierarchical suppression hooks, injected `SecretResolver` / `SecretRef` credentials (zero ambient `Deno.env` inside adapters), strict PII/secret redaction (including `sensitivity: 'auth_secret'` behavior), per-tenant transport routing, and `./testing` capturing adapters and conformance suites. Slice 1 ships `@netscript/email` (pure-Deno TLS SMTP, Resend HTTP v1, Bird Platform API v1); Slice 2 ships `@netscript/sms` (Bird Platform API v1, Twilio REST, GSM-7 normalizer + boundary-safe segment counter/cap, alphanumeric sender ID validation, optional number-lookup hook, and WICG WebOTP `@host #code` formatting).
2. **Layer 2 — Notification Channel Bridges (`@netscript/plugin-notifications-core` + `plugins/notifications`):** Thin additive bridges compose any `EmailTransportPort` or `SmsTransportPort` onto `NotificationContract` (`NotificationChannel` widened additively to `'in_app' | 'push' | 'email' | 'sms'`), introducing a discriminated push-vs-address-channel outbox intent model, durable `DeliveryRecoveryRecord` route/fingerprint pinning, complete KV journal & erasure fencing, tenant-bound webhook correlation, distributed provider wallet holds, per-channel quiet-hours & archive defaults, deep per-channel preference merging, and complete `DeliveryOutcome` / receipt ledger contracts — while leaving Layer 1 independent for **passwordless auth sign-in** (companion RFC [`0022-auth-passwordless-delivery.md`](0022-auth-passwordless-delivery.md)) and **transactional non-principal mail** (customer invoices, billing reminders, and account-free booking messages).

---

## Motivation

Under NetScript Architecture Doctrine Law 1 (`R-PLUGIN-THIN`), shared infrastructure graduates into `@netscript/*` once multiple independent adopters converge on the same boundary. Three production-track NetScript consumers contributed empirical evidence on `#2892`, and all three converge on the exact same two-layer requirement:

1. **Multi-tenant SaaS billing & operations (e.g., Acme Billing):**
   - Needs the `email` channel on RFC 0020's `NotificationContract` for operator alerts and future daily digests (`#2894`).
   - Simultaneously sends **transactional customer mail** (invoice issued, payment reminders, receipts, checkout and portal links) to a customer's billing contact who has **no principal, no inbox, and no preferences document**.
   - Serves multiple products/workspaces from one deployment, requiring **per-tenant sender identity and per-tenant provider resolution**, **per-recipient language rendering** outside any HTTP request (`#2911`), **PDF attachments with a typed size limit**, **sandbox email/SMS capture** for outbox inspection, **atomic PostgreSQL outbox commit** with business writes (never blindly retrying ambiguous sends), **signed bounce/complaint/receipt webhooks** feeding a readable suppression list, and **provider-reported SMS segment counts** for metered pack billing.
2. **Isolated SMTP relay worker (e.g., Acme ETL):**
   - Hand-built ~420 lines of SMTP + MIME + profile + idempotency glue around pinned `nodemailer`, forced to spawn an isolated child process with a cleared environment and scoped network permission solely to sandbox Node's ambient env/network behavior.
   - Established five concrete production outcome invariants (`sent`, `refused`, `transient`, `permanent`, `delivery-uncertain`), durable pre-handoff claims, secret references in connection profiles, zero raw SMTP server replies or recipient addresses escaping the transport boundary, and zero blind application retries.
3. **Account-free customer booking & appointment application (e.g., Acme Booking — customer-messaging subsystem probed live against Bird `eu1`):**
   - Sends account-free customer Email and SMS where recipients are booking contacts with no user ID, and consent/opt-out/erasure are bound to the booking record — making standalone transport ports a hard adoption prerequisite.
   - Surfaced field-verified Bird `eu1` probe facts and operational invariants:
     - **Regional Platform API v1 host** (`https://eu1.platform.bird.com`, `Authorization: Bearer <key>`, no workspace or channel IDs; legacy `api.bird.com` returns `401`, wrong region returns `421 Misdirected Request`).
     - **Verified SMS wire schema & idempotency:** `POST /v1/sms/messages` requires `{ to, from, text, category }` (`body` returns `422`), uses the `Idempotency-Key` HTTP header, returns `202` with message ID at `id` or `data.id`, and reads status via `GET /v1/sms/messages/{id}`; Email uses `POST /v1/email/messages` (and SMTP at `eu1.smtp.bird.com` on 587/2525 STARTTLS or 465 implicit TLS).
     - **`402` wallet-empty semantics:** HTTP `402` sends nothing and charges nothing — it MUST be held at tenant/provider scope without burning delivery retry budget, never treated as a permanent failure.
     - **Silent UCS-2 segment trap:** A single non-GSM-7 character (curly quote, `œ`, non-breaking space, `ê`) silently drops SMS capacity from 160 to 70 chars/segment and multiplies carrier billing.
     - **No automatic failover on `ambiguous`:** Switching providers or accounts after a timeout or reset risks duplicate delivery when the first provider actually accepted the message.
4. **Passwordless Identity & Access (`@netscript/auth-better-auth`, companion RFC [`0022-auth-passwordless-delivery.md`](0022-auth-passwordless-delivery.md)):**
   - `better-auth`'s `magicLink`, `emailOTP`, and `phoneNumber` plugins take a `send*` callback; NetScript's `@netscript/fresh-ui` `InputOTP` already emits `autoComplete="one-time-code"`. Auth delivery MUST bypass notification preferences and quiet hours, expire quickly, format origin-bound SMS codes (`@host #code`), and keep tokens/OTPs completely out of notification ledgers and telemetry.

---

## Guide-Level Explanation

### 1. Layer 1 — Standalone Transactional Email (Non-Principal Billing Mail & Per-Tenant Routing)

Callers that do not target an inbox principal (such as Acme Billing invoices or Acme Booking customer contacts) import `@netscript/email` directly with zero dependency on `@netscript/plugin-notifications-core`.

```ts
import type { EmailTransportPort } from '@netscript/email';
import {
  createEnvSecretResolver,
  createTenantEmailRouter,
} from '@netscript/email/routing';
import { createBirdEmailTransport } from '@netscript/email/bird';
import { createResendEmailTransport } from '@netscript/email/resend';
import { createSmtpEmailTransport } from '@netscript/email/smtp';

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
    await recordAccepted(invoice.id, outcome.provider, outcome.routeIdentity, outcome.providerMessageId);
    break;
  case 'transient_error':
    // Safe to hold and retry under the SAME idempotencyKey (e.g. 429 or Bird 402 wallet_exhausted).
    await scheduleRetry(invoice.id, outcome.reasonCode, outcome.retryAfter);
    break;
  case 'ambiguous':
    // NEVER fail over to another provider/route or mint a new idempotencyKey.
    // Persist outcome.routeIdentity + outcome.retryPolicy + outcome.idempotencyWindow for safe recovery.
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
import { createEnvSecretResolver } from '@netscript/sms/routing';
import {
  analyzeSmsSegments,
  normalizeToGsm7,
  validateAlphanumericSenderId,
  validateE164PhoneNumber,
} from '@netscript/sms/text';
import { createBirdSmsTransport } from '@netscript/sms/bird';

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
const normalized = normalizeToGsm7('Votre véhicule est prêt — Acme Service', {
  transliterateDiacritics: true,
});
// normalized.text === 'Votre véhicule est pret - Acme Service'
const analysis = analyzeSmsSegments(normalized.text);
// analysis: { encoding: 'gsm7', units: 38, segments: 1 }

const outcome = await sms.send({
  idempotencyKey: `booking-ready:${booking.id}:v1`,
  from: validateAlphanumericSenderId('AcmeService'),
  to: validateE164PhoneNumber(booking.contactPhone),
  text: normalized.text,
  category: 'transactional',
});

if (outcome.status === 'provider_accepted') {
  // Record provisional local segmentCount; reconcile authoritative carrier count from webhook / getMessageStatus.
  await meterProvisionalSmsUsage(booking.tenantKey, outcome.providerMessageId, outcome.segmentCount);
}
```

### 3. Layer 1 — Capturing Sandbox & Signed Webhooks (`./testing`, `./webhooks`)

```ts
import { createCapturingEmailTransport } from '@netscript/email/testing';
import { verifyResendWebhook } from '@netscript/email/webhooks';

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

// Verified webhook events are correlated against the durable message correlation record before
// writing suppressions or appending receipt ledger entries.
const verified = await verifyResendWebhook({
  rawBody: await req.text(),
  headers: req.headers,
  secret: webhookSecretRef,
  digestPepper: suppressionPepperRef,
  secrets,
  now: clock.now(),
  maxSkewSeconds: 300,
});
```

### 4. Layer 2 — Notification Channel Bridges on `NotificationContract`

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
    ops_alerts: { label: 'Operations alerts', defaultChannels: ['in_app', 'email'] },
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
      secrets,
      suppressionStore,
    }),
    createSmsChannelAdapter({
      transport: sms,
      defaultFrom: 'AcmeAlerts',
      digestPepper,
      secrets,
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
| **`@netscript/email`** (`packages/email`) | Archetype 2 — Integration | Standalone `EmailTransportPort`, SMTP/Resend/Bird adapters, signed webhooks, capturing test adapter & conformance suite | Zero `@netscript/plugin-notifications-core` dep; Web Platform / Deno TLS / `@std/*` only (zero npm runtime deps) |
| **`@netscript/sms`** (`packages/sms`) | Archetype 2 — Integration | Standalone `SmsTransportPort`, Bird/Twilio adapters, GSM-7 normalizer & segment counter, WebOTP formatter, signed webhooks, capturing test adapter & conformance suite | Zero `@netscript/plugin-notifications-core` dep; Web Platform / `@std/*` only (zero npm runtime deps) |
| **`@netscript/plugin-notifications-core`** *(additive)* | Archetype 2 — Integration | Widens `NotificationChannel`, adds `email`/`sms` projections, discriminated push/address outbox intents, `./channels` structural bridges, `RecipientChannelAddressResolverPort`, `NotificationSuppressionStorePort`, `NotificationProviderHoldPort`, and updated `contracts/v1` schemas | Structural compatibility with Layer 1 ports (zero JSR package coupling to optional channel packages) |
| **`plugins/notifications`** *(additive)* | Archetype 5 — Plugin Package | Optional host wiring for email/SMS channels, signed webhook `rawRoutes` helpers, `netscript plugin doctor` checks, and redacted DevTools channel counts | Consumes `@netscript/plugin-notifications-core`; optional peer composition with Layer 1 transports |

**Strict Doctrine F-5 Root Export Budgets (`<= 20` symbols per `mod.ts`):**

- **`@netscript/email` root `.` (`mod.ts`) — 16 exports (`<= 20`):**
  `EmailTransportPort`, `EmailMessage`, `EmailAddress`, `EmailAttachment`, `EmailSendOptions`, `EmailTransportOutcome`, `EmailMessageStatusRef`, `EmailMessageStatusResult`, `EmailSuppressionCheck`, `TransportCapabilities`, `TransportHealth`, `TransportClockPort`, `MessageSensitivity`, `SecretRef`, `SecretResolver`, `DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES`.
  - `./validation`: `validateEmailAddress`, `normalizeEmailAddress`, `digestEmailAddress`, `validateEmailHeaders`, `EmailValidationResult`.
  - `./routing`: `createTenantEmailRouter`, `TenantEmailRouter`, `TenantEmailRouterOptions`, `TenantEmailTransportResolver`, `planTransportRecovery`, `TransportRecoveryContext`, `TransportRecoveryDecision`, `withEmailTransportResilience`, `EmailTransportResilienceOptions`, `createEnvSecretResolver`.
  - `./smtp`: `createSmtpEmailTransport`, `SmtpEmailTransportOptions`, `SmtpSocketConnector`, `buildRfc5322MimeMessage`.
  - `./resend`: `createResendEmailTransport`, `ResendEmailTransportOptions`.
  - `./bird`: `createBirdEmailTransport`, `BirdEmailTransportOptions`, `BIRD_EMAIL_REGION_HOSTS`.
  - `./webhooks`: `verifyResendWebhook`, `verifyBirdEmailWebhook`, `EmailWebhookVerifier`, `EmailWebhookVerificationResult`, `EmailDeliveryEvent`, `EmailSuppressionScope`, `EmailSuppressionRecord`, `EmailSuppressionHook`.
  - `./testing`: `createCapturingEmailTransport`, `createLoopbackSmtpEmailTransport`, `verifyEmailTransportCoreConformance`, `verifyHttpEmailTransportConformance`, `verifyEmailTransportConformance`, `CapturingEmailTransport`.

- **`@netscript/sms` root `.` (`mod.ts`) — 16 exports (`<= 20`):**
  `SmsTransportPort`, `SmsMessage`, `SmsCategory`, `SmsSendOptions`, `SmsTransportOutcome`, `SmsMessageStatusRef`, `SmsMessageStatusResult`, `SmsSegmentAnalysis`, `SmsNumberLookupPort`, `SmsSuppressionCheck`, `TransportCapabilities`, `TransportHealth`, `TransportClockPort`, `MessageSensitivity`, `SecretRef`, `SecretResolver`.
  - `./text`: `validateE164PhoneNumber`, `normalizeE164PhoneNumber`, `digestPhoneNumber`, `validateAlphanumericSenderId`, `normalizeToGsm7`, `NormalizeGsm7Options`, `NormalizeGsm7Result`, `analyzeSmsSegments`, `formatWebOtpSms`, `FormatWebOtpSmsInput`, `FormatWebOtpSmsResult`.
  - `./routing`: `createTenantSmsRouter`, `TenantSmsRouter`, `TenantSmsRouterOptions`, `TenantSmsTransportResolver`, `planTransportRecovery`, `TransportRecoveryContext`, `TransportRecoveryDecision`, `withSmsTransportResilience`, `SmsTransportResilienceOptions`, `createEnvSecretResolver`.
  - `./bird`: `createBirdSmsTransport`, `BirdSmsTransportOptions`, `BIRD_SMS_REGION_HOSTS`.
  - `./twilio`: `createTwilioSmsTransport`, `TwilioSmsTransportOptions`.
  - `./webhooks`: `verifyBirdSmsWebhook`, `verifyTwilioWebhook`, `SmsWebhookVerifier`, `SmsWebhookVerificationResult`, `SmsDeliveryEvent`, `SmsSuppressionScope`, `SmsSuppressionRecord`, `SmsSuppressionHook`.
  - `./testing`: `createCapturingSmsTransport`, `verifySmsTransportCoreConformance`, `verifyHttpSmsTransportConformance`, `verifySmsTransportConformance`, `CapturingSmsTransport`.

Every export compiles under `--isolatedDeclarations` and `strictFunctionTypes`, uses readonly arrow-function properties on ports, uses zero `as unknown as` casts, and uses injected `TransportClockPort` (zero ambient `Date.now()` / `new Date()`).

---

### 4.2 Unified Outcome Contract, Idempotency & Status Readback

#### Core Shared Types (Structurally Identical Across Both Transport Packages)

```ts
export type MessageSensitivity = 'standard' | 'auth_secret';

/** Serializable secret reference data (never embeds raw secret strings or functions). */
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

export interface TransportHealth {
  readonly ok: boolean;
  readonly provider: string;
  readonly details?: string;
}

export interface TransportCapabilities {
  /** True when the remote API natively deduplicates retries carrying the same `Idempotency-Key` header. */
  readonly providerIdempotencyKey: boolean;
  /** Verified provider key-retention window (e.g. `PT24H` for Resend). When `undefined`, automatic ambiguous key-retry is prohibited. */
  readonly idempotencyWindow?: Temporal.Duration;
  /** True when `getMessageStatus(ref)` queries remote provider delivery state. */
  readonly statusReadback: boolean;
  /** True when signed delivery-status webhooks are verified and enabled for this provider. */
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
    readonly status: 'provider_accepted';
    readonly provider: string;
    /** Stable non-secret route/account identity (e.g. `resend:api.resend.com:<keyHash8>`, `bird:eu1:<keyHash8>`, `smtp:host:587:<userHash8>`). */
    readonly routeIdentity: string;
    readonly providerMessageId: string;
    readonly idempotencyKey: string;
    readonly acceptedAt: Temporal.Instant;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
    readonly idempotencyReplayed?: boolean;
  } & TExtra)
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
    /**
     * Network/server state is unknown after request bytes may have left the process.
     * INVARIANT: NEVER auto-fail over to another provider or `routeIdentity` and NEVER retry with a new `idempotencyKey`.
     */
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
    /**
     * Per-outcome recovery contract:
     * - `'same_idempotency_key_only'`: provider supports `Idempotency-Key` AND carries a verified `idempotencyWindow`; caller may retry under the exact same key + `routeIdentity` + destination/payload fingerprint before `firstHandoffAt + idempotencyWindow`.
     * - `'reconcile_status_first'`: valid ONLY when `providerMessageId` is present; caller polls `getMessageStatus` before retrying.
     * - `'manual_or_webhook_only'`: no verified idempotency window and no `providerMessageId` (SMTP, Twilio, and Bird until its deduplication window is verified); stays quarantined until webhook receipt or operator resolution.
     */
    readonly retryPolicy:
      | 'same_idempotency_key_only'
      | 'reconcile_status_first'
      | 'manual_or_webhook_only';
    readonly idempotencyWindow?: Temporal.Duration;
    /** Present whenever known on an indeterminate response; REQUIRED when `retryPolicy === 'reconcile_status_first'`. */
    readonly providerMessageId?: string;
    /** Optional client-generated correlation handle (e.g. deterministic RFC 5322 `Message-ID` on SMTP). */
    readonly clientMessageId?: string;
    readonly httpStatus?: number;
  };
```

#### Mandatory Cross-Provider Invariants

1. **Consumer Taxonomy Alignment:**
   - Isolated SMTP relay profile (e.g., Acme ETL): `sent` → `provider_accepted`, `refused` → `failed` (`rejectedBy: 'local'`), `permanent` → `failed` (`rejectedBy: 'provider'`), `transient` → `transient_error`, `delivery-uncertain` → `ambiguous`, config defect → `invalid_config`.
   - Account-free messaging profile (e.g., Acme Booking): `provider_accepted`, `delivered` (exclusively on `MessageStatusResult` and webhook `*DeliveryEvent`, never fabricated by `send()`), `failed` (`preHandoff: true`, `retryable: false`), `transient_error` (`preHandoff: true`, `retryable: true`, including `402` `wallet_exhausted` with `holdScope: 'tenant_provider'`), `ambiguous` (`preHandoff: false`, zero failover, driven by per-outcome `retryPolicy` + `routeIdentity`).
2. **Idempotency & HTTP `409` Semantics:**
   - Every `send()` REQUIRES a non-empty `idempotencyKey` (`1..255` printable ASCII chars; invalid keys fail pre-handoff with `failed / policy_rejected / rejectedBy: 'local'`).
   - HTTP `409` responses map explicitly to:
     - `failed` (`idempotency_payload_mismatch`, `rejectedBy: 'provider'`) when the provider signals a reused key with different payload (e.g. Resend `invalid_idempotent_request`);
     - `transient_error` (`idempotency_in_flight`, `rejectedBy: 'provider'`) when the provider signals a concurrent in-flight request for the same key (e.g. Resend `concurrent_idempotent_requests`);
     - `ambiguous` (`conflict_unverified`) when the `409` body cannot be safely classified.
3. **Default HTTP Status Classification (All HTTP Adapters):**
   - `401` / `403` (unless provider explicitly indicates unverified sender domain → `misconfigured_sender`): `invalid_config` (`auth_failed`).
   - `402`: `transient_error` (`wallet_exhausted`, `holdScope: 'tenant_provider'`).
   - `408`: `ambiguous` (`http_408`).
   - `413`: `failed` (`attachment_too_large`, `rejectedBy: 'provider'`, `actualBytes?` / `maxBytes?` omitted when provider does not report them).
   - `421`: `invalid_config` (`wrong_region`).
   - `429`: `transient_error` (`rate_limited` or `quota_exhausted`, parsed `Retry-After`).
   - Any other `4xx`: `failed` (`provider_rejected`, `preHandoff: true`, `rejectedBy: 'provider'`).
   - Any `5xx` (`500`, `502`, `503`, `504`, etc.): `ambiguous` (`http_5xx`, `preHandoff: false`).
   - Pre-write DNS/TCP/TLS connect error or pre-write abort: `transient_error` (`network_pre_handoff`, `preHandoff: true`, `rejectedBy: 'local'`).
   - Post-write timeout, connection reset, abort, or `2xx` with missing/unparseable provider message ID: `ambiguous` (`preHandoff: false`).
4. **Handle-Based Status Readback (`getMessageStatus`) & `routeIdentity`:**
   - Every transport exposes a non-secret `routeIdentity` (combining provider, host/region, and a truncated SHA-256 of the account/credential ID — never the secret itself!).
   - `getMessageStatus(ref)` takes `{ tenantKey?, provider?, routeIdentity?, providerMessageId }`, allowing multi-tenant routers to route readbacks to the exact tenant transport and fail closed (`status: 'unknown'`, `reasonCode: 'route_mismatch'`) if `ref.provider` or `ref.routeIdentity` disagrees.
5. **Hardened HTTP Defaults & Keyed HMAC-SHA-256 PII Redaction:**
   - `redirect: 'error'`, bounded response reads capped at `64 KiB` (`65_536` bytes), explicit `AbortSignal` (default `10_000 ms` HTTP timeout), strict `Retry-After` parsing (`Temporal.Duration` / `Temporal.Instant`), HTTPS-only default endpoint allowlists, and zero secrets, raw provider replies, recipient addresses, subjects, bodies, or attachments in errors, outcomes, or telemetry.
   - **Canonical Keyed HMAC-SHA-256 Digests:** Both packages export canonical normalizers and keyed digesters (`normalizeEmailAddress` = `trim().toLowerCase()` over validated ASCII/punycode `local@domain`, `digestEmailAddress(email, pepperBytes)`; `normalizeE164PhoneNumber` = validated strict `^\+[1-9]\d{6,14}$`, `digestPhoneNumber(e164, pepperBytes)`) using WebCrypto `HMAC-SHA-256` with a host-owned `digestPepper` `SecretRef` (minimum 32 random bytes; rotation supported by allowing an optional `previousDigestPeppers` list during reads). Suppression stores, webhook verifiers, notification ledgers, and auth audit events all use this exact canonical normalizer + keyed HMAC so digests match byte-for-byte without enabling enumeration over ~10¹⁰ phone numbers.
6. **`sensitivity: 'auth_secret'` Concrete Adapter Behavior:**
   - Disables per-message click/open tracking flags wherever supported by a provider (and documents mandatory tracking-off dedicated auth sender domains for domain-level providers like Resend/Bird/SMTP).
   - Adds `Auto-Submitted: auto-generated` and `X-Auto-Response-Suppress: All` on Email adapters to suppress out-of-office auto-responders echoing auth links/codes.
   - Suppresses optional metadata tags/subjects from adapter debug hooks; documents transparently that external email/SMS relays transiently process payloads under their own retention policies.
   - On `./testing` capturing adapters, redacts `text`/`html`/URLs/codes from inspection results unless constructed with explicit test-only `{ allowInspectAuthSecrets: true }`.
7. **Routing, Pure Recovery Planner & Standalone Resilience (`./routing`):**
   - `createTenantEmailRouter({ resolve, cacheTtlMs? })` and `createTenantSmsRouter({ resolve, cacheTtlMs? })` return a `TenantEmailRouter` / `TenantSmsRouter` (extending `EmailTransportPort` / `SmsTransportPort` with `invalidate(tenantKey: string): void` and `invalidateAll(): void` so credential rotations or verified-domain changes evict cached transports immediately without waiting for `cacheTtlMs`). Neither router EVER fails over on `ambiguous`.
   - **Pure Layer 1 Recovery Decision Function (`planTransportRecovery(outcome, context, now)`):** Stateless, zero-storage pure function encoding the exact §4.5.3 outcome/hold/ambiguous state machine (`accepted` | `retry_after` | `hold_tenant_provider` | `reconcile_status` | `quarantine_ambiguous` | `terminal_failed` | `terminal_invalid_config`) — verifying `routeIdentity` continuity, `requestFingerprint` continuity, `idempotencyRetryDeadline`, `retryPolicy`, and `retryBudgetUsed` preservation. Non-principal Layer 1 callers (e.g. Acme Billing invoices, Acme Booking messages, Acme ETL workers) keep full ownership of their database outbox while sharing one tested recovery decision function.
   - `withEmailTransportResilience` / `withSmsTransportResilience` provide optional `429` pacing and scoped circuit-breaking **for standalone Layer 1 callers only** (Layer 2 MUST NOT stack this wrapper inside `createNotificationProcessor`, which owns RFC 0020's circuit breaker, provider holds, and rate budget).
   - **App-Defined Transports Supported:** Any consumer may implement `EmailTransportPort` or `SmsTransportPort` directly (for example, a durable PostgreSQL-backed sandbox capture transport running inside a deployed sandbox environment) and validate it against the provider-neutral core conformance suite (`verifyEmailTransportCoreConformance` / `verifySmsTransportCoreConformance`).

---

### 4.3 `@netscript/email` Contract & Adapters (Slice 1)

#### Complete Port, Status, Webhook & Suppression Declarations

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
  readonly suppressionScope?: EmailSuppressionScope; // default 'transactional'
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
  readonly routeIdentity?: string;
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
  readonly routeIdentity: string;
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
  /** Keyed HMAC-SHA-256 hex digest of the attributed recipient email, when unambiguously attributable. */
  readonly recipientDigest?: string;
  /** `'exact'` when attributed to a single recipient; `'ambiguous_multi_recipient'` when a multi-recipient bounce lacks per-recipient attribution. */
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
   - Case-insensitive duplicate custom headers (e.g. supplying both `X-Trace` and `x-trace`) fail pre-handoff with `header_injection`.
   - Case-insensitive forbidden override blocklist: `from`, `sender`, `to`, `cc`, `bcc`, `subject`, `date`, `mime-version`, `content-type`, `content-transfer-encoding`, `return-path`, `received`, `dkim-signature`, `reply-to`. Allowed headers include `List-Unsubscribe`, `List-Unsubscribe-Post`, `Message-ID`, `In-Reply-To`, `References`, `Auto-Submitted`, `X-*`.
   - Reject CR (`\r`), LF (`\n`), and NUL (`\0`) across `subject`, `from`/`to`/`cc`/`bcc`/`replyTo` addresses and display names, `attachment.filename`, `attachment.contentType`, `attachment.contentId`, `tags` keys/values, and all custom `headers` keys/values → `failed` (`header_injection`, `preHandoff: true`, `rejectedBy: 'local'`).
2. **ASCII/Punycode Address Policy (Phase 1):** Local-parts MUST be printable ASCII (`SMTPUTF8` deferred); IDN domains MUST be punycode ASCII (`xn--...`). Malformed addresses or RFC 2606 `.invalid` domains fail pre-handoff with `invalid_recipient`.
3. **Verified `fromDomain` Guard:** All adapters accept `verifiedFromDomains: readonly string[]` (required unless `allowUnverifiedFromDomain: true` is explicitly passed); mismatched `from.email` domains fail pre-handoff with `from_domain_unverified`.
4. **Attachment Size Cap:** `DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES = 10 * 1024 * 1024` (10 MiB total decoded payload across all attachments, configurable lower per adapter/tenant). Exceeding cap returns `failed` (`attachment_too_large`, `preHandoff: true`, `rejectedBy: 'local'`, `actualBytes`, `maxBytes`).
5. **Optional Pre-Handoff Suppression Check:** When constructed with `suppressionCheck`, invoked for every recipient before contacting the provider (skipped when `sensitivity === 'auth_secret'`); suppressed recipients fail pre-handoff with `failed` (`suppressed_recipient`, `preHandoff: true`, `rejectedBy: 'local'`).
6. **Pre-Handoff Expiry:** If `expiresAt` is set and `clock.now() >= expiresAt`, fails pre-handoff with `failed` (`expired_before_handoff`, `preHandoff: true`, `rejectedBy: 'local'`).
7. **`EmailMessage.locale` Wire Handling:** When `message.locale` is provided, it is validated against CR/LF/NUL and basic BCP-47 syntax (`^[A-Za-z0-9-]+$`). Pure-Deno SMTP/MIME emits `Content-Language: <locale>` (RFC 3282) unless the caller already supplied `Content-Language` in `headers`; HTTP adapters forward `Content-Language` via custom headers where supported by the provider or preserve `locale` as non-failing metadata without erroring.

#### Email Adapters

1. **Pure-Deno TLS SMTP (`@netscript/email/smtp`):**
   - Implemented directly over `Deno.connectTls` (`security: 'implicit_tls'`, e.g. port `465`) and `Deno.connect` + `Deno.startTls` (`security: 'starttls'`, e.g. ports `587`/`2525`) with **zero npm runtime dependencies** and an injectable `SmtpSocketConnector` for deterministic testing.
   - **TLS-only default:** Production `createSmtpEmailTransport` refuses plaintext SMTP (`invalid_config / tls_required`), verifies server certificate & hostname via `Deno.startTls(conn, { hostname })` / `Deno.connectTls({ hostname, port })` with zero insecure opt-out, **strictly discards any buffered plaintext bytes prior to `220 Ready to start TLS`** (preventing STARTTLS command injection), and requires a fresh `EHLO` after TLS upgrade before `AUTH PLAIN`/`AUTH LOGIN`. Unencrypted localhost SMTP is exposed ONLY in `@netscript/email/testing` (`createLoopbackSmtpEmailTransport`).
   - **RFC 5321/5322 Canonicalization, Folding, Multiline Parsing & Anti-Smuggling:**
     - Every line break in `text`/`html` is normalized (`\r\n`, bare `\r`, bare `\n` → `\r\n`) BEFORE transfer-encoding and dot-stuffing, preventing `\n.\n` SMTP smuggling.
     - `text/plain` and `text/html` MIME parts use `Content-Transfer-Encoding: quoted-printable` (`<= 76` octets/line); attachments use `base64` (76-char CRLF-wrapped); non-ASCII `Subject` and display names use RFC 2047 UTF-8 B/Q encoding; long structured headers are folded cleanly per RFC 5322 §2.2.3 (`<= 78` chars per folded line).
     - Multiline SMTP replies (`XYZ-` continuation lines terminated by `XYZ `) are parsed with strict bounds (`64 KiB` total bytes and `<= 64` continuation lines per reply).
     - **`Bcc` isolation:** `bcc` addresses appear ONLY in SMTP `RCPT TO` commands and NEVER inside RFC 5322 `DATA` headers.
     - **Deterministic `Message-ID`:** If caller omits `Message-ID`, derives `<${sha256Hex(idempotencyKey).slice(0, 32)}@${fromDomain}>` and carries it as `clientMessageId` on `ambiguous`.
     - **All-or-nothing multi-recipient `RCPT TO`:** If any `RCPT TO` returns `4xx`/`5xx`, sends `RSET` and aborts before `DATA` (`preHandoff: true`, `rejectedBy: 'provider'`).
   - **Per-Phase Timeouts:** `connectTimeoutMs` (default `10_000`), `commandTimeoutMs` (default `15_000`), `dataTransferTimeoutMs` (default `60_000`), and `postDataReplyTimeoutMs` (default `30_000`, configurable up to `600_000` — explicitly documented as a deliberate shorter operational default than RFC 5321 §4.5.3.2.6's 10-minute recommendation so worker leases remain bounded).
   - **Exact SMTP Outcome Boundaries (Conservative Terminator-Write Rule):**
     - Disconnect/timeout/abort **strictly before** initiating transmission of the final `\r\n.\r\n` terminator bytes → `transient_error` (`network_pre_handoff`, `preHandoff: true`, `rejectedBy: 'local'`).
     - Any write error, reset, timeout, or abort **during or after** initiating transmission of the final `\r\n.\r\n` terminator (where non-transmission cannot be proven) → `ambiguous` (`smtp_post_data_disconnect`, `preHandoff: false`, `retryPolicy: 'manual_or_webhook_only'`, `clientMessageId: messageId`).
     - `4xx` reply before or after `.` → `transient_error` (`smtp_tempfail`, `preHandoff: true`, `rejectedBy: 'provider'`).
     - `5xx` reply (`535` → `invalid_config/auth_failed`; `550`–`554` → `failed/provider_rejected`, `preHandoff: true`, `rejectedBy: 'provider'`).
     - `250` reply after `.` → `provider_accepted` (`providerMessageId: messageId`, `smtpCode: 250`).
   - `getMessageStatus` returns `{ provider: 'smtp', providerMessageId, status: 'unsupported' }`.
   - `capabilities`: `{ providerIdempotencyKey: false, statusReadback: false, signedWebhooks: false }`.

2. **Resend HTTP v1 (`@netscript/email/resend`):**
   - `POST https://api.resend.com/emails`, `Authorization: Bearer <secret>`, `Idempotency-Key: <message.idempotencyKey>`, `redirect: 'error'`, 64 KiB cap, injectable `fetch`.
   - **Normative Resend Idempotency Mapping (per official [Resend Idempotency Keys documentation](https://resend.com/docs/dashboard/emails/idempotency-keys)):**
     - `capabilities`: `{ providerIdempotencyKey: true, idempotencyWindow: Temporal.Duration.from({ hours: 24 }), statusReadback: true, signedWebhooks: true }`.
     - `409` with `name === 'invalid_idempotent_request'` → `failed` (`idempotency_payload_mismatch`, `preHandoff: true`, `rejectedBy: 'provider'`).
     - `409` with `name === 'concurrent_idempotent_requests'` → `transient_error` (`idempotency_in_flight`, `preHandoff: true`, `rejectedBy: 'provider'`).
     - Unclassified `409` → `ambiguous` (`conflict_unverified`, `retryPolicy: 'same_idempotency_key_only'`, `idempotencyWindow: PT24H`).
   - Other statuses: `403` domain-not-verified → `invalid_config` (`misconfigured_sender`), other `401`/`403` → `invalid_config` (`auth_failed`), `429` daily/monthly quota → `transient_error` (`quota_exhausted`, `holdScope: 'tenant_provider'`), `429` rate limit → `transient_error` (`rate_limited`, parsed `Retry-After`), `5xx`/post-write abort → `ambiguous` (`same_idempotency_key_only`, `idempotencyWindow: PT24H`).
   - `getMessageStatus` queries `GET https://api.resend.com/emails/{encodeURIComponent(id)}`.

3. **Bird Platform API v1 Email (`@netscript/email/bird`):**
   - Regional host (`region: 'eu1'` verified live → `https://eu1.platform.bird.com`; other regions via allowlisted `*.platform.bird.com` host; legacy `api.bird.com` rejected at construction).
   - `Authorization: Bearer <secret>`, `POST /v1/email/messages`, `Idempotency-Key` header; parses `id` or `data.id` on `202`.
   - **Verified Bird Platform API v1 capabilities (`#2915`, verified 2026-12-14):**
     - `capabilities`: `{ providerIdempotencyKey: true, idempotencyWindow: Temporal.Duration.from({ hours: 3 }), statusReadback: true, signedWebhooks: true }` (`BIRD_IDEMPOTENCY_WINDOW = PT3H`, Standard Webhooks `webhook-*` verified by `verifyBirdEmailWebhook`, `409 E01004`/`E01005` + `503 E01033` mapped cleanly).
   - Verified Bird status mapping: `421` → `invalid_config` (`wrong_region`), `401`/`403` → `invalid_config` (`auth_failed`), `402` → `transient_error` (`wallet_exhausted`, `holdScope: 'tenant_provider'`, `preHandoff: true`), `429` → `transient_error` (`rate_limited`), `400`/`422` → `failed` (`provider_rejected`), `5xx`/post-write abort → `ambiguous`.

#### Email Delivery-Status Webhooks (`@netscript/email/webhooks`)

- **`verifyResendWebhook`:** Verifies Svix `svix-id`, `svix-timestamp`, `svix-signature` (`whsec_...` HMAC-SHA-256 via `crypto.subtle`, constant-time compare, default `300s` replay window).
  - **Authoritative Recipient Attribution:** If the bounce/complaint payload identifies a single recipient (or `data.to.length === 1`, which is guaranteed for all Layer 2 notifications), emits `recipientAttribution: 'exact'` with the keyed HMAC-SHA-256 `recipientDigest`. If a Layer 1 multi-recipient message (`data.to.length > 1`) receives a bounce/complaint without a specific bounced-recipient field, emits `recipientAttribution: 'ambiguous_multi_recipient'` with `recipientDigest: undefined` so suppression hooks NEVER suppress innocent co-recipients!
  - Distinguishes Resend bounce subtype (`Permanent` → `bounced_hard` vs `Transient` → `bounced_soft`).
- **`verifyBirdEmailWebhook`:** Verifies Bird Platform API v1 Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature` `v1,<base64>` HMAC-SHA-256 over `{id}.{timestamp}.{rawBody}` with base64-decoded `whsec_...` secret, 5-minute replay window, secret rotation support). Only `bounce_type: 'hard'` (`bounce_class` `10`/`30`) emits `bounced_hard`.

---

### 4.4 `@netscript/sms` Contract & Adapters (Slice 2)

#### Complete Port, Text/GSM-7 & Webhook Declarations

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
  readonly from: string;
  readonly to: string;
  readonly text: string;
  readonly category: SmsCategory;
  readonly maxSegments?: number;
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
  readonly units: number;
  readonly segments: number;
  readonly nonGsm7Chars?: readonly string[];
}

export type SmsTransportOutcome = TransportSendOutcome<{
  /** Provisional local segment count at send time; provider-reported count from `getMessageStatus`/webhook is authoritative for billing. */
  readonly segmentCount: number;
  readonly encoding: 'gsm7' | 'ucs2';
}>;

export interface SmsMessageStatusRef {
  readonly tenantKey?: string;
  readonly provider?: string;
  readonly routeIdentity?: string;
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
  readonly segmentCount?: number;
  readonly updatedAt?: Temporal.Instant;
  readonly reasonCode?: string;
}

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
  readonly routeIdentity: string;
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
  readonly segmentCount?: number;
  readonly occurredAt: Temporal.Instant;
  readonly reasonCode?: string;
}

export type SmsWebhookVerificationResult =
  | { readonly ok: true; readonly provider: string; readonly events: readonly SmsDeliveryEvent[] }
  | {
    readonly ok: false;
    readonly reason:
      | 'missing_signature'
      | 'invalid_signature'
      | 'timestamp_out_of_window'
      | 'invalid_payload';
  };
```

#### Mandatory SMS Text, GSM-7 & WebOTP Rules (`@netscript/sms/text`)

1. **`validateE164PhoneNumber`:** Strict `^\+[1-9]\d{6,14}$` validation.
2. **`validateAlphanumericSenderId`:** Validates `^[A-Za-z0-9]{1,11}$` containing at least one ASCII letter (`[A-Za-z]`).
3. **`normalizeToGsm7` & `analyzeSmsSegments`:**
   - Exact 3GPP TS 23.038 basic table + 9-character extension table (`^ { } \ [ ~ ] | €`, 2 septets each).
   - **Exact single-vs-multipart packing rule:**
     - **GSM-7:** If total septets `<= 160` → **`1` segment**. Only when total septets `> 160` does multipart UDH packing apply (`<= 153` septets/segment, never splitting a 2-septet extension char across a 153-septet boundary). Example: `152 + 2 ('€') = 154` septets → **`1` segment**; **`152 + 2 ('€') + 152 = 306` septets** → **`3` segments** (naive `Math.ceil(306 / 153) = 2` is wrong because `'€'` cannot split across segment 1→2!).
     - **UCS-2:** If total UTF-16 code units `<= 70` → **`1` segment**. Only when total units `> 70` does multipart UDH packing apply (`<= 67` units/segment, never splitting a 2-unit UTF-16 surrogate pair across a 67-unit boundary). Example: `66 + 2 ('😀') = 68` units → **`1` segment**; **`66 + 2 ('😀') + 66 = 134` units** → **`3` segments**!
   - Deterministic normalization: curly quotes `‘’“”` → `'`/`"`, em/en dashes `—`/`–` → `-`, non-breaking/narrow spaces → `' '`, ellipsis `…` → `...`, ligatures `œ`/`Œ` → `oe`/`OE`; non-GSM-7 lowercase `ç` maps to `'c'` by default (`lowercaseCedillaPolicy: 'c' | 'C_cedilla'`).
   - **Billing accuracy rule:** Local `segmentCount` is a pre-send guard/provisional estimate; **provider-reported `segmentCount`** from `getMessageStatus` or status webhooks is authoritative for billing metering.
4. **`formatWebOtpSms({ messagePrefix, originHost, code, allowAlphanumericCode? })`:**
   - Final line is strictly `@${originHost} #${code}` (zero trailing whitespace/punctuation). Validates lowercase RFC 3986 `originHost` and `4..8` ASCII digits by default (`allowAlphanumericCode: true` permits `4..12` alphanumerics for non-`InputOTP` callers).

#### SMS Adapters & Webhooks

1. **Bird Platform API v1 SMS (`@netscript/sms/bird`):**
   - Verified `eu1` host (`https://eu1.platform.bird.com`), `Authorization: Bearer <key>`, rejects legacy `api.bird.com`.
   - `POST /v1/sms/messages` with `{ to, from, text, category }` (**strictly `text`, never `body`**) and `Idempotency-Key` header. Accepts `202` (`id` or `data.id`).
   - `GET /v1/sms/messages/{encodeURIComponent(id)}` for `getMessageStatus`.
   - `capabilities`: `{ providerIdempotencyKey: true, idempotencyWindow: Temporal.Duration.from({ hours: 3 }), statusReadback: true, signedWebhooks: true }` (`BIRD_IDEMPOTENCY_WINDOW = PT3H`; Standard Webhooks verified by `verifyBirdSmsWebhook`).
   - Verified statuses: `402` → `transient_error` (`wallet_exhausted`, `holdScope: 'tenant_provider'`, `preHandoff: true`), `421` → `invalid_config` (`wrong_region`), `401`/`403` → `invalid_config` (`auth_failed`), `429` → `transient_error` (`rate_limited`), `400`/`422` → `failed` (`provider_rejected`), `5xx`/post-write abort → `ambiguous`.
2. **Twilio REST SMS (`@netscript/sms/twilio`):**
   - `POST https://api.twilio.com/2010-04-01/Accounts/{accountSid}/Messages.json` (HTTP Basic via `SecretRef`, `From` or `MessagingServiceSid`, `To`, `Body`, optional `StatusCallback`).
   - Error mapping: `401`/`403` → `invalid_config/auth_failed`, `429` → `transient_error/rate_limited`, `21211` → `failed/invalid_recipient`, `21610` → `failed/suppressed_recipient`, `21408`/`21606` → `invalid_config/misconfigured_sender`, other `4xx` → `failed/provider_rejected`, `5xx`/post-write abort → `ambiguous` (`retryPolicy: 'manual_or_webhook_only'`).
   - `capabilities`: `{ providerIdempotencyKey: false, statusReadback: true, signedWebhooks: true }`.
3. **Twilio Webhooks (`@netscript/sms/webhooks` — `verifyTwilioWebhook`):**
   - Verifies `X-Twilio-Signature` HMAC-SHA-1 over exact canonical URL + lexically sorted POST form parameters via `crypto.subtle` constant-time compare using the **account `AuthToken`** (even when REST sending uses API Key SID + Secret).
   - Per [Twilio's webhook request documentation](https://www.twilio.com/docs/messaging/guides/webhook-request), distinguishes:
     - **Outbound status callbacks** (`MessageStatus` present): subscriber is `To`, tenant sender is `From`, `eventId = status:${MessageSid}:${MessageStatus}`, `segmentCount` from `NumSegments` when present.
     - **Inbound opt-out webhooks** (`OptOutType === 'STOP'` or inbound `Body` matching standard STOP keywords with no outbound status progression): **subscriber is `From`** (hashed into `recipientDigest`), tenant receiver number is `To` (hashed into `senderDigest`), `eventId = inbound:${MessageSid}:opt_out`, `type = 'opt_out'`.

---

### 4.5 Layer 2 — Notification Channel Bridges (`@netscript/plugin-notifications-core` & `plugins/notifications`)

#### 4.5.1 Discriminated Outbox Intent Model, Durable Recovery Record & Complete Privacy/Erasure Lifecycle

```ts
/** Durable recovery record pinned at first handoff; persisted in both KV Codec v2 and PostgreSQL `recovery_json`. */
export interface DeliveryRecoveryRecord {
  readonly provider: string;
  /** Published recovery record pins `routeIdentity`, `requestFingerprint`, `firstHandoffAt`, `idempotencyRetryDeadline`, `retryPolicy`, and optional `providerMessageId`; the outbound idempotency key is derived deterministically from `(tenantKey, deliveryId, channel, routeIdentity)` without storing a redundant `derivedIdempotencyKey` field. */
  readonly routeIdentity: string;
  /** Keyed HMAC-SHA-256 fingerprint over `(routeIdentity, canonicalAddress, ownershipVersion, payloadHash)`. */
  readonly requestFingerprint: string;
  readonly firstHandoffAt: Temporal.Instant;
  /** Absolute deadline (`min(firstHandoffAt + idempotencyWindow, expiresAt)`). `undefined` prohibits automatic ambiguous retry. */
  readonly idempotencyRetryDeadline?: Temporal.Instant;
  readonly retryPolicy:
    | 'same_idempotency_key_only'
    | 'reconcile_status_first'
    | 'manual_or_webhook_only';
  /** Present ONLY when `retryPolicy === 'reconcile_status_first'`. */
  readonly providerMessageId?: string;
  readonly clientMessageId?: string;
}

export interface BaseDeliveryIntentRecord {
  readonly schemaVersion?: 1 | 2;
  readonly deliveryId: string;
  readonly notificationId: string;
  readonly idempotencyKey: string;
  readonly tenantKey: string;
  readonly provider: string;
  readonly correlationId?: string;
  readonly expiresAt: Temporal.Instant;
  readonly respectQuietHours: boolean;
  readonly respectTenantSchedule: boolean;
  readonly deferOutsideWindow: boolean;
  readonly allowAmbiguousRetry: boolean;
  readonly status: DeliveryIntentStatus;
  readonly attemptVersion: number;
  /** Monotonic audit attempt counter recorded on ledger entries. */
  readonly attemptCount: number;
  /** Consumed retry budget (NOT incremented by `wallet_exhausted`/`quota_exhausted` scoped holds). */
  readonly retryBudgetUsed?: number;
  readonly maxAttempts: number;
  readonly leaseToken?: string;
  readonly leaseExpiresAt?: Temporal.Instant;
  readonly nextAttemptAt: Temporal.Instant;
  readonly lastOutcome?: DeliveryOutcome;
  /** Persisted recovery metadata for crash-safe ambiguous quarantine/reconciliation. */
  readonly recoveryRecord?: DeliveryRecoveryRecord;
  /** Pre-computed keyed HMAC-SHA-256 audit digest persisted before handoff so abandoned-send crash reaping never needs raw PII or bindingId. */
  readonly auditRecipientDigest?: string;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

export type AddressChannelOwner =
  | {
    readonly type: 'principal';
    readonly principalId: string;
    readonly sessionId?: string;
    readonly sessionExpiresAt?: Temporal.Instant;
  }
  | {
    readonly type: 'capability';
    readonly capabilityScope: string;
    readonly grantId: string;
    readonly grantExpiresAt?: Temporal.Instant;
  };

export type DeliveryIntentRecord =
  | (BaseDeliveryIntentRecord & {
    readonly channel?: 'push'; // omitted on legacy v1 rows -> defaults to 'push'
    /** Optional on legacy v1 push rows (cannot be recovered from v1 DTO alone); populated on all new v2 push rows. */
    readonly recipientKey?: string;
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
    readonly recipientKey: string;
    readonly recipientOwner?: AddressChannelOwner; // scrubbed to undefined on erasure/settlement
    /** Rendered subject/text/html (NO Uint8Array attachments in Slice 1; scrubbed to undefined on settlement/erasure). */
    readonly channelPayload?: EmailProjection;
  })
  | (BaseDeliveryIntentRecord & {
    readonly channel: 'sms';
    readonly recipientKey: string;
    readonly recipientOwner?: AddressChannelOwner; // scrubbed to undefined on erasure/settlement
    readonly channelPayload?: SmsProjection;
  });
```

**Mandatory Privacy, Payload Budget, Journal & Erasure Lifecycle:**
1. **Hard Serialized-Byte Budget & Byte-Aware KV Journal Packing:**
   - Every durable intent (including `channelPayload`) is validated against `MAX_DURABLE_INTENT_BYTES = 48 * 1024` (48 KiB serialized UTF-8 JSON) **before** committing the business operation; oversized projections fail pre-commit with `NotificationContractError('PROJECTION_TOO_LARGE')`.
   - KV `commitNotificationOperation` (`kv/mod.ts:2896`) replaces the fixed `INTENTS_PER_CHUNK = 2` with **byte-aware chunk packing** (`MAX_KV_JOURNAL_CHUNK_BYTES = 52 * 1024`), guaranteeing every chunk fits safely beneath Deno KV's 64 KiB value limit.
2. **Atomic KV Journal Payload Cleanup:** In `kv/mod.ts` `applyJournal`, the `atomicCommit` that writes `status: 'completed'` ALSO atomically **`delete`s every `journalChunkKey(tenantKey, opId, i)`** AND strips `inboxItem` body/payload from the completed `PersistedOpJournalDto` (keeping only minimal idempotency/reconciliation metadata: `opId`, `tenantKey`, `recipientKey`, `namespace`, `idempotencyHash`, `requestFingerprint`, `notificationId`, `status`, `createdAtIso`). Zero plaintext email/SMS/inbox payloads remain in KV journals after application!
3. **Full Recipient Index Maintenance:** Maintain `['ns_notif', 'outbox_rcpt', tenantKey, recipientKey, deliveryId]` across ALL six lifecycle mutations: direct `enqueue`, `applyJournal`, `reconcilePendingOperations`, `cancel*`, `settle*`, and `retention.prune`.
4. **Erasure Fence on `leased → sending` (`markIntentSending`):** Both KV and PostgreSQL `markIntentSending` check the recipient erasure fence inside the SAME CAS/SQL transaction that transitions `leased → sending`. If `erasureFence.erasedAt >= intent.createdAt`, `markIntentSending` aborts the send, cancels the intent, scrubs `channelPayload` + `recipientOwner`, and appends a redacted `suppressed/recipient_erased` ledger entry.
5. **Complete `eraseOwnerData` Coordination (`gateway.ts:1139`):**
   - Step 1: Write erasure fence (`recordErasureFence`).
   - Step 2: Run BOTH `cancelPendingForOwner(tenantKey, bindingIds)` (legacy v1 push rows lacking `recipientKey`) AND `cancelAndScrubForRecipient(tenantKey, recipientKey)` which:
     - cancels all `pending` and `deferred` intents across all channels and scrubs `channelPayload` + `recipientOwner`;
     - immediately scrubs `channelPayload` + `recipientOwner` on any `ambiguous` intents (retaining only redacted `deliveryId`, `channel`, `provider`, `recoveryRecord.routeIdentity`, and `status`);
     - documents explicitly that an in-flight `sending` handoff already transmitted to an external relay cannot be recalled; its settlement checks the erasure fence and scrubs `channelPayload` + `recipientOwner` immediately upon return.
6. **Legacy Push Migration & Rolling Deploy:**
   - Legacy v1 push rows have `recipientKey === undefined` (`NULL` in PG) and remain cancellable via `cancelPendingForOwner(bindingIds)`; if a binding was already deleted, `processor.ts` settles the row as `suppressed/session_or_grant_expired` on lease claim.
   - Rolling deploy order: (1) apply idempotent PG DDL + deploy v2-capable readers/processors (still writing v1 push rows); (2) once all workers read v2, enable email/SMS adapters and v2 writes; optional resumable backfill fills `recipient_key` on legacy pending rows via `binding_id`.
7. **PostgreSQL Additive DDL & Versioned Upgrade Deltas (`packages/plugin-notifications-core/src/adapters/postgres/schema.ts`):**
   - For migration-driven hosts that apply notification tables via their own schema migrations (never creating tables at service start), `@netscript/plugin-notifications-core/postgres` exports `NOTIFICATIONS_POSTGRES_SCHEMA_VERSION` (`2`, where `1` is the RFC 0020 `#2902` baseline) and `buildNotificationsPostgresSchemaUpgradeStatements({ from, to, schema?, tablePrefix? })` returning the exact ordered DDL delta between schema versions alongside the existing full `buildNotificationsPostgresSchemaStatements` / `buildNotificationsPostgresSchemaSql`.
   - Version `1 → 2` delta statements:
   ```sql
   ALTER TABLE <outbox> ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'push';
   ALTER TABLE <outbox> ADD COLUMN IF NOT EXISTS recipient_key TEXT;
   ALTER TABLE <outbox> ADD COLUMN IF NOT EXISTS recovery_json JSONB;
   ALTER TABLE <outbox> ADD COLUMN IF NOT EXISTS retry_budget_used INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE <outbox> ALTER COLUMN binding_id DROP NOT NULL;
   CREATE INDEX IF NOT EXISTS idx_<prefix>outbox_recipient_pending
     ON <outbox> (tenant_key, recipient_key) WHERE status IN ('pending', 'deferred', 'ambiguous');
   CREATE TABLE IF NOT EXISTS <suppressions> (
     tenant_key TEXT NOT NULL, channel TEXT NOT NULL, scope TEXT NOT NULL,
     address_digest TEXT NOT NULL, reason TEXT NOT NULL, provider TEXT,
     provider_message_id TEXT, occurred_at TIMESTAMPTZ NOT NULL,
     PRIMARY KEY (tenant_key, channel, scope, address_digest)
   );
   CREATE TABLE IF NOT EXISTS <provider_holds> (
     channel TEXT NOT NULL, provider TEXT NOT NULL, tenant_key TEXT NOT NULL,
     route_identity TEXT NOT NULL, reason_code TEXT NOT NULL,
     hold_until TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL,
     PRIMARY KEY (channel, provider, tenant_key, route_identity)
   );
   CREATE TABLE IF NOT EXISTS <message_correlations> (
     provider TEXT NOT NULL, provider_account_id TEXT NOT NULL, provider_message_id TEXT NOT NULL,
     tenant_key TEXT NOT NULL, channel TEXT NOT NULL, notification_id TEXT NOT NULL,
     delivery_id TEXT NOT NULL, recipient_digest TEXT NOT NULL, scope TEXT NOT NULL,
     created_at TIMESTAMPTZ NOT NULL,
     PRIMARY KEY (provider, provider_account_id, provider_message_id)
   );
   CREATE TABLE IF NOT EXISTS <webhook_dedupe> (
     provider TEXT NOT NULL, event_id TEXT NOT NULL, seen_at TIMESTAMPTZ NOT NULL,
     PRIMARY KEY (provider, event_id)
   );
   ```

#### 4.5.2 Tenant-Scoped Authority, Versioned Address Resolution, Distributed Wallet Holds & Channel-Specific Archive Policy

- **Tenant-Scoped Authority & Versioned Address Resolution:**
  ```ts
  export interface RecipientAuthorityInput {
    readonly tenantKey: string;
    readonly recipientKey: string;
    readonly channel: 'email' | 'sms';
    readonly owner: AddressChannelOwner;
    readonly now: Temporal.Instant;
  }

  export interface RecipientAuthorityVerifierPort {
    readonly verifyRecipientAuthority: (
      input: RecipientAuthorityInput,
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

  export interface ResolvedChannelAddress {
    readonly address: string; // canonical email or E.164 phone
    readonly verified: boolean;
    readonly locale?: string;
    /** Stable version/etag or updatedAt instant proving ownership continuity across ambiguous retries. */
    readonly ownershipVersion: string;
  }

  export interface RecipientChannelAddressResolverPort {
    readonly resolveAddress: (
      input: {
        readonly tenantKey: string;
        readonly recipientKey: string;
        readonly owner: AddressChannelOwner;
        readonly channel: 'email' | 'sms';
      },
      signal?: AbortSignal,
    ) => Promise<ResolvedChannelAddress | undefined>;
  }
  ```
- **Distributed Provider Wallet Holds (`NotificationProviderHoldPort`):**
  - Scoped to `{ channel, provider, tenantKey, routeIdentity }` (distinct from push's `CircuitBreakerScope`).
  - Methods: `checkHold(scope, now)`, `activateHold(scope, { reasonCode, until, now })` (concurrent `402`s coalesce via `max(existing.until, until)`), `releaseHold(scope, now)` (operator release after wallet top-up). Default hold duration when provider omits `Retry-After`: `15 minutes` (`defaultWalletHoldMs`).
  - Dedicated fenced `settleWalletHold` transition on `NotificationOutboxStorePort`: transitions `sending → deferred`, increments `attemptCount` for monotonic ledger auditing while leaving `retryBudgetUsed` unchanged, and schedules `nextAttemptAt = holdUntil` (if `expiresAt <= holdUntil`, settles `suppressed/ttl_expired` cleanly).
- **Channel-Specific Archive Cancellation Policy (Preserving `cancelPendingPush`):**
  - `NotificationInboxStorePort.archive(scope, ids, archivedAt, signal, options)` keeps `cancelPendingPush?: boolean` (default `true`) strictly scoped to `channel = 'push'`.
  - Adds additive `cancelPendingChannels?: readonly ('push' | 'email' | 'sms')[]`: when omitted, equals `cancelPendingPush === false ? [] : ['push']`.
  - Both KV and PostgreSQL `cancelPendingForNotification` filter by `channels` (never cancelling `email`/`sms` when only `cancelPendingPush` was requested!).
  - `processor.ts`'s archive guard likewise suppresses `email`/`sms` on archived items ONLY when the deployment's `archiveSuppressesChannels` includes that channel (default `['push']`, matching existing push behavior). Unarchive never resurrects already-cancelled terminal intents.
- **Per-Channel Quiet Hours, Topic Fanout & Non-Delivery Processor Inventory:**
  - Defaults: `push` (`respectQuietHours: true, deferOutsideWindow: false`), `email` (`respectQuietHours: false, deferOutsideWindow: true` when opted in), `sms` (`respectQuietHours: true, deferOutsideWindow: true`).
  - Topic fan-out DTO (`gateway.ts:403–415`) preserves `respectQuietHours?: boolean` and `deferOutsideWindow?: boolean` as **optional (unset)** so fan-out expansion resolves per-channel defaults independently for `push`, `email`, and `sms`.
  - Abandoned-send reaper (`processor.ts:720–739`) reads `intent.channel ?? 'push'` and `intent.auditRecipientDigest` (persisted pre-handoff) instead of hardcoding `'push'` and re-hashing `bindingId`.
  - `SendNotificationReceipt` preserves `queuedPushCount` strictly for push intents and adds `queuedByChannel?: Readonly<Partial<Record<'push' | 'email' | 'sms', number>>>`.
  - `NotificationLedgerStorePort.listAttempts` widens `channel?: NotificationChannel`.
- **Email-Only / SMS-Only Kinds Without an Inbox Item:**
  - A notification kind declaring `defaultChannels: ['email']` (or `['sms']`) without an `inApp` projection — or dispatched with `channels: ['email']` — commits cleanly with **`inboxItemId: undefined`** (no inbox row written), populates `queuedByChannel.email` / `queuedByChannel.sms`, and skips inbox-archive checks naturally when `inboxItemId === undefined` (matching existing push-only / capability notification behavior).
- **Tenant-Bound Webhook Correlation, Shared-Account Hand-Off & Unified Suppression List:**
  - Verified webhook events are deduplicated via `<webhook_dedupe>` and correlated via `(provider, providerAccountId, providerMessageId)` against `<message_correlations>` before writing Layer 2 suppressions or appending receipt ledger entries.
  - **Shared-Account Layer 1 Hand-Off (`onUncorrelatedEvent`):** When one provider account serves both Layer 2 notifications and Layer 1 non-principal mail (e.g. customer invoices without a `notification_id`), the plugin's webhook route invokes an optional host hook `onUncorrelatedEvent(event, { provider, providerAccountId }) => Promise<{ claimed: boolean }>` on verified events that do not match `<message_correlations>` — quarantining the event with zero state mutation ONLY when no hook is registered or `claimed === false`. This avoids mounting a duplicate signature-verifying webhook endpoint in front of the plugin.
  - **Single Shared Suppression List Per Deployment:** `NotificationSuppressionStorePort` (backed by InMemory, `@netscript/kv`, and PostgreSQL `<suppressions>`) is structurally compatible with both `EmailSuppressionHook` and `SmsSuppressionHook` (and verified by workspace compile-time assignability fixtures, with `asEmailSuppressionHook(store)` / `asSmsSuppressionHook(store)` helpers when narrowing `channel`), so a hard bounce on a Layer 1 customer invoice automatically suppresses Layer 2 operator mail to the same address and operators inspect one unified suppression table.
  - Suppression hierarchy:
    - `bounced_hard` suppresses `marketing`, `notification`, and `transactional` (dead mailbox; never suppresses `auth_secret`).
    - `complained` and `opt_out` suppress `marketing` and `notification` (leaving `transactional` legal/billing receipts unaffected unless host opts in, and never suppressing `auth_secret`).
  - Webhook replay dedupe uses `<webhook_dedupe>` (KV/PG) + monotonic terminal-state precedence (late `queued`/`provider_accepted` never regresses `delivered`/`bounced_hard`).

#### 4.5.3 Complete `DeliveryOutcome`, Receipt Ledger & Exhaustive Mapping Table

**Additive Deltas to `packages/plugin-notifications-core/src/domain/delivery/types.ts` & `domain/target/types.ts`:**
- `DeliveryOutcome` `accepted`: `httpStatus?: number`, `relayOrigin?: string`, `smtpCode?: number`, `segmentCount?: number`, `encoding?: 'gsm7' | 'ucs2'`.
- `DeliveryOutcome` `rate_limited`: `relayOrigin?: string`.
- `DeliveryOutcome` `payload_too_large`: `actualBytes?: number`, `maxBytes?: number` (optional when HTTP `413` omits bounds).
- `DeliveryOutcome` `transient_error`: `holdScope?: 'message' | 'tenant_provider'`, `smtpCode?: number`.
- `DeliveryOutcome` `ambiguous_outcome`: `reasonCode` adds `'http_408' | 'http_5xx' | 'smtp_post_data_disconnect' | 'unparseable_success_response' | 'conflict_unverified' | 'unknown_transport_status' | 'unknown_ambiguous_reason'`; adds optional `retryPolicy`, `providerMessageId`, `clientMessageId`.
- `DeliveryOutcome` `suppressed`: `reason` adds `'recipient_suppressed' | 'address_unavailable' | 'address_unverified' | 'provider_wallet_hold' | 'recipient_erased'`.
- **Receipt Ledger Union:** `export type DeliveryReceiptStatus = 'delivered' | 'bounced_hard' | 'bounced_soft' | 'complained' | 'undelivered' | 'opt_out' | 'expired';` and `export type DeliveryLedgerOutcomeStatus = DeliveryOutcome['status'] | DeliveryReceiptStatus;`. `DeliveryLedgerEntry` widens `outcomeStatus: DeliveryLedgerOutcomeStatus` and adds optional `entryKind?: 'attempt' | 'receipt'` (default `'attempt'`), `providerMessageId?: string`, and `segmentCount?: number`.

| Layer 1 `TransportSendOutcome` (`status` / `reasonCode`) | Layer 2 `DeliveryOutcome` | Outbox Transition |
| --- | --- | --- |
| `provider_accepted` | `accepted` (`providerMessageId`, `httpStatus?`, `smtpCode?`, `segmentCount?`, `encoding?`) | `accepted` + write correlation + scrub `channelPayload` |
| `transient_error` / `rate_limited` | `rate_limited` (`httpStatus: 429`, `retryAfter?`) | Retry w/ backoff (same key) |
| `transient_error` / `wallet_exhausted` or `quota_exhausted` | `transient_error` (`reasonCode`, `holdScope: 'tenant_provider'`, `retryAfter?`) | `settleWalletHold` + activate `NotificationProviderHoldPort` (preserves `retryBudgetUsed`) |
| `transient_error` / `idempotency_in_flight`, `smtp_tempfail`, `network_pre_handoff`, `provider_unavailable` | `transient_error` (`reasonCode`, `retryAfter?`, `httpStatus?`, `smtpCode?`) | Retry w/ backoff (same key) |
| `transient_error` / *(unknown future `reasonCode`)* | `transient_error` (`reasonCode: 'unknown_transient_reason'`, `holdScope: 'message'`) | Retry w/ backoff (same key) |
| `failed` / `suppressed_recipient` | `suppressed` (`reason: 'recipient_suppressed'`) | `terminal` + scrub |
| `failed` / `expired_before_handoff` | `suppressed` (`reason: 'ttl_expired'`) | `terminal` + scrub |
| `failed` / `attachment_too_large` | `payload_too_large` (`actualBytes?`, `maxBytes?`) | `terminal` + scrub |
| `failed` / `invalid_recipient`, `provider_rejected`, `policy_rejected`, `idempotency_payload_mismatch` | `invalid_target` (`attribution: 'target'`, `reasonCode`) | `terminal` + scrub |
| `failed` / `segment_limit_exceeded`, `encoding_rejected`, `header_injection`, `invalid_sender_id` | `invalid_target` (`attribution: 'payload'`, `reasonCode`) | `terminal` + scrub |
| `failed` / `from_domain_unverified` | `invalid_config` (`attribution: 'credential'`, `reasonCode`) | `terminal` + breaker + scrub |
| `failed` / *(unknown future `reasonCode`)* | `invalid_target` (`attribution: 'target'`, `reasonCode: 'unknown_failed_reason'`) | `terminal` + scrub |
| `invalid_config` / *(known or unknown `reasonCode`)* | `invalid_config` (`attribution: 'credential'`, known or `'unknown_config_reason'`) | `terminal` + breaker + scrub |
| `ambiguous` / *(known or unknown `reasonCode`)* | `ambiguous_outcome` (known or `'unknown_ambiguous_reason'`, `retryPolicy`, `providerMessageId?`, `clientMessageId?`) | Quarantine w/ `DeliveryRecoveryRecord`. Auto-retry ONLY if `retryPolicy === 'same_idempotency_key_only' && allowAmbiguousRetry && idempotencyRetryDeadline && now < idempotencyRetryDeadline && routeIdentity/fingerprint match`. |
| *(unknown future top-level `status`)* | `ambiguous_outcome` (`reasonCode: 'unknown_transport_status'`, `retryPolicy: 'manual_or_webhook_only'`) | Quarantine w/ `DeliveryRecoveryRecord` |

#### 4.5.4 Complete Structural Bridge Declarations (`@netscript/plugin-notifications-core/channels`)

```ts
export interface EmailProjection {
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly replyTo?: { readonly email: string; readonly name?: string };
  readonly headers?: Readonly<Record<string, string>>;
  readonly tags?: Readonly<Record<string, string>>;
}

export interface SmsProjection {
  readonly text: string;
  readonly category?: 'transactional' | 'marketing';
  readonly from?: string;
  readonly maxSegments?: number;
  readonly allowUcs2?: boolean;
}

/** Forward-compatible structural email transport contract (open `reasonCode: string`, contravariant-safe input). */
export interface EmailTransportLike {
  readonly provider: string;
  readonly routeIdentity: string;
  readonly capabilities: {
    readonly providerIdempotencyKey: boolean;
    readonly idempotencyWindow?: Temporal.Duration;
    readonly statusReadback: boolean;
    readonly signedWebhooks: boolean;
  };
  readonly send: (
    message: {
      readonly idempotencyKey: string;
      readonly tenantKey?: string;
      readonly from: { readonly email: string; readonly name?: string };
      readonly to: readonly { readonly email: string; readonly name?: string }[];
      readonly replyTo?: { readonly email: string; readonly name?: string };
      readonly subject: string;
      readonly text: string;
      readonly html?: string;
      readonly headers?: Readonly<Record<string, string>>;
      readonly tags?: Readonly<Record<string, string>>;
      readonly locale?: string;
      readonly suppressionScope?: 'marketing' | 'notification' | 'transactional';
      readonly sensitivity?: 'standard' | 'auth_secret';
      readonly expiresAt?: Temporal.Instant;
      readonly correlationId?: string;
    },
    options?: { readonly signal?: AbortSignal },
  ) => Promise<StructuralTransportOutcome>;
}

/** Forward-compatible structural SMS transport contract (`category` required to guarantee contravariant assignability). */
export interface SmsTransportLike {
  readonly provider: string;
  readonly routeIdentity: string;
  readonly capabilities: {
    readonly providerIdempotencyKey: boolean;
    readonly idempotencyWindow?: Temporal.Duration;
    readonly statusReadback: boolean;
    readonly signedWebhooks: boolean;
  };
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
      readonly suppressionScope?: 'marketing' | 'notification' | 'transactional';
      readonly sensitivity?: 'standard' | 'auth_secret';
      readonly expiresAt?: Temporal.Instant;
      readonly correlationId?: string;
    },
    options?: { readonly signal?: AbortSignal },
  ) => Promise<StructuralTransportOutcome & { readonly segmentCount?: number; readonly encoding?: 'gsm7' | 'ucs2' }>;
}

export type StructuralTransportOutcome =
  | {
    readonly status: 'provider_accepted';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly providerMessageId: string;
    readonly idempotencyKey: string;
    readonly acceptedAt: Temporal.Instant;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
  }
  | {
    readonly status: 'transient_error';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode: string;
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
    readonly reasonCode: string;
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
    readonly status: 'invalid_config';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode: string;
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
    readonly reasonCode: string;
    readonly preHandoff: false;
    readonly retryPolicy: 'same_idempotency_key_only' | 'reconcile_status_first' | 'manual_or_webhook_only';
    readonly idempotencyWindow?: Temporal.Duration;
    readonly providerMessageId?: string;
    readonly clientMessageId?: string;
    readonly httpStatus?: number;
  };

export interface EmailChannelAdapter {
  readonly channel: 'email';
  readonly provider: string;
  readonly routeIdentity: string;
  readonly sendNotification: (
    input: {
      readonly tenantKey: string;
      readonly derivedIdempotencyKey: string;
      readonly toEmail: string;
      readonly projection: EmailProjection;
      readonly locale?: string;
      readonly expiresAt: Temporal.Instant;
      readonly correlationId?: string;
    },
    signal?: AbortSignal,
  ) => Promise<{
    readonly outcome: DeliveryOutcome;
    readonly routeIdentity: string;
    readonly idempotencyWindow?: Temporal.Duration;
  }>;
}

export interface SmsChannelAdapter {
  readonly channel: 'sms';
  readonly provider: string;
  readonly routeIdentity: string;
  readonly sendNotification: (
    input: {
      readonly tenantKey: string;
      readonly derivedIdempotencyKey: string;
      readonly toPhoneE164: string;
      readonly projection: SmsProjection;
      readonly expiresAt: Temporal.Instant;
      readonly correlationId?: string;
    },
    signal?: AbortSignal,
  ) => Promise<{
    readonly outcome: DeliveryOutcome;
    readonly routeIdentity: string;
    readonly idempotencyWindow?: Temporal.Duration;
  }>;
}

/** Non-generic discriminated union preventing contravariant array conflicts; at most one adapter per channel. */
export type RegisteredChannelAdapter = EmailChannelAdapter | SmsChannelAdapter;

export declare function createEmailChannelAdapter(options: {
  readonly transport: EmailTransportLike;
  readonly defaultFrom: { readonly email: string; readonly name?: string };
  readonly digestPepper: { readonly kind: 'env'; readonly name: string } | { readonly kind: 'file'; readonly path: string } | { readonly kind: 'handle'; readonly id: string };
  readonly secrets: { readonly resolve: (ref: { readonly kind: 'env'; readonly name: string } | { readonly kind: 'file'; readonly path: string } | { readonly kind: 'handle'; readonly id: string }, signal?: AbortSignal) => Promise<string> };
  readonly suppressionStore?: NotificationSuppressionStorePort;
}): EmailChannelAdapter;

export declare function createSmsChannelAdapter(options: {
  readonly transport: SmsTransportLike;
  readonly defaultFrom: string;
  readonly digestPepper: { readonly kind: 'env'; readonly name: string } | { readonly kind: 'file'; readonly path: string } | { readonly kind: 'handle'; readonly id: string };
  readonly secrets: { readonly resolve: (ref: { readonly kind: 'env'; readonly name: string } | { readonly kind: 'file'; readonly path: string } | { readonly kind: 'handle'; readonly id: string }, signal?: AbortSignal) => Promise<string> };
  readonly suppressionStore?: NotificationSuppressionStorePort;
}): SmsChannelAdapter;
```

#### 4.5.5 Complete `contracts/v1` Wire Schemas & Deep-Merge Preference Contract

Every closed `['in_app', 'push']` surface is updated together across domain (`domain/target/types.ts`), projections (`server/projections.ts`), stores (`adapters/kv/mod.ts`, `adapters/postgres/mod.ts`), SDK (`sdk/mod.ts`), and `contracts/v1/schemas.ts`:
1. `WireInboxItemSchema.deliveredChannels` → `z.array(z.enum(['in_app', 'push', 'email', 'sms']))`.
2. **Three distinct preference shapes (preventing legacy opt-out erasure!):**
   - `PersistedInboxPreferencesDocument`: `channels: Partial<Record<NotificationChannel, boolean>>` (`in_app` and `push` always present; `email?`, `sms?` optional); `categories: Record<string, Partial<Record<NotificationChannel, boolean>>>`.
   - `InboxPreferencesPatch` / `UpdatePreferencesInputSchema`: every channel key optional (`in_app?`, `push?`, `email?`, `sms?`).
   - **Per-channel category merge in BOTH KV (`kv/mod.ts:1961`) and PostgreSQL (`postgres/mod.ts:1868`):** `mergedCategories[cat] = { ...existing.categories[cat], ...patch.categories[cat] }` — NEVER shallow-replacing the category object, so a legacy client sending `{ in_app: true, push: false }` preserves a user's `sms: false` / `email: false` opt-out!
   - `PreferencesOutputSchema` / `projectWirePreferences`: emits `{ in_app, push, email?, sms? }` populated for channels declared by the contract.
3. `ListLedgerInputSchema.channel` & `ListLedgerOutputSchema.entries[].channel` → `z.enum(['in_app', 'push', 'email', 'sms'])` (plus optional `entryKind`, `providerMessageId`, `segmentCount`).
4. `DispatchInputSchema.channels` → `z.array(z.enum(['in_app', 'push', 'email', 'sms'])).optional()`.
5. **Missing-key rule & Locale precedence:** Missing channel key in persisted preferences = no explicit opt-out (`!== false`, matching `gateway.ts:531`); default channels remain driven by `category.defaultChannels`. Locale precedence preserves `gateway.ts:487`: `input.locale ?? storedPreferences.locale ?? channelAddressResolver.locale ?? tenantDefaultLocale`.

---

### 4.6 Layered Conformance Testing Kits (`./testing`)

To support both built-in HTTP/SMTP providers and app-defined `EmailTransportPort` / `SmsTransportPort` implementations (e.g. a durable PostgreSQL sandbox capture transport), each testing kit is layered cleanly:

- **Provider-Neutral Core Conformance (`verifyEmailTransportCoreConformance`, `verifySmsTransportCoreConformance`):** Runs against **any** transport implementation (including non-HTTP and app-defined transports). Verifies required `idempotencyKey`, non-empty `routeIdentity`, pre-handoff validation (Email: RFC 5322 `ftext`, case-insensitive duplicate & forbidden headers, CR/LF/NUL rejection, `.invalid` refusal, `verifiedFromDomains`, attachment size cap, `expiresAt`; SMS: E.164, alphanumeric sender ID, GSM-7 normalization, single-segment `152+2=154 → 1` / `66+2=68 → 1` and multipart boundary splitting `152+2+152=306 → 3` / `66+2+66=134 → 3`, `allowUcs2: false`, `maxSegments`, WebOTP `@host #code`), zero failover on `ambiguous`, keyed HMAC redaction (zero secret/email/phone/body leakage), and `sensitivity: 'auth_secret'` behavior.
- **HTTP Provider Conformance (`verifyHttpEmailTransportConformance`, `verifyHttpSmsTransportConformance`):** Runs core plus injectable-`fetch` HTTP cases (`402` `wallet_exhausted` + `holdScope: 'tenant_provider'`, Resend `409` `invalid_idempotent_request` vs `concurrent_idempotent_requests` vs unverified, `421` `wrong_region`, `429` `Retry-After`, `301`/`302`/`307`/`308` redirect trap with `0` redirected requests, 64 KiB response cap, pre-write vs post-write abort, Bird `text` & `Idempotency-Key`, Twilio `21211`/`21610`/`21408` + `X-Twilio-Signature` + inbound `STOP` where `From` is the subscriber). `verifyEmailTransportConformance` / `verifySmsTransportConformance` are convenience aliases running both layers.
- **Layer 2 Workspace Verification Gates:** Compile-time `strictFunctionTypes` + `isolatedDeclarations` assignability fixtures (`EmailTransportPort` → `EmailTransportLike`, `SmsTransportPort` → `SmsTransportLike`, `NotificationSuppressionStorePort` → `EmailSuppressionHook` / `SmsSuppressionHook`), exhaustive `DeliveryOutcome` mapping fixtures, `planTransportRecovery` parity fixtures, KV & PG erasure race tests (claim → resolve → markSending → settle), atomic KV journal chunk deletion tests, versioned PG schema upgrade delta tests (`v1 → v2`), legacy-client preference opt-out preservation tests, email-only (`inboxItemId: undefined`) dispatch tests, shared-account `onUncorrelatedEvent` webhook tests, topic/direct quiet-hours parity tests, and `wallet_exhausted` hold retry-budget preservation tests.

---

## Drawbacks

1. **Two new JSR packages to maintain:** `@netscript/email` and `@netscript/sms` expand the workspace publish surface and require ongoing conformance maintenance against SMTP, Resend, Bird, and Twilio wire contracts.
2. **In-house pure-Deno SMTP client (~450–550 LoC):** Requires strict adherence to RFC 5321/5322/3207/4954 (STARTTLS buffer discard, canonicalization before dot-stuffing, quoted-printable/base64, multiline parsing, header folding, conservative terminator-write ambiguity). Mitigated by confining scope to outbound TLS relay submission and testing against `SmtpSocketConnector` fixtures and a real local SMTP sink.
3. **Small shared type surface (~70 LoC) across both packages:** Verified continuously by workspace compile-time assignability tests.

---

## Rationale and Alternatives

| Alternative | Why Considered | Why Rejected (or Deferred) |
| --- | --- | --- |
| **Tie Email/SMS adapters directly to `NotificationChannelAdapterPort`** | Smaller initial surface. | Rejected by all three adopter archetypes: blocks Better-Auth passwordless sign-in, non-principal billing mail, and account-free customer messages. |
| **One package per provider (`@netscript/email-smtp`, etc.)** | Matches `@netscript/push-webpush` / `@netscript/push-fcm`. | Email/SMS HTTP adapters are thin ~180 LoC fetch clients sharing one port, validator, MIME/GSM-7 engine, and conformance kit. Two packages with tree-shakeable provider subpaths avoid 5–7 JSR packages while preserving tree-shaking. |
| **Type-only JSR import from `plugin-notifications-core` to `@netscript/{email,sms}`** | Direct nominal type reuse. | Couples `plugin-notifications-core`'s JSR metadata to optional channel packages and breaks forward compatibility when Layer 1 adds a `reasonCode`. Structural `*Like` interfaces with open `reasonCode: string` + compile-time assignability tests keep `plugin-notifications-core` independent and forward-compatible. |
| **Add a 3rd shared package `@netscript/messaging-core`** | Eliminates ~70 LoC of shared types. | Premature micro-package under Doctrine Archetype 2; TypeScript structural typing makes the two outcome unions interoperable directly. |
| **Wrap `npm:nodemailer` for SMTP** | Mature Node library. | Pulls heavy Node compatibility shims, ambient `process.env`, and ambient `Date`, forcing isolated SMTP workers into a subprocess sandbox. Pure Deno TLS preserves `--allow-net=<relay>:<port>` and zero npm runtime deps. |
| **Automatic live failover on `ambiguous`** | High-availability intuition. | Explicitly prohibited by production adopter evidence: risks duplicate customer invoices, booking alerts, or SMS charges. |
| **Ship Slack / Teams / Discord / Telegram / Webhook in this RFC** | Listed in `#2892` long-term scope. | Zero immediate consumer evidence compared to Email & SMS; remains deferred. |

---

## Breaking Changes and Migration

- **Breaking changes for existing runtime applications:** **None** when continuing to use `in_app` and `push` only.
- **Additive TypeScript / Wire Union Widenings (impacting strict exhaustive consumers):**
  - `NotificationChannel` widens from `'in_app' | 'push'` to `'in_app' | 'push' | 'email' | 'sms'`.
  - `DeliveryOutcome` widens `accepted` (`httpStatus?`, `relayOrigin?`), `rate_limited` (`relayOrigin?`), `payload_too_large` (`actualBytes?`, `maxBytes?`), `ambiguous_outcome.reasonCode`, and `suppressed.reason`.
  - `DeliveryLedgerEntry.outcomeStatus` widens to `DeliveryOutcome['status'] | DeliveryReceiptStatus`.
  - `DeliveryIntentRecord` becomes a discriminated union over `channel?: 'push' | 'email' | 'sms'`; `InboxPreferencesDocument` splits into persisted/patch/resolved shapes with optional `email`/`sms` keys.
  - `contracts/v1` output schemas (`WireInboxItemSchema.deliveredChannels`, `ListLedgerOutputSchema.entries[].channel`) widen enum outputs; strict older clients validating closed enums should upgrade before a server enables `email`/`sms`.
  - PostgreSQL schema applies idempotent additive DDL (`ADD COLUMN IF NOT EXISTS`, `ALTER COLUMN binding_id DROP NOT NULL`, `CREATE TABLE IF NOT EXISTS`).
- **Adopter migration paths:**
  - **Multi-tenant billing & operations apps (e.g., Acme Billing):** Adopt `@netscript/email` directly for customer billing mail, Layer 2 `createEmailChannelAdapter` for RFC 0020 operator alerts/digests, and `@netscript/sms` provider-reported `segmentCount` for metered billing.
  - **Isolated SMTP relay workers (e.g., Acme ETL):** Replace subprocess-sandboxed `nodemailer` senders with `@netscript/email/smtp` under native Deno `--allow-net=<smtp-host>:<port>`.
  - **Account-free booking & customer apps (e.g., Acme Booking):** Replace custom Bird HTTP/SMTP adapters, GSM-7 normalizers, webhook verifiers, and test sinks with `@netscript/email` and `@netscript/sms`.

---

## Prior Art

- **Standards:** [RFC 5321](https://www.rfc-editor.org/rfc/rfc5321.html), [RFC 5322](https://www.rfc-editor.org/rfc/rfc5322.html), [RFC 3207](https://www.rfc-editor.org/rfc/rfc3207.html), [RFC 4954](https://www.rfc-editor.org/rfc/rfc4954.html), [RFC 2047](https://www.rfc-editor.org/rfc/rfc2047.html), [RFC 2606](https://www.rfc-editor.org/rfc/rfc2606.html), ITU-T E.164, 3GPP TS 23.038 (GSM-7), [WICG WebOTP](https://wicg.github.io/web-otp/) & Apple Domain-Bound Codes (`@host #code`).
- **Provider APIs:** [Resend Idempotency Keys](https://resend.com/docs/dashboard/emails/idempotency-keys) & Svix webhooks, Bird Platform API v1 (`eu1.platform.bird.com/v1/{email,sms}/messages`), [Twilio Messaging Webhooks](https://www.twilio.com/docs/messaging/guides/webhook-request) & `X-Twilio-Signature`.
- **NetScript Precedents:** RFC 0020 (`rfcs/0020-notifications-push-inbox.md`), `@netscript/push-webpush`, `@netscript/plugin-notifications-core/postgres` (`#2902`), `#2908` (archive cancellation), `#2911` (locale outside request).

---

## Phased Delivery & Verification Plan

1. **RFC Ratification (Complete):** Accepted as `RFC 0021` alongside companion [`0022-auth-passwordless-delivery.md`](0022-auth-passwordless-delivery.md) (`RFC 0022`), with standalone package names locked to `@netscript/email` and `@netscript/sms`.
2. **Slice 1 — Email (`@netscript/email` + Layer 2 email bridge + `#2912`):**
   - Implement `@netscript/email` (`.`, `./validation`, `./routing`, `./smtp`, `./resend`, `./bird`, `./webhooks`, `./testing`), `@netscript/plugin-notifications-core` discriminated outbox intents / `DeliveryRecoveryRecord` / atomic KV journal cleanup / byte-aware chunking / PG additive DDL / suppression & provider-hold & correlation stores / `./channels` email bridge / deep-merge preferences / `contracts/v1` schema updates, and `#2912` PG-only service fix.
   - Pass all Layer 1 conformance + Layer 2 workspace verification gates (`deno task arch:check`, `deno task quality:scan`, `deno task publish:dry-run`).
   - Publish coordinated OIDC canary via `.github/workflows/release-canary.yml`.
3. **Slice 2 — SMS (`@netscript/sms` + Layer 2 SMS bridge):**
   - Implement `@netscript/sms` (`.`, `./text`, `./routing`, `./bird`, `./twilio`, `./webhooks`, `./testing`) and Layer 2 SMS bridge.
   - Pass all SMS conformance, boundary-safe GSM-7/UCS-2, Bird/Twilio wire & webhook, and Layer 2 gates.
   - Publish coordinated OIDC canary via `.github/workflows/release-canary.yml`.

---

## Unresolved Questions

1. **Bird `402` idempotency-key caching & deduplication window:** Confirm via official Bird Platform API v1 docs / `eu1` probe: (a) whether `402` caches the `Idempotency-Key`, (b) Bird's exact key-retention duration, key scope, and `409` payload-mismatch behavior (gating `capabilities.idempotencyWindow`), and (c) Bird's exact Email `POST /v1/email/messages` JSON schema, `GET /v1/email/messages/{id}` status path, `Retry-After` on `429`, non-`eu1` regional hostnames, and webhook signature canonicalization (gating `capabilities.signedWebhooks`).
2. **Local SMTP DKIM signing (`RFC 6376`):** Proposed default is relay-side DKIM in Slice 1 (matching all three consumers), leaving optional local DKIM signing for a future additive option.

*(Resolved at acceptance: package names are locked to `@netscript/email` and `@netscript/sms` to match NetScript's standalone capability packages such as `@netscript/kv`, `@netscript/queue`, and `@netscript/cron`, because Layer 1 serves auth, transactional billing, and account-free messaging independently of notifications.)*

---

## Future Possibilities

- **Passwordless Auth Sign-In & Autofill:** Companion RFC [`0022-auth-passwordless-delivery.md`](0022-auth-passwordless-delivery.md) consuming Layer 1 directly for `better-auth` `magicLink`, `emailOTP`, and `phoneNumber` + Fresh UI `InputOTP` WebOTP autofill.
- **Additional Providers & Delivery-Time Attachment Refs:** Postmark, AWS SES (pure WebCrypto SigV4), Mailgun, Vonage, local DKIM signing, and delivery-time `attachmentRef` resolution for Layer 2 notifications.
- **Chat & Outbound Webhook Channels (`#2892` deferred scope):** `@netscript/channel-webhook`, `@netscript/channel-slack`, `@netscript/channel-teams`, `@netscript/channel-discord`, `@netscript/channel-telegram`.
- **Multi-Step Escalation Sagas (`#2893`) & Digest Aggregation (`#2894`):** Composing `in_app` → `push` → `email` → `sms` escalation workflows via `@netscript/plugin-sagas-core` and daily email digests via `@netscript/plugin-workers-core`.
