---
layout: layouts/base.vto
title: Configure the procedure pipeline
description: Correlate request IDs across HTTP and oRPC logs, add post-auth procedure rate limits, enforce procedure authorization, and run non-listening services with ServiceBuilder.start().
templateEngine: [vento, md]
order: 107
---

# Configure the procedure pipeline

NetScript services run cross-cutting controls at two layers: the HTTP edge (CORS, access logging,
pre-auth IP quotas, body limits) and the **oRPC procedure pipeline** that wraps each contract
procedure leaf. Configuring the procedure pipeline gives you unified request IDs across HTTP and
RPC logs, post-auth principal- or tenant-keyed rate limits, transport-neutral procedure
authorization, and non-listening startup and graceful drain through `ServiceBuilder.start()`.

## Prerequisites

- `@netscript/service` (`createService`, `StartedService`, `StartOptions`)
- `@netscript/service/auth` (`createContractAuthorizer`, `ProcedureAuthorizerPort`)
- `@netscript/service/rate-limit` (`createKvRateLimitStore` or `createMemoryRateLimitStore`,
  `ServiceProcedureRateLimitOptions`)

## 1. Correlate HTTP and procedure `requestId`

When you combine `.withLogger()` and `.withRPC()` on `createService()` (or use `defineService()`),
the service builder propagates the incoming HTTP `X-Request-ID` — or the ID minted by
`loggerMiddleware` — into `LoggingPlugin` and into your procedure handler's
`ServiceHandlerContext.requestId`. HTTP access logs and oRPC procedure logs share one request ID
without extra wiring.

```ts
import { createService } from '@netscript/service';
import { router } from './router.ts';

const app = createService(router, { name: 'orders', version: '1.0.0' })
  .withLogger()
  .withRPC()
  .build();
```

If a custom `.withContext()` factory already supplies a non-string `requestId` property, the
pipeline preserves that value on `context.requestId` while still carrying the string correlation ID
internally for logging and audit records.

## 2. Add post-auth procedure rate limits

HTTP-edge `.withRateLimit()` runs *before* authentication and keys on client IP addresses. To
enforce quotas per authenticated principal, tenant, or procedure — or to protect public procedures
inside the oRPC pipeline — call `.withProcedureRateLimit()`:

```ts
import { getKv } from '@netscript/kv';
import { createService } from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createKvRateLimitStore } from '@netscript/service/rate-limit';
import { ordersContract } from '@app/contracts';
import { authenticator } from './auth.ts';
import { router } from './router.ts';

const kv = await getKv();
const procedureQuotaStore = createKvRateLimitStore(kv, {
  prefix: ['orders-proc-quota', 'v1'],
  policy: { kind: 'gcra', burst: 20 },
});

const app = createService(router, { name: 'orders', version: '1.0.0' })
  .withLogger()
  .withAuthn({ authenticator })
  .withAuthz({ authorizer: createContractAuthorizer(ordersContract) })
  .withProcedureRateLimit({
    store: procedureQuotaStore,
    limit: 120,
    windowMs: 60_000,
    key: ({ principal, clientAddress, procedurePath }) =>
      principal
        ? `${String(principal.claims.tenantId ?? 'global')}:${principal.subject}:${procedurePath.join('.')}`
        : `addr:${clientAddress ?? 'unknown'}:${procedurePath.join('.')}`,
  })
  .withRPC()
  .build();
```

`.withProcedureRateLimit()` runs **after** authentication and authorization and **before** Zod
input validation, so unauthenticated or forbidden callers never consume quota or trigger payload
parsing.

- **Startup validation.** At registration, the builder validates `limit`, `windowMs`, `ipv6Prefix`,
  and calls `store.validate?.({ limit, windowMs })` synchronously so misconfigured rolling GCRA
  policies fail at boot rather than on the first request.
- **Default key behavior.** When `key` is omitted, authenticated calls bucket by
  `${tenantId}:${principal.subject}` and unauthenticated public calls bucket by
  `addr:${rateLimitAddressKey(clientAddress, ipv6Prefix)}` (grouping IPv6 addresses by `/64` by
  default, or falling back to `'addr:unknown'` with a one-time warning when no client address is
  available).
