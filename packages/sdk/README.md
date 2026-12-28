# @netscript/sdk

[![JSR](https://jsr.io/badges/@netscript/sdk)](https://jsr.io/@netscript/sdk)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**The client surface of a NetScript app: typed oRPC service clients, cache-aware query factories,
and TanStack Query utilities derived from one shared contract map, with service URLs resolved
through Aspire discovery.**

Calling your own services should not mean hand-writing fetch wrappers, duplicating types, and
hardcoding ports. This package derives the entire client surface from the contracts your services
already publish: one `defineServices` call over a contract map yields fully inferred oRPC clients,
server-side cache-backed query factories, and browser-side TanStack Query utilities, all sharing
the same input and output types, none of them duplicated.

Where a service lives is not your problem either. Clients resolve URLs lazily through the
environment your orchestrator injects, so the same code runs against local processes, containers,
and deployed endpoints without a registry or a config file.

## Why teams use it

- **One contract map, three surfaces**: `defineServices` assembles typed clients, query factories,
  and query utils from a single service map; each entry defaults its service name and query path to
  the map key.
- **Typed service clients**: `createServiceClient` builds a fully inferred oRPC client from a
  shared contract router; input and output types come from the contract, never from you.
- **Typed request contributions**: explicit versioned tuples add required per-call context and
  declared HTTP headers without exposing transport links, retries, fetch, or upstream types.
- **Declaration-safe procedure metadata**: `ProcedureMetaFromNode` on `./ports` and `ProcedureMeta`
  on `./ports` and `./query` recover the exact NetScript-owned metadata carried by direct clients,
  `defineServices`, and query actions without exposing upstream oRPC types.
- **Aspire service discovery**: `./discovery` resolves service URLs and database/KV connections
  from orchestrator-injected environment variables, lazily at call time.
- **Cache-aware query factories**: `createQueryFactories` is the golden path: one call over a
  resource-to-config map returns server-side query helpers for every resource, backed by the shared
  KV cache with stale-while-revalidate semantics. Each generated action takes its input directly:
  `queryOptions(input)`. `createQueryFactory` builds the same helpers for a single resource.
- **TanStack Query integration**: `createNetScriptQueryClient` gives browser and island code
  server-first defaults, invalidation bridging, and KV-backed persistence.
- **Distributed tracing built in**: every client call is wrapped in an outbound span and carries
  the W3C `traceparent` header, so client and server spans join one distributed trace.
- **Native auto-update configuration**: `./auto-update` validates the app-pinned release endpoint
  and Ed25519 key, resolves the current Deno Desktop `os-arch` release URL, and exposes typed
  staged/manual and rollback events.
- **Type-safe Desktop RPC**: `./desktop` adapts a per-window Deno bind channel to a real
  MessagePort and oRPC link, preserving the existing service contract without ambient webview
  declarations.
- **In-process service link**: `./in-process` dispatches typed oRPC calls directly to a mounted
  `ServiceApp` over Web Platform `Request` / `Response` with HTTP middleware, client
  contributions, W3C tracing, abort lifecycle, and composition-root `AsyncLocalStorage` isolation.

## Architecture

```mermaid
flowchart LR
    M["Contract map<br/>defineServices({...})"] --> C["clients.*<br/>typed oRPC calls"]
    M --> Q["queries.*<br/>KV-cached factories (server)"]
    M --> U["queryUtils.*<br/>TanStack Query (islands)"]
    C --> D["Aspire discovery<br/>(env-injected URLs)"]
    D --> S["Your services"]
```

## Install

```bash
deno add jsr:@netscript/sdk@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line. Scaffolded NetScript workspaces carry the pinned entry in their import map:

```json
{
  "imports": {
    "@netscript/sdk": "jsr:@netscript/sdk@<version>"
  }
}
```

## Quick example

```ts no-check:imports consumer-owned contract module
import { defineServices } from '@netscript/sdk/presets';
import { ordersContract } from './contracts/orders.ts';

// One contract map wires clients, server query factories, and frontend query utils.
const { clients, queries, queryUtils } = defineServices({
  orders: { contract: ordersContract },
});

// Direct oRPC call through the typed, discovery-aware service client.
const order = await clients.orders.get({ id: 'ord_123' });

// Cache-aware query factory for server or framework-neutral code.
const ordersQuery = queries.orders;

// TanStack Query utilities for browser / island consumers:
// key, options, infiniteKey, infiniteOptions, mutationKey, mutationOptions.
const ordersQueryUtils = queryUtils.orders;
```

Use the side-effect-free `./presets` subpath for `defineServices` in browser/shared modules. Drop to
`./client`, `./query`, and `./query-client` when an app only needs one of the three pieces.

### Durable streams with an injected fetch

`@netscript/sdk/streams/consumer` provides `createFetchStreamEventSourceV1` for hosts with a WHATWG
streaming fetch and no DOM event constructors. Supply the host transport and bind the source through
the existing v1 schema validator:

```ts
import {
  bindStreamEventSourceV1,
  createFetchStreamEventSourceV1,
} from '@netscript/sdk/streams/consumer';

const abort = new AbortController();
const source = createFetchStreamEventSourceV1({
  url: 'https://api.example.com/v1/stream/netscript/workers/executions?offset=-1',
  fetch: (url, init) => fetch(url, init), // Use the host's streaming fetch here.
  signal: abort.signal,
  authHeaders: () => ({ authorization: 'Bearer example-token' }),
});
const binding = bindStreamEventSourceV1({
  source,
  onEvent(event) {
    if (event.event === 'data') console.log(event.payload);
  },
});

// Dispose on host teardown; done confirms the reader and timers have stopped.
binding.dispose();
await source.done;
```

The source refreshes credentials on every connect, reconnects after 30 seconds without bytes, and
retries every non-2xx response (including 401, 403, and 404), refreshing credentials on each
attempt. Consecutive delays double from one second to a 30-second cap; server `retry:` is clamped
between the configured initial back-off floor and cap. These bounds and its timer port are
configurable. Comments and partial bytes renew the heartbeat deadline.

The durable protocol commits progress on a validated `control` frame. The source buffers data until
that control, then reconnects with its opaque `offset` query parameter and the committed SSE
`Last-Event-ID` when present. A disconnect before control discards the undelivered data so the
server can replay it. Framing and pending data each default to a 1 MiB character bound; at most
1,024 data frames may await control. Exceeding a bound reconnects from committed progress. A
terminal control or HTTP 204 stops the source. Listener exceptions stop it and reject `done`.

### Typed request contributions

Use the SDK-owned locale factory or define an application contribution, then attach the literal
tuple only to the services that should use it. The tuple owns its context and lower-case header
names; construction rejects malformed descriptors, duplicates, reserved names, and unsupported
protocol versions. Preparation failures use `SdkClientContributionError` with stable codes and
framework-authored, redacted messages.

```ts no-check:imports consumer-owned contract module
import {
  createLocaleSdkClientContribution,
  defineSdkClientContribution,
} from '@netscript/sdk/client';
import { defineServices } from '@netscript/sdk/presets';
import { ordersContract } from './contracts/orders.ts';

// Non-auth: the SDK canonicalizes one optional Unicode locale, owns
// accept-language, and partitions response caches by that locale.
const locale = createLocaleSdkClientContribution();

// Auth-shaped application example: credential resolution is explicit, and
// cache partitioning uses a stable non-secret epoch rather than the credential.
const bearer = defineSdkClientContribution<{
  auth: {
    getAccessToken(): Promise<string>;
    cachePartition: string;
  };
}>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'app:bearer',
  context: { auth: 'required' },
  headerKeys: ['authorization'],
  responseCache: {
    mode: 'partitioned',
    partition: ({ context }) => context.auth.cachePartition,
  },
  prepare: async ({ context }) => ({
    headers: { authorization: `Bearer ${await context.auth.getAccessToken()}` },
  }),
});

