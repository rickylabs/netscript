---
layout: layouts/base.vto
title: "@netscript/plugin-notifications"
description: NetScript delivery plugin for full-spectrum notifications, Web Push, FCM HTTP v1, real-time in-app inbox, and operator inspector.
templateEngine: [vento, md]
---

# `@netscript/plugin-notifications`

Thin NetScript delivery plugin mounting `@netscript/plugin-notifications-core`,
`@netscript/push-webpush`, and `@netscript/push-fcm` (and structurally compatible with
`@netscript/email`) into a NetScript workspace: the 36-procedure version 1 HTTP service (including
operator delivery-problem controls), public signature-verified webhook ingress, Durable Streams SSE
proxy, PostgreSQL-only or KV-backed supervised background processor child, zero-PII Service Worker
scaffolder, read-only DevTools console, and interactive MCP App Inspector.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/plugin-notifications` | `./mod.ts` | Root plugin manifest (`notificationsPlugin`) and `verifyNotificationsPlugin`. |
| `@netscript/plugin-notifications/public` | `./src/public/mod.ts` | Public plugin manifest entrypoint. |
| `@netscript/plugin-notifications/plugin` | `./src/adapter/plugin.ts` | Adapter plugin definition and starter resource scaffolders. |
| `@netscript/plugin-notifications/contracts` | `./contracts/v1/mod.ts` | Closed version 1 notifications contract contribution. |
| `@netscript/plugin-notifications/services` | `./services/src/main.ts` | `createNotificationsServiceApp`, `startNotificationsService`, `createNotificationsWebhookRoute`, `createInMemoryNotificationRateBudget`, host auth/KV/rate-budget wiring, and SSE stream proxy. |
| `@netscript/plugin-notifications/processor` | `./processor/src/main.ts` | `createNotificationsProcessorRuntime` supervising outbox delivery, fan-out expansion, snooze resurfacing, and retention pruning. |
| `@netscript/plugin-notifications/frontend` | `./frontend/mod.ts` | Read-only DevTools (`notifications.console/v1`) and MCP App (`ui://netscript-notifications/inspector`) contribution envelopes. |
| `@netscript/plugin-notifications/devtools/procedures` | `./frontend/procedures.ts` | Tenant-scoped read-only DevTools snapshot procedure (`notificationsConsoleSnapshot`). |
| `@netscript/plugin-notifications/mcp-apps/inspector` | `./frontend/inspector-html.ts` | Sandboxed MCP Apps interactive inspector HTML guest (`ui/initialize` + `tools/call`). |
| `@netscript/plugin-notifications/scaffold` | `./scaffold.ts` | Executable plugin scaffolder emitting starter contracts and optional zero-PII Service Worker. |
| `@netscript/plugin-notifications/adapter-cli` | `./cli.ts` | Executable plugin-adapter CLI entrypoint. |

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `NETSCRIPT_NOTIFICATIONS_APP_ORIGIN` | Recommended | Origin used to validate `href` and push `navigate` URLs (defaults to `https://app.local` in dev). |
| `NETSCRIPT_NOTIFICATIONS_AUTHORITY_URL` | Required for processor | Fail-closed live authority verification endpoint; the processor stays `503` until configured. |
| `NETSCRIPT_AUTH_SERVICE_URL` | For session auth | Base URL of `@netscript/plugin-auth` for `/api/v1/auth/session` delegation (also auto-discovered via Aspire `services__auth__*`). |
| `NETSCRIPT_NOTIFICATIONS_DEFAULT_TENANT` | Optional | Default tenant key assigned to static internal-token callers when absent from claims. |
| `NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKEN` | Optional | Bearer token authenticating internal/operator API calls and outbound authority checks. |
| `NETSCRIPT_NOTIFICATIONS_KV_PATH` | Optional | File-backed Deno KV path when Redis/Garnet KV (`@netscript/kv`) is not attached. |
| `NETSCRIPT_WEBPUSH_VAPID_PUBLIC_KEY` | For Web Push | Base64url uncompressed P-256 VAPID public key (`applicationServerKey`). |
| `NETSCRIPT_WEBPUSH_VAPID_PRIVATE_KEY` | For Web Push | Base64url P-256 VAPID private scalar. |
| `NETSCRIPT_WEBPUSH_VAPID_SUBJECT` | For Web Push | RFC 8292 `mailto:` or `https:` VAPID subject. |
| `NETSCRIPT_WEBPUSH_VAPID_KEY_VERSION` | Optional | Active VAPID key rotation label (default `'v1'`). |
| `NETSCRIPT_FCM_PROJECT_ID` | For FCM | Firebase / GCP project ID for FCM HTTP v1. |
| `NETSCRIPT_FCM_CLIENT_EMAIL` | For FCM | Service-account `client_email` used for RS256 OAuth2 token assertions. |
| `NETSCRIPT_FCM_PRIVATE_KEY` | For FCM | Service-account PKCS#8 PEM private key (literal `\n` escapes supported). |
| `NETSCRIPT_FCM_PRIVATE_KEY_ID` | Optional | Service-account `private_key_id` (`kid` header). |
| `DURABLE_STREAMS_URL` | Optional | Durable Streams server URL for live SSE inbox updates (also auto-discovered via Aspire `services__streams__*`). |

## Related packages

- [`@netscript/email`](/reference/email/)
- [`@netscript/plugin-notifications-core`](/reference/plugin-notifications-core/)
- [`@netscript/push-webpush`](/reference/push-webpush/)
- [`@netscript/push-fcm`](/reference/push-fcm/)
- [`@netscript/fresh-ui`](/reference/fresh-ui/)
