---
layout: layouts/base.vto
title: Call services in process
description: Dispatch typed SDK calls directly to a mounted ServiceApp without opening a network socket while keeping HTTP middleware parity.
templateEngine: [vento, md]
order: 106
---

# Call services in process

`@netscript/sdk/in-process` lets a server host, embedded runtime, or integration test call a mounted
`ServiceApp` through the same typed SDK client you use over HTTP, without binding a TCP port or
granting `--allow-net`. Requests flow through Web Platform `Request` and `Response` objects, so
Hono middleware, authentication, authorization, body limits, typed request contributions,
response-cache partitioning, W3C trace propagation, and `AbortSignal` cancellation behave like an
HTTP call.

> [!NOTE]
> `@netscript/sdk/in-process` is a server and host-runtime subpath that isolates `AsyncLocalStorage`
> context using `node:async_hooks` and derives synthetic per-service origins with `node:crypto`.
> Never import it in browser or Fresh island code. Universal SDK entrypoints (`@netscript/sdk`,
> `@netscript/sdk/client`, `@netscript/sdk/presets`, and `@netscript/sdk/ports`) remain browser-safe
> and never pull it in.

## Choose a binding mode

Mount your service with `createService(router, config).build()` (or `start()` when your service
registers `onStartup` or `onShutdown` hooks — see
[Configure the procedure pipeline](/services-sdk/how-to/configure-the-procedure-pipeline/#4-start-without-a-network-listener)),
then bind clients in one of three ways:

{{ comp.tabbedCode({ tabs: [
  {
    label: "Direct app binding",
    lang: "ts",
    code: "import { routeMeta } from '@netscript/contracts';\nimport { oc } from '@orpc/contract';\nimport { implement } from '@orpc/server';\nimport { createService } from '@netscript/service';\nimport { createServiceClient } from '@netscript/sdk/client';\nimport {\n  captureInProcessRootSnapshot,\n  createInProcessServiceClient,\n  createInProcessTransport,\n} from '@netscript/sdk/in-process';\nimport { z } from 'zod';\n\nconst ordersContract = {\n  get: oc\n    .meta(routeMeta({ method: 'GET' }))\n    .input(z.object({ id: z.string() }))\n    .output(z.object({ id: z.string(), status: z.string() })),\n};\n\nconst os = implement(ordersContract);\nconst ordersApp = createService(\n  os.router({\n    get: os.get.handler(({ input }) => ({ id: input.id, status: 'confirmed' })),\n  }),\n  { name: 'orders' },\n)\n  .withRPC({ rpcPath: '/api/rpc/v1/orders' })\n  .build();\n\n// Capture the clean async root once at startup, outside any active request.\ncaptureInProcessRootSnapshot();\n\n// Option A: pass createInProcessTransport({ app }) to createServiceClient\nconst orders = createServiceClient({\n  contract: ordersContract,\n  serviceName: 'orders',\n  transport: createInProcessTransport({ app: ordersApp }),\n});\n\n// Option B: convenience factory with identical typing and cache wiring\nconst ordersDirect = createInProcessServiceClient({\n  contract: ordersContract,\n  serviceName: 'orders',\n  app: ordersApp,\n});\n\nconst order = await orders.get({ id: 'ord_123' });\nconst sameOrder = await ordersDirect.get({ id: 'ord_123' });"
  },
  {
    label: "Scoped registry (parallel tests)",
    lang: "ts",
    code: "import { defineServices } from '@netscript/sdk/presets';\nimport {\n  createInProcessServiceRegistry,\n  createInProcessTransport,\n} from '@netscript/sdk/in-process';\nimport { billingContract, ordersContract } from '@app/contracts';\nimport type { ServiceApp } from '@netscript/service';\n\ndeclare const ordersApp: ServiceApp;\ndeclare const billingApp: ServiceApp;\n\nconst registry = createInProcessServiceRegistry();\nregistry.register('orders', ordersApp);\nregistry.register('billing', billingApp);\n\nconst inProcess = createInProcessTransport({ registry });\n\nconst { clients, queries, queryUtils } = defineServices({\n  orders: { contract: ordersContract, transport: inProcess },\n  billing: { contract: billingContract, transport: inProcess },\n});\n\nconst order = await clients.orders.get({ id: 'ord_123' });"
  },
  {
    label: "Default process registry",
    lang: "ts",
    code: "import { createServiceClient } from '@netscript/sdk/client';\nimport {\n  clearInProcessServices,\n  createInProcessTransport,\n  registerInProcessService,\n} from '@netscript/sdk/in-process';\nimport { ordersContract } from '@app/contracts';\nimport type { ServiceApp } from '@netscript/service';\n\ndeclare const ordersApp: ServiceApp;\n\n// At host startup:\nregisterInProcessService('orders', ordersApp);\n\n// In consumer modules (constructed before or after registration):\nconst orders = createServiceClient({\n  contract: ordersContract,\n  serviceName: 'orders',\n  transport: createInProcessTransport(),\n});\n\nconst order = await orders.get({ id: 'ord_123' });\n\n// In test teardown:\nclearInProcessServices();"
  }
] }) }}

When omitting `transport`, `createServiceClient()` and `defineServices()` continue to use the
default `{ kind: 'http' }` transport with Aspire discovery. Combining an in-process transport with
HTTP-only options such as `resolveServiceUrl` throws a `TypeError` at client construction.

Every `ServiceApp` returned by `build()`, `start()`, or `serve()` satisfies the structural
`InProcessServiceApp` interface (`{ fetch(request: Request): Response | Promise<Response> }`)
without casts.

## Isolate async context at startup

In a single process, calling `app.fetch(request)` directly would otherwise inherit the caller's
active `AsyncLocalStorage` stores (OpenTelemetry spans, `@netscript/logger` context, auth request
storage, or application stores). To prevent ambient state from leaking across service boundaries,
the in-process transport detaches every dispatch and response-body read onto a clean
composition-root `AsyncLocalStorage.snapshot()`.

Call `captureInProcessRootSnapshot()` once during process bootstrap, before handling requests:

```ts
import { captureInProcessRootSnapshot } from '@netscript/sdk/in-process';

captureInProcessRootSnapshot();
```

If `captureInProcessRootSnapshot()` or an uninitialized `createInProcessTransport()` runs inside an
active OpenTelemetry span or registered framework `AsyncLocalStorage` store, it fails closed with
`InProcessServiceError` (`code: 'IN_PROCESS_ROOT_CONTEXT_ACTIVE'`) instead of caching a
contaminated snapshot. Only explicit `Request` headers — including W3C `traceparent`/`tracestate`
when `propagateTraceContext` is enabled — cross the hop into the mounted service.

## Cancel in-flight calls and streams

Pass a per-call `AbortSignal` through the call context just as you would over HTTP. Aborting cancels
both an in-flight handler and any unread or streaming response body:

```ts
const controller = new AbortController();
const pending = orders.get({ id: 'ord_123' }, { context: { signal: controller.signal } });
controller.abort(new Error('request cancelled'));
// Mounted handler observes signal.aborted === true; `pending` rejects with the abort reason.
```

## Registry rules and cache isolation

Both `createInProcessServiceRegistry()` and the default registry helpers
(`registerInProcessService`, `unregisterInProcessService`, `resolveInProcessService`,
`clearInProcessServices`) enforce strict lookup rules:

- **No silent overwrites.** Registering a name that already exists throws `InProcessServiceError`
  with code `IN_PROCESS_SERVICE_DUPLICATE` unless you pass `{ replace: true }`.
- **No silent HTTP fallback.** Resolving an unregistered service name throws `InProcessServiceError`
  with code `IN_PROCESS_SERVICE_NOT_FOUND`.
- **Lookup isolation only.** Scoped registries and `clearInProcessServices()` isolate service lookup
  only. Server `CacheQuery` stores and TanStack `QueryClient` instances key cached entries by
  resource, action, input, and contribution partition — not by registry or `ServiceApp` instance.
  When replacing a mounted app in a test or host that shares a cache, invalidate the affected
  resource prefix or create a fresh cache instance.

{{ comp.apiTable({
  caption: "InProcessServiceError codes (@netscript/sdk/in-process)",
  rows: [
    { name: "IN_PROCESS_SERVICE_INVALID", type: "error code", desc: "Invalid service name (empty or surrounding whitespace) or invalid app (missing fetch function)." },
    { name: "IN_PROCESS_SERVICE_DUPLICATE", type: "error code", desc: "Attempted to register an already-registered service name without { replace: true }." },
    { name: "IN_PROCESS_SERVICE_NOT_FOUND", type: "error code", desc: "Service name was not registered in the active in-process registry." },
    { name: "IN_PROCESS_REDIRECT_UNSUPPORTED", type: "error code", desc: "Mounted service returned a 301, 302, 303, 307, or 308 redirect; in-process dispatch refuses redirects instead of following them." },
    { name: "IN_PROCESS_BODY_UNUSABLE", type: "error code", desc: "Request or response body was already disturbed or locked before dispatch." },
    { name: "IN_PROCESS_ROOT_CONTEXT_ACTIVE", type: "error code", desc: "Root snapshot capture ran inside an active OpenTelemetry span or registered AsyncLocalStorage store." }
  ]
}) }}

## HTTP parity boundaries

The in-process transport shares the SDK's RPC link, request contribution pipeline, response-cache
partitioning, and W3C trace injection, so middleware, auth, body limits, and error envelopes match
HTTP. A few transport boundaries differ by design:

| Behavior | HTTP transport | In-process transport |
| --- | --- | --- |
| Origin identity | Discovered `http(s)://` service URL | Deterministic synthetic `https://<service>.in-process.localhost` origin (`secure: true`), isolating origin-scoped contributions per service. |
| Redirect responses | Refused via `redirect: 'error'` | Refused on `301`, `302`, `303`, `307`, and `308` with `InProcessServiceError` (`IN_PROCESS_REDIRECT_UNSUPPORTED`) and zero network fallback. |
| Socket peer (`remoteAddr`) | Supplied by `Deno.serve` | Omitted (no TCP socket). Services using `.withRateLimit()` should supply a custom logical `key` or use `.withProcedureRateLimit()`. |
| Request body limits (`withBodyLimit`) | Enforced via `Content-Length` or streaming byte counter (`413`) | Enforced identically via the streaming byte counter (`413`). |
| Cancellation (`AbortSignal.reason`) | Aborting cancels the HTTP exchange. The server sees the connection close; the caller's `reason` is not sent over the network. | The caller's signal reaches the mounted handler, so its request signal aborts with the caller's original `reason`. |

{{ comp callout { type: "TIP" } }}
For services that use <code>.withRateLimit()</code> on routes called in process, provide a logical
<code>key</code> (such as a tenant or principal identifier) or move the quota to
<code>.withProcedureRateLimit()</code>. Without socket peer metadata, IP-based limiters fall back to
the shared <code>unknown</code> bucket.
{{ /comp }}

## Next steps

- [Configure the procedure pipeline](/services-sdk/how-to/configure-the-procedure-pipeline/) to run
  `onStartup` / `onShutdown` hooks without a TCP listener (`ServiceBuilder.start()`) and add
  procedure-level rate limits.
- [Handle SDK errors with oRPC v2](/services-sdk/how-to/handle-sdk-errors/) to inspect
  HTTP status codes and transport errors consistently across HTTP and in-process links.
- See the [`@netscript/sdk` reference](/reference/sdk/#in-process-service-link-netscriptsdkin-process)
  for the full `@netscript/sdk/in-process` symbol list.