const services = defineServices({
  orders: {
    contract: ordersContract,
    contributions: [bearer, locale] as const,
  },
});

const context = {
  auth: {
    getAccessToken: () => Promise.resolve('runtime-only-test-value'),
    cachePartition: 'account-epoch-7',
  },
  locale: 'de-CH',
};
const order = await services.clients.orders.get({ id: 'ord_123' }, { context });
const query = services.queries.orders.list({ limit: 20, offset: 0 }, { context });
const queryOptions = services.queryUtils.orders.list.queryOptions({
  input: { limit: 20, offset: 0 },
  context,
});
```

`createLocaleSdkClientContribution()` accepts one optional Unicode BCP 47 locale. A present value is
canonicalized (for example, `en-us` becomes `en-US`) before it is sent and partitioned; an absent
value emits no `accept-language` header and uses the stable `default` cache partition. Preference
lists and quality weights such as `en-US, fr;q=0.8` are deliberately rejected by this single-locale
factory.

Every contribution declares one response-cache mode:

- `invariant` leaves existing server and TanStack key shapes unchanged.
- `partitioned` appends sorted `[contributionId, value]` pairs to full keys. Partition values are
  intentionally visible in caches and developer tools, so they must be stable, printable, non-secret
  identifiers, not credentials, session ids, personal data, or reversible encodings.
- `direct-only` keeps `services.clients.<name>` but omits that service from both `queries` and
  `queryUtils`, at type level and runtime. Pass the client to `createDirectQueryFactory()` for
  TanStack Query options that never use the server cache.

Prefixes used for invalidation stay unsuffixed. Persisted TanStack keys retain the full partition,
and generated collection wiring must take `queryKey` and `queryFn` from the same generated options
result. Contributions prepare once per logical call epoch; ordinary retries reuse that immutable
result, while a stream reconnect begins a fresh epoch.

Version 1 is HTTP-only. `createDesktopServiceClient()` uses a MessagePort transport with no HTTP
header channel, so its options do not accept `contributions`; JavaScript or widened input carrying
the field throws `SDK_CONTRIBUTION_TRANSPORT_UNSUPPORTED` instead of silently ignoring it. Create a
separate HTTP service client in the native host when the host needs contributed request headers.

### Server cache registration

Calling provider-backed query methods requires one explicit registration at the server composition
root. NetScript-managed Fresh apps do this inside `defineFreshApp()`; custom servers do it directly:

```typescript
import { cacheQuery, setCacheProvider } from '@netscript/sdk/cache';

