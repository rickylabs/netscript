---
layout: layouts/base.vto
title: "@netscript/plugin-notifications"
description: NetScript delivery plugin for full-spectrum notifications, Web Push, FCM HTTP v1, real-time in-app inbox, and operator inspector.
templateEngine: [vento, md]
---

# `@netscript/plugin-notifications`

Thin NetScript delivery plugin mounting `@netscript/plugin-notifications-core`,
`@netscript/push-webpush`, and `@netscript/push-fcm` into a NetScript workspace: the 28-procedure
oRPC v1 HTTP service + Durable Streams SSE proxy, the supervised background processor child,
zero-PII Service Worker scaffolder, read-only DevTools console, and interactive MCP App Inspector.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/plugin-notifications` | `./mod.ts` | Root plugin manifest (`notificationsPlugin`) and `verifyNotificationsPlugin`. |
| `@netscript/plugin-notifications/public` | `./src/public/mod.ts` | Public plugin manifest entrypoint. |
| `@netscript/plugin-notifications/plugin` | `./src/adapter/plugin.ts` | Adapter plugin definition and starter resource scaffolders. |
| `@netscript/plugin-notifications/contracts` | `./contracts/v1/mod.ts` | Closed oRPC v1 notifications contract contribution. |
| `@netscript/plugin-notifications/services` | `./services/src/main.ts` | `createNotificationsServiceApp`, `startNotificationsService`, host auth/KV/rate-budget wiring, and SSE stream proxy. |
| `@netscript/plugin-notifications/processor` | `./processor/src/main.ts` | `createNotificationsProcessorRuntime` supervising outbox delivery, fan-out expansion, snooze resurfacing, and retention pruning. |
| `@netscript/plugin-notifications/frontend` | `./frontend/mod.ts` | Read-only DevTools (`notifications.console/v1`) and MCP App (`ui://netscript-notifications/inspector`) contribution envelopes. |
| `@netscript/plugin-notifications/devtools/procedures` | `./frontend/procedures.ts` | Tenant-scoped read-only DevTools snapshot procedure (`notificationsConsoleSnapshot`). |
| `@netscript/plugin-notifications/mcp-apps/inspector` | `./frontend/inspector-html.ts` | Sandboxed MCP Apps interactive inspector HTML guest (`ui/initialize` + `tools/call`). |
| `@netscript/plugin-notifications/scaffold` | `./scaffold.ts` | Executable plugin scaffolder emitting starter contracts and optional zero-PII Service Worker. |
| `@netscript/plugin-notifications/adapter-cli` | `./cli.ts` | Executable plugin-adapter CLI entrypoint. |

## Related packages

- [`@netscript/plugin-notifications-core`](/reference/plugin-notifications-core/)
- [`@netscript/push-webpush`](/reference/push-webpush/)
- [`@netscript/push-fcm`](/reference/push-fcm/)
- [`@netscript/fresh-ui`](/reference/fresh-ui/)
