# @netscript/plugin-notifications

[![JSR](https://jsr.io/badges/@netscript/plugin-notifications)](https://jsr.io/@netscript/plugin-notifications)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**NetScript delivery plugin wiring notifications core, Web Push, and FCM HTTP v1 into a workspace
with a 28-route oRPC API, SSE proxy, processor child, DevTools console, and MCP App Inspector.**

## Install

```bash
deno add jsr:@netscript/plugin-notifications@<version>
```

Pin `<version>` to match your workspace NetScript version.

## Quick example

```ts
import { notificationsPlugin, verifyNotificationsPlugin } from '@netscript/plugin-notifications';

const verification = verifyNotificationsPlugin();
console.log(notificationsPlugin.name, verification.ok);
```

## Advanced Usage (In-Process Service & Processor Wiring)

```ts
import { MemoryKvAdapter } from '@netscript/kv';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import { createNotificationsServiceApp } from '@netscript/plugin-notifications/services';
import { createNotificationsProcessorRuntime } from '@netscript/plugin-notifications/processor';

const kv = new MemoryKvAdapter();
const stores = createKvNotificationStores(kv);
const app = createNotificationsServiceApp({ kv, stores });
const processor = createNotificationsProcessorRuntime({
  kv,
  stores,
  authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
});
processor.start();
```

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `NETSCRIPT_NOTIFICATIONS_APP_ORIGIN` | Required in production | Origin used to validate `href` / `navigate` URLs (defaults to `https://app.local` in dev; fails fast at startup in production when unset or `.local`). |
| `NETSCRIPT_NOTIFICATIONS_AUTHORITY_URL` | Required for processor | Fail-closed live authority verifier URL; the processor reports `503` until configured. |
| `NETSCRIPT_NOTIFICATIONS_HOST_MODULE` | Optional | Module path/URL whose default export (or `createNotificationsHostHooks`) injects custom `contract`, `projections`, `gateway`, `stores`, `authenticator`, `authorityVerifier`, `tenantSchedule`, and `retentionHours` into the stock service and processor entrypoints. |
| `NETSCRIPT_NOTIFICATIONS_CONFIG_PATH` | Optional | Path to a JSON runtime config file matching `runtime/notifications.schema.json` (`appOrigin`, `retentionDays`, binding caps). |
| `NETSCRIPT_NOTIFICATIONS_RETENTION_HOURS` | Optional | Retention pruning window in hours for the stock processor (overrides `NETSCRIPT_NOTIFICATIONS_RETENTION_DAYS` and `retentionDays`). |
| `NETSCRIPT_NOTIFICATIONS_RETENTION_DAYS` | Optional | Retention pruning window in days for the stock processor (default `90`). |
| `NETSCRIPT_AUTH_SERVICE_URL` | For session auth | Base URL of `@netscript/plugin-auth` for `/api/v1/auth/session` delegation (also discovered via Aspire `services__auth__*`). |
| `NETSCRIPT_NOTIFICATIONS_DEFAULT_TENANT` | Optional | Default tenant key assigned to static internal-token callers when not carried in claims. |
| `NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKEN` | Optional | Bearer token authenticating internal/operator calls and authority callbacks. |
| `NETSCRIPT_NOTIFICATIONS_INTERNAL_TENANTS` | Optional | Comma-separated tenant allowlist or `'*'` authorizing `NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKEN` to dispatch for multiple tenants. |
| `NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKENS_JSON` | Optional | JSON map of `{ "<token>": "<tenant>" | "*" | ["<tenant-a>", "<tenant-b>"] }` for multi-token/multi-tenant internal relays. |
| `NETSCRIPT_NOTIFICATIONS_KV_PATH` | Optional | File-backed Deno KV path when Redis/Garnet KV (`@netscript/kv`) is not configured. |
| `NETSCRIPT_WEBPUSH_VAPID_PUBLIC_KEY` | For Web Push | Base64url P-256 VAPID public key (`applicationServerKey`). |
| `NETSCRIPT_WEBPUSH_VAPID_PRIVATE_KEY` | For Web Push | Base64url P-256 VAPID private scalar. |
| `NETSCRIPT_WEBPUSH_VAPID_SUBJECT` | For Web Push | RFC 8292 `mailto:` or `https:` VAPID subject. |
| `NETSCRIPT_WEBPUSH_VAPID_KEY_VERSION` | Optional | Active VAPID key rotation label (default `'v1'`). |
| `NETSCRIPT_FCM_PROJECT_ID` | For FCM | Firebase / GCP project ID for FCM HTTP v1. |
| `NETSCRIPT_FCM_CLIENT_EMAIL` | For FCM | Service-account `client_email` used to sign RS256 OAuth2 assertions. |
| `NETSCRIPT_FCM_PRIVATE_KEY` | For FCM | Service-account PKCS#8 PEM private key (literal `\n` escapes supported). |
| `NETSCRIPT_FCM_PRIVATE_KEY_ID` | Optional | Service-account `private_key_id` (`kid` header). |
| `DURABLE_STREAMS_URL` | Optional | Durable Streams server URL for live SSE inbox updates (also discovered via Aspire `services__streams__*`). |

## Security notes

- **Internal token scoping (`#2901`):** User-facing inbox, preference, and target procedures use
  `authentication: 'required'` without an internal-audience exclusion. When supplying a custom
  `authenticator` that accepts both user sessions and a static internal bearer token, restrict the
  internal token to internal routes (such as `POST /api/v1/notifications/dispatch` and `/topics/*`)
  or enforce route-level rules via a custom `authorizer` so an internal token cannot act on user
  inbox endpoints.

## Docs

- **API docs on JSR:**
  [jsr.io/@netscript/plugin-notifications/doc](https://jsr.io/@netscript/plugin-notifications/doc)

## License

Apache-2.0 — see [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
