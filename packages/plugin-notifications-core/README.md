# @netscript/plugin-notifications-core

[![JSR](https://jsr.io/badges/@netscript/plugin-notifications-core)](https://jsr.io/@netscript/plugin-notifications-core)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**Provider-neutral notification contracts, push provider ports, `Temporal` quiet-hours engine, KV
stores, browser SDK, and conformance testing kit for NetScript.**

`@netscript/plugin-notifications-core` is the Archetype 2 Integration core for NetScript
notifications, full-spectrum push delivery, and composable In-App Inbox integration. It defines
browser-safe notification contracts (`./contract`), server-only projections and action handlers
(`./server`), generation-fenced push endpoints and bindings (`./domain/target`), pure-`Temporal`
quiet/staffed-hours TTL clamping (`./domain/delivery`), six backend-agnostic Store Ports +
unit-of-work (`./ports/stores`), `@netscript/kv` reference stores (`./kv`), closed v1 notification contracts on oRPC 2
(`./contracts/v1`), browser SDK (`./sdk`), DevTools read-panel builders (`./devtools`), and a
conformance testing kit including the RFC 8291 Appendix A vector (`./testing`).

## Install

```bash
deno add jsr:@netscript/plugin-notifications-core@<version>
```

Pin `<version>` to match your workspace NetScript version.

## Quick example

```ts
import {
  defineNotificationContract,
  defineNotificationKind,
} from '@netscript/plugin-notifications-core/contract';
import { z } from 'zod';

const orderShipped = defineNotificationKind({
  kind: 'order.shipped',
  category: 'orders',
  severity: 'info',
  payload: z.object({ orderId: z.string(), carrier: z.string() }),
});

export const notifications = defineNotificationContract({
  version: 1,
  categories: {
    orders: { label: 'Orders', defaultChannels: ['in_app', 'push'] },
  },
  kinds: [orderShipped] as const,
});
```

## Public surface

| Entry                | Purpose                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `.`                  | Curated root exports (`<= 20` symbols)                                                                        |
| `./contract`         | Browser-safe `defineNotificationKind` and `defineNotificationContract`                                        |
| `./server`           | Server-only projections, action handlers, gateway, supervised processor, KV breaker, telemetry                |
| `./domain/delivery`  | `Temporal` schedule evaluation, immutable deadlines, clamped TTL, `Retry-After` parser                        |
| `./domain/target`    | `PushEndpointRecord`, `NotificationBindingRecord`, inbox & ledger domain types                                |
| `./ports/stores`     | Six narrow Store Ports + transactional `NotificationUnitOfWorkPort`                                           |
| `./ports/providers`  | Non-bivariant `PushProviderAdapter`, `registerPushProvider`, `NotificationClockPort`                          |
| `./ports/security`   | Authority, revocation, capability proof, schedule, presence, URL allowlist & redaction                        |
| `./channels`         | Structural Layer 2 email/SMS channel bridges (`createEmailChannelAdapter`, `asEmailSuppressionHook`)          |
| `./contracts/v1`     | Closed v1 notifications contract with 36 oRPC procedures & operator delivery-problem schemas (`R-PLUGIN-SEAM`)      |
| `./kv`               | Portable `@netscript/kv` store adapter (`MemoryKvAdapter`, Deno KV, Redis) with channel stores & `healthCheck` |
| `./postgres`         | PostgreSQL store & rate-budget adapter (`createPostgresNotificationStores`, `createPostgresNotificationRateBudget`) |
| `./sdk`              | Browser-safe client + `createPluginInboxDataSource` (SSE, `pollFallbackIntervalMs`, Broadcast)                |
| `./sdk/browser-push` | Browser `PushManager` / Declarative Push controller (`createBrowserPushController` for `usePushSubscription`) |
| `./devtools`         | Read-only `DevToolsUiNode` builders                                                                           |
| `./testing`          | Deterministic clock, in-memory stores, fake provider, conformance suite, RFC 8291 vector                      |

## Notes

- **Process provider credentials:** Only processes that actually deliver pushes (the
  background processor and the API service when validating registrations/test sends) require push
  provider credentials such as VAPID keys. Dispatching worker processes sharing KV or PostgreSQL can
  pass `enabledProviders: ['webpush', 'fcm']` to `createNotificationGateway()` so intents are
  enqueued without holding delivery secrets; any binding whose provider is in neither `providers`
  nor `enabledProviders` is reported in `receipt.skippedPushBindings`.
- **Browser push enrollment:** Pass `createBrowserPushController(...)` from
  `@netscript/plugin-notifications-core/sdk/browser-push` as the `push` option to
  `createPluginInboxDataSource()` to supply the complete `SdkPushSubscriptionController` expected by
  `@netscript/fresh-ui`'s `usePushSubscription()`.
- **PostgreSQL & transaction joining:** Use `createPostgresNotificationStores(client)`
  with `adaptPgFastClient` or `adaptPgPoolClient`, and call
  `stores.withTransactionClient(tx)` inside a host SQL transaction to commit domain writes and
  notifications atomically.

## Permissions

- **Root `.`, `./contract`, `./domain/*`, `./ports/*`, `./contracts/v1`, `./channels`, `./sdk`, `./sdk/browser-push`, `./devtools`, `./testing`:** run in memory with no Deno permissions (browser SDK uses standard `fetch` / `EventSource` / `PushManager`).
- **`./server`, `./kv`, `./postgres`:** inherit the permissions of the caller's backing store (`--unstable-kv` for Deno KV, or `--allow-net` for Redis / PostgreSQL hosts).

## Docs

- **API docs on JSR:**
  [jsr.io/@netscript/plugin-notifications-core/doc](https://jsr.io/@netscript/plugin-notifications-core/doc)

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
