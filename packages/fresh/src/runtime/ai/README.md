# `@netscript/fresh/ai`

The **durable-chat runtime plane** for NetScript Fresh apps: the server + island seam that turns a
Fresh route into a chat whose message history and in-flight tool calls survive reload, reconnect,
and multi-tab replay because they are backed by a durable **session stream** rather than component
state.

It composes three upstream libraries and adds only the NetScript glue — durable URL resolution, auth
headers, and the projection law below:

- `@durable-streams/tanstack-ai-transport` — durable session streams, snapshot materialization,
  `toDurableChatSessionResponse`.
- `@tanstack/ai-preact` — the `useChat` island hook + MCP app bridge.
- `@tanstack/ai` — server-side chat activity, tool definitions, MCP sources.

Both `@netscript/fresh/ai` and `@netscript/fresh/streams` import `getStreamsUrl`, `getStreamsAuth`
and `buildStreamUrl` from `@netscript/plugin-streams-core/config`. This keeps the server producer
and its installation credentials out of browser bundles. Each chat session uses one durable
stream under `/ai/chat/{sessionId}`.

Apps with their own durable stream convention can override that subpath without forking the runtime.
Pass `streamPath` as either a static prefix (the `sessionId` is appended) or as a per-session
function that returns the full subpath:

```ts
const chat = createNetScriptChatConnection({
  target: { sessionId },
  streamPath: ({ sessionId }) => `/eischat/sessions/${sessionId}/messages`,
});
```

## StreamDB _shapes_ vs Durable _Sessions_

`@netscript/fresh/streams` and `@netscript/fresh/ai` look adjacent but model two different things —
conflating them is the doctrinal root of #219:

| Axis           | StreamDB _shapes_ (`./streams`)      | Durable _Sessions_ (`./ai`)                         |
| -------------- | ------------------------------------ | --------------------------------------------------- |
| Unit           | A collection/row shape (TanStack DB) | One chat session stream (append-only chunk log)     |
| Identity       | Row id inside a named shape          | `sessionId` (one durable stream per chat)           |
| Write model    | CRUD mutations reconciled into rows  | Append-only sanitized chunks                        |
| Ordering       | Last-writer-wins per row             | Total order of chunks == the transcript             |
| What survives  | The current materialized rows        | The full replayable event log (messages + tools)    |
| Read primitive | `useLiveQuery` over a shape          | `resolveChatSnapshot` + live `useChat` subscription |

A tool call is a multi-chunk, mid-stream event — it cannot be expressed as a single reconciled row
without losing the streaming/tool-card intermediate states. `./streams` stays right for
list/board/table live data; `./ai` owns conversational, append-only, replayable sessions.

## THE ONE-PROJECTION LAW

The **seed/snapshot** projection used for SSR and first paint MUST run the **same** projection code
path as the **live** projection applied to incoming chunks. Seed and live are two entry points into
ONE reducer:

```text
messages --> [ projectChatSnapshot ] --> { messages, renderParts }
```

If seed and live diverge, **tool cards drift**: a card materialized at seed time renders differently
— or vanishes — once the first live chunk arrives, because the two projections disagree about
intermediate tool state. Therefore `resolveChatSnapshot` (seed) and the FB2 live island reducer must
be the literally same `projectChatSnapshot` applied to the same session log.

## Public surface

### FA1 — connection, response, snapshot (implemented)

