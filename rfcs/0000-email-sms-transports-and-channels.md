---
rfc: 0000
title: Provider-Neutral Email & SMS Transports and Notification Channel Bridges
status: Draft
authors: ["@rickylabs", "Neon (Draft Author)"]
created: 2026-12-14
tracking-issue: https://github.com/rickylabs/netscript/issues/2892
target-milestone: Durable Background Work
---

# Provider-Neutral Email & SMS Transports and Notification Channel Bridges

## Summary

This RFC establishes a **two-layer messaging architecture** for Email and SMS in NetScript, extending RFC 0020 (`rfcs/0020-notifications-push-inbox.md`) without coupling non-notification callers to the notification subsystem:

1. **Layer 1 — Standalone, Provider-Neutral Transports (`@netscript/channel-email`, `@netscript/channel-sms`, Archetype 2 — Integration):** Each package exports a standalone transport port (`EmailTransportPort`, `SmsTransportPort`) as its **primary surface** with **zero dependency** on `@netscript/plugin-notifications-core` or `plugins/notifications`. Both layers share one safety-first outcome contract (`provider_accepted`, `delivered`, `transient_error`, `failed` with `preHandoff`, `invalid_config`, `ambiguous`), mandatory caller-supplied `idempotencyKey`, `getMessageStatus(providerMessageId)` status readback, signed delivery-status webhook verifiers with suppression hooks, `@netscript/config`-compatible secret references, strict PII/secret redaction (including `sensitivity: 'auth_secret'` isolation), per-tenant transport resolution, and `./testing` capturing adapters and conformance suites. Slice 1 ships `@netscript/channel-email` (pure-Deno TLS SMTP, Resend HTTP v1, Bird Platform API v1); Slice 2 ships `@netscript/channel-sms` (Bird Platform API v1, Twilio REST, GSM-7 normalizer + segment counter/cap, alphanumeric sender ID validation, optional number-lookup hook, and WICG WebOTP `@host #code` formatting).
2. **Layer 2 — Notification Channel Bridges (`@netscript/plugin-notifications-core` + `plugins/notifications`):** Thin additive bridges compose any `EmailTransportPort` or `SmsTransportPort` onto `NotificationContract` (`NotificationChannel` widened additively to `'in_app' | 'push' | 'email' | 'sms'`), reusing RFC 0020's per-category preferences, `Temporal` quiet/staffed-hours engine, atomic KV/PostgreSQL outbox (`withTransactionClient(tx)`), lease-fenced `leased -> sending -> settled` crash recovery, archive cancellation, and redacted delivery ledger — while leaving Layer 1 free for direct callers such as **passwordless auth sign-in** (companion draft RFC [`0000-auth-passwordless-delivery.md`](0000-auth-passwordless-delivery.md)) and **transactional non-principal mail** (customer invoices, billing reminders, and account-free booking messages).

---

## Motivation

Under NetScript Architecture Doctrine Law 1 (`R-PLUGIN-THIN`), shared infrastructure graduates into `@netscript/*` once multiple independent adopters converge on the same boundary. Three production-track NetScript consumers contributed empirical evidence on `#2892`, and all three converge on the exact same two-layer requirement:

1. **Ledgerline (`rickylabs/ledgerline#173`, RFC 0006 — multi-tenant SaaS billing & operations):**
   - Needs the `email` channel on RFC 0020's `NotificationContract` for operator alerts and future daily digests (`#2894`).
   - Simultaneously sends **transactional customer mail** (invoice issued, payment reminders, receipts, checkout and portal links) to a customer's billing contact who has **no principal, no inbox, and no preferences document**.
   - Serves multiple products/workspaces from one deployment, requiring **per-tenant sender identity and per-tenant provider resolution** (not a process-global singleton), **per-recipient language rendering** outside any HTTP request (`#2911`), **PDF attachments with a typed size limit**, **sandbox email/SMS capture** for outbox inspection, **atomic PostgreSQL outbox commit** with business writes (never blindly retrying ambiguous sends), **signed bounce/complaint/receipt webhooks** feeding a readable suppression list, and **SMS segment counts on outcomes** for metered pack billing.
2. **`eis-etl` (private production SMTP sender):**
   - Hand-built ~420 lines of SMTP + MIME + profile + idempotency glue around pinned `nodemailer`, forced to spawn an isolated child process with a cleared environment and scoped network permission solely to sandbox Node's ambient env/network behavior.
   - Established five concrete production outcome invariants (`sent`, `refused`, `transient`, `permanent`, `delivery-uncertain`), durable pre-handoff claims, secret references in connection profiles, zero raw SMTP server replies or recipient addresses escaping the transport boundary, and zero blind application retries.
3. **Garage Booking (65 files / ~21,000 LoC customer-messaging subsystem probed live against Bird `eu1`):**
   - Sends account-free customer Email and SMS where recipients are booking contacts with no user ID, and consent/opt-out/erasure are bound to the booking record — making standalone transport ports a hard adoption prerequisite.
   - Surfaced field-verified Bird Platform API v1 and operational invariants that a shared framework adapter must encode once:
     - **Regional Platform API v1 host** (`https://eu1.platform.bird.com`, `Authorization: Bearer <key>`, no workspace or channel IDs; legacy `api.bird.com` returns `401`, wrong region returns `421 Misdirected Request`).
     - **Wire schema & idempotency:** SMS `POST /v1/sms/messages` requires `{ to, from, text, category }` (`body` returns `422`), uses the `Idempotency-Key` HTTP header, returns `202` with message ID at `id` or `data.id`, and reads status via `GET /v1/sms/messages/{id}`; Email uses `POST /v1/email/messages` (and SMTP at `eu1.smtp.bird.com`).
     - **`402` wallet-empty semantics:** HTTP `402` sends nothing and charges nothing — it MUST be held and retried under the same `Idempotency-Key`, never treated as a permanent failure.
     - **Silent UCS-2 segment trap:** A single non-GSM-7 character (curly quote, `œ`, non-breaking space) silently drops SMS capacity from 160 to 70 chars/segment and multiplies carrier billing.
     - **No automatic failover on `ambiguous`:** Switching providers after a timeout or reset risks duplicate delivery when the first provider actually accepted the message.
4. **Passwordless Identity & Access (`@netscript/auth-better-auth`, companion RFC [`0000-auth-passwordless-delivery.md`](0000-auth-passwordless-delivery.md)):**
   - `better-auth`'s `magicLink`, `emailOTP`, and `phoneNumber` plugins take a `send*` callback; NetScript's `@netscript/fresh-ui` `input-otp` already emits `autoComplete="one-time-code"`. Auth delivery MUST bypass notification preferences and quiet hours, expire quickly, format origin-bound SMS codes (`@host #code`), and keep tokens/OTPs completely out of notification ledgers and telemetry.

### Cost of Not Building Two Layers

- Coupling adapters exclusively to `NotificationChannelAdapterPort` would force Ledgerline's billing mail, Garage Booking's account-free booking messages, and `better-auth`'s magic-link/OTP callbacks to either fake phantom notification principals or build duplicate SMTP/Resend/Bird/Twilio clients outside NetScript.
- Leaving Email and SMS out of `@netscript/plugin-notifications-core` would force adopters who *do* send user notifications over Email/SMS to duplicate quiet hours, preferences, transactional outbox leasing, and audit ledgers.

---

## Guide-Level Explanation

### 1. Layer 1 — Standalone Transactional Email (Non-Principal Billing Mail & Per-Tenant Routing)

Callers that do not target an inbox principal (such as Ledgerline invoices or Garage Booking booking contacts) import `@netscript/channel-email` directly with zero dependency on `@netscript/plugin-notifications-core`.

