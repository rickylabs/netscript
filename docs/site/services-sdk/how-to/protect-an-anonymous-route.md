---
layout: layouts/base.vto
title: Protect an anonymous service route
description: Protect an anonymous route with a shared client-address quota and explicit proxy trust.
templateEngine: [vento, md]
order: 104
---

# Protect an anonymous service route

This recipe protects an anonymous device-flow start/poll pair with a shared client-address quota,
without a signed-in principal. You add the service builder's rate-limit stage before the route
handlers; the same stage protects the RPC and REST projections when you select their URL paths.

## Reserve the quota in KV

Give this policy a dedicated KV prefix. All service instances use that prefix and the same limit,
window, and key policy. They need synchronized clocks. A KV backend must implement atomic
compare-and-set; unsupported backends fail when the store is constructed.

```ts
import { getKv } from '@netscript/kv';
import { createService } from '@netscript/service';
import { createKvRateLimitStore } from '@netscript/service/rate-limit';

const kv = await getKv();
const store = createKvRateLimitStore(kv, { prefix: ['device-flow', 'anonymous-quota'] });
const running = await createService({}, { name: 'device-flow' })
  .withRateLimit({
    routes: ['/device/start', '/device/poll'],
    limit: 10,
    windowMs: 60_000,
    store,
  })
  .route('post', '/device/start', (c) => c.json({ started: true }))
  .route('post', '/device/poll', (c) => c.json({ pending: true }))
  .serve({ hostname: '127.0.0.1', port: 0 });

// A supervisor owns the listener and the KV connection lifecycle.
await running.stop();
await kv.close();
```

Replace the example handlers with the device-flow implementation. The limiter is an independent
service middleware stage; it does not require a phone/web app session or background work driven by
browser reads. Use workers, sagas, or triggers for background work.

The two selected paths share ten accepted requests per client per epoch-aligned minute. Rejections
return `429`, JSON `{ error: 'RATE_LIMITED' }`, and `Retry-After` as whole seconds rounded up to
that window's end. Unselected paths perform no quota-store IO. Exact paths match every HTTP method;
`'/device/*'` matches the subtree and its root, while `'/devices'` stays outside it.

For oRPC handlers select both the REST URL (for example `'/api/device/start'`) and the RPC URL (for
example `'/api/rpc/device/start'`). Install CORS/logging before the quota stage to retain response
headers and logs on rejections. `withRateLimit()` uses `use()` ordering: it runs before the
auth/body-limit stages and deferred custom/RPC routes. Install it before `withHealth()` or
`withServiceInfo()` if you select those immediate routes. Repeated calls add independent stages.

## Choose a trustworthy client key

`serve()` supplies the socket peer to Hono, including on TLS listeners. Hono's Deno `getConnInfo`
continues to report that peer. The limiter defaults to this address. A mounting host must pass
`{ remoteAddr }` to `app.fetch(request, env)`, or supply a custom `key`; without metadata, clients
share the `unknown` bucket. The stage logs a warning once when it first encounters this fallback,
through the request logger or the service package logger. Configure logging to make it visible.

Forwarded headers are ignored by default, matching the auth transport policy. Enable XFF only with
an explicit predicate that identifies trusted proxy addresses:

```ts
import {
  createMemoryRateLimitStore,
  type ServiceRateLimitOptions,
} from '@netscript/service/rate-limit';

const options: ServiceRateLimitOptions = {
  routes: ['/device/*'],
  limit: 10,
  windowMs: 60_000,
  store: createMemoryRateLimitStore(),
  trustProxy: (address) => address === '192.0.2.10',
};
```

The resolver starts at the socket and walks XFF right to left while each hop is trusted. It stops at
the first untrusted address, so a spoofed leftmost value cannot bypass the quota. An untrusted
socket cannot enable header trust. Proxies must overwrite XFF or append the actual socket peer;
restrict direct access as appropriate for the deployment. Malformed chains, chains over 32 hops, and
headers over 8192 characters fall back to the socket address. This option does not change OAuth
protocol-header trust; configure auth's `trustProxyHeaders` independently.

IPv6 address keys are canonicalized and grouped by /64 by default, including trusted XFF addresses.
Rotating interface IDs within that network shares one bucket instead of evading quota or consuming
one memory-store slot per address. Set `ipv6Prefix` to an integer from 0–128 to choose another
prefix; `/128` keeps individual IPv6 hosts, and `/0` shares one IPv6 bucket per scope ID. Scope IDs
remain distinct. IPv4-mapped IPv6 addresses (`::ffff:0:0/96`) are converted to dotted IPv4 before
prefix masking and use the same bucket as the corresponding native IPv4 address. Distinct IPv4
clients retain independent quotas on dual-stack listeners and behind proxies writing mapped forms,
regardless of `ipv6Prefix`. Native IPv4 addresses are unchanged. Custom `key` results are used
verbatim, and proxy trust and Hono's socket metadata still use the original address. Grouping can
throttle several clients on one IPv6 network; choose a prefix suited to your deployment. Prefix
grouping reduces address churn within a network, but does not prevent exhaustion by clients from
many networks or attacker-controlled custom keys.

## Bound storage and contention