| Export                                                                                           | Kind     | Role                                                                                                        |
| ------------------------------------------------------------------------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------- |
| `createNetScriptChatConnection`                                                                  | function | Live handle to one session: `subscribe` / `send`, SR2-tolerant, F-13 `close`/`stop`/`dispose`.              |
| `toNetScriptChatResponse`                                                                        | function | Turn a server chat stream into a durable session `Response`; `authorize`-gated (→ `403`).                   |
| `resolveChatSnapshot`                                                                            | function | Seed snapshot for SSR / first paint; routes through `projectChatSnapshot`.                                  |
| `projectChatSnapshot`                                                                            | function | The single projection reducer (`messages → { messages, renderParts }`). FB2 imports this.                   |
| `NetScriptChatSessionTarget`                                                                     | type     | Addresses one session: `{ sessionId, baseUrl?, headers? }`.                                                 |
| `NetScriptChatSendMessage`                                                                       | type     | Complete native UI parts or Model content, forwarded unchanged by `send`.                                   |
| `NetScriptChatMessage`                                                                           | type     | Projected message: `{ id, role, content }`.                                                                 |
| `RenderPart`                                                                                     | type     | Minimal renderable unit (`text` \| `tool` \| `a2ui-surface` \| `mcp-app`) emitted by `projectChatSnapshot`. |
| `createChatA2uiChunk`, `createChatMcpAppChunk`                                                   | function | Encode canonical `netscript.chat.a2ui` and `netscript.chat.mcp_app` durable stream `CUSTOM` chunks.         |
| `createAgentA2uiEncoder`                                                                         | function | Turn the A2UI chunks of an agent loop into `netscript.chat.a2ui` chunks for one assistant message.          |
| `projectHistoryForModel`                                                                         | function | Strip `'host-only'` A2UI `dataModel` values and raw error messages before Turn 2+ LLM history conversion.   |
| `TypedResultA2uiProjector`, `ProjectChatSnapshotOptions`                                         | type     | Pure typed tool-result projectors deterministically mapping structured outputs into A2UI surfaces.          |
| `NetScriptChatSnapshot`                                                                          | type     | `{ nativeMessages, messages, renderParts, offset }` — the reducer's output plus the replay cursor.          |
| `NetScriptChatAuthorize`                                                                         | type     | `(request, sessionId) => boolean \| Promise<boolean>`.                                                      |
| `NetScriptChatStreamPath`                                                                        | type     | Static prefix or per-session subpath resolver for durable chat streams.                                     |
| `NetScriptChatConnectionOptions`, `NetScriptChatResponseOptions`, `NetScriptChatSnapshotOptions` | type     | Option bags for the three functions.                                                                        |
| `NetScriptChatProducer`                                                                          | type     | Writer identity `{ id, epoch }` for fenced appends.                                                         |
| `NetScriptChatProducerError`                                                                     | class    | Typed fenced-append failure.                                                                                |

**SR2 tolerance.** `createNetScriptChatConnection(...).subscribe()` complements the service-side SR2
fix (204/bridge): a first-subscribe that races a not-yet-created session stream (transient empty
completion or transient error — 404/204/premature-close/network) is re-polled with exponential
backoff (`subscribeRetry`, default 5×250ms→5s cap) rather than surfacing as a terminal error. Once
real chunks flow it streams normally; a hard `401`/`403` propagates immediately.

**Lifecycle (F-13).** A single idempotent teardown is surfaced as `close()` / `stop()` / `dispose()`
(parity with `NetScriptStreamDB`). Each aborts an internal signal linked into every
`subscribe`/`send`, so no subscription leaks; `send` after dispose rejects.

**`authorize` — REQUIRED in production.** Per the ratified chat-authz decision the hook is
intentionally optional at the type level (the framework cannot prove a caller is production), but
the factory bakes in **no** default allow-all. `toNetScriptChatResponse` enforces it: with
`authorize` present it denies the turn (`403 Forbidden`) unless the hook returns `true`, and throws
if `authorize` is supplied without a `request`. Ship a real `authorize` before exposing a chat route
publicly — without one the session stream is unauthenticated.

**`producer` — writer fencing (#2067).** A background chat executor (a worker or saga holding a
lease) passes `producer: { id, epoch }`. The text echoes, complete native `newMessages` batch, and
every assistant chunk are then appended through one `@durable-streams/client` `IdempotentProducer`
sequence `(id, epoch,
seq)`, so the streams service rejects a writer whose epoch is older than the
newest one that has written. The rejection surfaces as `NetScriptChatProducerError`
(`kind: 'stale-epoch'`, `currentEpoch`), thrown in `mode: 'await'` or while echoing, and nothing
from the rejected appends is stored. The caller owns the epoch (its claim generation); `autoClaim`
is never enabled. Every chunk is its own producer batch, so its `seq` is its index in the turn
whatever the source timing: replaying the same turn under the same `(id,
epoch)` appends only the
chunks an earlier call never stored. Stored indexes are dropped without a content comparison, so a
pair is for one turn only. A higher epoch starts a new sequence and does not remove an older claim's
chunks. Fenced turns send one request per chunk (at most five in flight). Fenced turns persist the
same native message batch as the default path, including non-text parts and metadata. Without
`producer` the default (unfenced) NetScript path is used unchanged.

### FA2 — durable chat stream proxy (sibling slice #251, same subpath)

`createNetScriptChatStreamProxy` (a.k.a. the chat stream proxy handler) builds a Fresh route handler
that proxies the durable chat session stream (SSE / HTTP stream passthrough with NetScript auth
applied). It **fences #239**: gzip / content-encoding transport and the plugins/streams HTTP proxy
are owned there, not in this subpath. It resolves the same `/ai/chat/{sessionId}` addressing
convention as FA1, so the island connection and the route proxy read one stream. Code lands via
#251; the surface is documented here for completeness.