setCacheProvider(cacheQuery);
```

Importing either `@netscript/sdk` or `@netscript/sdk/cache` is load-time pure and does not register
the provider.

#### Migration from implicit registration

Existing custom server bootstraps that relied on importing the SDK root or `./cache` for its side
effect must add the explicit call above. Existing Fresh bootstraps that call `defineFreshApp()` keep
the default provider without another change. Cache engine symbols such as `KvCacheStore` and
`cacheQuery` now come from `@netscript/sdk/cache`, not the root.

<a id="two-query-dialects--pick-one-per-data-layer"></a>

### Choose `queries.*` or `queryUtils.*`

Use one of them per data layer. `queries.*` and `queryUtils.*` are not interchangeable, and their call shapes differ by exactly one
pair of braces.

|                      | `queries.*` (`createQueryFactories`)                                                                      | `queryUtils.*` (`createServiceQueryUtils`)                        |
| -------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Call shape           | `queryOptions(input)`                                                                                     | `queryOptions({ input })`                                         |
| Server KV cache tier | yes (stale-while-revalidate, `prefetch`, `getCachedData`, `invalidate`)                                   | **no**                                                            |
| Use it for           | the golden path: server and framework-neutral code, and islands that should read through the shared cache | a thin oRPC-to-TanStack remap when no server cache tier is wanted |

Prefer `queries.*`. Reach for `queryUtils.*` only when the narrower surface is what you actually
want, and do not mix the two call shapes within one data layer: they address different key spaces,
which is why `./query-client` ships `toClientKeyPrefix` and `bridgeInvalidation` to cross between
them deliberately.

### Cache provider topology reports

`CacheStore` implementations return bounded topology evidence with every lookup, write, and
invalidation. A provider descriptor names a stable lowercase system (`deno-kv`, `redis`, `memory`,
or an extension's documented identifier) and a default tier (`l1`, `l2`, or `durable`). Read reports
contain a non-empty lookup chain ordered by `lookupIndex`; write and invalidation reports contain
bounded per-tier effects and a `topologyComplete` marker.

This is a pre-1.0 provider contract migration: custom `CacheStore` implementations must return the
new report objects, and custom `CacheProvider` implementations must expose a descriptor. Registering
a provider with `setCacheProvider()` stores a package-owned forwarding boundary instead of the raw
object, so the telemetry wrapper added at that boundary cannot be skipped by direct retrieval. The
reports contain operation facts only. Raw cache keys, serialized inputs, values, URLs, and user data
must never be copied into a descriptor or report.

`CacheQuery` turns those reports into one INTERNAL span per logical `cache.read`, `cache.write`, or
`cache.invalidate` operation. Consulted tiers are ordered `cache.lookup` events; write-through and
promotion are `cache.write` and `cache.promote` events; prefix invalidation aggregates repeated keys
to at most one event per tier. A one-, two-, or three-tier ordinary read therefore adds exactly one
span to a request trace (the 41-span evidence trace for this contract becomes 42, not 44). A stale
background refresh may add one explicitly parented `cache.write` completion span.

Generated contract queries use the normalized `resource.action` namespace. Composite queries use a
static `operationId` from `defaultOptions`, or the fixed `composite` fallback; direct `CacheQuery`
calls accept a static `operationId`, or use a fixed direct-method fallback. Operation ids are
lowercase, separator-normalized, and capped at 80 characters. They are contract metadata: never
construct one from query props, tenant/user ids, cache keys, values, or URLs.

Cache telemetry admits at most 256 distinct normalized operation namespaces per process. The first
new namespace beyond that budget is collapsed to the fixed `overflow` namespace and named once in a
`cache.namespace.overflow` span event; later over-budget namespaces also collapse to `overflow`
without retaining or emitting their original ids. Composite construction only normalizes its static
default. Admission happens when a real cache operation opens a span, so construction alone does not
consume the process budget.

Topology evidence validation is fail-safe. Missing, unbounded, or malformed provider evidence marks
the active cache span with `outcome=error` and `topology_complete=false`, but it does not turn an
otherwise successful loader, write, or invalidation into an application exception. Invalid reports
are not partially emitted: an invalidation report is staged and merged only after the complete
report validates. Provider descriptors are likewise validated inside the active span so malformed
observability data remains visible without preventing the application operation.

`backend_executed` is measured only when the `queryFn` closure is entered. It is `false` for a fresh
hit, cache-only read, provider failure before the loader, and the losing trace in an in-flight join
(`inflight_joined=true`); it becomes `true` for cold, blocking-stale, background-revalidation, and
loader-error paths. Misses, durations, and revalidation flags are never proxies for loader entry.

Custom high-level `CacheProvider` objects registered without the package-owned `CacheQuery` marker
still receive a logical span from the registration boundary. Because that interface cannot prove an
internal tier chain, a successful operation reports `topology_complete=false` with no `outcome`;
`outcome=error` is reported only when the operation throws. The boundary still measures loader
entry. Migrate such providers to a `CacheStore` with mandatory reports and register a `CacheQuery`
to produce complete topology.

### In-process service link

On server or single-process hosts, `@netscript/sdk/in-process` dispatches typed oRPC calls directly
to a mounted `ServiceApp` without opening a TCP socket while preserving HTTP middleware, client
contributions, response-cache partitioning, W3C tracing, abort propagation, and composition-root
`AsyncLocalStorage.snapshot()` isolation:

```ts
import { oc } from '@orpc/contract';
import { routeMeta } from '@netscript/contracts';
import { implement } from '@orpc/server';
import { createService } from '@netscript/service';
import { createServiceClient } from '@netscript/sdk/client';
import {
  captureInProcessRootSnapshot,
  createInProcessServiceClient,
  createInProcessServiceRegistry,
  createInProcessTransport,
} from '@netscript/sdk/in-process';
import { z } from 'zod';

