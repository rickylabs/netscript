---
layout: layouts/base.vto
title: SDK client and cache-first query
templateEngine: [vento, md]
prev: { label: "2 · Contract to service", href: "/tutorials/live-dashboard/02-contract-to-service/" }
next: { label: "4 · definePage + island", href: "/tutorials/live-dashboard/04-definePage-QueryIsland/" }
---

# SDK client and cache-first query

Read chapter 2's `orders.list` read-model from Fresh with a typed SDK client and query factory derived
from the same contract. It wraps every procedure in a KV-backed stale-while-revalidate cache. The queue
paints last-known rows while `orders` redeploys; callable procedure actions refresh in the background.
`getCachedEntry(input)` is a separate KV-only metadata read and never schedules a refresh.

{{ comp.learningPath({ steps: [
  { label: "Scaffold", href: "/tutorials/live-dashboard/01-scaffold/" },
  { label: "Contract to service", href: "/tutorials/live-dashboard/02-contract-to-service/" },
  { label: "Cache-first query", href: "/tutorials/live-dashboard/03-sdk-cache-first-query/" },
  { label: "definePage + island", href: "/tutorials/live-dashboard/04-definePage-QueryIsland/" },
  { label: "Live stream", href: "/tutorials/live-dashboard/05-live-stream/" },
  { label: "Deploy", href: "/tutorials/live-dashboard/06-deploy/" }
] }) }}

## Choose how an open screen gets fresh data

