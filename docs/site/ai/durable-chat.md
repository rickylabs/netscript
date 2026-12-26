---
layout: layouts/base.vto
title: Durable chat
templateEngine: [vento, md]
order: 2
---

# Durable chat

`@netscript/fresh/ai` turns a Fresh route into a durable AI chat: message history and in-flight tool
calls survive reload, reconnect and multi-tab replay, because a durable session stream backs them
instead of component state. {{ comp.badge({ status: "alpha" }) }}

The subpath ships in `@netscript/fresh{{ releaseSpecifier }}`. It composes
`@durable-streams/tanstack-ai-transport`, `@tanstack/ai-preact`, `@tanstack/ai`, and the
browser-safe `@netscript/ai/a2ui` and `@netscript/ai/mcp-apps` protocol primitives, adding
durable-stream URL resolution, server-side auth headers, A2UI v1.0 / MCP Apps folding, model-history
redaction, and the projection law below while remaining 100% browser-safe (zero Node, KV, logger, or
service runtime edges).

## Durable chat or a StreamDB shape

NetScript models real-time state in two planes. A StreamDB shape and a durable chat session are both
live and durable, but they model different things.

{{ comp.apiTable({
  caption: "Pick the plane by what you are modeling",
  columns: ["Axis", "StreamDB shapes (data)", "Durable chat sessions (AI chat)"],
  rows: [
    ["Unit", "A collection / row shape", "One chat session (append-only chunk log)"],
    ["Identity", "Keyed by row id inside a named shape", "Keyed by <code>sessionId</code>, one stream per chat"],
    ["Write model", "CRUD mutations reconciled into the shape", "Append-only sanitized chunks"],
    ["What survives", "The current materialized rows", "The full replayable log (messages + tool cards)"],
    ["Read primitive", "<code>useLiveQuery</code> over a shape", "<code>resolveChatSnapshot</code> + live <code>useChat</code>"],
    ["Use it for", "Lists, boards, tables, dashboards", "Conversational, streaming, tool-calling chat"]
  ]
}) }}

A chat needs the session plane because a tool call moves through `pending → streaming → complete`
across several chunks, and a single reconciled row would lose those intermediate states. Use
[durable streams](/durable-workflows/streams/) for live list, board or table data.

## The primitives at a glance

{{ comp.apiTable({
  caption: "@netscript/fresh/ai: the durable-chat surface",
  rows: [
    { name: "createNetScriptChatStreamProxy", type: "(options) => handler", desc: "Build the durable chat-stream proxy handler. It resolves the session target (static or per request), proxies to the durable-stream URL with server auth, passes the body through unbuffered and tears down on client abort." },
    { name: "toNetScriptChatResponse", type: "(options) => Promise<Response>", desc: "Produce a durable-session `Response` from a server chat stream. It enforces `authorize` (a denial becomes `403`) before it touches the session stream. With `producer: { id, epoch }`, appends are fenced against stale writers." },
    { name: "resolveChatSnapshot", type: "(options) => Promise<NetScriptChatSnapshot>", desc: "Resolve the seed snapshot for SSR and first paint: materialize the session and reduce it through `projectChatSnapshot`." },
    { name: "projectChatSnapshot", type: "(messages, options?) => {messages, renderParts}", desc: "The single projection reducer, deterministic and side-effect-free. Projects text, tool cards, folded A2UI v1.0 surfaces, MCP App attachments, and optional typed tool-result projectors identically for seed and live." },
    { name: "createChatA2uiChunk / createChatMcpAppChunk", type: "(payload) => CUSTOM chunk", desc: "Encode canonical `netscript.chat.a2ui` and `netscript.chat.mcp_app` durable stream `CUSTOM` chunks folded idempotently by `createChatMessageReplay`." },
    { name: "createAgentA2uiEncoder", type: "({ messageId }) => (chunk) => CUSTOM chunk | undefined", desc: "Turn the `a2ui-message` and `a2ui-stream-status` chunks of an agent loop into numbered `netscript.chat.a2ui` chunks." },
    { name: "projectHistoryForModel", type: "(messages, options?) => Record[]", desc: "Strip `'host-only'` A2UI `dataModel` values (default for all paths), force `sendDataModel: false`, and redact error strings before passing `snapshot.nativeMessages` to Turn 2+ LLM history conversion." },
    { name: "createNetScriptChatConnection", type: "(options) => NetScriptChatConnection", desc: "Open a live session handle: a `subscribe` that tolerates a stream that does not exist yet, a `send` that persists client messages, and one idempotent teardown (`close`/`stop`/`dispose`)." }
  ]
}) }}