const ordersContract = {
  get: oc
    .meta(routeMeta({ method: 'GET' }))
    .input(z.object({ id: z.string() }))
    .output(z.object({ id: z.string(), status: z.string() })),
};

const os = implement(ordersContract);
const ordersApp = createService(
  os.router({
    get: os.get.handler(({ input }) => ({ id: input.id, status: 'confirmed' })),
  }),
  { name: 'orders' },
)
  .withRPC({ rpcPath: '/api/rpc/v1/orders' })
  .build();

// Capture once at composition-root startup before handling requests.
captureInProcessRootSnapshot();

const registry = createInProcessServiceRegistry();
registry.register('orders', ordersApp);

const orders = createServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
  transport: createInProcessTransport({ registry }),
});

const ordersDirect = createInProcessServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
  app: ordersApp,
});

const order = await orders.get({ id: 'ord_123' });
const directOrder = await ordersDirect.get({ id: 'ord_123' });
void order;
void directOrder;
```

Universal browser-safe entrypoints (`.`, `./client`, `./presets`, `./ports`) never import
`./in-process`, `node:async_hooks`, or `node:crypto`. In-process dispatch refuses HTTP redirect
statuses `301`, `302`, `303`, `307`, and `308` explicitly (`IN_PROCESS_REDIRECT_UNSUPPORTED`)
without network fallback and omits socket peer metadata (`remoteAddr`), so services using
`withRateLimit()` should supply a logical `key`.

### Desktop RPC bindings

Inside a Deno Desktop webview, reuse the same contract as the runtime router without declaring a
parallel bindings surface:

```ts no-check:imports consumer-owned contract module
import { createDesktopServiceClient } from '@netscript/sdk/desktop';
import { ordersContract } from './contracts/orders.ts';