The proxy always sends `Accept-Encoding: identity` to durable-streams before sanitizing response
headers. That prevents Deno's auto-decoder from failing before the proxy can strip a mislabeled
`content-encoding: gzip` header.

Unconfigured callers (omitting `authorize` and `recheck`) retain legacy request-header forwarding
(including client `Cookie`) and have no authorization gate. For production routes, either opt into
`authorize` + `recheck` on `createNetScriptChatStreamProxy` (dropping client `Cookie` /
`Authorization`, delegating `GET` `live=sse` to `@netscript/plugin-streams-core/proxy` for revocable
delivery-unit enforcement, and guarding `POST` / non-SSE `GET` behind admission + Cookie
Origin/Fetch-Metadata checks) or split `POST` (`toNetScriptChatResponse({ authorize, ... })`) and
`GET` (`createNetScriptStreamProxy`).

```ts
export const streamHandler = createNetScriptChatStreamProxy({
  target: (req) => ({ sessionId: sessionIdFrom(req) }),
  streamPath: ({ target }) => `/eischat/sessions/${target.sessionId}/messages`,
});
```

### `@netscript/fresh/ai/sandbox` — two-origin MCP Apps proxy, grants, and A2UI action handlers

`@netscript/fresh/ai/sandbox` owns the server-only security and sandbox handlers:

- **`createMcpSandboxHandler`:** Defaults to two-origin `mode: 'proxy'` on a dedicated cookieless
  origin (`allowedHostOrigins` required, never `*`), emitting a nonce-gated HTTP CSP
  (`frame-ancestors <allowedHostOrigins>`, `connect-src 'none'`, `frame-src 'self'`, zero cookies,
  no `X-Frame-Options`) and mounting guest HTML inside a stateless opaque-origin
  (`<iframe sandbox="allow-scripts">` + HTTP `CSP: sandbox allow-scripts`) inner frame with
  hop-by-hop origin/source checks. Callers passing `resolveResource` run in hardened
  `mode: 'direct-resource'` with HTTP `Content-Security-Policy: sandbox allow-scripts; ...` so
  direct top-level URL navigation is also isolated in an opaque origin.
- **`createMcpAppCallHandler`:** Throws at startup if `authorize` is omitted without
  `allowUnauthenticatedDevMode: true`. Enforces raw body byte cap (`<= 64 KiB` before `JSON.parse`),
  CSRF checks, principal auth, server-held/HMAC-signed App Invocation Grants
  (`mintMcpAppInvocationGrant`, `createInMemoryMcpAppGrantStore`, `signMcpAppGrantToken`,
  `verifyMcpAppGrantToken`), `_meta.ui.visibility` (`'app'`), and per-user `resolveClient(ctx)` for
  both `resources/read` and `tools/call` without falling back to a shared pool.
- **`createA2uiActionHandler`:** Throws at startup if `authorize` is omitted without
  `allowUnauthenticatedDevMode: true`. Enforces body cap, CSRF, principal auth, A2UI v1.0 schema
  validation, server-held Surface Capability Ledger (`createInMemoryA2uiCapabilityLedger`) across
  `action`, `callAgentFunction`, and `rendererFunctionResponse` / `functionCallId` correlation, plus
  single-use atomic Approval Intents (`mintA2uiApprovalIntent`,
  `createInMemoryApprovalIntentStore`).

```ts
import { createMcpSandboxHandler } from '@netscript/fresh/ai/sandbox';

export const handler = {
  GET: createMcpSandboxHandler({
    mode: 'proxy',
    allowedHostOrigins: ['https://app.acme.example'],
  }),
};
```

## End-to-end usage sketch

The path a simplified chat tutorial (durable chat + streaming markdown + one tool call + one MCP
widget + citations) follows:

```ts
// 1. SSR / route loader — seed the first paint from the durable session.
import {
  createNetScriptChatConnection,
  resolveChatSnapshot,
  toNetScriptChatResponse,
} from '@netscript/fresh/ai';

const target = { sessionId } as const;

// Loader: materialize the transcript so far (same reducer the island uses).
const snapshot = await resolveChatSnapshot({ target });
// snapshot -> { messages, renderParts, offset }  (offset seeds the live subscribe)
```

