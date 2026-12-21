---
type: concept
title: AI agents and interfaces
status: shipped
task: Authorize a tool and resume a conversation after a disconnect
when: A turn can pause for approval or produce a user interface
symbols:
  - '@netscript/ai/tools#defineAiTool'
  - '@netscript/fresh/ai#createNetScriptChatConnection'
---

<!-- role: title -->

# AI agents and interfaces

<!-- role: lede -->

A tool call crosses an authorization boundary. A durable session records the call, the user’s
decision and the model’s reply.

<!-- role: meta -->

[Durable AI chat](/explore/?view=system&scenario=durable-ai-chat&scale=path&path=durable-ai-chat)

<!-- role: section -->

## Providers and tools

<!-- role: body -->

The `@netscript/ai` core has no runtime dependencies. Import a provider subpath to register it. The
isolated adapters include `./anthropic`, `./openai-compatible`, `./openai-embeddings`,
`./openrouter` and `./ollama`.

<!-- role: code -->
<!-- file: apps/my-app-web/lib/provider.ts -->

```ts
import '@netscript/ai/anthropic';
```

<!-- role: body -->

Use `./skills` to match a `SKILL.md` file by tag or embedding. Declare tool inputs with
`defineAiTool` and check the caller’s roles with RBAC before the server handler runs. For example,
require the `admin` role for a tool that changes access. The external MCP client in `./mcp` manages
authenticated server connections.

<!-- role: section -->

## Durable chat

<!-- role: body -->

`plugins/ai` records the transcript in `plugins/streams`. A saga in `plugins/sagas` can resume a
turn after approval. Server rendering and the live client project the same events into messages, so
a reload can start from a snapshot and replay subsequent events.

<!-- role: body -->

The `fenced-chat-session-writer` checks the writer’s epoch, a number that changes when a new writer
takes over. A previous writer can no longer append to that session.

<!-- role: figure -->
<!-- drawing: chat-resume -->

Reject appends from the old writer.

<!-- role: section -->

## Generative UI

<!-- role: body -->

Parse A2UI v1.0 with `@netscript/ai/a2ui/express`. Check `isFinal` and handle truncation before
accepting the complete surface. Expand `host-only` macros from `./a2ui/macros` on the host.

<!-- role: body -->

For MCP Apps, use the schemas and content security policy builders in `./mcp-apps`. The two-origin
proxy in `@netscript/fresh/ai/sandbox` separates the app from the host and records which
capabilities the host granted.

<!-- role: section -->

## Charts and approvals

<!-- role: body -->

Use the `ai` items in Fresh UI to compose a turn. Pair `prompt-input` with `message`, collect the
decision in `tool-approval-card` and render the result in `a2ui-surface` or `mcp-app-frame`.
`@netscript/charts/a2ui` supplies chart definitions.

<!-- role: section -->

## GenAI traces

<!-- role: body -->

Follow the model and tool spans from `@netscript/telemetry/ai` in Aspire. Match the tool invocation
to its parent turn before checking the provider response.

<!-- role: section -->

## Coding-agent tooling

<!-- role: body -->

Deno LSP resolves local types. `llms.txt` indexes the documentation. The 28 live tools in
`@netscript/mcp` expose package exports, documentation, UI registry entries and runtime diagnostics
to coding agents. Start Aspire detached from the AppHost directory to keep the terminal available.

<!-- role: code -->
<!-- file: Terminal -->

```bash
aspire start --isolated --format Json --non-interactive
```

<!-- role: next -->

- [Identity and notifications](/architecture/identity-and-notifications/)