const orders = createDesktopServiceClient({ contract: ordersContract });
const order = await orders.get({ id: 'ord_123' });
```

The SDK resolves the default `__netscript_rpc__` webview binding lazily, adapts it to oRPC's
MessagePort link, and preserves oRPC's default string/binary serialization (`Uint8Array` is the only
native binary payload). Bind handlers execute with the Deno process's permissions, so runtime
routers must validate inputs and authorization like any other privileged entrypoint. The matching
runtime composition is `bindDesktopRpcWindow({ window, router, context })` from
`@netscript/fresh/desktop`; browser and Aspire processes receive an inert disabled lifecycle.

### Desktop auto-update

Window-only applications can start signed native update checks through the stable SDK seam:

```ts
import { startAutoUpdate } from '@netscript/sdk/auto-update';

const update = startAutoUpdate({
  release: {
    baseUrl: 'https://releases.example.com/my-app',
    publicKey: 'base64-ed25519-public-key',
    manualUpdateUrl: 'https://example.com/downloads/my-app',
  },
  policy: { checkOnLaunch: true, intervalMs: 60 * 60 * 1_000 },
  onUpdateReady(event) {
    if (event.applyMode === 'manual') {
      console.error(`Install the staged update from ${event.manualUpdateUrl}`);
    }
  },
  onRollback(event) {
    console.error(`Update rolled back: ${event.reason}`);
  },
});

