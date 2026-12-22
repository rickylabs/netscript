---
layout: layouts/base.vto
title: Upgrade
description: Update Fresh apps, oRPC contracts, SDK error handling, charts and themes on the next channel.
---

# Upgrade

Start with the workspace changes that affect both ends of a request. Update the service and its
clients together, then rebuild the web app and check its generated files.

## oRPC v2 and Hono 5

On an oRPC contract, replace `.route({ method, path })` with
`.meta(routeMeta({ method, path }))`. Import `routeMeta` from
[`@netscript/contracts`](/reference/contracts/#base-contract). Keep the input and output schemas
on the procedure. The service builder still accepts `.route()` for custom HTTP handlers.
Check any middleware that imports Hono types against Hono 5.

For a client call wrapped in `safe()`, test `result.isSuccess` before reading `result.data`.
On failure, `result.isDefined` distinguishes errors declared by the contract. If you destructure
the tuple, its third element is the declared error value. Use
`[error, data, definedError, isSuccess]`. Test both a declared error and a failed connection
with the [SDK error handling guide](/services-sdk/how-to/handle-sdk-errors/).

## Fresh 3 web runtime

For a Fresh 2 dashboard, run `netscript ui:migrate fresh3 --project-root apps/dashboard --dry-run`.
Review the import and route changes, then repeat the command without `--dry-run`. Page routes
export `handlers`. Middleware keeps `handler`.

Build the app with Vite and start the Nitro server from `.output/server/index.mjs`. Check a page
request and an island interaction against that build. The
[Fresh runtime reference](/reference/fresh-runtime/) describes the server entry point.
[RFC 0017](https://github.com/rickylabs/netscript/blob/next/rfcs/0017-fresh3-unified-web-runtime.md)
describes the unified runtime.

If you store [query snapshots](/web-layer/query-bridge/#dehydrate-or-props), regenerate them
with `dehydrateQueryClient()` from `@netscript/fresh/query`. Fresh now requires the
`orpc-rpc-json-v2` codec. Register the same custom serializers on the server and in the island.

`getIslandQueryClient()` now throws on the server. During rendering, call `useQueryClient()`
inside `QueryIsland`. In a loader, create a client for each request with `createSsrQueryClient()`
from `@netscript/fresh/query/ssr`.

## Charts

Run `netscript ui:migrate charts --project-root apps/dashboard --dry-run`, then apply the reviewed
changes without `--dry-run`. The command adds [`@netscript/charts`](/reference/charts/) and
converts horizontal bars to `Ranking`, columns and single series to `OverTime`, and rings to
`Share`. Review the file and line for each call the command skipped. Keep the copied components
and stylesheets until you have moved their remaining callers.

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

## Redis and ioredis 6

[`@netscript/kv/redis`](/reference/kv/#netscriptkvredis),
[`@netscript/queue`](/reference/queue/), and `@netscript/plugin-sagas-core` now use `ioredis`
`^6.2.0`.

- **RESP3 by default (`HELLO 3`) with automatic RESP2 fallback:** `ioredis` 6 negotiates RESP3 on
  connect and downgrades to RESP2 when a server replies with `NOPROTO` or unknown `HELLO`. Garnet
  2.2.14 negotiates RESP3 natively. If you run a proxy or older Redis-compatible server that
  rejects `HELLO 3` with a non-standard error, pass `options: { protocol: 2 }` to
  `RedisKvAdapter` or `createQueue(..., { connection: { redis: { options: { protocol: 2 } } } })`,
  or `connection: { protocol: 2 }` on the saga Redis and Garnet transports.
- **Reply mapping and Smart Client Handoffs:** `@netscript/kv/redis` and `@netscript/queue` pin
  `replyMapping: 'legacy'` internally so command replies keep RESP2 shapes even over RESP3.
  `ioredis` 6 enables `maintNotifications: 'auto'` for Redis Enterprise and Redis Cloud Smart
  Client Handoffs; when a handoff invalidates an active `WATCH` before `MULTI`/`EXEC` writes to the
  socket, `ioredis` throws `WatchError`, and both `RedisKvAdapter.atomic()` and `RedisAdapter`
  delayed promotion now treat `WatchError` as a clean retryable conflict within their bounded retry
  budgets.
- **Direct `ioredis` callers:** `ioredis` 6 requires Node 20+ compatibility, tightens TypeScript
  command literal overloads (for example `client('KILL', 'TYPE', 'PUBSUB')` requires uppercase
  subcommand tokens), and transitions reconnecting clients directly to `end` while flushing queued
  offline commands on `disconnect()`.

## AI stack and TanStack AI 1.x

[`@netscript/ai`](/reference/ai/) and [`@netscript/fresh/ai`](/reference/fresh/) now use the
`@tanstack/ai` 1.x family (`@tanstack/ai@1.15.0`, `@tanstack/ai-anthropic@1.4.1`,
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

## Database migration status

[RFC 0019](https://github.com/rickylabs/netscript/blob/next/rfcs/0019-drizzle-v1-database-architecture.md)
plans the move from Prisma to Drizzle ORM v1 and Drizzle Kit v1. The database ports on this
branch are part of that work. Keep the Prisma schema and migration history for an existing
[Prisma workspace](/data-persistence/database/). The proposed adoption command is still under
development.
