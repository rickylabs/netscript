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

## Docs

- **API docs on JSR:**
  [jsr.io/@netscript/plugin-notifications/doc](https://jsr.io/@netscript/plugin-notifications/doc)

## License

Apache-2.0 — see [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
