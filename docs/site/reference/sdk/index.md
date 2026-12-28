---
layout: layouts/base.vto
title: '@netscript/sdk'
---

# `@netscript/sdk`

Service discovery, typed oRPC clients and cache-backed query factories for NetScript. Use it to call
services from app code: one `defineServices()` call wires service clients, cache-aware query
factories and query utils from a single service map, so a component imports ready-to-use
`queryOptions()` / `mutationOptions()` instead of hand-writing fetch wrappers.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/sdk` | `./mod.ts` | [Side-effect-free high-level composition entry (`defineServices`) plus common non-cache surfaces](#composition-preset-defineservices). |
| `@netscript/sdk/auto-update` | `./src/auto-update/mod.ts` | Auto-update client-side primitives. |
| `@netscript/sdk/desktop` | `./src/desktop/mod.ts` | Native desktop capability helpers and bindings. |
| `@netscript/sdk/cache` | `./src/cache/mod.ts` | [Server-side KV-backed cache engine and explicit provider-registration seam](#cache-engine-netscriptsdkcache). |
| `@netscript/sdk/cache/db-invalidation` | `./src/cache/db-invalidation.ts` | [Monotonic 64-bit LSN cache invalidation, generation fencing and singleflight coordination](#database-cache-invalidation-netscriptsdkcachedb-invalidation). |
| `@netscript/sdk/client` | `./src/client/mod.ts` | [`createServiceClient` and the contract algebra](#service-clients-netscriptsdkclient). |
| `@netscript/sdk/collections` | `./src/collections/mod.ts` | [TanStack DB collection backed by TanStack Query](#collections-netscriptsdkcollections). |
| `@netscript/sdk/discovery` | `./src/discovery/mod.ts` | [Aspire service URL and database/KV connection discovery](#service-discovery-netscriptsdkdiscovery). |
| `@netscript/sdk/in-process` | `./src/in-process/mod.ts` | [Server/host-runtime in-process service link, registries, and composition-root ALS snapshot](#in-process-service-link-netscriptsdkin-process). |
| `@netscript/sdk/ports` | `./src/ports/mod.ts` | [Package-owned structural ports (upstream-type-free)](#ports-netscriptsdkports). |
| `@netscript/sdk/presets` | `./src/presets/mod.ts` | [Browser-safe `defineServices` preset and its package-owned type closure](#composition-preset-defineservices). |
| `@netscript/sdk/query` | `./src/query/mod.ts` | [Server-side cache-aware query factories](#server-side-query-factories-netscriptsdkquery). |
| `@netscript/sdk/query-client/hydration` | `./src/query-client/hydration.ts` | [Hydration settings](#hydration-settings). |
| `@netscript/sdk/query-client` | `./src/query-client/mod.ts` | [TanStack Query integration for browser/island code](#query-client-tanstack-integration-netscriptsdkquery-client). |
| `@netscript/sdk/streams/collections` | `./src/client/stream-collection/mod.ts` | [DOM-independent TanStack DB entity materialization over injected fetch](#react-native-stream-collections). |
| `@netscript/sdk/streams/react` | `./src/client/stream-react/mod.ts` | [React and React Native live-query hook](#react-native-stream-collections). |
| `@netscript/sdk/streams` | `./src/streams.ts` | [Durable stream producers and schema helpers](#durable-streams-netscriptsdkstreams). |
| `@netscript/sdk/streams/consumer` | `./src/client/stream-source/mod.ts` | [Fetch consumer and SSE binding without server telemetry](#durable-streams-netscriptsdkstreams). |
| `@netscript/sdk/telemetry` | `./src/telemetry/mod.ts` | [OpenTelemetry middleware for oRPC](#telemetry-netscriptsdktelemetry). |

The root entrypoint re-exports the client, query, query-client, discovery, telemetry and OpenAPI
surfaces and adds the `defineServices()` preset. It does not export the server cache engine or
install a cache provider at import time. Focused sub-paths carry the same values for narrow imports
and keep environment-specific adapters and dependencies out of consumers that do not need them.

## Composition preset (`defineServices`)

These symbols are available from the root export and the focused, browser-safe
`@netscript/sdk/presets` entry.

| Symbol                     | Kind       | Description                                                                |
| -------------------------- | ---------- | -------------------------------------------------------------------------- |
| `defineServices`           | function   | Create SDK clients, query factories, and query utils from one service map. |
| `DefineServiceConfig`      | interface  | Service definition consumed by `defineServices()`.                         |
| `DefineServicesConfigMap`  | type alias | Input map accepted by `defineServices()`.                                  |
| `DefinedServices`          | interface  | Result object returned by `defineServices()`.                              |
| `DefinedServiceClients`    | type alias | Service clients produced by `defineServices()`.                            |
| `DefinedServiceQueries`    | type alias | Query factories produced by `defineServices()`.                            |
| `DefinedServiceQueryUtils` | type alias | Service query utils produced by `defineServices()`.                        |

## Service clients (`@netscript/sdk/client`)

| Symbol | Kind | Description |
| ---------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createServiceClient`        | function   | Type-safe service client using Aspire service discovery and oRPC. Signature: `createServiceClient<TContract>(options): ServiceClient<TContract>`. |
| `safe`                       | function   | Resolve a promise into a result narrowed with `isSuccess` first, then `isDefined` on failure.                                                     |
| `isDefinedError`             | function   | Narrow a typed failure error to its defined members; prefer `isSuccess` then `isDefined` on `safe` results.                                       |
| `getErrorHttpStatus`         | function   | Extract an integer HTTP status (`100`–`599`) from an error or its `.cause` chain (`status` or `response.status`), returning `undefined` when no status provenance is attached.    |
| `ServiceClient`              | type alias | Typed service client derived from a contract router.                                                                                              |
| `ServiceClientShape`         | type alias | Recursive callable/router shape for a typed service client.                                                                                       |
| `ServiceClientMethod`        | type alias | Typed service-client method derived from a contract procedure.                                                                                    |
| `ServiceClientContext`       | interface  | Per-call service client context.                                                                                                                  |
| `ServiceClientContract`      | interface  | Compile-time marker that preserves the source contract for inference.                                                                             |
| `ServiceRequestOptions`      | interface  | Optional second argument passed to service-client methods.                                                                                        |
| `CreateServiceClientOptions` | interface  | Options for creating a discovered or in-process service client, including `transport` and optional `resolveServiceUrl` callback.                  |
| `ServiceClientTransport`     | type alias | Transport discriminated union (`http` or `in-process`) accepted by `createServiceClient()` and `defineServices()`.                                |
| `ServiceUrlResolver`         | type alias | `(serviceName, protocol) => string \| URL` callback that resolves a service's base URL per call; the client keeps only its origin.                |
| `ContractLike`               | type alias | Recursive structural representation of an oRPC contract router.                                                                                   |
| `ContractProcedureLike`      | interface  | Minimal structural representation of an oRPC contract procedure.                                                                                  |
| `ContractProcedureMetadata`  | interface  | Public oRPC metadata used to derive client typing.                                                                                                |
| `ContractProcedureNames`     | type alias | Procedure names available on a contract router.                                                                                                   |
| `ContractSchema`             | interface  | Minimal structural representation of a standard-schema-compatible type.                                                                           |
| `ContractSchemaInput`        | type alias | Infer the input type from a standard schema.                                                                                                      |
| `ContractSchemaOutput`       | type alias | Infer the output type from a standard schema.                                                                                                     |
| `ProcedureInputFromNode`     | type alias | Input payload for a contract procedure node.                                                                                                      |
| `ProcedureOutputFromNode`    | type alias | Output payload for a contract procedure node.                                                                                                     |
| `DefinedError`               | interface  | Public shape of an oRPC defined error.                                                                                                            |
| `SafeResult`                 | type alias | Result returned by `safe`. Narrow with `isSuccess` first, then `isDefined` on failure. The tuple is `[error, data, definedError, isSuccess]`.                                                            |
| `SafeSuccess`                | type alias | Success branch returned by `safe`.                                                                                                                |
| `SafeFailure`                | type alias | Failure returned by `safe` when `isSuccess` is false. Use `isDefined` or the third tuple item to identify a declared failure and read its payload.                                               |