## The one-projection law

`resolveChatSnapshot` (the SSR seed) and the live island projection run the same reducer,
`projectChatSnapshot`. They are two entry points into one function applied to one chunk log:

{{ comp.diagram({ src: "/assets/diagrams/chat-projection.svg", alt: "The chunks go through projectChatSnapshot, which gives the messages and the render parts." }) }}

If the seed path and the live path diverge, tool cards drift: a card materialized at seed time
renders differently, or vanishes, once the first live chunk arrives, because the two projections
disagree about intermediate tool state. Any projection you add must route both seed and live through
it.

> [!IMPORTANT]
> Never build a bespoke snapshot for SSR and a separate live reducer for the island. Seed the first
> paint with `resolveChatSnapshot`, which calls `projectChatSnapshot`, and hand its `offset` to the
> live subscription so seed and live read one continuous chunk log.

## The canonical chat-stream proxy

Every durable chat needs one route that proxies the browser's chat-stream request to the session's
durable-stream URL. `createNetScriptChatStreamProxy` is that route. It resolves the session target,
attaches server-side streams auth (`getStreamsAuth` by default), passes the upstream body through
unbuffered, strips headers that would misdescribe the re-framed bytes and propagates the client
`AbortSignal`, so a disconnect tears the upstream fetch down. Use it directly as a Fresh `Handlers`
entry.

```ts
// routes/api/chat/[sessionId].ts — the one canonical chat-stream proxy
import { createNetScriptChatStreamProxy } from '@netscript/fresh/ai';

const proxy = createNetScriptChatStreamProxy({
  // Resolve the session per request from the route param.
  target: (req) => ({
    sessionId: new URL(req.url).pathname.split('/').pop()!,
  }),
});

export const handler = { POST: proxy, GET: proxy };
```

> [!NOTE]
> This resolver is the one documented exception to NetScript's typed-route rule: `target` only
> receives the raw `Request`, so the session id is parsed from `req.url` by hand. Everywhere else,
> build URLs and read path params from a bound [`createRouteReference`](/reference/fresh/) contract.

`NetScriptChatStreamProxyOptions` takes a `target` (a `NetScriptChatSessionTarget` or a
`(request) => NetScriptChatSessionTarget` resolver), an optional `auth` header provider (default:
`getStreamsAuth` from `@netscript/plugin-streams-core`) and an optional `fetch` override for tests.
The returned handler accepts a bare `Request` or a Fresh route context (anything with `.req`), so
both `{ POST: handler }` and a direct call in a test work.

### Opt-in revocable authorization on the chat proxy

When `authorize` and `recheck` are omitted, `createNetScriptChatStreamProxy` preserves legacy
request-header forwarding with no authorization gate. In production, supply **both** `authorize` and
`recheck` together (plus optional `clientAuth`, `allowedOrigins`, `trustProxy`, `recheckEveryMs`,
`revocationSource`, `policyTimeoutMs`, and `clock`):

- Client `Cookie` and `Authorization` headers are stripped before contacting upstream.
- `GET` requests with `live=sse` delegate to `@netscript/plugin-streams-core/proxy` for revocable
  delivery-unit enforcement.
- `POST` and non-SSE `GET` requests run admission `authorize` and Cookie Origin / Fetch-Metadata
  checks before proxying upstream.