if (update.status === 'disabled') {
  console.error(`Native updates unavailable: ${update.reason}`);
}
```

The release and manual-installer URLs must use HTTPS. The native Deno Desktop runtime owns manifest
fetching, Ed25519 verification, patch staging, and writable-install checks; under plain `deno run`
the seam returns `disabled` without network access. Windows currently reports a staged update
through the manual-installer event because the runtime cannot apply it automatically there; macOS
and Linux apply on relaunch.

## API at a glance

| Entry                | What it gives you                                                                 |
| -------------------- | --------------------------------------------------------------------------------- |
| `.`                  | Side-effect-free `defineServices` plus common non-cache surfaces                  |
| `./presets`          | Browser-safe `defineServices` and its package-owned type closure                  |
| `./client`           | service clients, contribution definitions, redacted errors                        |
| `./discovery`        | `getServiceUrl`, `resolveServiceUrlFromSources`, `getPostgresConnection`, …       |
| `./in-process`       | `createInProcessTransport`, `createInProcessServiceClient`, registries, snapshot  |
| `./query`            | `createQueryFactory`, `createDirectQueryFactory`, `createCompositeQuery`          |
| `./query-client/hydration` | `defineQueryDataSerializerHandler`, `getQueryClientHydrationConfig` |
| `./query-client`     | `createNetScriptQueryClient`, `createServiceQueryUtils`, `createKvCachePersister` |
| `./cache`            | `KvCacheStore`, `cacheQuery`, explicit cache-provider wiring                      |
| `./collections`      | `createQueryCollection`: live client-side collections                            |
| `./streams`          | `createStreamProducer`, `defineStreamSchema`, durable-stream helpers              |
| `./streams/consumer` | `createFetchStreamEventSourceV1`, `bindStreamEventSourceV1`, consumer contracts   |
| `./telemetry`        | `otelMiddleware`: the outbound-tracing middleware type surface                   |
| `./auto-update`      | `startAutoUpdate`, `createReleaseClient`: signed native Deno Desktop updates     |
| `./desktop`          | `createDesktopServiceClient`, `createDesktopRpcLink`: contract-true webview RPC  |
| `./ports`            | structural client/query and contribution contracts, upstream-type-free            |

The always-current symbol list is
[`deno doc jsr:@netscript/sdk@<version>`](https://jsr.io/@netscript/sdk/doc).

## Transport policy

Service clients derive the HTTP method, GET deduplication, and cache group from the contract and its
NetScript procedure metadata through one SDK-owned policy decision. Use the optional
`transportPolicy.method` callback only when adapting that final method (for example, a future
POST-only transport). Request contributions receive procedure path, metadata, input, their context
projection, signal, and the resolved destination; they never receive the HTTP method or control
retry, deduplication, tracing, fetch, or link plugins.

### Compress HTTP requests

After the service enables request decompression, set
`transportPolicy.requestCompression` to `{ threshold: 1024, encoding: 'gzip' }` on the SDK
client. The SDK compresses eligible bodies from 1024 bytes. You can also use `deflate` or
`deflate-raw`. Compression defaults to off. If you restrict CORS request headers, allow
`Content-Encoding` too.

### Set request and stream deadlines

Pass `transportPolicy: { timeout: 5000, streamingTimeout: 60000 }` to `createServiceClient` to
allow five seconds for the first result and one minute for an open stream. The first deadline
covers preparation, retries and backoff. The stream deadline starts when the call returns an
iterator or a readable stream. Events do not restart it.

Both settings are optional. Use whole milliseconds from 1 to 2147483647. A deadline rejects
with `TimeoutError` from `@orpc/client`. If you cancel first, the call keeps your abort reason.
The deprecated top-level `timeout` option has no effect.

### Retry a read after a server delay

Set `transportPolicy.retryAfter` to `{ maxAttempts: 3, maxWaitMs: 2000 }` to allow up to three
HTTP GET attempts. The first request counts. On a 429 or 503 response, the SDK honors a
`Retry-After` delay or date only if the next attempt fits inside the two-second window. Use
`transportPolicy.timeout` to bound the entire call, including the last response. An explicit
per-call `context.retry` policy takes precedence, including `retry: 0`.

### Keep session cookies private to one request

In a Fresh loader, create the client inside the request handler. Pass
`transportPolicy: { cookieJar: () => request }` with the incoming Fetch `Request`. A sign-in
call can then set a cookie for later calls through that client. For a non-browser test, create a
new `Request` for each test session.

The SDK uses the request object as an identity. It never copies its headers. Each HTTP origin
has a separate cookie jar, even for cookies with a shared parent domain. These calls bypass
GET deduplication and use `cache: 'no-store'`. Call the client directly or through
`createDirectQueryFactory()`. Both `createQueryFactory` and `createServiceQueryUtils` reject
cookie-scoped clients to prevent sharing cached responses across requests, and `defineServices`
leaves such a service out of `queries` and `queryUtils`. The adapter does not forward cookies to
the browser. Both HTTP features are off by default.

### Send browser cookies to a service on another origin

Pass `transportPolicy: { credentials: 'include' }` to `createServiceClient` or to a service in
`defineServices`. The value is the Fetch credentials mode: `'omit'`, `'same-origin'` or
`'include'`. The service must allow the page and its cookies, for example with
`withCors({ origin: ['https://app.example'], credentials: true })` from `@netscript/service`.

With `'include'`, the answer depends on the session in the browser. The calls use
`cache: 'no-store'`, bypass GET deduplication and stay out of the shared query caches. A client
accepts `credentials` or `cookieJar`, never both. The SDK rejects a redirect in every mode.

### Query as one signed-in user

`createDirectQueryFactory()` builds TanStack Query options for a client whose answers belong to one
user. The query function always calls the service, also when the process has a cache provider.

```typescript
import { createServiceClient } from '@netscript/sdk/client';
import { createDirectQueryFactory } from '@netscript/sdk/query';
import { oc } from '@orpc/contract';
import { z } from 'zod';