```ts
import {
  createTenantEmailRouter,
  type EmailTransportPort,
} from '@netscript/channel-email';
import { createBirdEmailTransport } from '@netscript/channel-email/bird';
import { createResendEmailTransport } from '@netscript/channel-email/resend';
import { createSmtpEmailTransport } from '@netscript/channel-email/smtp';

// Compose per-tenant transports from secret references (zero ambient env reads inside adapters).
const emailRouter: EmailTransportPort = createTenantEmailRouter({
  resolve: async (tenantKey) => {
    const cfg = await loadTenantMessagingConfig(tenantKey);
    if (cfg.provider === 'bird') {
      return createBirdEmailTransport({
        region: cfg.birdRegion, // e.g. 'eu1' -> https://eu1.platform.bird.com
        apiKey: cfg.apiKeySecretRef,
        verifiedFromDomains: cfg.verifiedDomains,
      });
    }
    if (cfg.provider === 'resend') {
      return createResendEmailTransport({
        apiKey: cfg.apiKeySecretRef,
        verifiedFromDomains: cfg.verifiedDomains,
      });
    }
    return createSmtpEmailTransport({
      host: cfg.smtpHost,
      port: cfg.smtpPort, // 465 implicit TLS or 587/2525 STARTTLS
      security: cfg.smtpPort === 465 ? 'implicit_tls' : 'starttls',
      auth: { username: cfg.smtpUser, password: cfg.smtpPasswordSecretRef },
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
}, { signal: AbortSignal.timeout(10_000) });

switch (outcome.status) {
  case 'provider_accepted':
    await recordAccepted(invoice.id, outcome.provider, outcome.providerMessageId);
    break;
  case 'transient_error':
    // Safe to hold and retry under the SAME idempotencyKey (e.g. 429 or Bird 402 wallet_exhausted).
    await scheduleRetry(invoice.id, outcome.retryAfter);
    break;
  case 'ambiguous':
    // NEVER fail over to another provider or mint a new idempotencyKey.
    // Reconcile via getMessageStatus or retry strictly with the SAME key when supported.
    await markAmbiguousForReconciliation(invoice.id, outcome);
    break;
  case 'failed':
  case 'invalid_config':
    await recordTerminalFailure(invoice.id, outcome.reasonCode, outcome.preHandoff);
    break;
}
```

### 2. Layer 1 — Standalone SMS (Bird Platform API v1, GSM-7 Normalization & Segment Metering)

```ts
import {
  analyzeSmsSegments,
  normalizeToGsm7,
  validateAlphanumericSenderId,
  validateE164PhoneNumber,
} from '@netscript/channel-sms';
import { createBirdSmsTransport } from '@netscript/channel-sms/bird';

const sms = createBirdSmsTransport({
  region: 'eu1',
  apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
  defaultCategory: 'transactional',
  maxSegments: 1,
});

// Prevent silent UCS-2 downgrade (curly quotes, nbsp, oe ligatures -> 70 chars/seg).
const normalized = normalizeToGsm7('Votre véhicule est prêt — Garage Léman');
const analysis = analyzeSmsSegments(normalized.text);
// analysis: { encoding: 'gsm7', septets: 38, segments: 1, maxSingleSegmentChars: 160 }

const outcome = await sms.send({
  idempotencyKey: `booking-ready:${booking.id}:v1`,
  from: validateAlphanumericSenderId('GarageLeman'),
  to: validateE164PhoneNumber(booking.contactPhone),
  text: normalized.text,
  category: 'transactional',
});

if (outcome.status === 'provider_accepted') {
  // outcome.segmentCount lets Ledgerline meter Garage Booking SMS packs accurately.
  await meterSmsUsage(booking.tenantKey, outcome.providerMessageId, outcome.segmentCount);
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
// refused -> { status: 'failed', reasonCode: 'invalid_recipient', preHandoff: true, retryable: false }
```

### 4. Layer 1 — Signed Delivery-Status Webhooks & Suppression Hooks (`./webhooks`)

```ts
import { verifyResendWebhook } from '@netscript/channel-email/webhooks';

const verified = await verifyResendWebhook({
  rawBody: await req.text(),
  headers: req.headers,
  secret: webhookSecretRef,
  now: clock.now(),
  maxSkewSeconds: 300,
});

if (verified.ok) {
  for (const event of verified.events) {
    if (event.type === 'bounced_hard' || event.type === 'complained') {
      await suppressionHook.recordSuppression({
        tenantKey,
        channel: 'email',
        addressDigest: event.recipientDigest,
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

Apps using RFC 0020 notifications compose Layer 1 transports into `@netscript/plugin-notifications-core` at the host composition root. Preferences, quiet/staffed hours, atomic PostgreSQL `withTransactionClient(tx)` commits, archive cancellation, and the redacted ledger work identically across `in_app`, `push`, `email`, and `sms`.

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
    // Rendered using ctx.locale resolved from recipient record / dispatch input (#2911).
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
      suppressionStore,
    }),
    createSmsChannelAdapter({
      transport: sms,
      defaultFrom: 'AcmeAlerts',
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

### 4.1 Package Topology, Archetypes & Dependency Direction

Both new packages are **Archetype 2 — Integration** (`docs/architecture/doctrine/06-archetypes.md`) with zero runtime dependency on `@netscript/plugin-notifications-core`, `plugins/notifications`, `@netscript/fresh`, or any database/KV package:

| Package | Archetype | Primary Purpose | Dependencies |
| --- | :---: | --- | --- |
| **`@netscript/channel-email`** (`packages/channel-email`) | 2 — Integration | Standalone `EmailTransportPort`, SMTP/Resend/Bird adapters, signed webhooks, capturing test adapter & conformance suite | Zero `@netscript/plugin-notifications-core` dep; `@std/*` / Web Platform / Deno TLS only (zero npm runtime deps) |
| **`@netscript/channel-sms`** (`packages/channel-sms`) | 2 — Integration | Standalone `SmsTransportPort`, Bird/Twilio adapters, GSM-7 normalizer & segment counter, WebOTP formatter, signed webhooks, capturing test adapter & conformance suite | Zero `@netscript/plugin-notifications-core` dep; `@std/*` / Web Platform only (zero npm runtime deps) |
| **`@netscript/plugin-notifications-core`** *(additive)* | 2 — Integration Core | Widens `NotificationChannel`, adds `email`/`sms` projections, `NotificationChannelAdapterPort`, `./channels` structural bridges, `RecipientChannelAddressResolverPort`, `NotificationSuppressionStorePort`, and outbox/PG channel generalization | Structural compatibility with Layer 1 ports (no circular JSR package dependency) |
| **`plugins/notifications`** *(additive)* | 5 — Thin Delivery Plugin | Optional host wiring for email/SMS channels, signed webhook `rawRoutes` helpers, `netscript plugin doctor` checks, and redacted DevTools channel counts | Consumes `@netscript/plugin-notifications-core`; optional peer composition with Layer 1 transports |

**Strict One-Way Dependency Invariant (enforced by tests & `arch:check`):**
- `@netscript/channel-email` and `@netscript/channel-sms` MUST NEVER import `@netscript/plugin-notifications-core` or `plugins/notifications`.
- `@netscript/plugin-notifications-core/channels` binds Layer 1 transports via structural interfaces (`EmailTransportLike` / `SmsTransportLike`) matching `EmailTransportPort` and `SmsTransportPort` identically, keeping the JSR package dependency graph acyclic and minimal.
- Every package root `mod.ts` stays at `<= 20` exported symbols (Doctrine F-5), compiles under `--isolatedDeclarations`, uses zero `as unknown as` casts, and uses injected `Temporal.Instant` / `NotificationClockPort`-compatible clocks (zero ambient `Date.now()` / `new Date()`).

#### Package Subpath Surfaces

**`packages/channel-email/deno.json` exports:**
- `.` (`./mod.ts`): `EmailTransportPort`, `EmailMessage`, `EmailAddress`, `EmailAttachment`, `EmailTransportOutcome`, `EmailMessageStatusResult`, `EmailDeliveryEvent`, `EmailSuppressionRecord`, `EmailSuppressionHook`, `TenantEmailTransportResolver`, `SecretRef`, `SecretResolver`, `validateEmailAddress`, `validateEmailHeaders`, `DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES`, `createTenantEmailRouter`, `withEmailTransportResilience`.
- `./smtp` (`./src/adapters/smtp/mod.ts`): `createSmtpEmailTransport`, `SmtpEmailTransportOptions`, `SmtpSocketConnector`, `buildRfc5322MimeMessage`.
- `./resend` (`./src/adapters/resend/mod.ts`): `createResendEmailTransport`, `ResendEmailTransportOptions`.
- `./bird` (`./src/adapters/bird/mod.ts`): `createBirdEmailTransport`, `BirdEmailTransportOptions`, `BIRD_REGION_HOSTS`.
- `./webhooks` (`./src/webhooks/mod.ts`): `verifyResendWebhook`, `verifyBirdEmailWebhook`, `EmailWebhookVerificationResult`, `EmailWebhookVerifier`.
- `./testing` (`./src/testing/mod.ts`): `createCapturingEmailTransport`, `createLoopbackSmtpEmailTransport`, `verifyEmailTransportConformance`, `CapturingEmailTransport`.

**`packages/channel-sms/deno.json` exports:**
- `.` (`./mod.ts`): `SmsTransportPort`, `SmsMessage`, `SmsTransportOutcome`, `SmsMessageStatusResult`, `SmsDeliveryEvent`, `SmsSuppressionRecord`, `SmsSuppressionHook`, `SmsSegmentAnalysis`, `SmsNumberLookupPort`, `TenantSmsTransportResolver`, `SecretRef`, `SecretResolver`, `validateE164PhoneNumber`, `validateAlphanumericSenderId`, `normalizeToGsm7`, `analyzeSmsSegments`, `formatWebOtpSms`, `createTenantSmsRouter`, `withSmsTransportResilience`.
- `./bird` (`./src/adapters/bird/mod.ts`): `createBirdSmsTransport`, `BirdSmsTransportOptions`, `BIRD_REGION_HOSTS`.
- `./twilio` (`./src/adapters/twilio/mod.ts`): `createTwilioSmsTransport`, `TwilioSmsTransportOptions`.
- `./webhooks` (`./src/webhooks/mod.ts`): `verifyBirdSmsWebhook`, `verifyTwilioWebhook`, `SmsWebhookVerificationResult`, `SmsWebhookVerifier`.
- `./testing` (`./src/testing/mod.ts`): `createCapturingSmsTransport`, `verifySmsTransportConformance`, `CapturingSmsTransport`.

---

### 4.2 Unified Outcome Contract, Idempotency & Status Readback

Every transport adapter (`EmailTransportPort.send` and `SmsTransportPort.send`) returns a discriminated union with **no ambiguous success states** and **explicit pre-handoff attribution**:

```ts
/** Sensitivity classification controlling telemetry, ledger, and sandbox capture behavior. */
export type MessageSensitivity = 'standard' | 'auth_secret';

