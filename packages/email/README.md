# @netscript/email

[![JSR](https://jsr.io/badges/@netscript/email)](https://jsr.io/@netscript/email)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**Standalone, provider-neutral email transport for NetScript: pure-Deno TLS SMTP, Resend
HTTP v1, Bird Platform API v1, signed delivery webhooks, and layered conformance testing.**

## Install

```bash
deno add jsr:@netscript/email@<version>
```

Pin `<version>` to match your workspace NetScript version.

## Quick example

```ts
import { createEnvSecretResolver, createTenantEmailRouter } from '@netscript/email/routing';
import { createResendEmailTransport } from '@netscript/email/resend';

const secrets = createEnvSecretResolver();
const transport = createResendEmailTransport({
  apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
  secrets,
  verifiedFromDomains: ['acme.example'],
});

const router = createTenantEmailRouter({
  resolve: () => transport,
});

const outcome = await router.send({
  tenantKey: 'workspace_acme',
  idempotencyKey: 'invoice-issued:inv_42:v1',
  from: { email: 'billing@acme.example', name: 'Acme Billing' },
  to: [{ email: 'finance@customer.example', name: 'Customer Finance' }],
  subject: 'Invoice #42',
  text: 'Your invoice is ready.',
});
console.log(outcome.status);
```

## Subpaths

| Subpath                         | Purpose                                                                                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@netscript/email`              | Core `EmailTransportPort`, `EmailMessage`, `EmailTransportOutcome`, status/secret/clock contracts                                                                    |
| `@netscript/email/validation`   | Address/header validators, canonical normalizer, and keyed HMAC-SHA-256 PII digester                                                                                 |
| `@netscript/email/routing`      | Per-tenant router (`invalidate`), pure `planTransportRecovery`, standalone resilience, `createEnvSecretResolver`                                                     |
| `@netscript/email/smtp`         | Pure-Deno TLS/STARTTLS RFC 5321/5322 SMTP adapter and MIME builder (zero npm deps)                                                                                   |
| `@netscript/email/resend`       | Resend HTTP API v1 adapter (24h idempotency window, `409` classification, status readback)                                                                           |
| `@netscript/email/bird`         | Bird Platform API v1 regional email adapter (`eu1`/`us1`, 3h idempotency window, `402` wallet hold, `409`/`503` classification, status readback, `421` region guard) |
| `@netscript/email/webhooks`     | Signed Resend (Svix) and Bird (Standard Webhooks) delivery-status webhook verifiers and suppression contracts                                                        |
| `@netscript/email/verification` | Auth-agnostic email address ownership verification helper (`issue`, `confirm`, `cancel`) for any host                                                                |
| `@netscript/email/testing`      | Capturing sandbox adapter, loopback SMTP test transport, in-memory verification store, and layered conformance suites                                                |

<a id="runtime-defaults-2917"></a>

## Runtime Defaults

| Setting                                         | Default                                                  | Notes                                                                                                                      |
| ----------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `allowAmbiguousRetry` (`planTransportRecovery`) | `false`                                                  | Opt-in only; requires verified `idempotencyWindow`, matching `routeIdentity`, and matching keyed request fingerprint       |
| `defaultWalletHoldMs` (`planTransportRecovery`) | `900_000` (15 minutes)                                   | Used when `402`/`429` tenant/provider hold lacks a `Retry-After` header                                                    |
| `locale` precedence                             | `message.locale` → host resolver / projection locale     | Validated as BCP-47; invalid tags fail pre-handoff                                                                         |
| `Content-Language` forwarding                   | Automatic across all adapters (`smtp`, `resend`, `bird`) | `validateEmailMessagePreHandoff` sets `Content-Language` from `message.locale` unless already present in `message.headers` |

<a id="address-ownership-verification-netscriptemailverification-2916"></a>

## Address Ownership Verification (`@netscript/email/verification`)

Hosts without Better Auth (for example `@netscript/auth-kv-oauth`) can verify recipient email
ownership directly over any `EmailTransportPort` and host-supplied
`EmailAddressVerificationStorePort`:

1. Call `verifier.issue({ tenantKey, principalId, address })`, which sends a 6-digit code with
   `sensitivity: 'auth_secret'` and `expiresAt` (defaults: 10m TTL, 5 wrong attempts, 5 issues /
   15m).
2. Call `verifier.confirm({ tenantKey, principalId, code })`; on
   `{ status: 'verified', address, verifiedAt, ownershipVersion }`, persist
   `{ address, verifiedAt, ownershipVersion }` on the principal's record.
3. Return `{ address, verified: true, ownershipVersion }` from `RecipientChannelAddressResolverPort`
   in `@netscript/plugin-notifications-core`.

<a id="bird-platform-api-v1-verification-2915-verified-2026-12-14"></a>

## Bird Platform API v1 Contract

Verified against Bird's official Platform API v1 specifications (`2026-12-14`,
`bird.com/docs/api/reference/create-email-message`, `get-email-message`, `api/idempotency`,
`api/errors`, `guides/webhooks`, and `guides/email/events`):

| Capability             | Verified Contract                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regional hosts         | `https://eu1.platform.bird.com`, `https://us1.platform.bird.com` (`api.bird.com` rejected; `421` → `wrong_region`)                                                                                                                                                                                                                                         |
| Send & status readback | `POST /v1/email/messages` (`202`, `category: 'transactional'`, `reply_to: string[]`, `attachments[].content_type`, `track_opens`/`track_clicks`), `GET /v1/email/messages/{id}`                                                                                                                                                                            |
| `Idempotency-Key`      | Workspace-scoped, max 255 chars, **3-hour retention** (`PT3H` = `BIRD_IDEMPOTENCY_WINDOW`), `Idempotency-Replay: true`, `409 E01004 RequestInProgress` → transient `idempotency_in_flight`, `409 E01005 IdempotencyKeyReuse` → terminal `idempotency_payload_mismatch`, `503 E01033 IdempotencyUnavailable` → pre-handoff transient `provider_unavailable` |
| Wallet empty (`402`)   | `E07001 WalletInsufficientBalance` → `transient_error` (`wallet_exhausted`, `holdScope: 'tenant_provider'`, `preHandoff: true`); nothing sent or charged                                                                                                                                                                                                   |
| Signed webhooks        | Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature` `v1,<base64>` HMAC-SHA-256 over `{id}.{timestamp}.{rawBody}` with base64-decoded `whsec_...` secret, 5-minute replay window, secret-rotation multi-signature support); only `bounce_type: 'hard'` (`bounce_class` `10`/`30`) emits `bounced_hard`                                |

## Permissions

- **Root `.`, `./validation`, `./webhooks`, `./verification`:** run in memory and require no Deno permissions.
- **`./routing`:** `createEnvSecretResolver()` requires `--allow-env` for `env` secrets and `--allow-read` for `file` secrets; pure routing and recovery helpers require no permissions.
- **`./smtp`, `./resend`, `./bird`:** require `--allow-net` to the configured SMTP server or provider API host.
- **`./testing`:** capturing sandbox and in-memory verification store require no permissions; the loopback SMTP test transport connects to `127.0.0.1` via `Deno.connect` and requires `--allow-net=127.0.0.1`.

## Docs

- **API docs on JSR:** [jsr.io/@netscript/email/doc](https://jsr.io/@netscript/email/doc)

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