See
[Authorize and revoke a durable stream](/durable-workflows/how-to/authorize-a-durable-stream/#step-4-enable-revocable-authorization-on-chat-stream-proxies)
for a complete example.

## Authorizing the session response

The proxy moves bytes; authorization happens where you produce the session response.
`toNetScriptChatResponse` sanitizes a server-side chat stream into durable chunks and returns the
session `Response`. Supply an `authorize` hook and the matching `request`: a denial yields
`403 Forbidden` and the session stream is never touched.

```ts
// The server turn: persist the assistant stream into the durable session, gated by authorize.
import { toNetScriptChatResponse } from '@netscript/fresh/ai';

const response = await toNetScriptChatResponse({
  target: { sessionId },
  request,
  // REQUIRED in production — return false to deny (=> 403).
  authorize: (req, id) => sessionBelongsToUser(req, id),
  newMessages, // client messages to persist before the assistant turn
  source: assistantChatStream, // AsyncIterable of server chat chunks
});
```

> [!CAUTION]
> There is no default allow-all.
> `NetScriptChatAuthorize = (request, sessionId) => boolean | Promise<boolean>` is optional at the
> type level, but without it `toNetScriptChatResponse` cannot gate access to the session stream.
> Ship a real `authorize` before you expose a chat route. Passing `authorize` without a `request` is
> a programming error and throws.

`newMessages` accepts `readonly NetScriptChatSendMessage[]`: server-trusted TanStack UI messages
with `parts`, Model messages with `content` and `toolCalls`, or the `{ id, role, content: string }`
form. Native parts and metadata are stored unchanged; Model content is also exposed as replay parts.
Validate client input before this seam, and give the model the same prompt that you persist. The
plugin-AI scaffold builds its own user turn from `message.text` and ignores client transcript
fields.

## Fencing a reclaimed chat executor

A chat turn that runs in the background, in a worker or saga under a service identity, can be
reclaimed: its lease expires, a new claim runs the turn again, and the old executor may still be
writing. Pass `producer` to fence it. Every append (the text echoes, the complete native
`newMessages` batch and each assistant chunk) then carries one durable-streams idempotent-producer
sequence `(id, epoch, seq)`, and the streams service rejects a writer whose epoch is older than the
newest one that has written. Fenced turns persist the same native message batch as the default path,
including non-text parts and metadata.

```ts
import { NetScriptChatProducerError, toNetScriptChatResponse } from '@netscript/fresh/ai';

try {
  await toNetScriptChatResponse({
    target: { sessionId: turn.sessionId },
    newMessages: turn.newMessages,
    source: assistantChatStream,
    mode: 'await', // the executor waits for every append to be acknowledged
    // id: stable across retries of this turn. epoch: this claim's generation.
    producer: { id: `chat-turn:${turn.sessionId}:${turn.id}`, epoch: claim.generation },
  });
} catch (error) {
  if (error instanceof NetScriptChatProducerError && error.kind === 'stale-epoch') {
    // A newer claim (error.currentEpoch) owns this turn; nothing from this writer was stored.
    return;
  }
  throw error;
}
```

- **The caller owns the epoch.** NetScript never claims or bumps an epoch, and `autoClaim` stays
  off, because re-claiming a stale epoch would defeat fencing. Use a non-negative integer that
  increases on every claim of the turn, such as a claim counter or row version. When your job
  runtime exposes a lease or claim generation, use that.
- **A replay under the same pair is deduplicated chunk by chunk.** Each chunk is its own producer
  batch, so its sequence number is its index in the turn: text echoes first, then the native batch,
  then the assistant chunks. Replaying a turn under the same `(id, epoch)` appends only the chunks
  an earlier call never stored. The service drops an already-stored index without comparing content,
  so use one id per turn.
- **A new epoch starts a new sequence.** A newer claim rewrites the turn from index `0`; whatever an
  older claim stored before it was fenced stays in the transcript.
- **One request per chunk.** Fenced turns trade batching for determinism: each chunk is its own
  request, with at most five in flight.
- **Fencing starts once the newer claim has written.** Until the new epoch's first append, the
  service has not seen it, so it still accepts an older writer.
- **Errors are typed.** A rejected append becomes a `NetScriptChatProducerError` whose `kind` uses
  the State Protocol producer vocabulary (`'stale-epoch'`, `'sequence-gap'`, `'stream-closed'`,
  `'retryable'`, ...). It is thrown in `'await'` mode or while echoing `newMessages`. In the default
  `'immediate'` mode, a failure after the `202` is only logged, so executors should use `'await'`.
- **Without `producer`, nothing changes.** The default unfenced path runs with no producer headers.

## Seeding first paint (SSR)

For SSR and first paint, materialize the session and reduce it through the projection reducer with
`resolveChatSnapshot`, then hand the returned `offset` to the live subscription.

```ts
import { resolveChatSnapshot } from '@netscript/fresh/ai';

const snapshot = await resolveChatSnapshot({ target: { sessionId } });
// snapshot.messages   -> ordered NetScriptChatMessage[]
// snapshot.renderParts -> transport RenderPart[] (text + tool cards)
// snapshot.offset      -> replay cursor for the live subscription (or null if empty)
```

`messages` and `renderParts` are the reduced rendering projection. `nativeMessages` holds the
complete persisted messages, including attachments, tools, structured data, metadata and opaque
future parts. Seed and live share the native replay reducer: native appends become standard TanStack
`MESSAGES_SNAPSHOT` chunks that contain the complete state, while ordinary assistant chunks pass
through. Message IDs reconcile text echoes and native batches without duplicates.

```ts
import { createNetScriptChatConnection, resolveChatSnapshot } from '@netscript/fresh/ai';

const target = { sessionId: 'chat-session' };
const seed = await resolveChatSnapshot({ target });
const connection = createNetScriptChatConnection({
  target,
  initialMessages: seed.nativeMessages,
  initialOffset: seed.offset ?? undefined,
});
// Also initialize the island's TanStack message state from seed.nativeMessages.
connection.dispose();
```

Pair the seed's native messages with its offset so the next native snapshot keeps the history. An
offset alone reads only the suffix; without an offset, the connection replays the complete stored
log and then follows live updates.

## The live connection

`createNetScriptChatConnection` opens the live session handle that the island subscribes to. Its
`subscribe` tolerates a first subscribe that races a not-yet-created stream: it re-polls with
backoff instead of throwing. `send` persists client messages, and `close`/`stop`/`dispose` are one
idempotent teardown, so no connection leaks.

```ts
import { createNetScriptChatConnection } from '@netscript/fresh/ai';

const chat = createNetScriptChatConnection({
  target: { sessionId },
  authorize: (req, id) => sessionBelongsToUser(req, id), // REQUIRED in prod
  initialOffset: snapshot.offset ?? undefined, // continue from the seed cursor
});

try {
  for await (const chunk of chat.subscribe(signal)) {
    render(chunk);
  }
} finally {
  chat.dispose();
}
```

Logical readers share one physical SSE connection. Cancelling one reader leaves its peers active,
cancelling the last one closes the SSE, and disposal cancels all reads and sends. A later
subscription on the same connection resumes at the transport cursor with the existing replay state;
a reader that joins an active subscription receives subsequent chunks only.

## The transport RenderPart

The reducer emits a transport-level `RenderPart`: reduced message `text`, `tool` cards, folded A2UI
v1.0 `'a2ui-surface'` parts, or `'mcp-app'` resource attachments with stable IDs shared identically
across SSR seed snapshots and live subscriptions. It is separate from the rich presentation
`RenderPart` of the [chat UI](/ai/chat-ui/), which widens this transport contract.

{{ comp.apiTable({
  caption: "RenderPart (transport) in @netscript/fresh/ai",
  rows: [
    { name: "kind", type: "\"text\" | \"tool\" | \"a2ui-surface\" | \"mcp-app\"", desc: "Whether this part renders message text, a tool card, a folded A2UI v1.0 surface, or an MCP App resource." },
    { name: "id", type: "string", desc: "Stable id of this part within the transcript (`${messageId}:a2ui:${surfaceId}` for surfaces; `${messageId}:mcp-app:${toolCallId}` for MCP Apps)." },
    { name: "role", type: "\"system\" | \"user\" | \"assistant\" | \"tool\"", desc: "Author role the part belongs to." },
    { name: "text", type: "string?", desc: "Reduced text (present when `kind === 'text'`)." },
    { name: "toolName", type: "string?", desc: "Invoked tool name (present when `kind === 'tool'` or optionally `'mcp-app'`)." },
    { name: "toolState", type: "\"pending\" | \"streaming\" | \"complete\" | \"error\"", desc: "Lifecycle state of the tool card reduced from the chunk log." },
    { name: "input", type: "unknown?", desc: "Reduced tool input (may be partial while `streaming`)." },
    { name: "output", type: "unknown?", desc: "Reduced tool output, present once `complete`." },
    { name: "surfaceId / surfaceState", type: "string? / DurableA2uiSurfaceState?", desc: "Folded A2UI v1.0 surface identifier and deterministic component/data-model state (`kind === 'a2ui-surface'`)." },
    { name: "isFinal / error", type: "boolean? / { code, message }?", desc: "Whether an A2UI surface stream completed cleanly (`false` on mid-block truncation) and optional error metadata." },
    { name: "toolCallId / serverId / resourceUri / mimeType / meta", type: "string? / McpUiResourceMeta?", desc: "MCP App attachment identity and resource-level `_meta.ui` metadata (`kind === 'mcp-app'`)." }
  ]
}) }}

The message and session shapes are small: `NetScriptChatMessage` (`{ id, role, content }`),
`NetScriptChatSessionTarget` (`{ sessionId, baseUrl?, headers? }`, one durable stream per
`sessionId`) and `NetScriptChatSnapshot` (`{ nativeMessages, messages, renderParts, offset }`).

### Durable A2UI v1.0 & MCP App chunks and Turn 2+ history redaction

Durable chat streams persist A2UI surface events and MCP App attachments as canonical `CUSTOM`
chunks folded through `createChatMessageReplay`:

- `netscript.chat.a2ui` (`createChatA2uiChunk`): enforces idempotent `(messageId, seq)`
  deduplication, strict `createSurface` -> `updateComponents` / `updateDataModel` -> `deleteSurface`
  ordering, and explicit `isFinal: false` markers on truncated blocks.
- `netscript.chat.mcp_app` (`createChatMcpAppChunk`): attaches `ui://` resources deduplicated by
  `toolCallId`.
- Optional `projectChatSnapshot(messages, { projectors })` accepts pure `TypedResultA2uiProjector`
  functions keyed by `toolName` so structured tool outputs project deterministically into A2UI
  surfaces on both SSR and live streams.

Before passing `snapshot.nativeMessages` to `convertMessagesToModelMessages` on Turn 2+, run
`projectHistoryForModel(messages, options?)` to strip all `'host-only'` `dataModel` values (every
path defaults to `'host-only'` unless explicitly listed in `modelVisiblePaths`), force
`sendDataModel: false`, and redact raw error strings:

```ts
import { convertMessagesToModelMessages } from '@tanstack/ai';
import { projectHistoryForModel, resolveChatSnapshot } from '@netscript/fresh/ai';

const snapshot = await resolveChatSnapshot({ target: { sessionId } });
const modelSafeHistory = projectHistoryForModel(snapshot.nativeMessages, {
  modelVisiblePathsBySurface: { 'incident-card': ['/status'] },
});
const modelMessages = convertMessagesToModelMessages(
  modelSafeHistory as Parameters<typeof convertMessagesToModelMessages>[0],
);
```

### Store the surfaces of an agent

`createAgentA2uiEncoder({ messageId })` turns the A2UI chunks of an [agent loop](/ai/a2ui/#a2ui-from-an-agent-netscriptaia2uiagent)
into `netscript.chat.a2ui` chunks and numbers them. Use one encoder for each assistant message:

```ts
import { createAgentA2uiEncoder } from '@netscript/fresh/ai';
import type { AgentChunk } from '@netscript/ai/contracts';

/** The source for toNetScriptChatResponse: the text and the surfaces of one answer. */
export async function* chatSource(
  chunks: AsyncIterable<AgentChunk>,
  messageId: string,
): AsyncGenerator<unknown> {
  const encode = createAgentA2uiEncoder({ messageId });
  yield { type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' };
  for await (const chunk of chunks) {
    if (chunk.type === 'text') {
      yield { type: 'TEXT_MESSAGE_CONTENT', messageId, delta: chunk.delta };
    } else if (chunk.type === 'a2ui-message' || chunk.type === 'a2ui-stream-status') {
      const stored = encode(chunk);
      if (stored) yield stored;
    } else if (chunk.type === 'error') {
      throw new Error('The agent failed.', { cause: chunk.cause });
    }
  }
  yield { type: 'TEXT_MESSAGE_END', messageId };
}
```

The encoder copies `hostOnlyPaths` and `modelVisiblePaths`, which `projectHistoryForModel` reads. It
stores the code and the message of an error and leaves out the line and the column. A block that
fails adds a part of its own with the error, and a surface that is already complete stays complete.

A surface belongs to the message that created it. An update in a later message has no effect on it,
so let each answer create its own surfaces.

## The two-origin MCP Apps sandbox & authorized handlers

`@netscript/fresh/ai/sandbox` separates server-only sandbox and security handlers from the
browser-safe `@netscript/fresh/ai` chat surface:

- **`createMcpSandboxHandler` (`mode: 'proxy'` default):** Deploy on a dedicated cookieless
  `sandboxOrigin` distinct from your host app origin (per MCP Apps `2026-01-26`). Serves a
  nonce-gated HTTP `Content-Security-Policy` (`frame-ancestors <allowedHostOrigins>`,
  `connect-src 'none'`, `frame-src 'self'`, zero `'unsafe-inline'`, no `X-Frame-Options`, zero
  cookies) and mounts untrusted guest HTML inside a stateless opaque-origin
  (`<iframe sandbox="allow-scripts">` + HTTP `CSP: sandbox allow-scripts`) inner frame with
  hop-by-hop `event.origin` / `event.source` checks. Legacy `mode: 'direct-resource'` callers
  passing `resolveResource` retain compatibility while enforcing HTTP `sandbox allow-scripts` for
  direct top-level URL isolation.
- **`createMcpAppCallHandler`:** Throws at startup if `authorize` is omitted without
  `allowUnauthenticatedDevMode: true`. Enforces raw body byte cap (`<= 64 KiB` before `JSON.parse`),
  CSRF verification, principal authentication, server-held or HMAC-signed **App Invocation Grants**
  (`mintMcpAppInvocationGrant`, `createInMemoryMcpAppGrantStore`, `signMcpAppGrantToken`,
  `verifyMcpAppGrantToken`), `_meta.ui.visibility` (`'app'`), and per-user delegated
  `resolveClient(ctx)` for both `resources/read` and `tools/call` (failing closed `403` without
  falling back to a shared pool).
- **`createA2uiActionHandler`:** Throws at startup if `authorize` is omitted without
  `allowUnauthenticatedDevMode: true`. Enforces body byte cap, CSRF, principal auth, normative A2UI
  v1.0 validation, server-held **Surface Capability Ledger** (`createInMemoryA2uiCapabilityLedger`)
  for `action`, `callAgentFunction`, `rendererFunctionResponse` / `functionCallId` correlation, and
  single-use expiring atomic **Approval Intents** (`mintA2uiApprovalIntent`,
  `createInMemoryApprovalIntentStore`) bound to
  `{ surfaceId, principalId, operation,
  canonicalArgsHash }`.

```ts
// routes/sandbox.ts (mounted on dedicated cookieless origin https://sandbox.acme.example)
import { createMcpSandboxHandler } from '@netscript/fresh/ai/sandbox';

export const handler = {
  GET: createMcpSandboxHandler({
    mode: 'proxy',
    allowedHostOrigins: ['https://app.acme.example'],
  }),
};
```

```ts
// routes/api/a2ui/action.ts
import {
  createA2uiActionHandler,
  createInMemoryA2uiCapabilityLedger,
  createInMemoryApprovalIntentStore,
} from '@netscript/fresh/ai/sandbox';

const ledger = createInMemoryA2uiCapabilityLedger();
const approvalIntents = createInMemoryApprovalIntentStore();

export const handler = {
  POST: createA2uiActionHandler({
    authorize: (req) => authenticatePrincipal(req),
    csrf: { verifyCsrfToken: (req) => verifyCsrfHeader(req) },
    ledger,
    approvalIntents,
    requireApprovalForActions: ['restart_service'],
    onAction: async (action) => ({ handled: true, replies: [] }),
  }),
};
```

## Next steps

Render this transcript with the [chat UI](/ai/chat-ui/) components.

- [Build a durable chat](/ai/how-to/build-a-durable-chat/) wires the session route, proxy, seed and
  island step by step.
- The [`@netscript/fresh` reference](/reference/fresh/) lists every export of the `/ai` and
  `/ai/sandbox` subpaths.
- [MCP](/ai/mcp/) explains where `ui://` resources come from.