/** Shared secret reference contract avoiding raw secret strings in config snapshots. */
export type SecretRef =
  | { readonly kind: 'env'; readonly name: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'resolver'; readonly id: string; readonly resolve: (signal?: AbortSignal) => Promise<string> };

/** Injectable secret resolver wired at the host composition root (zero ambient Deno.env inside adapters). */
export interface SecretResolver {
  readonly resolve: (ref: SecretRef, signal?: AbortSignal) => Promise<string>;
}

/** Injectable clock port (zero ambient Date calls). */
export interface TransportClockPort {
  readonly now: () => Temporal.Instant;
  readonly monotonicMs: () => number;
}

/** Static provider capability flags inspected by callers and outbox processors. */
export interface TransportCapabilities {
  /** True when the remote API natively deduplicates retries carrying the same `Idempotency-Key` header (Resend, Bird). */
  readonly providerIdempotencyKey: boolean;
  /** True when `getMessageStatus(providerMessageId)` queries remote provider delivery state. */
  readonly statusReadback: boolean;
  /** True when signed delivery-status webhooks are supported for this provider. */
  readonly signedWebhooks: boolean;
}

/** Unified, lossless send outcome contract across Email and SMS transports. */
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
    /** True when the provider confirmed a replay of an earlier send for the same `idempotencyKey`. */
    readonly idempotencyReplayed?: boolean;
  } & TExtra)
  | ({
    /** Correlated delivery evidence confirmed receipt (never fabricated from a 202 HTTP accept). */
    readonly status: 'delivered';
    readonly provider: string;
    readonly providerMessageId: string;
    readonly idempotencyKey: string;
    readonly deliveredAt: Temporal.Instant;
  } & TExtra)
  | {
    /** Temporary refusal before message handoff; safe to hold and retry under the SAME `idempotencyKey`. */
    readonly status: 'transient_error';
    readonly provider: string;
    readonly reasonCode:
      | 'rate_limited'
      | 'wallet_exhausted'
      | 'provider_unavailable'
      | 'smtp_tempfail'
      | 'network_pre_handoff';
    readonly preHandoff: true;
    readonly retryable: true;
    readonly retryAfter?: Temporal.Duration;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
  }
  | {
    /** Permanent refusal; MUST NOT be retried. `preHandoff` distinguishes local/policy validation from remote rejection. */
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
      | 'policy_rejected'
      | 'provider_rejected';
    readonly preHandoff: boolean;
    readonly retryable: false;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
    readonly actualBytes?: number;
    readonly maxBytes?: number;
    readonly segmentCount?: number;
    readonly maxSegments?: number;
  }
  | {
    /** Credential, region, endpoint, or TLS configuration defect; non-retryable until operator fixes config. */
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
    readonly retryable: false;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
  }
  | {
    /**
     * Network/server state is unknown after request bytes may have left the process.
     * INVARIANT: NEVER auto-fail over to a different provider and NEVER retry with a new `idempotencyKey`.
     */
    readonly status: 'ambiguous';
    readonly provider: string;
    readonly idempotencyKey: string;
    readonly reasonCode:
      | 'connection_reset_after_write'
      | 'response_timeout'
      | 'aborted'
      | 'http_500'
      | 'http_502'
      | 'http_504'
      | 'smtp_post_data_disconnect'
      | 'unparseable_success_response'
      | 'conflict_unverified';
    readonly preHandoff: false;
    readonly retryPolicy: 'same_idempotency_key_only' | 'reconcile_status_first';
    readonly httpStatus?: number;
  };
