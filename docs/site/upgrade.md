---
layout: layouts/base.vto
title: Upgrade
description: Update Fresh apps, oRPC contracts, SDK error handling, stream readers, A2UI formats, the sagas API, charts and themes on the next channel.
---

# Upgrade

Start with the workspace changes that affect both ends of a request. Update the service and its
clients together, then rebuild the web app and check its generated files.

## Migration commands

`netscript db adopt` and `netscript ui:migrate` change a project once, for this upgrade. They are
temporary, and only the beta versions of the CLI have them. Every published version stays available,
so you can also run them from a beta without installing it. Replace `<beta-version>` with the last
beta:

```bash
deno run -A jsr:@netscript/cli@<beta-version> db adopt --dry-run --url <owner-url>
deno run -A jsr:@netscript/cli@<beta-version> ui:migrate fresh3 --project-root apps/my-app-web --dry-run
```

## oRPC v2 and Hono 5

On an oRPC contract, replace `.route({ method, path })` with
`.meta(routeMeta({ method, path }))`. Import `routeMeta` from
[`@netscript/contracts`](/reference/contracts/#base-contract). Keep the input and output schemas
on the procedure. The service builder still accepts `.route()` for custom HTTP handlers.
Check any middleware that imports Hono types against Hono 5.

Wrap access requirements in `accessMeta()`. Keep the authentication mode, scopes, and roles
from the original procedure.

**Before**

```ts
import { baseContract } from '@netscript/contracts';

const readOrder = baseContract.meta({
  access: { authentication: 'required', authorization: { scopes: ['orders:read'] } },
});
```

**After**

```ts
import { accessMeta, baseContract } from '@netscript/contracts';

const readOrder = baseContract.meta(accessMeta({
  authentication: 'required',
  authorization: { scopes: ['orders:read'] },
}));
```

Pass `defineContractErrors(...).definitions` to `.errors()` for errors that declare an HTTP status.
Keep the message and data schema on each entry if the original error declares them. Use
`errorStatusMap` from the same result if a standalone HTTP handler needs the statuses.

**Before**

```ts
import { baseContract } from '@netscript/contracts';

const createOrder = baseContract.errors({ ORDER_CONFLICT: { status: 409 } });
```

**After**

```ts
import { baseContract, defineContractErrors } from '@netscript/contracts';

const orderErrors = defineContractErrors({ ORDER_CONFLICT: { status: 409 } });
const createOrder = baseContract.errors(orderErrors.definitions);
```

For a client call wrapped in `safe()`, test `result.isSuccess` before reading `result.data`.
On failure, `result.isDefined` distinguishes errors declared by the contract. If you destructure
the tuple, its third element is the declared error value. Use
`[error, data, definedError, isSuccess]`. Test both a declared error and a failed connection
with the [SDK error handling guide](/services-sdk/how-to/handle-sdk-errors/).

## SDK service definitions

`defineServices()` now applies `transportPolicy` and `resolveServiceUrl` to the client of a service.
It ignored both before. If a service in your map already sets one of them, check these effects:

- A service with `cookieJar` or `credentials: 'include'` keeps its client and is absent from
  `queries` and `queryUtils`. This also applies to a policy whose type allows such a value, for
  example a variable of type `SdkClientTransportPolicy`. Build its query options with
  [`createDirectQueryFactory()`](/reference/sdk/#queries-of-one-signed-in-user).
- `method`, deadlines, retries and compression take effect. An invalid value throws when
  `defineServices()` runs.
- A service with an in-process transport throws if it also sets `resolveServiceUrl`, `cookieJar`,
  `credentials`, `retryAfter` or `requestCompression`. These options require HTTP.

A nested part of a client, such as `client.rooms`, follows the cache policy of the whole client.
Query factories that share a cache reject it when the client has a `direct-only` contribution, a
`cookieJar` or `credentials: 'include'`. With a `partitioned` contribution, its keys now contain the
partition, so the first read after the upgrade fetches the data again.

## Fresh 3 web runtime

Run the migrations in this order for each Fresh app. Replace `apps/my-app-web` with the path to
the app you are upgrading. Preview and review each migration, then repeat it without
`--dry-run` before moving to the next command.

```sh
netscript ui:migrate variants --project-root apps/my-app-web --dry-run
netscript ui:migrate fresh3 --project-root apps/my-app-web --dry-run
netscript ui:migrate preact11 --project-root apps/my-app-web --dry-run
netscript ui:migrate charts --project-root apps/my-app-web --dry-run
```

- **`variants`** converts legacy modifier classes in copied components and CSS to data
  attributes. Run it before `preact11` changes the sidebar links that the variant edits match.
  If a customized component overlaps a source edit, the command reports the component and
  writes nothing. Merge the variant attributes and CSS selectors into your copy, then rerun it.
- **`fresh3`** updates the Vite config, Fresh imports and route exports for Nitro. Page routes
  export `handlers`. Middleware keeps `handler`. It rewrites supported patterns in customized
  files. If it reports an ambiguous edit or a Fresh API that needs a manual replacement, it
  writes nothing. Resolve the reported sites and rerun it.
- **`preact11`** raises the Preact pins and rewrites JSX type imports, ref initializers, and
  sidebar link roles. It applies those edits inside customized components. If a computed role,
  spread props on a list-item link, or a JSX type augmentation needs a manual edit, the command
  reports it and writes nothing. Edit the reported site and rerun it.
- **`charts`** migrates chart callers after the runtime and component edits. Use the file and
  line in its output to review calls that need a manual conversion.

In tests that build a Fresh app by hand, replace `new App()` imported from `fresh` with
`defineFreshApp({ fsRoutes: false })`. The `fresh3` migration reports legacy `App` imports in
tests and stops before writing. Keep the routes that each test registers explicitly.

```ts
import { defineFreshApp } from '@netscript/fresh/server';

const app = defineFreshApp({ fsRoutes: false });
app.get('/health', () => new Response('ok'));
```

Build the app with Vite and start the Nitro server from `.output/server/index.mjs`. Check a page
request and an island interaction against that build. The
[Fresh runtime reference](/reference/fresh-runtime/) describes the server entry point.
The [runtime design document](https://github.com/rickylabs/netscript/blob/next/rfcs/0017-fresh3-unified-web-runtime.md)
describes the unified runtime.

If you store [query snapshots](/web-layer/query-bridge/#dehydrate-or-props), regenerate them
with `dehydrateQueryClient()` from `@netscript/fresh/query`. Fresh now requires the
`orpc-rpc-json-v2` codec. Register the same custom serializers on the server and in the island.

`getIslandQueryClient()` now throws on the server. During rendering, call `useQueryClient()`
inside `QueryIsland`. In a loader, create a client for each request with `createSsrQueryClient()`
from `@netscript/fresh/query/ssr`.

## Worker triggers and the saga outbox

`triggerJob` and `triggerTask` now also return `runId` and `acceptedAt`, and both accept an
`idempotencyKey`. Add both fields to test doubles that implement the workers contract.
[Trigger a job from a typed client](/background-processing/workers/#trigger-a-job-from-a-typed-client)
shows the call.

Upgrade in this order:

1. All background workers. A worker of the previous release records a run under another id.
2. All workers API processes. An API of the previous release ignores the `idempotencyKey` and
   returns no `runId`.
3. The PostgreSQL outbox of the sagas plugin. `netscript db migrate` prepares it for the recovery
   relay.
4. The process that relays saga commands.

To go back, stop the relay, replace the API, let the job and task queues run empty, and then replace
the workers.

The last migration blocks writes to `netscript_command_outbox` while it builds two indexes.
[Outbox migrations](/reference/sagas/#outbox-migrations) lists each step, its lock and the way to
keep writes running on a large table.

If you added recovery columns, checks or indexes by hand, the first step compares them with the
expected definitions before it changes anything. Equal ones stay. If one differs, the command stops,
and its error names the object, the expected definition and yours. Correct the object and run the
command again.

Then replace your own worker client with `createWorkerCommandClient`, and replace the `search_path`
of the relay connection with the `schema` option:
[Send saga commands to the workers service](/services-sdk/command-relay/#send-saga-commands-to-the-workers-service).

## Stream readers

[`createNetScriptStreamDB`](/web-layer/defer-streaming-ui/#factory-options), the StreamDB factories of
the workers, sagas, triggers and auth plugins, and the consumer that `add-consumer` generates no
longer follow redirects. A redirect ends the read with an error. Set `baseUrl` or
`DURABLE_STREAMS_URL` to the address that serves the streams. If the redirect leads to a sign-in page,
let the user sign in before you open the stream.

`createNetScriptStreamDB` now compares the offsets of the answers as text. An offset that sorts before
the consumed one means that the stream was deleted and created again, and the status changes to
`failed`. If a server, proxy or test fixture of your own sends offsets, pad numbers to a fixed width:
`0009` sorts before `0010`, but `9` sorts after `10`.

A handle whose retries are used up now pauses in `failed` and keeps its collections. `preload()` still
rejects when the first load fails. Call `restart()` to continue from the last consumed batch, and
`stop()` when you no longer need the handle. After a failed long poll the status stays `retrying` until events
arrive or a long poll completes.
[Follow the status and restart after an outage](/web-layer/defer-streaming-ui/#follow-the-status-and-restart-after-an-outage)
shows a listener that offers the right action for each failure.

## Charts

`netscript ui:migrate charts` adds [`@netscript/charts`](/reference/charts/) and converts horizontal
bars to `Ranking`, columns and single series to `OverTime`, and rings to `Share`. It leaves your
copied chart components and stylesheets in place. Review callers of customized copies, since
the command matches imports and JSX props. Convert the reported calls by hand and keep the copied
files until you have moved their remaining callers.

## Theme Builder

Export a version 2 `ThemeDocument` from the [Theme Builder](/create/). Save it as `theme.json`
in the app and run `netscript ui:apply --preset theme.json` there. Review the generated changes
and check both color schemes. [Theme your app](/web-layer/how-to/theme-your-app/) explains how
the preset and your settings determine the tokens.

## KV and kvdex v4

[`@netscript/kv/kvdex`](/reference/kv/#netscriptkvkvdex) now wraps `@olli/kvdex` 4. Pass collection
options in one object instead of positional arguments: replace
`collection(model<User>(), { indices })` with `collection({ model: model<User>(), indices })` (or
`collection<T>()` for unindexed collections). Replace `new MapKv()` with `mapKv()` from
`@olli/kvdex/kv/map` if you construct an in-memory store directly.

`collection.delete(id, options?)` now accepts one ID per call instead of variadic `delete(...ids)`.
Pass a single ID or use `deleteMany` when removing multiple documents.

Rename collection index methods from v3 to v4:

- Primary index: `findByPrimaryIndex` to `findBy`, `updateByPrimaryIndex` to `updateBy`,
  `upsertByPrimaryIndex` to `upsertBy`, and `deleteByPrimaryIndex` to `deleteBy`.
- Secondary index: `findBySecondaryIndex` to `getManyBy`, `getOneBySecondaryIndex` to `getOneBy`,
  `countBySecondaryIndex` to `countBy`, `updateBySecondaryIndex` to `updateManyBy`,
  `updateOneBySecondaryIndex` to `updateOneBy`, `deleteBySecondaryIndex` to `deleteManyBy`,
  `forEachBySecondaryIndex` to `forEachBy`, and `mapBySecondaryIndex` to `mapBy`.
- Ordered secondary index: drop `Secondary` from every `*BySecondaryOrder` method
  (`getManyByOrder`, `getOneByOrder`, `countByOrder`, `updateManyByOrder`, `updateOneByOrder`,
  `deleteManyByOrder`, `forEachByOrder`, and `mapByOrder`).

Re-index existing v3 collections before serving traffic. kvdex 4 stores primitive index values
directly as KV key parts instead of v3 byte encodings, and `WatchableKvBridge` tags index key
segments to avoid separator collisions on Redis and Garnet. Existing v3 documents under `__id__`
still read by ID, but v3 primary and secondary index entries stop matching v4 queries, uniqueness
checks, and index deletes:

1. Delete every key under `['__kvdex__', '<collection>', '__index_primary__']` and
   `['__kvdex__', '<collection>', '__index_secondary__']` on the underlying `Deno.Kv` or
   `WatchableKv` store. Skipping this step leaves stale v3 index keys behind so `getManyByOrder`
   returns duplicate or deleted records.
2. Run `await db.<collection>.updateMany({})` to rebuild v4 primary and secondary indexes from the
   stored documents.

## Workers event stream

`GET /api/v1/workers/subscribe` now sends `execution.updated` and `execution.deleted` after the
snapshot, and a `heartbeat` after 30 seconds without another event. Check a client that accepts only
the first events or closes the stream after them.

The events use the same response schemas as the list and get routes. The `data` of
`execution.deleted` is `{ id }`. See
[Follow executions live](/background-processing/workers/#follow-executions-live) for each event.

## WorkOS and `@workos-inc/node` 12

[`@netscript/auth-workos`](/reference/auth-workos/) and
[`@netscript/plugin-auth`](/reference/plugin-auth/) now use `@workos-inc/node` `^12.6.0` (requiring
Node 22.11+ compatibility).

- **`Date` timestamps on `User` and `Session`:** `@workos-inc/node` 12 deserializes API and sealed
  session timestamps (`createdAt`, `updatedAt`, `lastSignInAt`, `expiresAt`, `endedAt`) as `Date`
  objects instead of ISO 8601 strings. Update code reading in-process `principal.claims.workosUser`
  or constructing typed `User` test fixtures accordingly. `WorkosRevocationClient.listSessions`
  accepts `Date | string` for `createdAt`, and `revokeWorkosSubjectPage` preserves millisecond
  precision on `Date` objects across the `clockSkewMs` boundary.
- **Bearer access-token verification matches AuthKit defaults:** default WorkOS AuthKit user access
  tokens omit `aud` and bind the application through `client_id`. `createWorkosAccessTokenAuthenticator`
  no longer requires `aud === clientId` by default; it now enforces `client_id === options.clientId`,
  the full `@workos-inc/node` v12 user access-token claim set (`sub`, `sid`, `iss`, `exp`, `iat`,
  `auth_time`, no non-`'user'` `sub_profile`, no `sub_type`), and `algorithms: ['RS256']`. M2M
  tokens, third-party Connect tokens, agent tokens, and widget session tokens are rejected. Pass
  optional `audience` when your WorkOS JWT template emits `aud`, or pass `{ workos, clientId }` to
  delegate signature, expiry, and issuer verification to `workos.userManagement.verifyAccessToken()`
  while keeping NetScript's `client_id` and revocation checks.
- **503 infrastructure separation and refresh resilience:** JWT validation failures return stable
  reason codes (`workos_bearer_token_expired` or `workos_bearer_token_invalid`) without raw
  upstream error text, while JWKS or WorkOS outages throw `WorkosProviderUnavailableError` so
  service auth middleware returns HTTP 503. `WorkosRefreshMode` adds `'on-expiry'` (used by the
  official auth plugin, which now forwards `Set-Cookie` on `/api/v1/auth/me` and sets
  `mayEmitSetCookies: true` plus `claims.exp`). Under `refresh: 'always'`, transient refresh
  failures (`retryable: true` or unclassified network/5xx throws) recheck the revocation fence and
  preserve the verified principal without `Set-Cookie` instead of signing the user out.
- **Session claims, `/me`, durable streams, and single-session signout:** in-process
  `authenticate()` principals retain the full WorkOS `User` on `principal.claims.workosUser`.
  `AuthSession.claims.workosUser` (returned by `/api/v1/auth/me` and `/api/v1/auth/session`)
  projects an allowlist with ISO timestamps and no `metadata` or `externalId`, alongside validated
  `name`, `email`, `email_verified`, and `picture` claims so `/me` populates user profile fields.
  Durable `authSession` stream upserts strip `workosUser`, `accessTokenClaims`, and personal profile
  fields before writing, and `redactAuthPrincipal` serializes `Date` values to ISO strings while
  redacting user/PII claims. When a revocation store and WorkOS SDK client are configured,
  `createWorkosBackend` now supports single-session `sessions.revokeSession` and raw AuthKit bearer
  JWTs, treats 404 from `listSessions` (deleted user) as completion, and isolates per-session
  failures within a revocation page.
- **Plugin SDK defaults and environment variables:** `@netscript/plugin-auth` constructs
  `new WorkOS(...)` with `timeout: 10_000` and `maxRetries: 0` (preventing multi-minute SDK
  `Retry-After` stalls), splits comma-separated `WORKOS_ISSUER`, forwards `WORKOS_API_HOSTNAME`,
  `WORKOS_API_HTTPS`, and `WORKOS_API_PORT`, and preserves non-credential WorkOS config keys in
  `appsettings.json`.
- **Direct `@workos-inc/node` callers:** `SSO` `Profile` nullable fields are typed as `T | null`,
  `DirectorySync` renames `adminEmails` to `itContactEmails`, `RefreshSessionResponse` failures
  expose `retryable` and `retryAfter`, and `CookieSession.getLogoutUrl()` works on expired access
  tokens.

## Redis and ioredis 6

[`@netscript/kv/redis`](/reference/kv/#netscriptkvredis),
[`@netscript/queue`](/reference/queue/), and `@netscript/plugin-sagas-core` now use `ioredis`
`^6.2.0`.

- **RESP3 by default (`HELLO 3`) with automatic RESP2 fallback:** `ioredis` 6 negotiates RESP3 on
  connect and downgrades to RESP2 when a server replies with `NOPROTO` or unknown `HELLO`. Garnet
  2.2.14 and Redis 8 negotiate RESP3 natively. If a proxy or older server rejects `HELLO 3` with a
  non-standard error, pass `options: { protocol: 2 }` to `RedisKvAdapter` or
  `createQueue(..., { connection: { redis: { options: { protocol: 2 } } } })`, or
  `connection: { protocol: 2 }` on the saga Redis and Garnet transports.
- **Reply mapping and Smart Client Handoffs:** `@netscript/kv/redis`, `@netscript/queue`, and
  `@netscript/plugin-sagas-core` pin `replyMapping: 'legacy'` internally so command replies keep
  RESP2 shapes over RESP3. `ioredis` 6 enables `maintNotifications: 'auto'` on primary KV and queue
  command/promotion connections for Redis Enterprise and Redis Cloud Smart Client Handoffs; during
  a maintenance window, `ioredis` relaxes command timeouts to `maintRelaxedCommandTimeout` (default
  10,000 ms), so latency-bounded KV cache, fixed-window quota, and queue lease connections default
  to `maintNotifications: 'disabled'`. When a handoff pauses writes (`enableOfflineQueue: false`)
  or invalidates `WATCH` before `MULTI`/`EXEC` writes to the socket (`WatchError`),
  `RedisKvAdapter.atomic()` retries cleanly with bounded backoff and `RedisAdapter` delayed
  promotion retries quietly without logging background errors.
- **KV transaction safety and command bounds:** `RedisKvAdapter` now pins
  `autoResendUnfulfilledCommands: false` on its primary connection so a dropped `EXEC` reply never
  resends an unguarded `MULTI`/`EXEC` batch without its `WATCH` after reconnect; ordinary in-flight
  commands now reject on disconnect instead of replaying automatically. The ordinary KV connection
  also sets a default 10,000 ms `commandTimeout` (overridable via `options.commandTimeout`), and
  `RedisKvAdapter.close()` falls back to `disconnect()` if `QUIT` fails during a handoff pause.
- **Queue and saga connection options:** `ioredis` 6 raises the default reconnect delay cap from
  2 s to about 5.2 s (`5000 ms` plus up to `199 ms` jitter), which applies to queue command and
  saga transport connections. `RedisAdapter` now merges caller `connectTimeout`, `keepAlive`, and
  `lazyConnect` ahead of its adapter invariants. On `@netscript/plugin-sagas-core`,
  `RedisConnectionOptions` adds ACL `username`, `protocol`, and TLS `ca`/`servername` fields, and
  both transports bound shutdown (`blockingTimeout` plus bounded `quit()` fallback to
  `disconnect()`).
- **Direct `ioredis` callers:** `ioredis` 6 requires Node 20+ compatibility, tightens TypeScript
  command literal overloads (for example `client('KILL', 'TYPE', 'PUBSUB')` requires uppercase
  subcommand tokens), and transitions reconnecting clients directly to `end` while flushing queued
  offline commands on `disconnect()`.

## AI stack and TanStack AI 1.x

[`@netscript/ai`](/reference/ai/) and [`@netscript/fresh/ai`](/reference/fresh/) now use the
`@tanstack/ai` 1.x family (`@tanstack/ai@1.16.0`, `@tanstack/ai-anthropic@1.4.1`,
`@tanstack/ai-client@1.6.0`, `@tanstack/ai-mcp@1.5.0`, `@tanstack/ai-openai@1.5.0`, and
`@tanstack/ai-preact@1.3.0`).

- **Required `threadId` on `chat()`, `useChat()`, and `ChatClient`:** pass a non-empty `threadId`
  (such as the conversation or session ID) to every direct `@tanstack/ai`
  `chat({ adapter, messages, threadId })` call, `useChat({ threadId, ... })` hook, and
  `new ChatClient({ threadId, ... })` constructor (omitting it now throws). Through `@netscript/ai`,
  pass optional `threadId` on `AgentLoopInput` or `ChatClientRequest` (omitting it generates one
  opaque UUID per agent run or single turn).
- **Top-level reasoning, tool choice, and strict Anthropic option validation:**
  `@tanstack/ai-anthropic` 1.x drops unknown `modelOptions` keys including `thinking` and
  `output_config`. Use `GenerationOptions.reasoning` (structured
  `{ level, budgetTokens?, summary? }`) or `GenerationOptions.reasoningEffort` (`'off'`,
  `'minimal'`, `'low'`, `'medium'`, `'high'`, `'xhigh'`, or `'max'`), plus neutral
  `GenerationOptions.toolChoice` (`'auto' | 'none' | 'required' | { type: 'tool', name }`). Passing
  `thinking`, `output_config`, `system`, or unsupported keys inside Anthropic `modelOptions` or
  `providerOptions` now throws `InvalidModelOptionsError` before transport IO. Models with mandatory
  adaptive thinking (Opus 5.5, Fable 5.x, Mythos 5.x) clamp `'off'` up to `'low'`, and Sonnet 5.5
  maps `'off'` to `between_tools`.
- **Automatic prompt caching defaults and pricing:** `@tanstack/ai` 1.x defaults `promptCache` to
  `'short'`, which adds Anthropic `cache_control` breakpoints automatically. Cache writes are billed
  above plain input token rates, so pass `promptCache: 'none'` for single-shot calls that do not
  reuse prefixes. On `OpenAiCompatibleModelProvider`, prompt cache keys (`prompt_cache_key` derived
  from `promptCache.key` or `threadId`, plus `prompt_cache_retention`) are opt-in via
  `promptCacheKey: true`; OpenRouter and Ollama emit no automatic cache fields.
- **Stream chunks, replayed transcripts, truncation, and usage:** `ToolCallStartEvent` exposes
  `toolCallName` only (`toolName` was removed). `TokenUsage` replaces `durationSeconds` and
  `unitsBilled` with `billed: { quantity, unit }`. `StreamProcessor` copies paired
  `tool-result.metadata` onto the matching `tool-call` part as `resultMetadata`, attaches
  `metadata.tanstack` onto replayed messages, and removes `stepId` from thinking parts. In
  `@netscript/ai`, Anthropic `max_tokens` truncation maps to `finishReason: 'length'` (skipping
  truncated tool calls in `createAgentLoop`), assistant `Message.thinking` replays across tool
  turns, failed tool messages set `Message.isError`, and `RequestContext` passes strictly to
  `chat({ context })` (never wire `metadata`).
- **MCP auto-negotiation:** `@tanstack/ai-mcp` 1.x probes `server/discover` before falling back to
  `initialize`. Ensure custom stdio or HTTP JSON-RPC MCP servers reply with error `-32601` (Method
  not found) for unsupported request methods instead of leaving the request unanswered.

## A2UI formats

No export of [`@netscript/ai/a2ui`](/ai/a2ui/) is removed or renamed. The compiled messages and some
checks change, so review code that reads them:

- **Compiled Express:** components now use the keys of A2UI v1.0. Read `component["@checks"]` and
  `component["@accessibility"]` where you read `checks` and `accessibility`. The builders in
  `basicComponents` write `@checks` too. A function call in an action, such as the one of a
  `Button`, is now `{ functionCall: { "@call": "openUrl", args } }`. A call that computes a value
  keeps its form.
- **Catalogs:** `BASIC_CATALOG_COMPONENTS` lists no `checks` property. Read `checkable`, and send
  rules as `@checks`. Direct JSON now rejects a property or an argument that the catalog does not
  declare, and Express does the same for `weight`. Declare them in your catalog.
- **Format names:** `A2uiInferenceFormatName` accepts every string. Add a default branch to a
  `switch`, and a fallback where you look up a name in a `Record`.
- **Stream errors:** `openA2uiStream` reports an ID collision as `ExpressIdCollisionError` and a
  forbidden binding as `ExpressForbiddenDatabindingError`. Neither is an `ExpressValidationError`,
  so test `error.category === "validation"` or `error.code` instead of the class.
- **Limits and IDs:** a stream rejects a block over 262,144 characters. Set `maxBlockLength` on
  `openA2uiStream` to change that limit. The data of a surface nests at most 100 levels.
  `__proto__`, `constructor` and `prototype` are not valid IDs, and a credential is not a valid ID
  of a surface or a call.
- **Decompiler:** `decompileToExpress` now writes several surfaces, updates of `root` and repeated
  updates of a component in one block, where it threw `A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE`. It
  now throws that error for a renderer call that names a surface and for an `agentFunctionResponse`.
  Before, it left out the surface and the response without an error. Send such messages as JSON.

Compile one of your saved blocks and compare the messages with the ones you stored. The
[design document](https://github.com/rickylabs/netscript/blob/next/rfcs/0029-a2ui-inference-formats.md#breaking-changes-and-migration)
lists every change with its migration.

## Sagas API {#sagas-api}

- **Live events:** `subscribe` sends `messageType`, `correlationId` and `correlationKey` in
  `event.data`, over REST and RPC. Every other field of `data` stays in the service, including
  `payload`, `headers` and fields that your own code appended. If a subscriber reads one of them, start
  the API with `startSagasService` from `@netscript/plugin-sagas/service` and pass a
  [`streamAuthorizer`](/services-sdk/how-to/host-plugin-services/#decide-who-reads-the-saga-event-stream)
  that returns `{ allow: true, event }` with these fields. The stream ends with 401 when the principal
  of the subscriber expires: sign in again and reconnect with `Last-Event-ID`. Save the id of a
  heartbeat like the id of an event.
- **Correlation:** `publish` uses `correlationKey` to select the saga instance and returns it in the
  answer. Before, it ignored the field. This affects clients that send a `correlationKey` other than
  their `correlationId`, clients that send only a `correlationKey`, and
  `sagas publish --correlation-key`. To keep the previous instance, remove `correlationKey` from the
  request. No change is needed for clients that send only `correlationId`, or for sagas whose
  `.correlate(...)` returns a key.
- **Concurrency:** `concurrencyKey` of a request selects the slot of a saga that declares
  `.concurrency({ limit, key })`. Before, `key(message)` always selected it. To keep `key(message)`,
  remove `concurrencyKey` from the request. If your host uses `SagaEngine` without the saga runtime,
  the same applies to `send(target, payload, { concurrencyKey })`.
- **Acceptance:** `publish` answers 200 when the runtime accepted the message and the write of the
  stream event has ended, within 5 seconds in total. A failed write no longer changes the answer.
  Remove code that publishes again because an event is missing from the stream. Retry only a request
  that ended without a 2xx answer, with the same `idempotencyKey`. To notice lost events, alert on the
  log line `was accepted, but its stream event was not written` or on the span event
  `event.write_failed`.

See [Keys of a published message](/durable-workflows/sagas/#keys-of-a-published-message).

## Database error classification

Database adapters previously mapped unclassified driver errors, missing relations, SQL syntax
errors, raised SQL exceptions, data conversion failures, refused sign-ins, and missing database
privileges to `db.connection.unavailable` (HTTP 503, `retryable: true`). That catch-all fallback is
replaced by two new codes on [`DbErrorCode`](/reference/database/#error-codes) and by routing
authentication and privilege denials to `db.policy.denied`:

- **`db.query.invalid_input` (HTTP 400 `BAD_REQUEST`, `retryable: false`):** returned when the
  database rejects a supplied value for its type, range, length, encoding, or JSON syntax
  (PostgreSQL `22001`, `22003`, `22007`, `22008`, `22009`, `22021`, `22026`, `22030`, `22032`,
  `22P02`, `22P03`, `22P05`, and matching dialect codes in MySQL, SQL Server, SQLite, and Turso).
  Server-side expression and binding faults such as division by zero (`22012`, MySQL `1365`, SQL
  Server `8134`), ambiguous column errors (MySQL `1052`), out-of-range parameter indexes
  (`SQLITE_RANGE`), and operand type clashes (SQL Server `8116`, `8117`) map to `db.query.failed`.
- **`db.query.failed` (HTTP 500 `INTERNAL_SERVER_ERROR`, `retryable: false`):** returned for
  schema and syntax faults, raised SQL exceptions, missing local files (`58P01`), data corruption
  outside `COMMIT`, and unclassified driver failures. Data corruption during `COMMIT` in SQLite and
  Turso maps to `db.tx.unknown_commit_outcome` (HTTP 500, `retryable: false`). On
  `db.query.failed`, `retryable: false` indicates there is no known reason why repeating the same
  call would succeed later.
- **`db.policy.denied` (HTTP 403 `FORBIDDEN`, `retryable: false`):** returned for refused sign-ins,
  missing database privileges, and read-only storage errors (PostgreSQL `42501` and class `28`,
  MySQL `1044` and `1045`, SQL Server `18456` and `229`, SQLite and Turso `SQLITE_READONLY` and
  `SQLITE_AUTH`, and remote Turso HTTP `401` and `403`). A SQL Server `ELOGIN` error without a
  server error number maps to `db.connection.unavailable`.

A third new code, **`db.rls.snapshot_filtered`** (HTTP 403 `FORBIDDEN`, `retryable: false`), belongs to
[CDC and embedded realtime](/data-persistence/realtime-and-caching/) on PostgreSQL. Both fail with it
at the start when row-level security applies to the database role. Connect with a role that has
`BYPASSRLS`. A CDC projection that needs no initial snapshot can set `initialSnapshot: false`
instead.

Update any code that consumes `DbError`:

- **Exhaustive switches and lookup tables:** add `db.query.invalid_input`, `db.query.failed` and
  `db.rls.snapshot_filtered` to every exhaustive `switch` over `DbErrorCode` and every
  `Record<DbErrorCode, ...>` map.
- **Custom retry rules:** only HTTP 503 and 504 codes (`db.connection.unavailable`,
  `db.connection.timeout`, `db.tx.serialization_failure`, `db.tx.deadlock_detected`) set
  `retryable: true`. Built-in bounded retry consumers (sagas, triggers, and workers) continue to
  enforce their configured attempt limits rather than terminating early on `db.query.failed` or
  `db.query.invalid_input`; review custom retry policies that branch on `error.retryable`,
  `error.status === 503`, or `error.code === 'db.connection.unavailable'`.

## Database transaction errors

`transaction()`, `withSpaces()` and `execute()` of the
[database adapters](/reference/database/#errors-of-a-transaction) no longer turn each error into a
`DbError`:

- **Errors of your callback:** `catch` receives the object that the callback threw, where it
  received a `DbError`. Test the class before you read a field, and rethrow what you do not know. An
  error of your application now also reaches the error handler of your service with its own message.
- **Unknown result of `COMMIT`:** the code is `db.tx.unknown_commit_outcome` whenever the server got
  `COMMIT` and its answer is missing, also after an abort or a deadline. `retryable` is `false`,
  because the change can be stored. Look for it before you repeat the transaction.
- **Refused `COMMIT`:** an SQLSTATE that answers `COMMIT` keeps its own code. A lock timeout of a
  deferred trigger gives `db.connection.timeout`.
- **Statement errors that the callback catches:** on PostgreSQL, a failed statement aborts the
  transaction. A callback that catches the error and returns a value now rejects, and `afterCommit`
  does not run. Put the statement in a nested `transaction()` to continue after its error.
- **Transaction options:** on PostgreSQL, `d.transaction(callback, config)` inside `execute()`
  applies `isolationLevel`, `accessMode`, `deferrable` and `snapshot`. PostgreSQL refuses an option
  that is not valid at this point, such as another isolation level in a nested transaction.
- **Aborted transactions in SQLite and Turso:** the promise settles after the callback has ended,
  as with the other databases. Pass `tx.signal` to the work in the callback, so that it ends soon.
- **`createPostgresCommandClient`:** it rejects with a `DbError`, where it passed on the error of
  `postgres`. Read `error.sqlState` where you read `error.code`. The option `timeout` includes the
  wait for the answer to `COMMIT`.

```ts
import { DbError } from "@netscript/database/contracts";
import { database, orders } from "./database.ts";
import { closeOrder, OrderClosedError } from "./orders.ts";

export async function close(id: string): Promise<"closed" | "already-closed"> {
  try {
    await database.transaction((tx) => closeOrder(tx, id));
    return "closed";
  } catch (error) {
    if (error instanceof OrderClosedError) return "already-closed";
    if (error instanceof DbError && error.code === "db.tx.unknown_commit_outcome") {
      const order = await orders.find(id);
      if (order?.closed) return "closed";
    }
    throw error;
  }
}
```

To get an error of your application for a driver error, set
[`mapError`](/reference/database-drizzle-postgres/#driver-errors) on the PostgreSQL adapter or on
the command client.

## Database control plane and `@babel/parser` 8

[`@netscript/database-drizzle`](/reference/database-drizzle/) now uses `@babel/parser` `8.1.9`,
which ships as ESM-only and requires Node 22.18+ or 24.11+. Direct `@babel/parser` callers must
update for Babel 8 AST and tokenizer changes: dynamic `import()` emits `ImportExpression` by
default, `TSImportType` renames `argument` to `source`, and tokenized template literals emit
`templateNonTail` and `templateTail` tokens instead of `template`.

## Database migrations

A migration whose first line is `-- @netscript-no-transaction` can
[build an index concurrently](/data-persistence/how-to/database-migration/#build-an-index-concurrently-on-postgresql)
on PostgreSQL. Prepare each workspace and each deployment before you write the first one.

1. Update `database/<engine>/scripts/migrate.ts`. This file belongs to your workspace, so an update
   of the packages does not change it. Create a workspace with the same database engine in an empty
   folder:

   ```bash
   netscript init my-app --db postgres --yes
   ```

   Copy its `database/<engine>/scripts/migrate.ts` over yours. Keep your values of `TARGET` and
   `DEFAULT_SPACE_ID`, and your own changes to the file.
2. Run `netscript db check` and `netscript db generate`. The first command reports no finding about
   migrations, and the second one returns the status `no_changes`.
3. Deploy the new version everywhere that migrations run. An older runner that waits for the
   migration lock holds a snapshot, and PostgreSQL ends one of the two runners with a deadlock when
   the other one builds an index concurrently.

Without step 1, `netscript db generate` stops at a migration with this first line when it runs
through Aspire, and so does the task `db:generate` of the database workspace. The message names
`scripts/migrate.ts`.

Two commands also treat migration files more strictly:

- `netscript db generate` records every `migration.sql` below `migrations`, also without a change of
  the schema. The folder of a new migration needs the form `YYYYMMDDHHMMSS_name`. Move drafts and
  copies out of `migrations`. Migrations that `migrations.generated.ts` already lists keep their
  names. When you edit the file of a recorded migration, the command records the new text and warns
  you. Restore the file if a database has applied it.
- `netscript db check` reports each `migration.sql` that `migrations.generated.ts` does not match.

## Database: Prisma to Drizzle ORM v1

NetScript replaces Prisma 7 with Drizzle ORM v1 and Drizzle Kit v1 across all five SQL engines
(`postgres`, `mysql`, `mssql`, `sqlite`, `turso`) under the No-Compatibility Law: no legacy Prisma
runtime, `DatabaseAdapter`, `@netscript/prisma-adapter-mysql`, or Prisma client codegen survives
into the Drizzle release.

### 1. Adopt an existing PostgreSQL workspace with Prisma {#1-adopt-an-existing-00x-postgresql-prisma-workspace}

`netscript db adopt` converts the folder `database/postgres/` of a project and the database that
belongs to it. Run it in the project root before you upgrade dependencies. It locks the tables that
it changes, so stop the app first:

```bash
netscript db adopt --dry-run --url <owner-url>
netscript db adopt --url <owner-url>
```

Without `--url`, the command reads the connection from the environment, such as `DATABASE_URL`. If
`appsettings.json` has several databases, name one with `--db <target>`. The command asks before it
changes something. In a script, pass `--yes`.

`--dry-run` prints the SQL for the plugin tables, each model with its file and table, and each file
that the command creates, replaces or removes. It changes no table, row or file.

The user in the database URL must own the tables and have the `CREATE` privilege on the database,
also for `--dry-run`: the command compares definitions in a temporary PostgreSQL schema, in a
transaction that it rolls back. If the database has event triggers for DDL, they run for these
statements. The plan names each trigger and its function. A value that a trigger takes from a
sequence is not rolled back.

The command does this:

1. It reads the Prisma schema from the path in `prisma.config.ts` or `package.json`, or else from
   `database/postgres/schema/`, with every nested `.prisma` file. The models become the space
   `database/postgres/spaces/public/`: `schema.ts`, `dto.ts`, a first migration and `space.ts` with
   `adoptPublic: true`. Tables, columns, defaults, indexes, foreign keys and their actions keep the
   names and definitions of the database. `schema.ts` also exports the relations of the models.
2. It creates that schema in the temporary PostgreSQL schema and compares it with your tables. An
   index, a check or a default that only the database has goes into the first migration. The plan
   names every other table, column, view, function and trigger that only the database has. They stay
   as they are.
3. It moves the tables of the first-party plugins from `public` into `ns_auth`, `ns_sagas`,
   `ns_workers` and `ns_triggers`. Each migration of a plugin runs in one transaction. The first one
   also moves the tables, gives them the types, defaults, constraints and indexes of a new
   installation, and records itself in `__ns_migrations`. Your own indexes on these tables stay.
4. It writes the files, updates `appsettings.json` (`AutoMigrate`, `AutoSeed`, `RoleScoped`, without
   `prisma-studio`), records the first migration of the space `public` as applied and removes the
   `.prisma` files that it converted. A task `db:generate` in `deno.json` that calls Prisma becomes
   `deno task --cwd database/postgres db:generate`. Target names and data paths stay the same, for
   example `postgres` and `.data/postgres`.

The command checks the files, the definitions and the rows before its first change. It stops with
the file and the model, or with the table and the column, when a part has no conversion or a value
would get lost. [Adopt a Prisma database](/reference/cli/commands/#adopt-a-prisma-database) lists
these cases.

**Continue after an interruption.** If a run stops after its first change, for example because the
connection closes, run the same command again:

- A plugin migration that was not committed is rolled back. The next run starts with it.
- `database/postgres/prisma-cleanup.json` lists the `.prisma` files that are converted, with their
  SHA-256 hashes. The next run removes the files that are left, and then this list.
- A `.prisma` file that changed after its conversion stays. The command names it and exits with code
  `4`. Copy the change to `database/postgres/spaces/public/schema.ts`, delete the file and run the
  command again.

**A database that an earlier beta adopted.** Run `netscript db adopt` once more. It compares the
plugin tables with a new installation, lists each difference and, after your confirmation, replaces
the definitions that differ. Rows, recorded migrations and your own indexes stay. The changes of one
plugin run in one transaction that locks its tables until it ends, so run the command when the app is
stopped or quiet. The plan names each table that gets an index or a foreign key again.

After adoption:

1. Update `@database/dto` and `@database/zod` in root `deno.json` and `contracts/deno.json` to
   point to `./database/postgres/spaces/public/dto.ts` (`db adopt` does not rewrite legacy
   `@database/zod` import-map entries automatically).
2. Compare the project with the database: `netscript db check --live --url <owner-url>` and
   `netscript db doctor --url <owner-url>`. Without `--url`, pass `--mode direct` and set the URL in
   the environment. Add `--include-plugin-space <space>` to the check for each plugin space, such as
   `ns_auth`. The check ignores `_prisma_migrations`. List other tables that share `public` in
   [`unmanagedTables`](/reference/database-drizzle/#spaces).
3. Adopt each further database of the application, such as production, with the converted files:
   `netscript db adopt --url <owner-url>`. The files stay the same.
4. Delete the Prisma config and the Prisma migrations. The command leaves both in place. The config
   is `prisma.config.*` or `.config/prisma.*`, in `database/postgres/` or in the project root. It
   names the folder of the migrations when that is not `migrations/`.

### 2. Update schema, DTO, and type imports

- **`@database/zod` to `@database/dto`:** Newly scaffolded workspaces map both aliases to
  `database/<engine>/spaces/app/dto.ts` (adopted PostgreSQL workspaces map them to
  `database/postgres/spaces/public/dto.ts`). Prefer `@database/dto` in new contracts and generate
  CRUD schemas with `crudSchemas`, `wireCodec`, and `cursorPage` from
  `@netscript/database-drizzle/dto` (returning
  `{ idSchema, entitySchema, createSchema, updateSchema }`).
- **`Decimal` columns return strings:** Prisma's `Decimal` object wrapper is removed. Drizzle
  `numeric` / `decimal` columns return exact decimal strings (`string`); parse or format them at the
  service or UI boundary with `wireCodec({ amount: { kind: 'decimal', precision: 12, scale: 2 } })`.
- **Filter and delegate renames (`@netscript/contracts`):** Replace `buildPrismaWhere` with
  `buildFilterWhere` and `PrismaModelDelegate` with `QueryModelDelegate`.
- **Seven narrow ports replace `DatabaseAdapter`:** Replace monolithic `DatabaseAdapter` and
  `PrismaClient` imports with `@netscript/database/ports` (`DbConnectionPort`, `TransactionPort`,
  `DbHealthPort`, `MigrationPort`, `SeedPort`, `DbTelemetryPort`, `DbCdcPort`) backed by
  `defineDatabase` / `defineAppDatabase` from `@netscript/database-drizzle-{postgres,mysql,mssql,sqlite,turso}`.

### 3. Update command stores, sagas, plugins, and Aspire scripts

- **PostgreSQL command client (`@netscript/database/commands/postgres`):** Replace
  `adaptPrismaSqlClient` with `createPostgresCommandClient({ connectionString, searchPath })`
  (backed by `postgres@4.3.0`). Pass `client.transactions` to `createPostgresCommandStore` and
  `client.root` to `createPostgresCommandOutboxRelayStore(..., { recovery: true, root })`. When
  passing `JSON.stringify(...)` into raw SQL `$queryRawUnsafe` / `$executeRawUnsafe` JSONB
  parameters on `postgres@4.3.0`, cast `($1::text)::jsonb` so the driver does not double-encode the
  string.
- **Saga storage and retention:** Replace `NETSCRIPT_SAGA_STORE=prisma` and
  `NETSCRIPT_SAGA_PROJECTION_BACKEND=prisma` with `database` (passing `prisma` now fails closed with
  a remediation `nextAction`). Replace removed Prisma saga retention helpers with
  `createPostgresSagaCommandRetention` from `@netscript/plugin-sagas-core/stores`.
- **Custom plugins:** Replace `.withDbSchemas(...)` and `.withMigrations(...)` with
  `DatabaseSpaceContribution` (`./database/{postgres,mysql,mssql,sqlite}`) and run
  `netscript plugin db emit --verify` before publishing to JSR.
- **Primary target name `main` on new scaffolds:** Newly scaffolded workspaces name the primary
  Aspire database resource `main` (`.data/main`), so scripts targeting new workspaces use
  `aspire wait main`. Adopted 0.0.x workspaces retain their existing target key (typically
  `postgres`) unless you rename the key in `appsettings.json`.

See [Database & Drizzle](/data-persistence/database/),
[MSSQL and database engines](/data-persistence/mssql-and-engines/),
[Extensions and views](/data-persistence/extensions-and-views/), and
[Drizzle Realtime and SDK caching](/data-persistence/realtime-and-caching/) for complete Drizzle
usage guides.