The KV store uses one read and one atomic version-checked write per attempt. Each accepted write has
`expireIn` equal to the remaining window duration. The default retry budget is eight attempts (at
most sixteen KV round trips), independent of client count; `maxAttempts` supports 1–32. Exhausting
the budget rejects conservatively with `429`. TTL bounds the lifetime of each attacker-chosen key,
but the KV adapter has no global key-count cap: many distinct keys can allocate many counters during
one live window. Accepted writes refresh expiry to the remaining window duration rather than adding
another full window. Rejected requests neither create nor refresh counters. Configure backend
capacity/admission controls and a stable, bounded custom key policy when callers can influence keys;
TTL alone does not bound live cardinality. Storage failures propagate through the service error
handler and never allow the protected route to run.

The memory store performs synchronous reservations, evicts expired entries in batches of at most 32
per request, and caps retained keys at `maxKeys` (default 10,000). It rejects new keys at capacity
and never evicts a live quota to admit another client. There are no timers to shut down. Use it for
tests/development; separate instances have separate quotas.

Fixed windows remain the default and permit up to two windows' quota near an epoch boundary (a
burst right before and right after a wall-clock boundary can admit `2 * limit` requests within
milliseconds).

## Eliminate boundary doubling with rolling GCRA quotas

Pass `policy: { kind: 'gcra' }` (with an optional `burst` cap) to `createKvRateLimitStore` or
`createMemoryRateLimitStore` to switch from epoch-aligned fixed windows to the Generic Cell Rate
Algorithm (GCRA). GCRA enforces a smooth rolling rate (`limit / windowMs`) using an O(1) record per
key with zero boundary doubling.

{{ comp.tabbedCode({ tabs: [
  {
    label: "Shared KV store (production)",
    lang: "ts",
    code: "import { getKv } from '@netscript/kv';\nimport { createService } from '@netscript/service';\nimport { createKvRateLimitStore } from '@netscript/service/rate-limit';\n\nconst kv = await getKv();\n// Sustained rate: 60 reads per 60 seconds (1/s), burst capped at 5.\n// Omit `burst` to default burst capacity to `limit`.\nconst readStore = createKvRateLimitStore(kv, {\n  prefix: ['protected-reads-gcra', 'items'],\n  policy: { kind: 'gcra', burst: 5 },\n});\n\nconst app = createService({}, { name: 'catalog' })\n  .withRateLimit({\n    routes: ['/api/items', '/api/rpc/items/*'],\n    limit: 60,\n    windowMs: 60_000,\n    store: readStore,\n  })\n  .route('get', '/api/items', (c) => c.json({ items: [] }))\n  .build();"
  },
  {
    label: "Memory store (tests / dev)",
    lang: "ts",
    code: "import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';\n\nconst store = createMemoryRateLimitStore({\n  maxKeys: 1_000,\n  policy: { kind: 'gcra', burst: 5 },\n});\n\n// Fail fast at startup if (burst, limit, windowMs) exceeds the 365-day TTL ceiling.\nstore.validate?.({ limit: 60, windowMs: 60_000 });\n\nconst decision = await store.consume({\n  key: 'client-1',\n  limit: 60,\n  windowMs: 60_000,\n  now: Date.now(),\n});"
  }
] }) }}

When you opt into `{ kind: 'gcra', burst? }`:

- **Separate burst from sustained rate.** Omitting `burst` defaults burst capacity to `limit`. Set
  an explicit `burst` (for example `burst: 5` on `limit: 60, windowMs: 60_000`) to smooth expensive
  reads; `burst: 1` enforces a minimum spacing of `windowMs / limit` between accepted calls.
- **`retryAt` vs `resetAt`.** On a GCRA quota-exhaustion denial, `decision.retryAt` is the exact
  earliest epoch millisecond when one more request will commit, while `decision.resetAt` is full
  bucket recovery. Middleware derives `Retry-After` from `decision.retryAt ?? decision.resetAt`, so
  clients wait one refill interval rather than the full window. On KV CAS exhaustion or memory
  `maxKeys` saturation, `retryAt` is an advisory backoff timestamp rather than a guarantee.
- **Startup validation and retention.** Both `withRateLimit()` and `withProcedureRateLimit()` call
  `store.validate?.({ limit, windowMs })` synchronously at startup to enforce the 365-day retention
  ceiling before any request arrives. Direct `store.consume()` callers should call
  `store.validate?.({ limit, windowMs })` once at startup as well. GCRA retains KV keys for
  `(resetAt - now) + 5_000` ms to tolerate up to 5 seconds of clock skew across instances.
- **Dedicated, serialization-disjoint prefixes.** Callers sharing a rolling store or KV prefix must
  use one coherent `(limit, windowMs, burst)` policy; different tuples hit separate policy-scoped
  buckets. When migrating a limiter from fixed-window to GCRA — especially on Redis, where key parts
  are joined with `:` — choose a new KV prefix that cannot collide after serialization.

Separate start and poll quotas can use additional stages with separate stores or prefixes and custom
keys. For post-auth quotas keyed by authenticated principal or procedure path, see
[Configure the procedure pipeline](/services-sdk/how-to/configure-the-procedure-pipeline/#2-add-post-auth-procedure-rate-limits).
Dynamic per-credential poll cadence needs a separate policy.

## Next steps

Read the public rate-limit contracts in the
[`@netscript/service` reference](/reference/service/#rate-limits-and-client-addresses). See also
[Configure the procedure pipeline](/services-sdk/how-to/configure-the-procedure-pipeline/) for
`.withProcedureRateLimit()`, the [KV reference](/reference/kv/#atomic-operations) for adapter atomic
semantics, and
[Call internal procedures from a service or worker](/services-sdk/how-to/call-internal-procedures/)
for backend-only procedures.
