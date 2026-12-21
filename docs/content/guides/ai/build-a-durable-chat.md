---
type: guide
title: Build a durable AI chat
status: shipped
task: Resume a model turn from a saved stream offset
when: A reply or a tool approval must survive a reload
touches:
  - { path: ai/session.ts, ownership: yours }
  - { path: ai/write-turn.ts, ownership: yours }
  - { path: ai/live.ts, ownership: yours }
  - { path: ai/tools/invitations.ts, ownership: yours }
symbols:
  - '@netscript/fresh/ai#resolveChatSnapshot'
  - '@netscript/fresh/ai#toNetScriptChatResponse'
  - '@netscript/fresh/ai#createNetScriptChatConnection'
  - '@netscript/fresh/ai#createNetScriptChatStreamProxy'
  - '@netscript/ai/tools#defineAiTool'
---

<!-- role: title -->

# Build a durable AI chat

<!-- role: lede -->

Reload a conversation while the model is replying. A second tab should show the same messages, tool
results and pending approvals as the first.

<!-- role: meta -->

<!-- system-path: Durable AI chat -->

[Open path in Explorer](/explore/?view=system&scenario=durable-ai-chat&scale=path&path=durable-ai-chat&node=ai)

<!-- role: step -->

## Load the session history

<!-- role: body -->

Start with the chat route from `plugins/ai`. Run `plugins/streams` for the durable log. Use
`plugins/sagas` when a turn must wait for an approval or resume after a worker restart. Assign one
session ID per conversation and one turn ID per submission.

On the server, check the signed-in user's ownership before reading history. Give the model the saved
messages and the same validated user message you intend to store.

<!-- role: code -->

<!-- file: ai/session.ts -->

```ts
import { resolveChatSnapshot } from '@netscript/fresh/ai';

export async function history(
  sessionId: string,
  ownsSession: (id: string) => Promise<boolean>,
) {
  if (!await ownsSession(sessionId)) throw new Error('Access denied');
  const target = { sessionId };
  return await resolveChatSnapshot({ target });
}
```

<!-- role: step -->

## Stream the reply

<!-- role: body -->

The `@netscript/ai` core has no runtime dependencies. Import the provider you use on the server.
`./anthropic`, `./openai-compatible`, `./openrouter` and `./ollama` register independently. For
retrieval, load `./openai-embeddings` separately. Use `./skills` to match `SKILL.md` metadata by
tags or embeddings before loading instructions.

Pass the assistant chunk stream as `source`. Supply the request and the same ownership check to
`toNetScriptChatResponse`. A denial returns 403. This helper waits for the durable writes before the
executor releases its claim.

<!-- role: code -->

<!-- file: ai/write-turn.ts -->

```ts
import { toNetScriptChatResponse } from '@netscript/fresh/ai';

type Turn = Parameters<typeof toNetScriptChatResponse>[0];

export function writeTurn(
  turn: Turn & Required<Pick<Turn, 'request' | 'authorize' | 'newMessages'>>,
  turnId: string,
  generation: number,
) {
  return toNetScriptChatResponse({
    ...turn,
    mode: 'await',
    producer: { id: 'chat-turn:' + turnId, epoch: generation },
  });
}
```

<!-- role: body -->

Use a globally unique turn ID that stays fixed on retry. Increase the generation on each new claim.
With `producer` set, `toNetScriptChatResponse` sends the producer ID, epoch and sequence with each
append. Stop the old executor when it receives a `NetScriptChatProducerError` with
`kind: 'stale-epoch'`. Previously accepted chunks remain in the log.

<!-- role: step -->

## Resume at the offset

<!-- role: body -->

Mount `createNetScriptChatStreamProxy` on a catch-all route such as
`routes/api/chat-stream/[...path].ts`. The connection appends
`/v1/stream/netscript/ai/chat/{sessionId}` to `/api/chat-stream`. Resolve the target from the
session path. Supply both `authorize` and `recheck` so the server gates admission and can revoke a
live subscription. Keep upstream stream credentials on the server.

Render the `resolveChatSnapshot` seed on the server and pass it to the island. Both server rendering
and live updates use `projectChatSnapshot`. Pair `seed.nativeMessages` with `seed.offset` to
preserve tool calls, pending approvals, A2UI surfaces and MCP App parts on reload. `seed.messages`
contains only the text projection.

<!-- role: code -->

<!-- file: ai/live.ts -->

```ts
import { createNetScriptChatConnection, type NetScriptChatSnapshot } from '@netscript/fresh/ai';

export function resume(sessionId: string, seed: NetScriptChatSnapshot) {
  const baseUrl = location.origin + '/api/chat-stream';
  return createNetScriptChatConnection({
    target: { sessionId, baseUrl },
    initialMessages: seed.nativeMessages,
    initialOffset: seed.offset ?? undefined,
  });
}
```

<!-- role: body -->

Consume `connection.subscribe(signal)` from the island and call `connection.close()` on cleanup. A
browser disconnect ends the subscription. Run the producer in a separate executor if it must keep
writing after the tab closes.

<!-- role: step -->

## Approve a tool

<!-- role: body -->

Apply role-based access control (RBAC) on the server. Build the tool per request using roles from
the verified principal. The invitation reader must also scope its query to that principal's tenant.

<!-- role: code -->

<!-- file: ai/tools/invitations.ts -->

```ts
import { defineAiTool } from '@netscript/ai/tools';
import { z } from 'zod';

export function invitationsTool(roles: readonly string[], read: () => Promise<number>) {
  return defineAiTool('weeklyInvitations')
    .describe('Read the invitation count for this week')
    .input(z.object({}))
    .server(async () => {
      if (!roles.includes('admin')) throw new Error('Access denied');
      return { invitations: await read() };
    });
}
```

<!-- role: body -->

Store the pending tool call ID and arguments in the saga. Show the Fresh UI `ai` item
`tool-approval-card`. On approval, recheck the role and resume the saved call once. For external
tools, use the MCP client in `@netscript/ai/mcp` to pool connections and `registerMcpTools` to
expose allowed tools to the registry.

<!-- role: step -->

## Render the result

<!-- role: body -->

Persist the tool result so replay can render it without calling the tool again. Render an A2UI v1.0
surface with the `a2ui-surface` item. For a weekly chart, register the catalog from
`@netscript/charts/a2ui`.

For streamed markup, compile with `@netscript/ai/a2ui/express`. Treat a truncated parse with
`isFinal: false` as incomplete. Keep private macro data `host-only` in `@netscript/ai/a2ui/macros`.
For MCP Apps, use `@netscript/fresh/ai/sandbox` with separate host and sandbox origins. Check each
requested capability before forwarding it to the app.

<!-- role: step -->

## Reconnect and verify

<!-- role: body -->

Reload mid-reply. Compare the two tabs at the same offset and check for a single approval card.
Reclaim the turn and confirm that an append from the older epoch fails. In Aspire, follow the model
and tool spans from `@netscript/telemetry/ai`.

For a coding agent, `@netscript/mcp` exposes 28 tools. Use `find_guidance` to locate the session
recipe and `get_export` to inspect a symbol before editing the route.

<!-- role: next -->

- [Configure authentication and directory access](/guides/auth/configure-auth-and-directory/)