| Screen needs | Mechanism | What wakes the open screen | Authorization |
| --- | --- | --- | --- |
| Show changes as they happen, even while the user is idle | Subscribe with a [Fresh Streams reader](/durable-workflows/streams/#caller-provided-reader-headers) and render the live collection with `useLiveQuery`. | The next committed stream update changes the live collection and rerenders the island. Dispose the reader when the island unmounts. | Authorize the stream and replay on each connection. Use a per-request reader credential resolver so reconnects use current credentials. The shipped Streams service checks authorization when a request starts and does not re-check an open SSE response, and disposing a browser reader only cleans up the client. To close open readers when access is revoked, mount the [revocable stream proxy](/durable-workflows/how-to/authorize-a-durable-stream/). |
| Refresh on a schedule when a short delay is acceptable | Use `useIslandQuery` with the [SDK query options and interval](/web-layer/query/#polling-an-island-with-refetchinterval), such as 15 seconds for a visible dashboard. Leave background polling disabled. | The interval triggers a typed read and the result updates the mounted query. A failed or suspended poll can delay the update. | Check current access on every poll. Resolve the credential at request time and clear private query state when the session or account changes. |
| Refresh on the next read or when the user returns | Call the SDK query action, such as `ordersQueries.list(input)`, from an authorized server read. It can return a stale cached value while refreshing KV in the background. | A new read, navigation, or a focus refetch (using a query client built with `refetchOnWindowFocus: true`, or a visibility handler calling `refetch()`) triggers the screen's read path. Fresh's default disables focus refetch. A KV refresh alone leaves the open screen as it was. | Authorize before reading cached data and again at the service on revalidation. Partition private cached data by non-secret access scope, or use a direct-only client when it cannot be shared safely. |

The orders examples in this chapter use the public synthetic read-model from
[chapter 2](/tutorials/live-dashboard/02-contract-to-service/). For protected procedures, use the
[SDK's typed bearer contribution](/services-sdk/sdk/#typed-bearer-credentials) with a resolver
that reads the current session instead of capturing a token at mount time. Browser
`queryOptions()` calls the typed client directly, so a browser refetch reaches server-side SWR only
when its server read invokes the callable action. `getCachedEntry()` reads KV metadata and never
starts revalidation.

## What you will build

One module, `apps/my-dashboard-web/lib/orders.ts`, that exports a typed `ordersClient` and an
`ordersQueries` query utility. The client is derived from `typeof ordersContract`, so
`ordersClient.list({ … })` is type-checked against the chapter 2 contract. The query factory adds
per-procedure helpers (`queryOptions()`, `clientKey()` and the KV-only `getCachedEntry()` metadata
read) that chapters 4 and 5 build the page on.

## Before you begin

You need [chapter 2](/tutorials/live-dashboard/02-contract-to-service/)'s `orders` service answering
at its allocated endpoint, the database seeded, and `aspire start` up. Confirm the read-model returns data:

```sh
netscript service list
netscript contract inspect orders
```

Use `list_api_services` → `list_service_operations` → `get_operation_schema` for the live
operation. The typed client in Step 1 calls it with `{ limit: 1, offset: 0 }`.

The query should return one seeded order. If `items` is empty, re-run `netscript db seed` from the workspace
root.

## Step 1: Create the typed service client

`createServiceClient` from `@netscript/sdk/client` builds a client from a contract. It takes the
`contract` and a `serviceName`, the **discovery key** the client uses to find the service's URL at
call time. Create the module in your Fresh app:

```ts
// apps/my-dashboard-web/lib/orders.ts
import { ordersContract } from '@my-dashboard/contracts';
import { createServiceClient } from '@netscript/sdk/client';
import { createQueryFactories } from '@netscript/sdk/query';

export const ordersClient = createServiceClient<typeof ordersContract>({
  contract: ordersContract,
  serviceName: 'orders',
});
```

`ordersClient.list(input)` has the exact signature the contract declares: a wrong input shape, or
reading a field the output doesn't have, is a compile error.

{{ comp callout { type: "note", title: "How serviceName resolves to a URL" } }}
The client does not need a literal service URL. <code>getServiceUrl</code> in
<code>@netscript/sdk/discovery</code> resolves <code>serviceName: 'orders'</code> at call time from an
Aspire-injected environment variable: <code>services__orders__http__0</code> on the server and its
browser mirror <code>VITE_services__orders__http__0</code>. Aspire sets them when you list
<code>orders</code> as a reference. See
<a href="/services-sdk/how-to/discover-services/">Discover services</a>.
{{ /comp }}

## Step 2: Add the cache-first query factory

A bare client calls the service every time. A dashboard wants **cache-first** reads: serve the
last-known answer immediately, then revalidate in the background. `createQueryFactories` wraps each
procedure in a KV-backed stale-while-revalidate layer. Add it to the same module:

```ts
// apps/my-dashboard-web/lib/orders.ts (add below the client)
// Server-side query factories — callable actions use KV-backed stale-while-revalidate.
export const ordersQueries = createQueryFactories({
  orders: { contract: ordersContract, client: ordersClient },
}).orders;
```

The callable procedure action owns that stale policy. `getCachedEntry(input)` only inspects the KV
value and timestamp; it doesn't run the policy.

`ordersQueries` has one entry per contract procedure (`list`, `getById`, `getStats`, …), each a
small object of typed helpers. The next chapters use four of them:

{{ comp.apiTable({
  caption: "Per-procedure query helpers (e.g. ordersQueries.list)",
  rows: [
    { name: ".queryOptions(input)", type: "(input) => options", desc: "A TanStack Query options object (queryKey + queryFn) for the client island. Chapter 4 passes it straight to useQuery." },
    { name: ".clientKey(input?)", type: "(input?) => key", desc: "The stable query key the client uses to read, write, and invalidate this procedure's cache." },
    { name: ".getCachedEntry(input)", type: "(input) => Promise<entry | null>", desc: "Server-side KV metadata read: resolves to { data, cachedAt } from KV, or null on a cold cache. It does not evaluate staleness or fetch." },
    { name: ".key(input)", type: "(input) => key", desc: "The server-side KV cache key for the entry." }
  ]
}) }}

{{ comp callout { type: "tip", title: "Where the cache lives" } }}
The cache is backed by KV: Garnet in your Aspire stack, the default <code>--cache-backend</code>,
registered at the top of <code>main.ts</code> in chapter 1 (<code>redis</code> and
<code>deno-kv</code> are alternatives). <code>getCachedEntry</code> is a pure KV read: it returns
<code>{ data, cachedAt }</code> on a warm cache and <code>null</code> on a cold one. It doesn't
evaluate staleness or start revalidation; the callable action or the page/client policy does that
explicitly.
{{ /comp }}

## Step 3: Understand the calling shapes

You now have two ways to read orders, for two places in the stack:

- **Server, policy-aware cache read**: first run
  `const data = await ordersQueries.list(input, { preferFreshOnStale: true })`, then read
  `const entry = await ordersQueries.list.getCachedEntry(input)` and return
  `entry ?? { data, cachedAt: Date.now() }`. The metadata read alone never fetches or revalidates.
  The default callable action without the flag is the non-blocking SWR path; this loader chooses
  `preferFreshOnStale: true` so `cachedAt` reflects the refreshed value.
- **Client, in an island**: `useQuery(ordersQueries.list.queryOptions(input))` inside a Fresh
  island. Used in chapter 4's `QueryIsland` for client-side reads and refetch.

Both take their types and their cache key from the *same* contract, so a server-rendered row and a
client-refetched row have the same shape.

## Verify your progress

Type-check the workspace to confirm the client and query factory line up with the contract:

```sh
deno task check
```

A clean check confirms `createServiceClient<typeof ordersContract>` and the query factory take their
types from your chapter 2 contract. Leave `aspire start` up: the next chapter renders the page that
calls through this client, and a missing `services__orders__http__0` shows up there as a
"Service URL not found" error.

- [ ] `apps/my-dashboard-web/lib/orders.ts` exports `ordersClient` and `ordersQueries`.
- [ ] `deno task check` is clean.
- [ ] `deno check apps/my-dashboard-web/lib/orders.ts --unstable-kv` passes on its own: the module
      compiles against the chapter-2 contract with no other file in play.

## What you built

A typed `ordersClient` and a cache-first `ordersQueries` query layer derive from the chapter 2
contract, with service discovery resolving the URL. Callable actions such as
`await ordersQueries.list(input)` refresh in the background; `getCachedEntry(input)` remains a
separate KV-only metadata read. The next step renders the table with NetScript's `definePage`
builder and a `QueryIsland` that hydrates these query helpers in the browser.
