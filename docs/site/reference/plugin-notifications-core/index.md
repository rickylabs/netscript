---
layout: layouts/base.vto
title: "@netscript/plugin-notifications-core"
description: Provider-neutral notification contracts, push provider ports, Temporal delivery schedules, KV stores, browser SDK, and testing kit.
templateEngine: [vento, md]
---

# `@netscript/plugin-notifications-core`

Provider-neutral notification contracts, push provider ports, pure-`Temporal` quiet-hours and
staffed-hours scheduling, six narrow Store Ports + transactional Unit-of-Work, `@netscript/kv`
stores, closed version 1 contracts, browser SDK, read-only DevTools panel builders, and a conformance
testing kit.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/plugin-notifications-core` | `./mod.ts` | Curated root contract exports (`defineNotificationKind`, `defineNotificationContract`, gateway, processor, clock, errors). |
| `@netscript/plugin-notifications-core/contract` | `./src/contract/mod.ts` | Browser-safe `defineNotificationKind` and `defineNotificationContract`. |
| `@netscript/plugin-notifications-core/server` | `./src/server/mod.ts` | Server-only projections, action handlers, `createNotificationGateway`, `createNotificationProcessor`, `createKvCircuitBreaker`, telemetry, and wire mappers. |
| `@netscript/plugin-notifications-core/domain/delivery` | `./src/domain/delivery/mod.ts` | `Temporal` quiet/staffed-hours evaluation, immutable deadlines, clamped TTLs, and `Retry-After` parsing. |
| `@netscript/plugin-notifications-core/domain/target` | `./src/domain/target/mod.ts` | `PushEndpointRecord`, `NotificationBindingRecord`, inbox, preferences, and ledger domain types + endpoint transitions. |
| `@netscript/plugin-notifications-core/ports/stores` | `./src/ports/stores/mod.ts` | Six narrow Store Ports (`inbox`, `targets`, `topics`, `preferences`, `outbox`, `ledger`) plus `NotificationUnitOfWorkPort`. |
| `@netscript/plugin-notifications-core/ports/providers` | `./src/ports/providers/mod.ts` | Non-bivariant `PushProviderAdapter`, `registerPushProvider`, and `NotificationClockPort`. |
| `@netscript/plugin-notifications-core/ports/security` | `./src/ports/security/mod.ts` | Live authority, revocation, capability proofs, presence, rate budgets, circuit breaker, URL allowlist, and redaction. |
| `@netscript/plugin-notifications-core/channels` | `./src/channels/mod.ts` | Structural Layer 2 channel bridges (`createEmailChannelAdapter`, `createSmsChannelAdapter`, `asEmailSuppressionHook`, `mapTransportOutcomeToDeliveryOutcome`) with zero static dependency on `@netscript/email` or `@netscript/sms`. |
| `@netscript/plugin-notifications-core/contracts/v1` | `./src/contracts/v1/mod.ts` | Closed 36-procedure version 1 notifications contract (`notificationsContract`), operator delivery-problem schemas, and Zod schemas. |
| `@netscript/plugin-notifications-core/kv` | `./src/adapters/kv/mod.ts` | Portable `@netscript/kv` reference store adapter (`createKvNotificationStores`) with v2 intents, erasure fencing, channel stores, and `healthCheck`. |
| `@netscript/plugin-notifications-core/postgres` | `./src/adapters/postgres/mod.ts` | PostgreSQL store adapter (`createPostgresNotificationStores`, `createPostgresNotificationRateBudget`, `ensurePostgresNotificationSchema`, `buildNotificationsPostgresSchemaUpgradeStatements`, `adaptPgFastClient`, `adaptPrismaSqlClient`, `adaptPgPoolClient`) with host transaction joining (`withTransactionClient`) and `healthCheck`. |
| `@netscript/plugin-notifications-core/sdk` | `./src/sdk/mod.ts` | Browser-safe HTTP + fetch-SSE client (`createNotificationsClient`) and `createPluginInboxDataSource` (with `pollFallbackIntervalMs` fallback and `BroadcastChannel`) structurally compatible with `@netscript/fresh-ui/interactive`. |
| `@netscript/plugin-notifications-core/sdk/browser-push` | `./src/sdk/browser-push.ts` | Browser `PushManager` / Declarative Web Push / iOS PWA detection (`detectBrowserPushSupport`, `urlBase64ToUint8Array`, `extractWebPushAddress`, `createBrowserPushController`) — supplies the complete `SdkPushSubscriptionController` expected by `@netscript/fresh-ui`'s `usePushSubscription`. |
| `@netscript/plugin-notifications-core/devtools` | `./src/devtools/mod.ts` | Read-only `DevToolsUiNode` builders for redacted delivery ledger and circuit-breaker health. |
| `@netscript/plugin-notifications-core/discovery` | `./src/discovery.ts` | Factory-owned discovery metadata (`NETSCRIPT_CONTRIBUTION_BUILDERS`) declaring `defineNotificationContract` and `defineNotificationKind` as axis-free schema factories. |
| `@netscript/plugin-notifications-core/testing` | `./src/testing/mod.ts` | Deterministic clock, in-memory stores, fake push provider, store conformance suite, and RFC 8291 Appendix A vector. |

## Related packages

- [`@netscript/email`](/reference/email/) — standalone Layer 1 email transport (pure-Deno SMTP, Resend, Bird Platform API v1, signed webhooks, address verification).
- [`@netscript/plugin-notifications`](/reference/plugin-notifications/) — thin NetScript plugin mounting the HTTP API, background processor, scaffolder, DevTools panels, and MCP App Inspector.
- [`@netscript/push-webpush`](/reference/push-webpush/) — sovereign RFC 8030 / RFC 8291 / RFC 8292 W3C Web Push adapter.
- [`@netscript/push-fcm`](/reference/push-fcm/) — Firebase Cloud Messaging HTTP v1 adapter.
- [`@netscript/fresh-ui`](/reference/fresh-ui/) — standalone-first composable Notification Inbox UI primitives and hooks.
