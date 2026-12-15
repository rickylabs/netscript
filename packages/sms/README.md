# @netscript/sms

[![JSR](https://jsr.io/badges/@netscript/sms)](https://jsr.io/@netscript/sms)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**Standalone, provider-neutral transactional SMS transport for NetScript (RFC 0021): GSM-7/UCS-2
segment guards, WebOTP formatting, Bird Platform API v1, Twilio REST, signed delivery/STOP webhooks,
and layered conformance testing.**

Zero npm runtime dependencies and zero dependency on `@netscript/plugin-notifications-core`.

## Install

```bash
deno add jsr:@netscript/sms@<version>
```

Pin `<version>` to match your workspace NetScript version.

## Quick example

```ts
import { createBirdSmsTransport } from '@netscript/sms/bird';
import { createEnvSecretResolver } from '@netscript/sms/routing';
import { formatWebOtpSms, normalizeToGsm7 } from '@netscript/sms/text';

const transport = createBirdSmsTransport({
  region: 'eu1',
  apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
  secrets: createEnvSecretResolver(),
  defaultFrom: 'AcmeAuth',
  defaultCategory: 'otp',
  maxSegments: 1,
  allowUcs2: false,
});

const text = normalizeToGsm7(formatWebOtpSms({
  messagePrefix: 'Your Acme sign-in code is 123456.',
  originHost: 'app.acme.example',
  code: '123456',
}));

const outcome = await transport.send({
  idempotencyKey: 'otp-2026-12-14-0001',
  to: '+41791234567',
  text,
  category: 'otp',
  sensitivity: 'auth_secret',
});

console.log(outcome.status);
```

## Subpaths

| Subpath                   | Purpose                                                                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@netscript/sms`          | Core `SmsTransportPort`, `SmsNumberLookupPort`, `SmsMessage`, `SmsTransportOutcome`, and `SmsSegmentAnalysis` types.                                                                                                 |
| `@netscript/sms/text`     | Strict E.164 & alphanumeric sender validation, 3GPP TS 23.038 GSM-7/UCS-2 exact segment packing (`analyzeSmsSegments`), `normalizeToGsm7`, `formatWebOtpSms`, and keyed HMAC-SHA-256 `digestPhoneNumber`.            |
| `@netscript/sms/routing`  | `createTenantSmsRouter` (with explicit `invalidate` / `invalidateAll`), stateless `planSmsTransportRecovery`, standalone `withSmsTransportResilience`, and `createEnvSecretResolver` / `createStaticSecretResolver`. |
| `@netscript/sms/bird`     | Bird Platform API v1 regional SMS adapter (`POST /v1/sms/messages` with `text`, `eu1`/`us1` regional hosts, `PT3H` `Idempotency-Key`, `402 E07001` wallet holds, `421 wrong_region`, status readback).               |
| `@netscript/sms/twilio`   | Twilio Programmable Messaging REST adapter (HTTP Basic via `SecretRef`, `From` or `MessagingServiceSid`, `StatusCallback`, error code mapping `21211`/`21610`/`21408`/`21606`, status readback).                     |
| `@netscript/sms/webhooks` | Signed delivery-status and inbound STOP opt-out verifiers (`verifyBirdSmsWebhook` Standard Webhooks HMAC-SHA-256, `verifyTwilioWebhook` `X-Twilio-Signature` HMAC-SHA-1).                                            |
| `@netscript/sms/testing`  | `createCapturingSmsTransport` (redacting `sensitivity: 'auth_secret'` by default), `createFixedTransportClock`, and `verifySmsTransportCoreConformance`.                                                             |

## Docs

- **API docs on JSR:** [jsr.io/@netscript/sms/doc](https://jsr.io/@netscript/sms/doc)

## License

Apache-2.0 — see [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
