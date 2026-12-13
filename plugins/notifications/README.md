# `@netscript/plugin-notifications`

Thin NetScript delivery plugin (Archetype 5) wiring `@netscript/plugin-notifications-core`,
`@netscript/push-webpush`, and `@netscript/push-fcm` into a NetScript workspace:

- **HTTP API (`services/src/main.ts`):** Implements the closed `notificationsContractV1` surface
  (in-app inbox, preferences, push targets, account-free capability target proofs, topics, and
  operator routes) with `/health` and `/health/ready`.
- **Background Processor (`processor/src/main.ts`):** Supervises the four Doctrine-08 loops
  (`outbox.deliver`, `fanout.expand`, `snooze.resurface`, `retention.prune`) and serves `/health`
  with `{ state: 'ready', registryReady: true, dependencyReady: true }`.
- **Scaffolder & CLI (`scaffold.ts`, `cli.ts`):** Emits typed starter contract, browser SDK glue,
  and zero-PII constant-fallback Service Worker (`static/notifications-sw.js`, opt-out via
  `includeServiceWorker: false`).
- **DevTools & MCP App (`frontend/mod.ts`):** Contributes read-only `notifications.console/v1` and
  `plugin.detail/v1` DevTools panels plus the authorized interactive MCP App Inspector
  (`ui://netscript-notifications/inspector`).

## Basic Usage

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