const membersContract = {
  list: oc.input(z.object({ limit: z.number() })).output(z.array(z.string())),
};
const membersClient = createServiceClient({
  contract: membersContract,
  serviceName: 'members',
  transportPolicy: { credentials: 'include' },
});

const members = createDirectQueryFactory('members', membersContract, membersClient, {
  scope: 'user-7',
});
const options = members.list.queryOptions({ limit: 20 });
```

`scope` is part of every query and mutation key, so users who share a `QueryClient` read separate
entries. It is visible in the page. Use a stable id of 1 to 256 printable ASCII characters, never a
token, a session id or an email address. Create one factory per request on the server and per
signed-in user in the browser. Clear the query client when the user signs out.

Cancelling the query aborts the request. For a nested router, pass the same part of the contract
and the client, such as `contract.rooms` and `client.rooms`.

## Hydrate a query cache

Create a separate `createNetScriptQueryClient()` for each server request. It installs oRPC JSON
defaults for TanStack Query's `dehydrate` and `hydrate`. Use the same settings in the browser.
Dates, sets and big integers retain their types after a JSON round trip. Before returning a
snapshot, exclude data the visitor must not receive. Clear the server cache after serialization.

For a domain type, define a handler with `defineQueryDataSerializerHandler` from
`@netscript/sdk/query-client/hydration`. Validate the value in `deserialize`. Pass the same
handler map as `hydration: { handlers }` to both query clients and `serializer: { handlers }`
to `createServiceQueryUtils`. Use `querySerializer` for a service in `defineServices`.

Replace the path array with a single `prefix` string. In `defineServices`, replace
`queryPath` with `queryPrefix`. The default is the service map key. Clear persisted query
caches when changing key formats.

By default, `streamedOptions()` returns an empty array on connection during server rendering.
Use `liveOptions()` to wait for the first event. The browser reopens both on mount. Set
`ssrStreaming: 'client'` in a browser-like Deno runtime or `ssrStreaming: false` to opt out.
Pass `settleOnFirstData: false` on a finite stream to wait for all chunks on the server.

## Service URL resolution

By default a service client resolves its origin on each call through `getServiceUrl`, which reads
Vite `import.meta.env` and then `Deno.env`. A runtime with neither, such as React Native, passes its
own `resolveServiceUrl(serviceName, protocol)` callback. The client keeps only the origin of the
returned URL and appends its RPC path. To keep Aspire's key names, compose the pure
`resolveServiceUrlFromSources` from `./discovery` over an explicit environment bag; it reads no
runtime global and returns `undefined` instead of throwing.

```ts no-check:imports consumer-owned contract module
import { createServiceClient } from '@netscript/sdk/client';
import { resolveServiceUrlFromSources } from '@netscript/sdk/discovery';
import { ordersContract } from './contracts/orders.ts';

const browserEnv = { VITE_ORDERS_URL: 'https://api.example.com' };