```

#### Mandatory Outcome & Idempotency Invariants

1. **Mapping across all three consumer taxonomies:**
   - `eis-etl` `sent` → `provider_accepted`, `refused` / `permanent` → `failed` (`preHandoff: true/false`), `transient` → `transient_error`, `delivery-uncertain` → `ambiguous`, config defect → `invalid_config`.
   - Garage Booking's four-way contract (`provider_accepted`, `delivered`, `failed` + `preHandoff`, `ambiguous`) maps verbatim, with `transient_error` (`preHandoff: true`, `retryable: true`) cleanly surfacing `429` `Retry-After` and Bird `402` (`wallet_exhausted`) holds, and `invalid_config` cleanly separating operator defects (`401`/`403`/`421`) from recipient failures.
2. **Idempotency & HTTP `409` Conflict Verification:**
   - Every `send()` call REQUIRES a non-empty `idempotencyKey` (`1..255` printable ASCII chars; empty/whitespace keys fail closed pre-handoff with `failed` / `policy_rejected`).
   - Providers supporting `Idempotency-Key` (Resend, Bird) propagate it on every HTTP attempt.
   - If a provider responds with HTTP `409` on a retried `idempotencyKey`, the adapter verifies whether the response body returns a verified matching message ID / payload confirmation; an unverified `409` (or mismatched fingerprint) returns `ambiguous` (`reasonCode: 'conflict_unverified'`) or `failed` (`policy_rejected`) — never fabricated `provider_accepted`.
   - For providers lacking native HTTP `Idempotency-Key` (`capabilities.providerIdempotencyKey === false`, namely SMTP and Twilio), `ambiguous` ALWAYS sets `retryPolicy: 'reconcile_status_first'` so outbox processors and callers never blindly double-send.
3. **No Automatic Live Failover on `ambiguous`:**
   - `createTenantEmailRouter` and `createTenantSmsRouter` select a provider deterministically per tenant/request. Neither router nor `with*TransportResilience` EVER fails over to a secondary provider after an `ambiguous` outcome.
4. **Status Readback (`getMessageStatus`):**
   - Both `EmailTransportPort` and `SmsTransportPort` expose an explicit `getMessageStatus(providerMessageId, options?)` returning a normalized `MessageStatusResult`:
     - Email statuses: `'queued' | 'provider_accepted' | 'delivered' | 'bounced_hard' | 'bounced_soft' | 'complained' | 'deferred' | 'failed' | 'unknown' | 'unsupported'`.
     - SMS statuses: `'queued' | 'provider_accepted' | 'delivered' | 'undelivered' | 'failed' | 'expired' | 'unknown' | 'unsupported'` plus optional `segmentCount?: number` and `encoding?: 'gsm7' | 'ucs2'`.
   - SMTP returns `{ status: 'unsupported', provider: 'smtp', providerMessageId }` explicitly (never throws or fakes `delivered`).
5. **Hardened HTTP Transport Defaults (matching RFC 0020 §4.7):**
   - Every HTTP adapter enforces `redirect: 'error'`, bounded response reads capped at `64 KiB` (`65_536` bytes — oversized bodies never buffer unbounded memory), explicit `AbortSignal` propagation (default `10_000 ms` timeout if caller omits `signal`), strict `Retry-After` parsing (both delta-seconds and HTTP-date via `Temporal.Instant`), HTTPS-only default endpoint validation, and zero raw response body or credential strings in returned outcomes or thrown errors.
   - **Provider Pacing & Scoped Circuit Breaker (`withEmailTransportResilience` / `withSmsTransportResilience`):** Optional thin wrapper enforcing per-`(provider, tenantKey, host)` `429` pacing (`Retry-After` honor) and circuit-breaking on sustained `5xx`/`invalid_config` bursts, while leaving domain-level per-recipient/per-tenant quotas to the application (or RFC 0008 / `NotificationRateBudgetPort`).

---

### 4.3 `@netscript/channel-email` Contract & Adapters (Slice 1)

#### Port & Message Contract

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
  /** Optional safe custom headers (e.g. `List-Unsubscribe`, `List-Unsubscribe-Post`, `Message-ID`, `X-*`). */
  readonly headers?: Readonly<Record<string, string>>;
  readonly attachments?: readonly EmailAttachment[];
  readonly tags?: Readonly<Record<string, string>>;
  readonly locale?: string;
  readonly sensitivity?: MessageSensitivity; // default 'standard'
  /** Optional absolute expiry instant; if `now >= expiresAt`, adapter refuses pre-handoff (`expired_before_handoff`). */
  readonly expiresAt?: Temporal.Instant;
  readonly correlationId?: string;
}

export interface EmailSendOptions {
  readonly signal?: AbortSignal;
}

export interface EmailTransportPort {
  readonly provider: string;
  readonly capabilities: TransportCapabilities;
  readonly send: (
    message: EmailMessage,
    options?: EmailSendOptions,
  ) => Promise<EmailTransportOutcome>;
  readonly getMessageStatus: (
    providerMessageId: string,
    options?: EmailSendOptions,
  ) => Promise<EmailMessageStatusResult>;
  readonly health?: (options?: EmailSendOptions) => Promise<TransportHealth>;
}
```

#### Mandatory Email Security & Validation Rules (Enforced Pre-Handoff Across All Adapters)