- **Typed `429` + `Retry-After`.** On denial, the stage computes `retryAfter` from
  `decision.retryAt ?? decision.resetAt`, writes the HTTP `Retry-After` response header through
  oRPC's `ResponseHeadersPlugin`, and throws an oRPC `RATE_LIMITED` error carrying
  `{ retryAfter, limit }`. Typed SDK clients decode this directly on the defined error branch when
  the procedure contract includes `RATE_LIMITED` (which `baseContract` includes by default).

> [!CAUTION]
> Never share the same `RateLimitStore` instance or serialized KV prefix between HTTP-edge
> `.withRateLimit()` and `.withProcedureRateLimit()`. Sharing one store double-counts HTTP requests
> and violates rolling GCRA's single-policy requirement. `ServiceBuilder` rejects reusing the same
> store instance at registration.

{{ comp.apiTable({
  caption: "ServiceProcedureRateLimitOptions (@netscript/service/rate-limit)",
  rows: [
    { name: "store", type: "RateLimitStore (required)", desc: "Atomic quota store (fixed-window or GCRA), disjoint from any HTTP-edge withRateLimit() store." },
    { name: "limit", type: "number (required)", desc: "Quota budget per windowMs (fixed-window cap, or GCRA sustained-rate numerator and default burst)." },
    { name: "windowMs", type: "number (required)", desc: "Window duration in milliseconds (fixed-window length, or GCRA rate denominator)." },
    { name: "key", type: "(ctx: ProcedureRateLimitKeyContext) => string | Promise<string>", desc: "Optional bucket key resolver receiving { principal?, clientAddress?, procedurePath }." },
    { name: "trustProxy", type: "ServiceProxyTrust?", desc: "Trusted proxy predicate for deriving clientAddress from HTTP requests when omitted. Defaults to false." },
    { name: "ipv6Prefix", type: "number?", desc: "IPv6 prefix length (0–128) for default address keys; defaults to 64." },
    { name: "now", type: "() => number", desc: "Clock returning epoch milliseconds; defaults to Date.now." }
  ]
}) }}

## 3. Enforce procedure-level authentication and authorization

Contract-declared access metadata (`meta.access`) is enforced both at the HTTP edge (preserving
`401`/`403` before body-limit checks and unknown/retired procedure codes) and inside the procedure
pipeline.

### Transport-neutral fallback authorizers

When migrating legacy procedures that do not yet declare `meta.access`, pass a
`ProcedureAuthorizerPort` (`authorizeProcedure`) as the `fallback` to `createContractAuthorizer()`.
Both the HTTP edge and the procedure pipeline invoke it identically using canonical dot-separated
procedure paths instead of HTTP URLs:

```ts
import { createService } from '@netscript/service';
import {
  createContractAuthorizer,
  type ProcedureAuthorizerPort,
} from '@netscript/service/auth';
import { ordersContract } from '@app/contracts';
import { authenticator } from './auth.ts';
import { router } from './router.ts';

const procedureFallback: ProcedureAuthorizerPort = {
  authorizeProcedure: ({ principal, procedurePath }) => ({
    matched: true,
    decision: procedurePath[0] === 'public' || principal.scopes.includes('orders:read')
      ? { allow: true }
      : { allow: false, reason: 'authz.missing-scope:orders:read' },
  }),
};

const authorizer = createContractAuthorizer(ordersContract, {
  fallback: procedureFallback,
});

const app = createService(router, { name: 'orders' })
  .withAuthn({ authenticator })
  .withAuthz({ authorizer })
  .withRPC()
  .build();
```

Do not implement both `authorizeMatch` (HTTP path fallback) and `authorizeProcedure` on the same
fallback object — `createContractAuthorizer()` rejects dual fallbacks at construction so HTTP and
procedure execution cannot disagree.

### Single authentication on HTTP and hardened principal branding

On an authenticated HTTP request, the HTTP edge verifies the credential once and brands the
resulting `Principal` in a private, request-scoped record. The procedure pipeline accepts that brand
without calling `AuthenticatorPort.authenticate()` a second time, while closing replay hazards:

- **Service and audience binding.** A principal verified by one service is rejected by another
  service unless the target service explicitly opts in with `trustSharedPrincipal: true` and lists
  the verifier in `trustedVerifiers` on `AuthnOptions`. Procedures with `audience: 'internal'` never
  accept cross-service delegation and always check the immutable internal audience recorded at
  authentication.