const orders = createServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
  resolveServiceUrl: (serviceName, protocol) => {
    const url = resolveServiceUrlFromSources(serviceName, protocol, 0, { browserEnv });
    if (url === undefined) throw new Error(`No URL configured for "${serviceName}"`);
    return url;
  },
});
```

The deprecated client-level `port` and `timeout` options remain accepted for source compatibility
but are intentional no-ops. Configure explicit addresses through service discovery instead of `port`
(or `resolveServiceUrl` where no environment exists), and pass a per-call `AbortSignal` instead of
`timeout`. Neither option changes discovery, dispatch, or cancellation behavior.

## Permissions

- **In-process and pure subpaths (`./presets`, `./query`, `./query-client`, `./query-client/hydration`, `./collections`, `./in-process`, `./ports`, `./streams`, `./streams/consumer`, `./streams/collections`, `./telemetry`, `./auto-update`, `./desktop`):**
  require `--allow-net` when making remote HTTP/SSE calls under Deno (no permissions for
  `./in-process` or injected-fetch unit tests).
- **`./client`:** requires `--allow-net` for remote RPC calls and `--allow-env` for default Aspire
  service discovery (passing an explicit `resolveServiceUrl` callback avoids environment lookups).
- **`./streams/react`:** requires `--allow-env` (`NODE_ENV`) when imported under Deno.
- **Server discovery and cache (`./discovery`, `./cache`, `./cache/db-invalidation`):** require
  `--allow-env` for Aspire `services__*` and KV connection variables, `--allow-net` for remote
  services/Redis, and `--unstable-kv` for Deno KV cache stores.

## Docs

- **Services & SDK** (the pillar this package implements):
  [rickylabs.github.io/netscript/services-sdk/](https://rickylabs.github.io/netscript/services-sdk/)
- **Reference**:
  [rickylabs.github.io/netscript/reference/sdk/](https://rickylabs.github.io/netscript/reference/sdk/)
- **How-to** (discover services):
  [rickylabs.github.io/netscript/how-to/discover-services/](https://rickylabs.github.io/netscript/how-to/discover-services/)
- **API docs on JSR**: [jsr.io/@netscript/sdk/doc](https://jsr.io/@netscript/sdk/doc)

## Compatibility

Runs on Deno 2.x on the server and in the browser: the client, query-client, and collections
surfaces run in islands, while discovery and KV-backed caching read `Deno.env` / `Deno.openKv` and
belong on the server (use `--unstable-kv` where KV types are checked). Importing the root no longer
exports or registers the cache engine; use `./cache` plus explicit registration in custom servers.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.

## Supported Collection runtime

SDK query collections and Fresh live queries share TanStack DB **0.13.0** with
`@tanstack/query-db-collection` **1.4.3**, `@tanstack/react-db` **0.5.8**, and
`@durable-streams/state` **0.3.2**. These exact declarations are intentional: compatible version
ranges alone can admit different Collection constructors. Upgrade the family together and run
`deno task deps:check:db`, which resolves both a mixed SDK/Fresh consumer and a Fresh-only consumer
without a workspace lock or warm cache and rejects multiple complete DB identities, including peer
resolution suffixes. The guard also rejects unresolved modules.

After coordinated publication, qualify a fresh consumer of the fixed published SDK and Fresh
versions with no application dependency overrides before removing downstream DB pins. Source
qualification does not prove published resolution.

## React Native stream collections

Use `@netscript/sdk/streams/collections`'s `createStreamCollectionV1` to materialize full State
Protocol entities into a real TanStack DB collection. Configure the existing injected source with
`type`, `parse`, and `getKey`; validated control-committed batches update rows directly. The handle
provides `collection`, `done`, `snapshot()`, and idempotent `dispose()`.
`@netscript/sdk/streams/react`'s `useStreamLiveQueryV1` subscribes a React Native screen through
TanStack DB without loading Fresh. Narrow the SDK port with TanStack's `isCollection` guard and
retain `Collection<T, string>` in a typed local for cast-free filters, joins, and projections, as
shown in the how-to. Fatal consumption rejects pending `preload()` calls, cleans up the collection,
and exposes the failure as the hook's `error` with `status: 'error'` and `isLoading: false`. Cleanup
is terminal; create a fresh binding before resubscribing. The how-to compares this single-type
adapter with Fresh's multi-type StreamDB, including their different schema and recovery contracts.

The [Expo reference](../../resources/examples/expo-streams/README.md) includes checked fetch types,
a complete React Native screen, and an executable Hermes probe. Automated tests run on Deno and do
not exercise Hermes or Expo networking; run the reference app on a device to check native behavior.
See the [streams how-to](https://netscript.dev/durable-workflows/expo-streams/) for replay and
lifecycle.