Check `result.isSuccess` first, then `result.isDefined` on failure to read contract error codes
and data. See [Safe error narrowing](/services-sdk/sdk/#safe-error-narrowing) for a service-client
example. `isDefinedError` preserves declared members of a typed error union. An arbitrary
`unknown` value carries no contract information.

You can also use `const [error, data, definedError, isSuccess] = await safe(promise)`.
The third item holds the declared error object or `null`.
A declared status gives the SDK error a numeric `status` even when the transport has no HTTP
response. A response status takes precedence. Errors without either source can omit `status`.
The oRPC v2 wire error itself omits this field.
A bare promise has no statically reachable declared error. See
[Bare promises and the defined-error arm](/services-sdk/sdk/#bare-promises-and-the-defined-error-arm).

### Client contributions (`SdkClientContribution`)

`CreateServiceClientOptions.contributions` accepts an explicit literal tuple of request
contributions. Tuple type inference projects the combined context declared across all contributions
onto the per-call client `context`.

Every `SdkClientContribution` descriptor contains six required fields:

- `protocol`: Protocol version discriminator (`{ family: 'netscript.sdk-client', major: 1 }`).
- `id`: Globally unique contribution identifier (`${string}:${string}`).
- `context`: Runtime declaration mapping owned context keys to `'required'` or `'optional'`.
- `headerKeys`: Readonly array of exclusive lower-case HTTP request-header names owned by this
  contribution.
- `responseCache`: Response-cache policy declaration (`{ mode: 'invariant' }`,
  `{ mode: 'partitioned', partition: ... }`, or `{ mode: 'direct-only' }`).
- `prepare`: Synchronous or async hook returning a header patch
  (`{ headers?: Record<string, string> }`) for one logical request epoch.

```ts
import { routeMeta } from '@netscript/contracts';
import { oc } from '@orpc/contract';
import { createServiceClient, defineSdkClientContribution } from '@netscript/sdk/client';
import { z } from 'zod';

const contract = {
  echo: oc
    .meta(routeMeta({ method: 'POST', path: '/echo' }))
    .input(z.object({ message: z.string() }))
    .output(z.object({ echoed: z.string() })),
};

const tenantHeader = defineSdkClientContribution<{ tenantId: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'app:tenant-header',
  context: { tenantId: 'required' },
  headerKeys: ['x-tenant-id'],
  responseCache: {
    mode: 'partitioned',
    partition: ({ context }) => context.tenantId,
  },
  prepare: ({ context }) => ({
    headers: { 'x-tenant-id': context.tenantId },
  }),
});

const client = createServiceClient({
  contract,
  serviceName: 'tenant-service',
  contributions: [tenantHeader] as const,
});

await client.echo(
  { message: 'hello' },
  { context: { tenantId: 'tenant_123' } },
);
```

### Authenticated generated service calls

`defineService()` refuses a missing `auth` policy. When auth is installed, `netscript service add`
generates a browser-session authenticator and `createContractAuthorizer(router)`. The contract marks
protected procedures with `access: { authentication: 'required', authorization: ... }`; anonymous
protected REST/RPC calls return `401`, and authenticated authorization denials return `403`.
Procedures declaring `authentication: 'none'` stay public. The generated policy also leaves
`/health`, `/api/openapi.json`, and `/api/docs` anonymous. Discovery is public; it does not bypass
procedure authorization.

The generated app's server-only `auth/bff.ts` composes `createBrowserSessionClient()` with
`browserSessionContext(request)`. See the
[workspace tutorial](/tutorials/workspace/05-route-authz/#step-4-call-the-guarded-service-with-the-generated-typed-client)
for a request-handler call. To compose the same shipped seam directly, use
`createBearerSdkClientContribution` from `@netscript/plugin-auth-core/sdk`:

```ts
// Authenticated workspace SDK client.
import { WorkspaceContractV1 } from '@my-workspace/contracts';
import { createBearerSdkClientContribution } from '@netscript/plugin-auth-core/sdk';
import { createServiceClient } from '@netscript/sdk/client';

const bearer = createBearerSdkClientContribution<{ accessToken?: string }>({
  context: { accessToken: 'optional' },
  resolveCredential: ({ context }) => context.accessToken,
  responseCache: { mode: 'direct-only' },
  unmarked: 'required',
});

const workspaceClient = createServiceClient({
  contract: WorkspaceContractV1,
  serviceName: 'workspace',
  routerName: 'workspace',
  contributions: [bearer] as const,
});

export async function listWorkspaceMembers(accessToken: string) {
  return await workspaceClient.members(
    { workspace: 'ws-1', limit: 20, offset: 0 },
    { context: { accessToken } },
  );
}
```

`WorkspaceContractV1` is the shared contract from the tutorial; replace the workspace package name
with your generated name. Pass the current verified session's opaque bearer to
`listWorkspaceMembers()` on the server. Keep the literal contribution tuple and let both generic
parameters infer: supplying only `createServiceClient<typeof WorkspaceContractV1>` selects the empty
contribution default and loses the contributed context type.

The contribution owns `authorization`, emits `Bearer`, and resolves credentials only for protected
procedures. Public (`authentication: 'none'`) procedures receive no bearer; unmarked procedures in
this example require one. A missing bearer for a required procedure rejects locally before any HTTP
request, while service-side anonymous probes still return `401`. `direct-only` keeps credentialed
responses out of shared query caches. Credentials require HTTPS outside local development unless the
caller explicitly permits insecure transport. Do not put tokens in cache keys, URLs, browser-visible
data, or a shared client closure; supply them per call.

For a service whose entire surface is intentionally public, the exact policy opt-out is:

```ts
// Explicit public policy.
import type { ServiceAuthPolicy } from '@netscript/service/auth';

const auth = {
  public: true,
  reason: 'Public status service with no protected operations',
} satisfies ServiceAuthPolicy;
```

Pass `auth` in `defineService(router, { name: 'status', auth })`. This is an explicit, greppable
migration from omitted `auth`, and disables service guards. It is separate from declaring one public
procedure in a guarded contract. See
[explicit service posture](/reference/service/#explicit-service-posture). Background callers use the
installation credential contribution below under their own service identity; they do not depend on a
browser session.

### Internal service credential contribution

`createInternalCredentialSdkClientContribution({ service, secret?, allowInsecureTransport? })` sends
the installation's internal credential for `service` as `Authorization: Bearer …`. Workers, sagas
and triggers use it to call internal procedures, and session-guarded services that compose the
internal-credential authenticator, under a service identity instead of an app or user session.
Without `secret`, it loads `NETSCRIPT_INSTALLATION_SECRET_FILE` once. It derives the bearer once per
contribution. Procedures declaring `authentication: 'none'` receive no credential. It is
`direct-only`, so credentialed responses never enter a shared query cache. Non-loopback cleartext
HTTP is refused unless `allowInsecureTransport` is set.

### Compress HTTP requests

After the service enables request decompression, set
`transportPolicy.requestCompression` to `{ threshold: 1024, encoding: 'gzip' }` on the SDK
client. The SDK compresses eligible bodies from 1024 bytes. You can also use `deflate` or
`deflate-raw`. Compression defaults to off. If you restrict CORS request headers, allow
`Content-Encoding` too.

### Request and stream deadlines

Set `transportPolicy.timeout` on `createServiceClient()` to limit the time until a result or stream
arrives, including retries. Set `transportPolicy.streamingTimeout` to limit the lifetime of the open
stream. Both options accept whole milliseconds from 1 to 2147483647 and default to no deadline.

A client deadline rejects with `TimeoutError` from `@orpc/client`. A caller who aborts first keeps
the original abort reason. The deprecated top-level `timeout` option remains inactive.

### HTTP retries and server-side cookies

For an HTTP client, set `transportPolicy.retryAfter` to `{ maxAttempts: 3, maxWaitMs: 2000 }`
to retry GET requests when a 429 or 503 response supplies a `Retry-After` header. The first
attempt counts toward the limit. The wait window controls when a retry can start. Set
`transportPolicy.timeout` for a total deadline. An explicit `context.retry` takes precedence.

In a Fresh loader, pass `transportPolicy: { cookieJar: () => request }` to `createServiceClient`.
Return the same Fetch `Request` for all calls in that loader. The SDK keeps response cookies
separate by client, request identity and destination origin. It does not copy incoming headers
or set browser cookies. Calls with a jar use `no-store` and skip GET deduplication. Call the client
directly or through [`createDirectQueryFactory`](#queries-of-one-signed-in-user). To protect each
visitor’s data, `createQueryFactory` and `createServiceQueryUtils` reject clients with a cookie jar,
and `defineServices` leaves such a service out of `queries` and `queryUtils`. Both options default
to off and require HTTP.

### Browser cookies for a service on another origin

Set `transportPolicy: { credentials: 'include' }` when a page calls a service on another origin and
the service reads a session cookie. The value is the Fetch credentials mode of every HTTP request:
`'omit'`, `'same-origin'` or `'include'`. Fetch applies `'same-origin'` when you leave it out.

```ts
import { createServiceClient } from '@netscript/sdk/client';
import { oc } from '@orpc/contract';
import { z } from 'zod';

const membersContract = {
  list: oc.input(z.object({ limit: z.number() })).output(z.array(z.string())),
};

export const membersClient = createServiceClient({
  contract: membersContract,
  serviceName: 'members',
  transportPolicy: { credentials: 'include' },
});
```

The service allows the origin of the page and its cookies with
`withCors({ origin: ['https://app.example'], credentials: true })`. A `SameSite=Lax` cookie reaches
a service on the same site, such as `api.app.example`. A service on another site needs
`SameSite=None; Secure` and [RPC calls over POST](/services-sdk/how-to/handle-sdk-errors/).

With `'include'`, an answer depends on the session in the browser. The calls use `no-store` and skip
GET deduplication. `createQueryFactory` and `createServiceQueryUtils` reject the client, and
`defineServices` leaves the service out of `queries` and `queryUtils`. Build query options with
[`createDirectQueryFactory`](#queries-of-one-signed-in-user).

A client takes cookies from the browser or from `cookieJar`. Setting both throws a `TypeError`. The
SDK rejects a redirect in every mode, so a cookie never follows one to another address. The option
requires the HTTP transport.

## In-process service link (`@netscript/sdk/in-process`)

Server/host-runtime subpath for dispatching typed oRPC calls directly to a mounted `ServiceApp` via
Web Platform `Request` / `Response` without opening a TCP socket. Uses `node:async_hooks` and
`node:crypto` to enforce composition-root `AsyncLocalStorage.snapshot()` isolation and deterministic
per-service `.in-process.localhost` synthetic origins; universal browser-safe entrypoints never
import this subpath.

| Symbol                                | Kind       | Description                                                                                                              |
| ------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| `captureInProcessRootSnapshot`        | function   | Capture the clean composition-root `AsyncLocalStorage.snapshot()` before requests run; fails closed inside active context. |
| `createInProcessTransport`            | function   | Create a frozen `ServiceClientTransport` handle bound to a direct `app`, scoped `registry`, or default registry.         |
| `createInProcessServiceClient`        | function   | Create a typed service client bound directly to an in-process app or registry, delegating to `createServiceClient()`.    |
| `createInProcessServiceRegistry`      | function   | Create an isolated in-process service registry with no global shared state.                                              |
| `registerInProcessService`            | function   | Register a mounted service app in the default process-scoped registry (rejects duplicates unless `{ replace: true }`).   |
| `unregisterInProcessService`          | function   | Remove one service registration from the default process-scoped registry.                                                |
| `resolveInProcessService`             | function   | Resolve a mounted service app from the default process-scoped registry or throw `InProcessServiceError`.                 |
| `clearInProcessServices`              | function   | Clear all registrations in the default process-scoped registry for registry lookup isolation.                            |
| `InProcessServiceApp`                 | interface  | Minimal runtime-neutral structural port (`fetch(request: Request)`) accepted by the in-process transport.                |
| `InProcessServiceRegistry`            | interface  | Isolated lookup table mapping logical service names to mounted `InProcessServiceApp` instances.                          |
| `ServiceClientTransport`              | type alias | Transport discriminated union accepted by `createServiceClient()` and `defineServices()`.                                |
| `CreateInProcessServiceClientOptions` | type alias | Options accepted by `createInProcessServiceClient()`.                                                                    |
| `InProcessServiceError`               | class      | Package-owned error thrown for invalid, duplicate, missing, redirected, unusable-body, or active-context failures.       |
| `InProcessServiceErrorCode`           | type alias | Stable machine-readable error codes emitted by `InProcessServiceError`.                                                  |

## Server-side query factories (`@netscript/sdk/query`)

| Symbol | Kind | Description |
| ---------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createQueryFactory`   | function   | Query factory for an oRPC contract. Signature: `createQueryFactory<TContract>(resource, contract, client, defaultOptions): QueryFactory<TContract>`. |
| `createQueryFactories` | function   | Create multiple query factories at once from a resource-to-config map.                                                                               |
| `createDirectQueryFactory` | function | TanStack Query helpers for one signed-in user, without the server cache. Signature: `createDirectQueryFactory(resource, contract, client, { scope, staleTime? })`. |
| `createCompositeQuery` | function   | Combine multiple endpoints under one cache key.                                                                                                      |
| `setCacheProvider`     | function   | Register the cache engine (server bootstrap).                                                                                                        |
| `hasCacheProvider`     | function   | Check whether a cache provider has been registered.                                                                                                  |
| `QueryFactory`         | type alias | Generated query helpers for a contract resource.                                                                                                     |
| `ActionMethod`         | interface  | Query helper bound to a specific resource action.                                                                                                    |
| `DirectQueryFactory`   | type alias | Query helpers of a contract resource for one signed-in user. |
| `DirectActionMethod`   | interface  | One action of a direct factory: call it, or use `queryOptions`, `mutationOptions` and `clientKey`. |
| `DirectQueryFactoryOptions` | interface | `scope` of the answers and default `staleTime` in milliseconds. |
| `CompositeQuery`       | interface  | Composite query helper contract for multi-endpoint aggregations.                                                                                     |
| `FactoryConfig`        | interface  | Configuration for a single query factory.                                                                                                            |
| `CacheProvider`        | interface  | Minimal interface the query-factory layer needs from the cache engine.                                                                               |
| `ProcedureInput`       | type alias | Input payload for a contract procedure.                                                                                                              |
| `ProcedureOutput`      | type alias | Output payload for a contract procedure.                                                                                                             |

### Queries of one signed-in user

`createDirectQueryFactory` accepts every service client, including one with a `direct-only`
contribution, a `cookieJar` or `credentials: 'include'`. Every call and every query function goes to
the service, also when the process has a cache provider. The factory has no `key`, `prefetch`,
`getCachedData`, `getCachedEntry` or `invalidate`.

```ts
import { createDirectQueryFactory } from '@netscript/sdk/query';
import { createServiceClient } from '@netscript/sdk/client';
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

export const membersFor = (userId: string) =>
  createDirectQueryFactory('members', membersContract, membersClient, { scope: userId });

const members = membersFor('user-7');
members.list.queryOptions({ limit: 20 }).queryKey;
// ['members', 'list', '$netscript.scope', 'user-7', { input: { limit: 20 } }]
members.list.clientKey(); // ['members', 'list', '$netscript.scope', 'user-7']
```

`scope` names the user or account that owns the answers. It is part of every query and mutation key,
so two users in one `QueryClient` read separate entries. Keys are visible in the page and in
developer tools: use a stable id of 1 to 256 printable ASCII characters, never a token, a session id
or an email address. A blank or invalid scope throws a `TypeError`.

| Key | Entries it matches |
| --- | --- |
| `members.list.clientKey(input)` | One input of this user |
| `members.list.clientKey()` | Every input of this user |
| `bridgeInvalidation('members', 'list').queryKey` or `clientKey()` of `createQueryFactory` | Every user, and the entries of `createQueryFactory` |
| `clientKey(input)` of `createQueryFactory` | The entry of `createQueryFactory` only |

The query function hands TanStack Query's abort signal to the request, together with a `signal` in
the call context. A cancelled query, an expired loader deadline or an aborted context stops the call.

The factory covers the procedures at the first level of the contract. For a nested router, pass the
same part of the contract and the client:
`createDirectQueryFactory('rooms', contract.rooms, client.rooms, { scope })`.

Create one factory per user: per request on the server, per signed-in user in the browser. A
`partitioned` contribution adds its partition to the key as it does in `createQueryFactory`. Remove
the entries of a user with `queryClient.removeQueries({ queryKey: members.list.clientKey() })`, or
clear the client when the user signs out. The
[query bridge](/web-layer/query-bridge/#queries-of-a-signed-in-user) shows the loader and the island.

## Cache engine (`@netscript/sdk/cache`)

Server-side only. Importing this subpath is inert. Custom server bootstraps must call
`setCacheProvider(cacheQuery)` explicitly; `defineFreshApp()` does this for NetScript-managed Fresh
apps.

| Symbol | Kind | Description |
| --- | --- | --- |
| `cacheQuery` | const | Shared cache-query singleton. |
| `CacheQuery` | class | Query cache engine with stale-while-revalidate semantics. |
| `KvCacheStore` | class | SDK cache store backed by the shared `@netscript/kv` singleton. |
| `setCacheProvider` | function | Register the cache engine (call once during server bootstrap). |
| `getCacheProvider` | function | Retrieve the registered cache provider. |
| `hasCacheProvider` | function | Check whether a cache provider has been registered. |
| `resetCacheProvider` | function | Reset the cache provider (primarily for testing). |
| `createActionQueryKey` | function | Build a canonical resource/action/input query key. |
| `serializeQueryKeyInput` | function | Serialize structured query input into the canonical cache-key segment. |
| `isCacheEntryStale` | function | Determine whether a cached entry is stale for a freshness window. |
| `toCachedEntry` | function | Convert a persisted cache entry into the public cached-entry shape. |
| `CacheEntry` | interface | Persisted cache payload stored by the SDK cache engine. |
| `CachedEntry` | interface | Public cache entry shape returned to framework consumers. |
| `CacheProvider` | interface | Minimal interface the query-factory layer needs from the cache engine. |
| `CacheQueryOptions` | interface | Full cache-query execution options. |
| `QueryParams` | interface | Cache policy overrides for a query execution. |
| `QueryKey` | type alias | Serializable query key used to address cached entries. |
| `QueryKeyPart` | type alias | Primitive query-key segment supported by the SDK cache layer. |

## Query client / TanStack integration (`@netscript/sdk/query-client`)

Browser- and island-facing TanStack Query integration.

| Symbol | Kind | Description |
| --- | --- | --- |
| `createNetScriptQueryClient` | function | TanStack QueryClient with server-first defaults. Signature: `createNetScriptQueryClient(options): QueryClient`. |
| `createServiceQueryUtils` | function | Thin oRPC/TanStack remap with `queryOptions({ input })`; unlike the golden-path `createQueryFactories` call `queryOptions(input)`, it has no server KV tier. Do not mix the two call shapes in one data layer. Signature: `createServiceQueryUtils<TContract>(client, options?): ServiceQueryUtils<TContract>`. |
| `createKvCachePersister` | function | KV-backed async storage adapter for TanStack Query persistence. |
| `bridgeInvalidation` | function | Build a client-side invalidation filter from a resource and optional action. |
| `toClientKeyPrefix` | function | Convert an SDK resource/action pair to a client-side TanStack key prefix. |
| `DEFAULT_STALE_TIME` | const | Default stale time (30 s) matching the server-first philosophy. |
| `DEFAULT_GC_TIME` | const | Default garbage-collection time (5 min) matching the server KV cache TTL. |
| `QueryClientPort` | type alias | Narrow TanStack QueryClient capability set used by SDK collection and query adapters. |
| `QueryClientFilters` | interface | Cache selector for invalidation and lookup operations. |
| `QueryClientFetchOptions` | interface | Options accepted by query fetch operations. |
| `QueryClientSetOptions` | interface | Options accepted by cache write operations. |
| `QueryClientPredicate` | type alias | Predicate filtering query cache operations by key or metadata. |
| `QueryOptionsWithInitialData` | interface | TanStack-compatible options produced by the query-options helper. |
| `ActionQueryOptions` | interface | Configuration for the action query-options helper. |
| `ActionMutationOptions` | interface | Configuration for the action mutation-options helper. |
| `MutationOptionsResult` | interface | TanStack-compatible mutation options produced by the SDK. |
| `CreateServiceQueryUtilsOptions` | interface | Options for creating TanStack Query utils from an SDK service client. |
| `NetScriptQueryClientOptions` | interface | Options for `createNetScriptQueryClient`. |
| `KvCachePersisterOptions` | interface | Options for `createKvCachePersister`. |
| `KvCachePersisterStorage` | interface | Async storage adapter shape used by the persister. |
| `ServiceQueryUtils` | type alias | TanStack Query utilities derived from a service contract. |
| `ServiceProcedureQueryUtils` | interface | TanStack Query utilities for one service procedure. |
| `ServiceProcedureQueryOptions` | type alias | Query options accepted by a service procedure utility. |
| `ServiceProcedureQueryResult` | interface | Query options returned by a service procedure utility. |
| `ServiceProcedureMutationOptions` | interface | Mutation options accepted by a service procedure utility. |
| `ServiceProcedureMutationResult` | interface | Mutation options returned by a service procedure utility. |
| `ServiceProcedureInfiniteOptions` | interface | Infinite-query options accepted by a service procedure utility. |
| `ServiceProcedureInfiniteResult` | interface | Infinite-query options returned by a service procedure utility. |
| `ServiceProcedureStreamedOptions` | type alias | Streamed-query options accepted by a service procedure utility. |
| `ServiceProcedureStreamedResult` | type alias | Streamed-query options returned by a service procedure utility. |
| `ServiceProcedureLiveResult` | type alias | Live-query options returned by a service procedure utility. |
| `ServiceOperationKey` | type alias | Partial matching key generated by service query utilities. |
| `ServiceOperationKeyOptions` | interface | Partial matching-key options at router or procedure level. |
| `ServiceOperationType` | type alias | Operation kinds accepted by service query utility keys. |
| `ServiceOptionalInputRest` | type alias | Optional/required single-option tuple based on input optionality. |
| `ServicePartialInput` | type alias | Deep partial input used by matching-key helpers. |
| `ServiceQueryKeyOptions` | type alias | Query-key options for a single service procedure. |
| `ServiceStreamedKeyOptions` | interface | Serializable streamed-query key options. |
| `ServiceQueryClientContext` | type alias | Empty oRPC client context used by SDK-created service clients. |

### Hydration settings

Import the following symbols from `@netscript/sdk/query-client/hydration`.

| Symbol | Kind | Use |
| --- | --- | --- |
| `QueryDataSerializerHandler` | interface | Identify, encode and validate one domain type. |
| `defineQueryDataSerializerHandler` | function | Infer the encoder input from a type predicate. |
| `QueryDataSerializerOptions` | interface | Supply named handlers and choose how to handle undefined properties. |
| `SsrStreamingMode` | type alias | Select `'auto'`, `'server'`, `'client'` or `false`. |
| `QueryClientHydrationConfig` | interface | Read the enabled flag and custom serialization settings. |
| `getQueryClientHydrationConfig` | function | Read a NetScript query client's settings. Returns undefined for other clients. |

Create one `createNetScriptQueryClient({ hydration: serializer })` per server request and use
the same serializer in the browser. TanStack Query's `dehydrate` and `hydrate` use oRPC JSON
to preserve typed values such as dates and big integers. Validate custom values on decode.

For query keys, use `createServiceQueryUtils(client, { prefix: 'orders', serializer })`.
The prefix is a single string before the procedure path. In `defineServices`, use `queryPrefix`
and `querySerializer`. Clear persisted caches when upgrading from path arrays.

With `ssrStreaming: 'auto'`, a new streamed query resolves to `[]` on connection during server
rendering. A live query waits for one event. Both reopen when the component mounts in the
browser. Force `'client'` for a browser-like Deno runtime. Use `false` to opt out of these
defaults. Pass `settleOnFirstData: false` at the top level to collect a finite stream on the server.

## Collections (`@netscript/sdk/collections`)

| Symbol                       | Kind       | Description                                                                 |
| ---------------------------- | ---------- | --------------------------------------------------------------------------- |
| `createQueryCollection`      | function   | Create a TanStack DB collection backed by TanStack Query for data fetching. |
| `QueryCollection`            | interface  | Structural collection returned by `createQueryCollection()`.                |
| `QueryCollectionOptions`     | interface  | Options for `createQueryCollection`.                                        |
| `QueryCollectionStatus`      | type alias | Collection status values exposed by the SDK collection port.                |
| `QueryCollectionTransaction` | interface  | Opaque transaction returned by collection mutation operations.              |
| `QueryCollectionUpdate`      | type alias | Callback used to update one collection item.                                |
| `QueryCollectionUpdateMany`  | type alias | Callback used to update multiple collection items.                          |

## Service discovery (`@netscript/sdk/discovery`)

Resolves Aspire-managed service URLs and database/KV connections from environment variables.
`getServiceUrl` reads the runtime globals; `resolveServiceUrlFromSources` is its pure counterpart
over explicit sources, for runtimes without Vite or Deno.

| Symbol                         | Kind       | Description                                                                                                                              |
| ------------------------------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `getServiceUrl`                | function   | Get a service URL from Aspire browser or server environment variables.                                                                   |
| `getServiceInfo`               | function   | Get all endpoints for a service.                                                                                                         |
| `getAllServices`               | function   | Get all available server-side Aspire service names.                                                                                      |
| `isServiceAvailable`           | function   | Check whether a service endpoint is available.                                                                                           |
| `resolveServiceUrlFromSources` | function   | Pure resolver over explicit browser and server environment sources; reads no runtime global and returns `undefined` when no key matches. |
| `getBrowserServiceUrlFromEnv`  | function   | Read a service URL from a provided `VITE_` environment bag.                                                                              |
| `ServiceUrlEnvironmentSources` | interface  | Explicit `browserEnv` / `serverEnv` sources for `resolveServiceUrlFromSources`.                                                          |
| `ServerEnvironment`            | interface  | Server environment reader (`get`, optional `toObject`), usually `Deno.env`.                                                              |
| `BrowserEnvironment`           | type alias | Browser environment bag, usually `import.meta.env`.                                                                                      |
| `getKvConnection`              | function   | Get KV connection from SQLite or remote Deno KV environment variables.                                                                   |
| `getPostgresConnection`        | function   | Get PostgreSQL connection settings from environment variables.                                                                           |
| `getPostgresUri`               | function   | Get the PostgreSQL connection URI.                                                                                                       |
| `getMysqlConnection`           | function   | Get MySQL connection settings from environment variables.                                                                                |
| `getMysqlUri`                  | function   | Get the MySQL connection URI.                                                                                                            |
| `getMssqlConnection`           | function   | Get SQL Server connection settings from environment variables.                                                                           |
| `getMssqlUri`                  | function   | Get the SQL Server connection URI.                                                                                                       |
| `ServiceInfo`                  | interface  | Resolved service endpoint metadata discovered from Aspire env vars.                                                                      |
| `ServiceProtocol`              | type alias | Supported protocols for Aspire service discovery endpoints.                                                                              |
| `PostgresConnectionInfo`       | interface  | PostgreSQL connection details discovered from Aspire env vars.                                                                           |
| `MysqlConnectionInfo`          | interface  | MySQL connection details discovered from Aspire env vars.                                                                                |
| `MssqlConnectionInfo`          | interface  | SQL Server connection details discovered from Aspire env vars.                                                                           |

## Durable streams (`@netscript/sdk/streams`)

Server-side writers, schema helpers, and a DOM-independent streaming-fetch consumer for NetScript
durable streams (State Protocol). `createFetchStreamEventSourceV1` implements the existing
`StreamEventSourceV1` port and accepts a host streaming fetch, an optional per-connect auth
provider, an abort signal, and finite heartbeat, reconnect, and buffer limits. It delivers plain
event objects through `bindStreamEventSourceV1`. Data waits for a valid control before delivery and
replay progress advances; reconnect uses the control's opaque `offset` plus SSE `Last-Event-ID` when
available. See the
[SDK README](https://github.com/rickylabs/netscript/blob/main/packages/sdk/README.md) for a complete
transport example. The React Native collection binding, live-query hook, and Expo reference are
described in the [Expo streams how-to](/durable-workflows/expo-streams/). Automated tests run on Deno
and do not exercise Hermes or Expo networking; run the reference app on a device to check native
behavior.

Use `@netscript/sdk/streams/consumer` for the fetch source and binding in shared/browser/React
Native code. Its import graph excludes telemetry, OTel, and modules using `Deno.*`. The wider
`./streams` facade retains server producer exports. By default every non-2xx response (including
401/403/404) retries with fresh per-connect credentials; supply opt-in `terminalStatuses` (for
example `[400, 401, 403, 404, 405, 410]`) to transition `readyState` to `2` (`CLOSED`) and stop
permanently on terminal HTTP refusals, and optional `onHttpError` to observe non-2xx responses.
Server `retry:` is clamped to the configured initial back-off floor and cap. HTTP 204 and terminal
control stop permanently.

| Symbol                            | Kind       | Description                                                                           |
| --------------------------------- | ---------- | ------------------------------------------------------------------------------------- |
| `createFetchStreamEventSourceV1`  | function   | Create a reconnecting source over injected WHATWG streaming fetch.                    |
| `FetchStreamEventSourceOptionsV1` | interface  | URL, fetch, auth provider, abort signal, timer port, opt-in terminal statuses/observer, and bounded transport budgets. |
| `FetchStreamEventSourceV1`        | interface  | EventSource-compatible source with `readyState` (`0 \| 1 \| 2`) and awaitable `done`. |
| `FetchStreamHttpErrorInfoV1`      | interface  | Diagnostic status, optional `retryAfter`, `terminal` flag, and `lastCommittedOffset`. |
| `StreamFetchV1`                   | type alias | Host-injected transport returning the consumed response subset.                     |
| `StreamFetchResponseV1`           | type alias | Portable `ok`, `status`, `headers`, and streaming `body` response contract.         |
| `StreamSourceSchedulerV1`         | interface  | Schedule a timer and return its cancellation function.                              |
| `bindStreamEventSourceV1`         | function   | Bind data/control listeners through the versioned SSE schema authority.             |
| `StreamSourceEventV1`             | interface  | Structural native or plain event shape.                                             |
| `StreamSourceListenerV1`          | type alias | Listener accepting structural stream events.                                        |
| `createStreamProducer`            | function   | Create or reuse a durable stream producer for a stream path.                        |
| `createDurableStream`             | function   | Re-export alias for the durable stream producer factory.                            |
| `defineStreamSchema`              | function   | Define a type-safe durable stream schema.                                           |
| `inspectStreamTopic`              | function   | Inspect a stream schema and optional producer metadata.                             |
| `buildStreamUrl`                  | function   | Build the full stream URL for a NetScript stream path.                              |
| `getStreamsUrl`                   | function   | Resolve the base URL of the durable streams server.                                 |
| `getStreamsAuth`                  | function   | Resolve authentication headers for the durable streams server.                      |
| `DurableStreamProducer`           | class      | Server-side writer for a named durable stream.                                      |
| `DurableStreamProducerOptions`    | interface  | Options accepted by `DurableStreamProducer`.                                        |
| `StreamProducerPort`              | interface  | Port implemented by stream producers that publish State Protocol changes.           |
| `StateSchema`                     | type alias | Schema map returned by `defineStreamSchema`.                                        |
| `StreamStateDefinition`           | type alias | Input map accepted by `defineStreamSchema`.                                         |
| `CollectionDefinition`            | interface  | A single collection definition inside a durable stream schema.                      |
| `CollectionEventHelpers`          | interface  | Helper methods attached to collections by the durable-streams state layer.          |
| `CollectionWithHelpers`           | type alias | Collection definition after durable-streams helpers are attached.                   |
| `ChangeEvent`                     | interface  | Entity change event emitted by durable stream producers.                            |
| `ControlEvent`                    | interface  | Control event emitted for non-entity lifecycle changes.                             |
| `StateEvent`                      | type alias | Durable stream event union.                                                         |
| `Operation`                       | type alias | State Protocol operation names supported by durable streams.                        |
| `StreamTopicInspectionInput`      | interface  | Input accepted by `inspectStreamTopic`.                                             |
| `StreamTopicInspectionReport`     | interface  | Diagnostic report returned by `inspectStreamTopic`.                                 |

The streams entry also exposes the SSE type closure from
[`@netscript/plugin-streams-core/sse`](/reference/plugin-streams-core/#the-sse-contract-netscriptplugin-streams-coresse),
including `StreamEventSourceV1`, `BindStreamEventSourceOptionsV1`, `StreamEventSourceBindingV1`,
`StreamSseConsumerEventV1`, `StreamSseReplayStateV1`, and the versioned frame, payload, schema, and
reduction types. Parsing and schema validation retain one authority in stream core.

## React Native stream collections

`createStreamCollectionV1` returns a stable `collection`, awaitable `done`, replay `snapshot`, and
idempotent async `dispose`. `StreamCollectionOptionsV1<T>` extends the injected-source options with
`type`, `parse`, and `getKey`. `StreamCollectionV1<T>` is the SDK's typed read/lifecycle port over a
real TanStack collection. Narrow it with TanStack's `isCollection` guard and assign a typed
`Collection<T, string>` local before passing it to `q.from(...)`; filters, joins, and projections
then preserve the entity types without assertions. `StreamCollectionUtilsV1` exposes terminal-error
inspection/subscription through the collection's `utils`, and `StreamCollectionBindingV1<T>`
describes its connection lifecycle.

`useStreamLiveQueryV1` from `@netscript/sdk/streams/react` wraps the upstream live-query hook with a
`StreamCollectionV1<TData>` and returns `StreamLiveQueryResultV1<TData>` with `data`, `status`,
`isLoading`, and `error`. Fatal consumption failures reject pending preloads, clean up the
collection, and leave the hook at `status: 'error'` with `isLoading: false`. A cleaned-up binding
cannot restart; create a fresh binding before subscribing again. The focused entry imports React,
without the Fresh runtime. This is a single-type State Protocol adapter, distinct from Fresh's
multi-type schema-based StreamDB and its finite recovery policy. See the
[Expo how-to](/durable-workflows/expo-streams/) for lifecycle, fetch compatibility, and running the
Hermes probe on a device.

## Telemetry (`@netscript/sdk/telemetry`)

| Symbol              | Kind       | Description                                                               |
| ------------------- | ---------- | ------------------------------------------------------------------------- |
| `otelMiddleware`    | function   | Create a typed passthrough OpenTelemetry middleware for oRPC composition. |
| `MiddlewareHandler` | type alias | Minimal async middleware signature used by the SDK.                       |
| `MiddlewareNext`    | type alias | Next-handler signature for the SDK middleware chain.                      |

## Ports (`@netscript/sdk/ports`)

Package-owned, upstream-type-free structural ports shared with other NetScript packages: the
structural contracts documented above (`QueryClientPort`, `CacheStore`, `ServiceMetadata`,
`ServiceQueryUtils`, `HealthCheckResponse`, `PaginatedResponse`, the service operation/key types,
and the cache/contract structural aliases). Import from `@netscript/sdk/ports` to implement or
consume these contracts without pulling in the concrete client, query or cache engines.
Representative symbols:

| Symbol | Kind | Description |
| --------------------- | ---------- | ------------------------------------------------------------------------------------- |
| `QueryClientPort`     | type alias | Narrow TanStack QueryClient capability set used by SDK collection and query adapters. |
| `CacheStore`          | interface  | Structural cache store contract.                                                      |
| `CacheStoreEntry`     | interface  | Entry shape stored by a `CacheStore`.                                                 |
| `CacheKey`            | type alias | Structural cache key contract.                                                        |
| `ServiceMetadata`     | interface  | Service metadata port.                                                                |
| `ServiceTransport`    | interface  | Transport port for service clients.                                                   |
| `HealthCheckResponse` | interface  | Standard health-check response contract.                                              |
| `PaginatedResponse`   | interface  | Standard paginated response contract.                                                 |
| `ServiceQueryUtils`   | type alias | Query-utility port derived from a service contract.                                   |

## OpenAPI helpers

Available from the root export.

| Symbol                   | Kind       | Description                                                           |
| ------------------------ | ---------- | --------------------------------------------------------------------- |
| `createOpenAPIGenerator` | function   | Create an OpenAPI generator configured for Zod-backed oRPC contracts. |
| `generateOpenAPISpec`    | function   | Generate an OpenAPI document from a contract router.                  |
| `OpenAPIConfig`          | interface  | Shared OpenAPI configuration contract used by higher-level packages.  |
| `OpenAPIDocument`        | type alias | Public OpenAPI document shape returned by the SDK.                    |
| `OpenAPIGeneratorLike`   | interface  | Minimal generator contract exposed by the SDK.                        |

## Database cache invalidation (`@netscript/sdk/cache/db-invalidation`)

Coordinate server query caches across replicas from committed PostgreSQL LSN watermarks without
importing `ioredis` or `node:*`. Watermarks encode to fixed-width 16-character lowercase hex
strings for exact 64-bit lexicographic comparison in Redis and Garnet Lua scripts. Reads coalesce
concurrent misses through `@netscript/kv/singleflight`, fence in-flight loads against concurrent
generation advances and bypass directly to the authorized live loader during store outages while
queueing pending invalidations durably through `PendingInvalidationStorePort`.

| Symbol                                | Kind       | Description                                                                                             |
| ------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------- |
| `encodeMonotonicWatermark`            | function   | Encode a PostgreSQL LSN (`hi/lo`) or unsigned 64-bit integer into a 16-char lowercase hex watermark.    |
| `compareWatermarks`                   | function   | Compare two LSN or encoded watermarks (`-1 \| 0 \| 1`).                                                 |
| `buildDbCachePrefix`                  | function   | Derive a tenant-, public- or cross-tenant-scoped cache prefix fail-closed.                              |
| `buildDbCacheQueryKey`                | function   | Build a generation-fenced `CacheQuery` key tuple rooted at the entity cache prefix.                     |
| `defineDbCacheRegistry`               | function   | Freeze a declarative entity and derived-view cache dependency registry.                                 |
| `createMemoryDbCacheGenerationStore`  | function   | Create an in-memory monotonic generation and watermark store for single-process execution and tests.    |
| `createRedisDbCacheGenerationStore`   | function   | Create a Redis/Garnet monotonic generation store executing atomic 64-bit hex Lua scripts.               |
| `createDbCacheCoordinator`            | function   | Create a generation-fenced, singleflight-coalesced server cache coordinator with outage recovery.       |
| `DbCacheScope`                        | type alias | Entity isolation scope (`'tenant' \| 'public' \| 'cross-tenant'`).                                      |
| `DbCacheRegistryEntry`                | interface  | Declarative cache registration for one table or materialized view and its source dependencies.          |
| `DbCacheRegistry`                     | interface  | Immutable registry resolving direct and dependent cache entries for committed changes.                  |
| `DbCacheGenerationStore`              | interface  | Shared monotonic generation and watermark persistence contract.                                         |
| `PendingInvalidationRecord`           | interface  | Durable record retaining one queued invalidation across cache-store outages and restarts.               |
| `PendingInvalidationStorePort`        | interface  | Durable pending-invalidation store contract (`enqueue`, `list`, `acknowledge`).                         |
| `RedisEvalClient`                     | interface  | Minimal structural Redis/Garnet `eval`/`get`/`mget` client port without an `ioredis` dependency.        |
| `DbCacheCommitInput`                  | interface  | Committed database change input advancing matching and dependent cache prefixes.                        |
| `DbCacheCoordinatorOptions`           | interface  | Options wiring registry, generation store, optional `CacheQuery`, pending store and singleflight TTLs.  |
| `DbCacheCoordinator`                  | interface  | Generation-fenced read, metadata read, commit invalidation, recovery flush and local eviction handle.   |

## Related guides

- [Call services in process](/services-sdk/how-to/call-services-in-process/)
- [Handle SDK errors with oRPC v2](/services-sdk/how-to/handle-sdk-errors/)
- [Typed SDK & client](/services-sdk/sdk/)
