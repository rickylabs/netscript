---
layout: layouts/base.vto
title: "@netscript/sms"
description: "Standalone provider-neutral SMS transport for NetScript: GSM-7/UCS-2 segment guards, WebOTP formatting, Bird Platform API v1, Twilio REST, signed webhooks, routing, and conformance testing."
templateEngine: [vento, md]
---

# `@netscript/sms`

Standalone Layer 1 provider-neutral SMS transport for NetScript with zero npm runtime dependencies
and zero dependency on `@netscript/plugin-notifications-core`. Suitable for account-free booking
confirmations, passwordless WebOTP authentication codes, and feeding
`@netscript/plugin-notifications-core/channels`'s Layer 2 SMS bridge.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/sms` | `./mod.ts` | Curated root exports: `SmsTransportPort`, `SmsNumberLookupPort`, `SmsMessage`, `SmsTransportOutcome`, `SmsSegmentAnalysis`, `SecretRef`, `SecretResolver`, `TransportCapabilities`, and `DEFAULT_MAX_SMS_SEGMENTS`. |
| `@netscript/sms/text` | `./src/domain/text.ts` | Strict E.164 & alphanumeric sender validation, 3GPP TS 23.038 GSM-7/UCS-2 exact segment packing (`analyzeSmsSegments`), `normalizeToGsm7`, `formatWebOtpSms`, and keyed HMAC-SHA-256 `digestPhoneNumber`. |
| `@netscript/sms/routing` | `./src/application/routing.ts` | Per-tenant SMS router (`createTenantSmsRouter` with `invalidate`), stateless `planSmsTransportRecovery`, standalone `withSmsTransportResilience`, and secret resolvers. |
| `@netscript/sms/bird` | `./src/adapters/bird/mod.ts` | Bird Platform API v1 regional SMS adapter (`createBirdSmsTransport`, `eu1`/`us1` hosts, `text` payload field, 3-hour `Idempotency-Key`, `402` wallet hold classification, `421` region guard, status readback). |
| `@netscript/sms/twilio` | `./src/adapters/twilio/mod.ts` | Twilio Programmable Messaging REST adapter (`createTwilioSmsTransport`, HTTP Basic via `SecretRef`, `From` or `MessagingServiceSid`, `StatusCallback`, Twilio error codes, status readback). |
| `@netscript/sms/webhooks` | `./src/webhooks/mod.ts` | Signed delivery-status and inbound STOP opt-out verifiers for Bird Standard Webhooks (`verifyBirdSmsWebhook`) and Twilio (`verifyTwilioWebhook`, `X-Twilio-Signature` HMAC-SHA-1). |
| `@netscript/sms/testing` | `./src/testing/mod.ts` | In-memory `createCapturingSmsTransport` (redacting `sensitivity: 'auth_secret'` by default), `createFixedTransportClock`, and `verifySmsTransportCoreConformance`. |

## Related packages

- [`@netscript/email`](/reference/email/) — Layer 1 standalone email transport with matching outcome, recovery, and webhook patterns.
- [`@netscript/plugin-notifications-core`](/reference/plugin-notifications-core/) — Layer 2 notification contracts, structural `./channels` bridges (`createSmsChannelAdapter`, `asSmsSuppressionHook`), and KV/PostgreSQL stores.
- [`@netscript/plugin-notifications`](/reference/plugin-notifications/) — thin NetScript plugin mounting the HTTP API, public signed webhook route, and background processor.
