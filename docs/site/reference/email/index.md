---
layout: layouts/base.vto
title: "@netscript/email"
description: "Standalone provider-neutral email transport for NetScript: pure-Deno TLS SMTP, Resend, Bird Platform API v1, signed webhooks, address verification, routing, and conformance testing."
templateEngine: [vento, md]
---

# `@netscript/email`

Standalone Layer 1 provider-neutral email transport for NetScript with zero npm runtime
dependencies and zero dependency on `@netscript/plugin-notifications-core`. Suitable for
transactional application mail, passwordless auth sign-in/verification codes, and feeding
`@netscript/plugin-notifications-core/channels`'s Layer 2 email bridge.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/email` | `./mod.ts` | Curated root exports: `EmailTransportPort`, `EmailMessage`, `EmailTransportOutcome`, `SecretRef`, `SecretResolver`, `TransportCapabilities`, and `DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES`. |
| `@netscript/email/validation` | `./src/domain/validation.ts` | Pre-handoff message validation, CRLF/header-injection guards, `.invalid` sink checks, attachment size caps, and keyed HMAC-SHA-256 `digestEmailAddress`. |
| `@netscript/email/routing` | `./src/application/routing.ts` | Multi-tenant email transport router (`createEmailTenantRouter`) and safe `ambiguous` recovery planner (`planTransportRecovery`). |
| `@netscript/email/smtp` | `./src/adapters/smtp/mod.ts` | Pure-Deno TLS (`SMTPS` / `STARTTLS`) SMTP client (`createSmtpEmailTransport`) with RFC 5322 MIME serialization, `AUTH PLAIN` / `AUTH LOGIN`, and strict TLS verification. |
| `@netscript/email/resend` | `./src/adapters/resend/mod.ts` | Resend HTTP v1 adapter (`createResendEmailTransport`) with `Idempotency-Key` (24h window), status readback, and 4xx/5xx/429 classification. |
| `@netscript/email/bird` | `./src/adapters/bird/mod.ts` | Bird Platform API v1 adapter (`createBirdEmailTransport`) with regional `eu1`/`us1` hosts, verified 3-hour `Idempotency-Key`, status readback, `402` wallet hold classification, and `auth_secret` tracking suppression. |
| `@netscript/email/webhooks` | `./src/webhooks/mod.ts` | Standard Webhooks HMAC-SHA-256 verifiers for Resend (`svix-*`, `verifyResendWebhook`) and Bird (`webhook-*`, `verifyBirdEmailWebhook`), replay skew enforcement, and exact multi-recipient bounce attribution. |
| `@netscript/email/verification` | `./src/verification/mod.ts` | Auth-agnostic email address ownership verifier (`createEmailAddressVerifier`) issuing single-use keyed HMAC-hashed codes over any `EmailTransportPort`. |
| `@netscript/email/testing` | `./src/testing/mod.ts` | In-memory `createCapturingEmailTransport`, `createInMemoryEmailAddressVerificationStore`, loopback SMTP helper, and layered conformance test suites. |

## Related packages

- [`@netscript/plugin-notifications-core`](/reference/plugin-notifications-core/) — Layer 2 notification contracts, structural `./channels` bridges, and KV/PostgreSQL stores.
- [`@netscript/plugin-notifications`](/reference/plugin-notifications/) — thin NetScript plugin mounting the 36-route HTTP API, public signed webhook route, and background processor.