```tsx
// 2. Island — subscribe live, continuing from the seed offset.
const chat = createNetScriptChatConnection({
  target: { sessionId },
  initialOffset: snapshot.offset ?? undefined,
  authorize: (req, id) => sessionBelongsToUser(req, id), // REQUIRED in prod
});

try {
  for await (const chunk of chat.subscribe(signal)) {
    // fold chunk through the SAME projectChatSnapshot the seed used
  }
} finally {
  chat.dispose(); // F-13: idempotent teardown, no leak
}
```

```ts
// 3. Server turn — persist the user message + assistant stream durably.
export async function handler(req: Request): Promise<Response> {
  return toNetScriptChatResponse({
    target: { sessionId },
    request: req,
    authorize: (r, id) => sessionBelongsToUser(r, id), // -> 403 on deny
    newMessages: [{ id, role: 'user', content: prompt }],
    source: runChatActivity(prompt), // AsyncIterable of TanStack chunks
  });
}
```

```ts
// 4. Route proxy — expose the durable stream to the island (FA2 / #251).
import { createNetScriptChatStreamProxy } from '@netscript/fresh/ai';

export const streamHandler = createNetScriptChatStreamProxy({
  target: (req) => ({ sessionId: sessionIdFrom(req) }),
  streamPath: ({ target }) => `/eischat/sessions/${target.sessionId}/messages`,
});
```

Seed (`resolveChatSnapshot`) and live (`createNetScriptChatConnection.subscribe`) share
`projectChatSnapshot`, so tool cards rendered on first paint survive the first live chunk unchanged
— the ONE-PROJECTION LAW in practice.

## Complete client sends

`connection.send(messages, data, signal)` accepts native UI messages with `parts` and native Model
messages with `content`. Attachments, images, tool calls/results, reasoning, metadata and
application fields pass unchanged to the existing durable transport. `data` is forwarded as
supplied; the caller signal is linked with connection disposal. Sending does not open another
subscription: logical readers continue sharing one physical stream through the existing subscription
hub.

`NetScriptChatSendMessage` owns the structural transport boundary, with opaque native parts.
`NetScriptChatMessage` remains the reduced snapshot/rendering projection;
`toNetScriptChatResponse({ newMessages })` accepts the same native UI/Model input.

Server-trusted UI parts are stored unchanged; Model content and tool calls remain present, with
content also exposed as replay parts. The content-string form remains supported. Native batches are
persisted as `CUSTOM` events named `netscript.chat.messages`, alongside standard text echoes for
upstream readers. NetScript seed replay restores complete batches through TanStack's
`StreamProcessor` before applying the rendering projection.

`resolveChatSnapshot().nativeMessages` returns complete persisted messages, including attachments,
tools, structured data, metadata and future opaque parts. `messages` and `renderParts` remain the
reduced rendering projection. Both seed and live use the same native replay reducer before
projecting; live native appends are emitted as standard TanStack `MESSAGES_SNAPSHOT` chunks, while
ordinary assistant chunks pass through unchanged. Message IDs reconcile native batches with text
echoes and replace repeated appends rather than duplicating them.

Pair the native seed with its offset when resuming a connection:

```ts
import { createNetScriptChatConnection, resolveChatSnapshot } from '@netscript/fresh/ai';

const target = { sessionId: 'chat-session' };
const seed = await resolveChatSnapshot({ target });
const connection = createNetScriptChatConnection({
  target,
  initialMessages: seed.nativeMessages,
  initialOffset: seed.offset ?? undefined,
});
// Hand seed.nativeMessages to the TanStack island's initial state as well.
// Native snapshots retain that history when the next live append arrives.
connection.dispose();
```

An offset without `initialMessages` is a suffix-only read: the connection cannot recover skipped
history. Without an offset it replays the stored log, including native append batches, then follows
live updates. Concurrent logical subscribers share one SSE and receive the same chunks after
attaching. Cancelling one leaves other readers active; cancelling the last reader closes the
physical subscription. Connection disposal cancels all readers and sends. A retired subscription
resumes from the transport cursor on its next open, retaining connection replay state. Publication,
a published-consumer check and downstream EIS adapter removal with a live one-SSE-per-pane
confirmation remain separate release/adoption steps for #2068.

Only pass server-trusted `newMessages` after validating roles and parts and giving that same prompt
to the model. The plugin-AI scaffold builds its own user message from `message.text`; it ignores
client transcript fields, including `newMessages`.

Storage includes both text echoes and one complete native batch; inline attachments increase that
append's size, and this seam has no size guard, so callers must enforce request/batch limits
appropriate to their durable-stream service.