- **Request lifetime and bounded expiry.** The brand expires when the originating request finishes,
  or at `min(claims.exp * 1000, verifiedAt + maxTrustTtlMs)` if that comes first (`maxTrustTtlMs`
  defaults to `300_000` ms). An `exp` claim that is present but not a finite number fails closed. A
  principal without `exp` is trusted only until `verifiedAt + maxTrustTtlMs`. If your policy
  requires an explicit expiry, reject such credentials in your authenticator.
- **Refresh-on-read cookie safety.** Authenticators that rotate single-use cookies or emit headers
  can declare `mayEmitSetCookies: true` or `mayEmitResponseHeaders: true` on `AuthenticatorPort`.
  Outside an HTTP response, the procedure pipeline requires matching `authnSideEffects` callbacks
  (`onSetCookies` / `onResponseHeaders`) *before* invoking `authenticate()`, so a single-use refresh
  token is never consumed when there is no sink to deliver the replacement cookie.

### Idempotent router wrapping

`ServiceBuilder` wraps every procedure leaf (eager and lazy) idempotently per service instance,
including dual `withRPC({ rpcRouter })` alias routers. Re-entering a wrapped leaf inside the same
service runs the pipeline once. Remounting a leaf already wrapped by a *different* service fails
closed with `ServicePipelineConfigError` (`code: 'ROUTER_CLIENT_CROSS_SERVICE_MOUNT'`).

## 4. Start without a network listener

Use `ServiceBuilder.start()` when hosting a service in process (for example with
[`@netscript/sdk/in-process`](/services-sdk/how-to/call-services-in-process/)) or inside a test
harness that needs `onStartup` hooks, database disposal, and graceful draining without binding a
port:

```ts
import { createService } from '@netscript/service';
import { createInProcessServiceClient } from '@netscript/sdk/in-process';
import { ordersContract } from '@app/contracts';
import { db } from '@database';
import { router } from './router.ts';

const started = await createService(router, { name: 'orders', version: '1.0.0' })
  .withLogger()
  .withDatabase(db)
  .withRPC()
  .onStartup(async () => {
    await warmLookupCache();
  })
  .onShutdown(async () => {
    await flushAuditBuffer();
  })
  .start({
    drainTimeoutMs: 10_000,
    disposeDatabases: true,
  });

const orders = createInProcessServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
  app: started.app,
});

const order = await orders.get({ id: 'ord_123' });

// Rejects new calls, aborts shutdownSignal, drains in-flight calls and streams,
// runs onShutdown hooks in reverse order, and disconnects registered databases.
await started.stop();
```

`start(options?)` enforces four lifecycle guarantees:

1. **Clean composition root.** It captures a clean async-context snapshot before running hooks and
   throws `AsyncContextRootCaptureError` if called inside an active request `AsyncLocalStorage`
   store or non-root OpenTelemetry context.
2. **Startup rollback.** `onStartup` hooks run in registration order. If any hook throws,
   registered `onShutdown` hooks run in reverse order with reason `'startup-failure'` and
   databases are disconnected before the error propagates.
3. **In-flight call and stream tracking.** `StartedService.app` tracks active HTTP requests,
   procedure calls, and `eventIterator` streams, linking `shutdownSignal` cancellation into
   handlers and detaching each streaming pull from caller async context.
4. **Idempotent graceful `stop()`.** Calling `started.stop()` (or aborting `StartOptions.signal`)
   refuses new calls with `503 SERVICE_UNAVAILABLE`, waits up to `drainTimeoutMs` (default
   `30_000` ms) for in-flight work, runs `onShutdown` hooks in reverse order, and disconnects
   registered databases when `disposeDatabases` is `true` (default).

## Next steps

- [Call services in process](/services-sdk/how-to/call-services-in-process/) to pair
  `StartedService.app` with typed `@netscript/sdk/in-process` clients.
- [Protect an anonymous service route](/services-sdk/how-to/protect-an-anonymous-route/) for
  pre-auth IP quotas and rolling GCRA store configuration.
- [Services & contracts](/services-sdk/services/) and the
  [`@netscript/service` reference](/reference/service/) for the full builder API.