1. **Header-Injection Prevention:** Every `subject`, `EmailAddress.name`, `EmailAddress.email`, `attachment.filename`, `attachment.contentType`, and custom `headers` key/value is checked before handoff. Any CR (`\r`), LF (`\n`), NUL (`\0`), or forbidden override header (`From`, `To`, `Cc`, `Bcc`, `Subject`, `Date`, `MIME-Version`, `Content-Type`, `Content-Transfer-Encoding`, `Return-Path`, `Received`) returns `{ status: 'failed', reasonCode: 'header_injection', preHandoff: true, retryable: false }`. Allowed standard headers include `List-Unsubscribe`, `List-Unsubscribe-Post`, `Message-ID`, `In-Reply-To`, `References`, `Auto-Submitted`, and `X-*`.
2. **Verified `fromDomain` Guard:** Adapters accept `verifiedFromDomains: readonly string[]` (strongly recommended; required in production mode unless explicitly opted out via `allowUnverifiedFromDomain: true`). Any `from.email` whose domain does not match an allowlisted verified domain (exact match or explicit subdomain rule) fails pre-handoff with `from_domain_unverified`.
3. **Attachment Size Cap:** Default `DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES = 10 * 1024 * 1024` (10 MiB total decoded attachment payload across all attachments, configurable lower per adapter/tenant, e.g. 5 MiB for Ledgerline invoice PDFs). Exceeding the cap returns `{ status: 'failed', reasonCode: 'attachment_too_large', preHandoff: true, retryable: false, actualBytes, maxBytes }`.
4. **RFC 2606 / Syntax Validation:** Malformed addresses fail pre-handoff with `invalid_recipient`. `.invalid` domains always fail pre-handoff with `invalid_recipient` (`preHandoff: true`) across all adapters including `./testing` capturing adapters.
5. **Pre-Handoff Expiry:** If `message.expiresAt` is set and `clock.now() >= message.expiresAt`, the adapter returns `{ status: 'failed', reasonCode: 'expired_before_handoff', preHandoff: true, retryable: false }` without touching the network.
6. **Redaction:** Errors, outcomes, and telemetry spans NEVER contain recipient email addresses, display names, subjects, bodies, attachments, `Authorization` headers, SMTP passwords, or raw SMTP/HTTP provider error bodies. Where correlation is needed, callers/telemetry use full SHA-256 hex digests of normalized lowercase email addresses (matching RFC 0020's `sha256Hex`).

#### Email Adapters

1. **Pure-Deno TLS SMTP (`@netscript/channel-email/smtp`):**
   - Implemented directly over `Deno.connectTls` (port `465`, `security: 'implicit_tls'`) and `Deno.connect` + `Deno.startTls` (ports `587`/`2525`, `security: 'starttls'`) with **zero npm runtime dependencies** — eliminating `nodemailer`'s Node shim surface, ambient `process.env` reads, and `eis-etl`'s need for a child-process sandbox.
   - **TLS-only default:** Production `createSmtpEmailTransport` rejects plaintext SMTP (`invalid_config` / `tls_required`). Unencrypted localhost SMTP (`127.0.0.1` / `localhost` / `::1`) is ONLY exposed via `@netscript/channel-email/testing`'s `createLoopbackSmtpEmailTransport` (mirroring `@netscript/push-webpush/testing`).
   - Implements RFC 5321/5322/3207/4954: `EHLO`, mandatory `STARTTLS` upgrade before `AUTH` (refusing if server does not advertise `STARTTLS`), `AUTH PLAIN` / `AUTH LOGIN` (credentials resolved via `SecretRef`), `MAIL FROM` / `RCPT TO` / `DATA` with RFC 5321 §4.5.2 dot-stuffing, deterministic RFC 5322 `Date` from injected `clock`, RFC 2047 UTF-8 Q/B-encoding for non-ASCII `Subject` and display names, `multipart/alternative` (`text/plain` + `text/html`), `multipart/mixed` for base64 attachments, strict 64 KiB server-reply buffer cap, and `AbortSignal` deadline enforcement.
   - **Exact SMTP Outcome Classification:**
     - `250` after `DATA` end (`.`): `provider_accepted` (recording normalized `Message-ID` as `providerMessageId`).
     - Connection/TLS/EHLO/AUTH failure before `DATA`: `invalid_config` (`535` auth failed / TLS error) or `transient_error` (`network_pre_handoff` / `4xx` pre-DATA).
     - `4xx` response to `MAIL FROM`/`RCPT TO`/`DATA` termination: `transient_error` (`smtp_tempfail`, `preHandoff: true` pre-DATA; if `4xx` after `.`, `preHandoff: true` because SMTP guarantees non-acceptance on `4xx`).
     - `5xx` permanent refusal (`550`, `551`, `552`, `553`, `554`): `failed` (`provider_rejected`, `preHandoff: false`, `smtpCode`).
     - Socket disconnect, reset, or timeout **after** transmitting the final `\r\n.\r\n` before receiving the `250`/`4xx`/`5xx` reply: **`ambiguous`** (`smtp_post_data_disconnect`, `retryPolicy: 'reconcile_status_first'`).
   - Supports an injectable `SmtpSocketConnector` for deterministic protocol/crash/timeout/TLS unit tests without live network sockets.
2. **Resend HTTP v1 (`@netscript/channel-email/resend`):**
   - `POST https://api.resend.com/emails` (HTTPS host pinned to `api.resend.com` by default; injectable `fetch` for tests), `Authorization: Bearer <secret>`, `Idempotency-Key: <message.idempotencyKey>`, `Content-Type: application/json`, `redirect: 'error'`, 64 KiB response cap.
   - Maps `from`, `to`, `cc`, `bcc`, `reply_to`, `subject`, `text`, `html`, `headers`, base64 `attachments`, `tags`.
   - `getMessageStatus(id)` calls `GET https://api.resend.com/emails/{encodeURIComponent(id)}` and normalizes `last_event` (`sent`, `delivered`, `bounced`, `complained`, `delivery_delayed`, etc.) into `EmailMessageStatusResult`.
   - `capabilities`: `{ providerIdempotencyKey: true, statusReadback: true, signedWebhooks: true }`.
   - `401`/`403` → `invalid_config` (`auth_failed`), `429` → `transient_error` (`rate_limited` + `Retry-After`), `400`/`422` → `failed` (`provider_rejected`), `500`/`502`/`504`/timeout/reset → `ambiguous` (`same_idempotency_key_only`), `503` → `transient_error` if clearly pre-handoff or `ambiguous` if indeterminate (configurable; conservative default: `500`/`502`/`504` are `ambiguous`, `429` is `transient_error`).
3. **Bird Platform API v1 Email (`@netscript/channel-email/bird`):**
   - **Regional host required:** `region: 'eu1' | 'us1' | ...` (explicit region map, e.g. `eu1` → `https://eu1.platform.bird.com`) or explicit allowlisted `baseUrl` matching `*.platform.bird.com`. Rejects legacy `api.bird.com` at construction (`invalid_config`).
   - `Authorization: Bearer <secret>` (no workspace ID or channel ID).
   - `POST /v1/email/messages` with `Idempotency-Key` header; parses accepted `200`/`202` ID from `id` or `data.id` (missing/unparseable ID on `2xx` returns `ambiguous` / `unparseable_success_response`, never synthetic ID!).
   - `GET /v1/email/messages/{encodeURIComponent(id)}` for `getMessageStatus`.
   - **Field-verified Bird HTTP status mapping:**
     - `401`/`403` → `invalid_config` (`auth_failed`).
     - `421` (`Misdirected Request`) → `invalid_config` (`wrong_region`).
     - `402` (`Payment Required`, wallet empty) → `transient_error` (`wallet_exhausted`, `preHandoff: true`, `retryable: true`) so callers hold and retry under the same `idempotencyKey`.
     - `429` → `transient_error` (`rate_limited`, parsed `Retry-After`).
     - `400`/`422` → `failed` (`provider_rejected`).
     - `500`/`502`/`504`/timeout/reset → `ambiguous` (`same_idempotency_key_only`).
   - Note: Tenants using Bird SMTP relay (`eu1.smtp.bird.com`, ports 587/2525 STARTTLS or 465 implicit TLS) use `createSmtpEmailTransport` directly with zero Bird-specific code.

#### Email Delivery-Status Webhooks & Suppression (`@netscript/channel-email/webhooks`)

- **`verifyResendWebhook`:** Verifies Svix signature headers (`svix-id`, `svix-timestamp`, `svix-signature`, `whsec_...` base64 secret, HMAC-SHA256 via `crypto.subtle`, constant-time byte comparison across space-separated `v1,<sig>` versions, configurable timestamp skew tolerance default `300s`). Maps Resend events (`email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`) into normalized `EmailDeliveryEvent`.
- **`verifyBirdEmailWebhook`:** Verifies Bird HMAC-SHA256 webhook signature header + timestamp replay window via `crypto.subtle` constant-time comparison and normalizes Bird email status events (`delivered`, `bounced_hard`, `bounced_soft`, `complained`, `deferred`, `failed`).
- **Suppression Hook Contract:** Both verifiers produce `recipientDigest` (full SHA-256 hex of normalized lowercase address) and never echo raw bodies into logs. Hosts wire an `EmailSuppressionHook` (or Layer 2 `NotificationSuppressionStorePort`) to record hard bounces and complaints and consult it pre-handoff.

---

### 4.4 `@netscript/channel-sms` Contract & Adapters (Slice 2)

#### Port, Message & GSM-7/WebOTP Domain Contract

```ts
export type SmsCategory = 'transactional' | 'otp' | 'marketing';

export interface SmsMessage {
  readonly idempotencyKey: string;
  readonly tenantKey?: string;
  /** Validated E.164 sender number, verified alphanumeric sender ID (1–11 ASCII alnum w/ >=1 letter), or provider messaging service ID. */
  readonly from: string;
  /** Validated E.164 destination number (`+[1-9][0-9]{6,14}`). */
  readonly to: string;
  readonly text: string;
  readonly category: SmsCategory;
  /** Optional per-message override of maximum allowed segments (fails pre-handoff with `segment_limit_exceeded`). */
  readonly maxSegments?: number;
  /** When `false` (default when `requireGsm7: true`), refuses UCS-2 messages pre-handoff with `encoding_rejected`. */
  readonly allowUcs2?: boolean;
  readonly sensitivity?: MessageSensitivity; // default 'standard'
  readonly expiresAt?: Temporal.Instant;
  readonly correlationId?: string;
}

export interface SmsSegmentAnalysis {
  readonly encoding: 'gsm7' | 'ucs2';
  /** Number of 7-bit septets (GSM-7, counting extension-table chars as 2) or UTF-16 code units (UCS-2). */
  readonly units: number;
  readonly segments: number;
  /** First offending characters when `encoding === 'ucs2'` (useful in pre-send authoring diagnostics, never logged with PII). */
  readonly nonGsm7Chars?: readonly string[];
}

export type SmsTransportOutcome = TransportSendOutcome<{
  readonly segmentCount: number;
  readonly encoding: 'gsm7' | 'ucs2';
}>;

/** Optional host/provider number-lookup hook invoked before send (e.g. carrier validity / VoIP blocking). */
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
    options?: { readonly signal?: AbortSignal },
  ) => Promise<SmsTransportOutcome>;
  readonly getMessageStatus: (
    providerMessageId: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<SmsMessageStatusResult>;
  readonly health?: (options?: { readonly signal?: AbortSignal }) => Promise<TransportHealth>;
}
```

#### Mandatory SMS Helpers & Guards (Pure, Zero-Dep Domain Functions)

1. **`validateE164PhoneNumber(value: string)`:** Strict `^\+[1-9]\d{6,14}$` validation (max 15 digits per ITU-T E.164, no whitespace/punctuation/control chars).
2. **`validateAlphanumericSenderId(value: string)`:** Validates `1..11` ASCII alphanumeric characters (`^[A-Za-z0-9]{1,11}$`) containing at least one ASCII letter (`[A-Za-z]`), rejecting symbols, spaces, and digits-only strings that are not E.164 numbers.
3. **`normalizeToGsm7(input: string, options?)` & `analyzeSmsSegments(text: string)`:**
   - Exact GSM 03.38 basic character set + 9-character extension table (`^ { } \ [ ~ ] | €` costing 2 septets each; boundary-aware multipart splitting so an extension pair never splits across a 153-septet UDH boundary!).
   - Deterministic safe typography normalization (curly quotes `‘’“”` → `'`/`"`, em/en dashes `—`/`–` → `-`, non-breaking/narrow spaces `\u00A0`/`\u202F` → `' '`, ellipsis `…` → `...`, ligatures `œ`/`Œ` → `oe`/`OE`, diacritics outside GSM-7 like `ê`/`î`/`ô`/`û`/`ç` → ASCII fallback when `transliterateDiacritics: true`, preserving GSM-7 native accents `é`, `è`, `à`, `ù`, `ç`→`Ç` or configured policy).
   - Single-segment vs multipart capacities: GSM-7 `160` single / `153` per multipart segment; UCS-2 `70` single / `67` per multipart segment.
   - Adapters check `analyzeSmsSegments` **before handoff**: if `allowUcs2 === false && analysis.encoding === 'ucs2'`, return `failed` (`encoding_rejected`, `preHandoff: true`); if `analysis.segments > effectiveMaxSegments`, return `failed` (`segment_limit_exceeded`, `preHandoff: true`, `segmentCount`, `maxSegments`).
4. **`formatWebOtpSms({ messagePrefix, originHost, code })`:**
   - Formats origin-bound SMS per [WICG WebOTP](https://wicg.github.io/web-otp/) and Apple Domain-Bound Codes: ensures the **final line** is exact `@${originHost} #${code}` with zero trailing text/punctuation after `#${code}`.
   - Validates `originHost` is a valid lowercase RFC 3986 hostname (no scheme, no path, no port, no whitespace, no `@`) and `code` is `4..12` ASCII alphanumerics, returning `{ text, analysis }` so callers can enforce single-segment GSM-7 OTPs by construction.
5. **SMS Segment Metering:** Every `provider_accepted` and `delivered` outcome (and `getMessageStatus` / webhook `SmsDeliveryEvent` when reported by provider) carries `segmentCount` and `encoding` so hosts like Ledgerline can meter SMS usage packs accurately without re-parsing provider payloads.

#### SMS Adapters & Webhooks

1. **Bird Platform API v1 SMS (`@netscript/channel-sms/bird`):**
   - Regional host (`https://{region}.platform.bird.com`, e.g. `eu1`), `Authorization: Bearer <key>`, rejects legacy `api.bird.com`.
   - `POST /v1/sms/messages` with JSON body `{ to, from, text, category }` (**explicitly `text`, never `body`**) and `Idempotency-Key` HTTP header.
   - Accepts `200`/`202`, extracting message ID from `id` or `data.id` (missing ID → `ambiguous` / `unparseable_success_response`).
   - `getMessageStatus(id)` calls `GET /v1/sms/messages/{encodeURIComponent(id)}` and extracts normalized status + provider-reported segment count if present (falling back to computed `segmentCount`).
   - Exact status mapping: `402` → `transient_error` (`wallet_exhausted`, `preHandoff: true`), `421` → `invalid_config` (`wrong_region`), `401`/`403` → `invalid_config` (`auth_failed`), `429` → `transient_error` (`rate_limited` + `Retry-After`), `400`/`422` → `failed` (`provider_rejected`), `500`/`502`/`504`/timeout/reset → `ambiguous` (`same_idempotency_key_only`).
   - `capabilities`: `{ providerIdempotencyKey: true, statusReadback: true, signedWebhooks: true }`.
2. **Twilio REST SMS (`@netscript/channel-sms/twilio`):**
   - `POST https://api.twilio.com/2010-04-01/Accounts/{accountSid}/Messages.json` with HTTP Basic auth (`accountSid` + `authToken` via `SecretRef`, or API Key SID + Secret), `application/x-www-form-urlencoded` body (`To`, `From` or `MessagingServiceSid`, `Body`, optional `StatusCallback`).
   - `getMessageStatus(sid)` calls `GET .../Messages/{encodeURIComponent(sid)}.json` and reads `status` + `num_segments`.
   - `capabilities`: `{ providerIdempotencyKey: false, statusReadback: true, signedWebhooks: true }` — because Twilio's Messages endpoint does not honor an HTTP `Idempotency-Key` header, `ambiguous` outcomes strictly emit `retryPolicy: 'reconcile_status_first'`.
3. **Webhooks (`@netscript/channel-sms/webhooks`):**
   - `verifyBirdSmsWebhook` (HMAC-SHA256 + timestamp skew window, constant-time compare).
   - `verifyTwilioWebhook` (standard Twilio `X-Twilio-Signature` HMAC-SHA1 over exact canonical webhook URL + lexically sorted POST form key/value pairs using `crypto.subtle`, constant-time compare; rejects missing URL or signature).
   - Both emit normalized `SmsDeliveryEvent` (`queued`, `provider_accepted`, `delivered`, `undelivered`, `failed`, `opt_out`) with `recipientDigest` (SHA-256 hex) and optional `segmentCount`, feeding optional `SmsSuppressionHook` on `opt_out` (e.g., carrier `STOP`).

---

### 4.5 Layer 2 — Notification Channel Bridges (`@netscript/plugin-notifications-core` & `plugins/notifications`)

#### Additive Changes to `@netscript/plugin-notifications-core`

1. **Channel Union (`./contract`):**
   - Widen `NotificationChannel` additively from `'in_app' | 'push'` to `'in_app' | 'push' | 'email' | 'sms'`.
   - **Wire & Preferences Backwards Compatibility:**
     - `WireInboxItemSchema.deliveredChannels` widens to `z.array(z.enum(['in_app', 'push', 'email', 'sms']))`.
     - Existing `InboxPreferencesDocument` (`schemaVersion: 1`) records persisted with only `{ in_app, push }` keys remain 100% valid on read: missing `'email'` / `'sms'` boolean keys resolve from the category's `defaultChannels` (defaulting `false` if not in `defaultChannels`). Preferences UI (`NotificationPreferences`) renders toggles only for channels declared by the active contract / enabled on the deployment so existing inbox+push apps see zero UI churn.
2. **Server Projections (`./server`):**
   - Extend `NotificationProjectionsMap<TContract>` with optional `email` and `sms` projection functions per kind, receiving the same typed `payload` and `NotificationProjectionContext` (`locale`, `tenantKey`, `now`, `notificationId`):
     - `EmailProjection`: `{ subject, text, html?, replyTo?, headers?, attachments?, tags? }`
     - `SmsProjection`: `{ text, category?: 'transactional' | 'marketing', from?, maxSegments?, allowUcs2? }`
   - Explicitly forbids `'otp'` / `sensitivity: 'auth_secret'` inside `NotificationProjectionsMap`: auth secrets belong exclusively on Layer 1 (RFC [`0000-auth-passwordless-delivery.md`](0000-auth-passwordless-delivery.md)) and are rejected if passed through the notification gateway.
   - **Per-Recipient Locale Outside Requests (`#2911`):** When `gateway.send()` omits an explicit `locale`, the gateway resolves locale in deterministic precedence: `input.locale` → `channelAddressResolver.resolve(recipient).locale` → stored `preferences.locale` → contract/tenant default locale, passing the resolved BCP-47 tag into `ctx.locale` so `email`/`sms` projections render in the recipient's language even inside background workers.
3. **Channel Adapter Port & Structural Bridges (`./ports/providers` & `./channels`):**
   - Introduce `NotificationChannelAdapterPort<TChannel extends 'email' | 'sms', TProjection>` with non-bivariant readonly arrow-function properties (`channel`, `provider`, `capabilities`, `send`, `getMessageStatus?`, `health?`).
   - Ship `./channels` subpath exporting `createEmailChannelAdapter` and `createSmsChannelAdapter` taking structural Layer 1 transports (`EmailTransportPort` / `SmsTransportPort`), optional `defaultFrom`, optional `suppressionStore`, and mapping `TransportSendOutcome` deterministically into RFC 0020's `DeliveryOutcome` & `DeliveryLedgerEntry`:
     - `provider_accepted` / `delivered` → `DeliveryOutcome` `accepted` (recording `providerMessageId`, optional `segmentCount` metadata on ledger extension).
     - `transient_error` (`rate_limited` / `wallet_exhausted` / `smtp_tempfail` / `network_pre_handoff`) → `rate_limited` or `transient_error` (preserving `retryAfter` and deferring/retrying under the **same** `idempotencyKey` within `expiresAt`).
     - `failed` (`suppressed_recipient`, `invalid_recipient`, `attachment_too_large`, etc.) → terminal `invalid_target` or `payload_too_large` (never retried).
     - `invalid_config` → `invalid_config` (feeds scoped circuit breaker, never retried against recipient).
     - `ambiguous` → `ambiguous_outcome` (quarantined in `ambiguous` outbox state; never failed over to another provider; reconciled via `getMessageStatus` or explicit `same_idempotency_key_only` retry policy only when `capabilities.providerIdempotencyKey && allowAmbiguousRetry`).
4. **Two Narrow Optional Ports (`./ports/stores` & `./ports/security`):**
   - **`RecipientChannelAddressResolverPort`:** Resolves `{ email?: string; phoneE164?: string; locale?: string; verifiedEmail?: boolean; verifiedPhone?: boolean }` for a `principal` or `capability` recipient at dispatch/delivery time. Hosts own user/contact tables; NetScript never duplicates them. Unverified addresses are skipped unless explicitly allowed by policy.
   - **`NotificationSuppressionStorePort`:** `isSuppressed({ tenantKey, channel, addressDigest })` and `recordSuppression({ tenantKey, channel, addressDigest, reason, provider, providerMessageId, occurredAt })`, implemented in `InMemory`, `@netscript/kv`, and `@netscript/plugin-notifications-core/postgres` (`ns_notif_suppressions` additive table).
5. **Outbox & PostgreSQL Generalization (Additive, Zero Breaking Migration):**
   - `DeliveryIntentRecord` gains optional `channel?: NotificationChannel` (default `'push'`), optional `channelPayload?: EmailProjection | SmsProjection`, and optional `recipientAddressDigest?: string` (raw recipient email/phone is resolved at delivery or encrypted/scoped; NEVER stored in `DeliveryLedgerEntry`).
   - In PostgreSQL (`packages/plugin-notifications-core/src/adapters/postgres/schema.ts`), `ns_notif_outbox` adds additive `channel TEXT NOT NULL DEFAULT 'push'` via `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` and creates `ns_notif_suppressions` via `CREATE TABLE IF NOT EXISTS`.
   - `archive(..., { cancelPendingPush: true })` (from `#2908`) cancels pending/deferred intents for that notification across push, email, and SMS atomically in the same KV/PostgreSQL transaction (keeping `cancelPendingPush` as alias/default alongside `cancelPendingDeliveries`).
   - Quiet hours and tenant staffed hours apply identically to `email` and `sms` notification intents (`respectQuietHours`, `respectTenantSchedule`, `deferOutsideWindow`), while **direct Layer 1 callers never traverse this engine**.
6. **`plugins/notifications` Thin Wiring & `#2912` Synergy:**
   - Optional webhook `rawRoutes` helpers mount signed Resend/Bird/Twilio delivery-status endpoints directly onto the notifications service app (feeding `NotificationSuppressionStorePort` and updating ledger status without requiring a separate server).
   - `netscript plugin doctor` adds non-secret diagnostics for configured email/SMS adapters (TLS-only SMTP enforcement, verified `fromDomain`, valid Bird region host, secret-ref presence).
   - Note: `#2912` (*make `KvStore` optional when PostgreSQL stores + rate budget are supplied*) is a companion bug fix tracked independently so PostgreSQL-only hosts like Ledgerline can run `plugins/notifications` without a stand-in `KvStore`.

---

### 4.6 Conformance Testing Kit (`./testing`)

Following RFC 0020's `verifyNotificationStoreConformance`, both packages export a reusable conformance suite:

- **`verifyEmailTransportConformance(factory)`:** Proves required `idempotencyKey` enforcement, header-injection refusal (`\r`/`\n`/`\0` and forbidden headers), `.invalid` domain refusal (`preHandoff: true`), `verifiedFromDomains` enforcement, attachment size cap (`attachment_too_large`, `actualBytes`, `maxBytes`), `expiresAt` pre-handoff refusal, `402` wallet-empty `transient_error`, `429` `Retry-After` parsing, `421` `wrong_region` `invalid_config`, `301`/`302`/`307`/`308` redirect trap (`0` redirected requests), 64 KiB response cap, `AbortSignal` cancellation → `ambiguous`, post-write reset → `ambiguous` with zero failover, redaction check (zero recipient email/secret/body substring in any error or outcome), and `sensitivity: 'auth_secret'` redaction in capturing adapters.
- **`verifySmsTransportConformance(factory)`:** Proves E.164 validation, alphanumeric sender ID validation (1–11 ASCII alnum with >=1 letter), GSM-7 normalization + single/multipart segment math (including 2-septet extension chars at boundary 153/160), UCS-2 silent-downgrade guard (`encoding_rejected`), `maxSegments` refusal (`segment_limit_exceeded`), WebOTP `@host #code` formatting, `segmentCount` reporting on `provider_accepted`, Bird `text` (never `body`) & `Idempotency-Key` wire contract, `402`/`421`/`429`/redirect/64 KiB/ambiguous invariants, and redaction check (zero phone number/OTP code/secret in errors or telemetry).

---

## Drawbacks

1. **Two new JSR packages to provision and maintain:** `@netscript/channel-email` and `@netscript/channel-sms` require one-time JSR package creation and GitHub OIDC workflow linking before canary publication, plus ongoing adapter/webhook maintenance against Resend, Bird, and Twilio APIs.
2. **In-house pure-Deno SMTP client (~400–500 LoC):** Requires careful adherence to RFC 5321/5322/3207/4954 (STARTTLS upgrade, dot-stuffing, RFC 2047 encoding, multipart MIME, multiline reply parsing). Mitigated by confining scope to standard outbound relay submission (STARTTLS + implicit TLS, PLAIN/LOGIN auth) and testing against both deterministic `SmtpSocketConnector` protocol fixtures and a real local SMTP sink (Mailpit / loopback server) in integration tests.
3. **Small shared type duplication (~60 LoC) across the two transport packages:** Keeping `@netscript/channel-email` and `@netscript/channel-sms` independent avoids introducing a third micro-package (`@netscript/messaging-core`), at the minor cost of keeping the structurally identical `TransportSendOutcome` / `SecretRef` / HTTP-guard helpers synchronized via shared conformance tests.

---

## Rationale and Alternatives

| Alternative | Why Considered | Why Rejected (or Deferred) |
| --- | --- | --- |
| **Tie Email/SMS adapters directly to `NotificationChannelAdapterPort`** | Smaller initial API surface (`#2892`'s original sketch). | Rejected by all three consumers and the owner: blocks Better-Auth magic-link/OTP sign-in, Ledgerline customer billing mail (non-principals), and Garage Booking account-free customer messages from adopting the transports without faking notification principals. |
| **Add a 3rd shared package `@netscript/messaging-core`** | Eliminates ~60 LoC of shared outcome/HTTP-guard types between email and SMS. | Rejected for Phase 1 under Doctrine Archetype 2 ("premature port/micro-package"): Email (MIME, attachments, headers, DKIM domains, bounces) and SMS (E.164, GSM-7/UCS-2, segments, WebOTP, carrier DLRs) have distinct domains. TypeScript structural typing makes their `TransportSendOutcome` unions directly interoperable, and provisioning 2 JSR packages instead of 3 keeps the workspace leaner. Can be extracted additively later if a 3rd transport (e.g. webhook/chat) shares the exact seam. |
| **Wrap `npm:nodemailer` for SMTP** | Battle-tested SMTP/MIME library. | Pulls heavy Node compatibility shims (`net`, `tls`, `dns`, `fs`, `child_process`), reads ambient `process.env`, uses ambient `Date`, and forced `eis-etl` to wrap it in an isolated subprocess sandbox. Pure Deno `Deno.connectTls` / `Deno.startTls` preserves least-privilege `--allow-net=<relay>:<port>` and zero npm runtime deps, matching `@netscript/push-webpush`. |
| **Automatic live failover between providers on `ambiguous`** | High-availability intuition. | Explicitly prohibited by Garage Booking and `eis-etl` evidence: an `ambiguous` timeout/reset may have already been accepted by Provider A; failing over to Provider B duplicates customer invoices, booking alerts, or SMS charges. Provider selection is deterministic per tenant/channel via injection. |
| **Ship Slack / Teams / Discord / Telegram / Webhook in the same RFC** | Listed in `#2892` long-term scope. | Zero immediate adopter evidence compared to Email & SMS; keeping chat/webhooks deferred lets Email (Slice 1) and SMS (Slice 2) ship quickly on verified production constraints. |

---

## Breaking Changes and Migration

- **Breaking changes for existing applications:** **None.**
- **Additive widening to note in release notes:**
  - `NotificationChannel` widens from `'in_app' | 'push'` to `'in_app' | 'push' | 'email' | 'sms'`. Existing `InboxPreferencesDocument` (`schemaVersion: 1`) records without `email`/`sms` keys deserialize cleanly using category defaults. Exhaustive TypeScript switches over `NotificationChannel` in internal workspace code are updated in the same PR.
  - PostgreSQL schema (`@netscript/plugin-notifications-core/postgres`) applies idempotent additive DDL (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'push'`, `CREATE TABLE IF NOT EXISTS ..._suppressions`).
- **Consumer migration paths:**
  - **Ledgerline (`#173`):** Adopt `@netscript/channel-email` directly for customer billing mail (with `createTenantEmailRouter`, PostgreSQL outbox witness, attachment cap, and `createCapturingEmailTransport` for sandboxes), `@netscript/channel-email` + `createEmailChannelAdapter` for RFC 0020 operator alerts/digests, and `@netscript/channel-sms` outcome `segmentCount` for metered SMS billing.
  - **`eis-etl`:** Replace its ~420-line subprocess-sandboxed `nodemailer` sender with `@netscript/channel-email/smtp` under native Deno `--allow-net=<smtp-host>:<port>`.
  - **Garage Booking:** Replace custom Bird HTTP/SMTP adapters, GSM-7 normalizer, webhook verifiers, and test sinks with `@netscript/channel-email` and `@netscript/channel-sms`, keeping booking-level consent, erasure, and domain rate quotas in application code.

---

## Prior Art

- **Standards:** [RFC 5321](https://www.rfc-editor.org/rfc/rfc5321.html) (SMTP), [RFC 5322](https://www.rfc-editor.org/rfc/rfc5322.html) (Internet Message Format), [RFC 3207](https://www.rfc-editor.org/rfc/rfc3207.html) (SMTP STARTTLS), [RFC 4954](https://www.rfc-editor.org/rfc/rfc4954.html) (SMTP AUTH), [RFC 2047](https://www.rfc-editor.org/rfc/rfc2047.html) (MIME Header Encoding), [RFC 2606](https://www.rfc-editor.org/rfc/rfc2606.html) (`.invalid` reserved TLD), ITU-T E.164, 3GPP TS 23.038 (GSM 7-bit default alphabet & extension table), [WICG WebOTP](https://wicg.github.io/web-otp/) & Apple Domain-Bound Codes (`@host #code`).
- **Provider APIs:** Bird Platform API v1 (`*.platform.bird.com/v1/{email,sms}/messages`), Resend HTTP API v1 + Svix webhooks, Twilio Programmable Messaging REST API + `X-Twilio-Signature`.
- **NetScript Precedents:** RFC 0020 (`rfcs/0020-notifications-push-inbox.md`), `@netscript/push-webpush` (zero-npm-dep Archetype 2 adapter + `./testing` loopback isolation), `@netscript/plugin-notifications-core/postgres` (`#2902` atomic `withTransactionClient(tx)`), `#2908` (archive cancellation), `#2911` (locale outside request).

---

## Phased Delivery & Verification Plan

1. **RFC Ratification (this PR + companion [`0000-auth-passwordless-delivery.md`](0000-auth-passwordless-delivery.md)):**
   - Review loop per owner routing (`Fable 5.2` → `Astra 6.3` → `Hydrogen` if needed, max 3 loops) plus consumer review from Ledgerline and Garage Booking before owner acceptance and RFC numbering.
2. **Slice 1 — Email (`@netscript/channel-email` + `email` notification channel bridge + `#2912`):**
   - Ship `@netscript/channel-email` (`.`, `./smtp`, `./resend`, `./bird`, `./webhooks`, `./testing`) + `@netscript/plugin-notifications-core` additive Layer 2 email bridge + suppression store + `#2912` PG-only service fix.
   - Verify with `verifyEmailTransportConformance`, real loopback SMTP TLS test, Resend/Bird fixture & redirect/64 KiB/402/421/ambiguous tests, PG atomic transaction tests, `deno task arch:check`, `deno task quality:scan`, `deno task publish:dry-run`.
   - One-time owner JSR package provisioning + OIDC link for `@netscript/channel-email`, followed by coordinated OIDC canary cut.
3. **Slice 2 — SMS (`@netscript/channel-sms` + `sms` notification channel bridge):**
   - Ship `@netscript/channel-sms` (`.`, `./bird`, `./twilio`, `./webhooks`, `./testing`) + Layer 2 SMS bridge.
   - Verify with `verifySmsTransportConformance`, GSM-7 boundary/extension-table/UCS-2 fuzz & golden tests, WebOTP `@host #code` tests, Bird `text`/`Idempotency-Key`/`202`/`402`/`421` & Twilio `X-Twilio-Signature` tests, `arch:check`, `publish:dry-run`.
   - One-time owner JSR package provisioning + OIDC link for `@netscript/channel-sms`, followed by coordinated OIDC canary cut.

---

## Unresolved Questions

1. **Exact package naming confirmation:** Confirm `@netscript/channel-email` and `@netscript/channel-sms` (aligned with `#2892` and Garage Booking's request) versus shorter standalone names `@netscript/email` and `@netscript/sms` before one-time JSR provisioning.
2. **SMTP MIME inline images & `DKIM` signing:** Should Phase 1 pure-Deno SMTP stay focused on TLS relay submission (letting Bird/relay handle DKIM signing, which all three consumers rely on) and leave local DKIM signing (`RFC 6376`) to a future additive option? *(Proposed default: yes — relay-side DKIM in Phase 1.)*
3. **Twilio webhook replay protection:** Twilio's `X-Twilio-Signature` does not include a signed timestamp header by default. Should `verifyTwilioWebhook` accept an optional `seenDeliveryIds` / nonce callback alongside signature verification, or leave idempotent event deduplication entirely to the host/suppression store? *(Proposed default: optional idempotency hook + documented idempotent consumer contract.)*

---

## Future Possibilities

- **Passwordless Auth Sign-In & Autofill:** Companion RFC [`0000-auth-passwordless-delivery.md`](0000-auth-passwordless-delivery.md) consuming Layer 1 directly for `better-auth` `magicLink`, `emailOTP`, and `phoneNumber` + Fresh UI `input-otp` WebOTP autofill.
- **Additional Email/SMS Providers:** Postmark, AWS SES (SigV4 via pure WebCrypto), Mailgun, Vonage, or local DKIM signing as additive subpaths on the exact same ports.
- **Chat & Outbound Webhook Channels (`#2892` deferred scope):** `@netscript/channel-webhook`, `@netscript/channel-slack`, `@netscript/channel-teams`, `@netscript/channel-discord`, `@netscript/channel-telegram`.
- **Multi-Step Escalation Sagas (`#2893`) & Digest Aggregation (`#2894`):** Composing `in_app` → `push` → `email` → `sms` escalation workflows via `@netscript/plugin-sagas-core` and daily email digests via `@netscript/plugin-workers-core`.
