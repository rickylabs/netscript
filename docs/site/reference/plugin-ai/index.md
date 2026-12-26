---
layout: layouts/base.vto
title: "@netscript/plugin-ai"
---

# `@netscript/plugin-ai`

The NetScript AI plugin: a manifest, connector and scaffolder that wire an app-owned, in-process AI
chat, tool and agent surface onto `@netscript/ai` and `@netscript/fresh/ai`. Use it to add AI chat
to a NetScript app; the plugin ships no runtime AI logic of its own.

The engine (providers, tools,
agent loop, embeddings) is [`@netscript/ai`](/reference/ai/), the durable-chat runtime is
`@netscript/fresh/ai`, and the versioned `/v1/ai` contract is
[`@netscript/plugin-ai-core`](/reference/plugin-ai-core/). The scaffolders emit typed userland glue
that imports those dependencies directly.

**The chat starter is unauthenticated.** [Protect the chat route](#protect-the-chat-route)
before you make it available to other users.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/plugin-ai` | `./mod.ts` | [Plugin manifest, identifiers, and manifest types](#plugin-manifest-netscriptplugin-ai). |
| `@netscript/plugin-ai/public` | `./src/public/mod.ts` | Curated public manifest surface (alias target of the root). |
| `@netscript/plugin-ai/plugin` | `./src/public/mod.ts` | Plugin manifest and constants (alias of the public surface). |
| `@netscript/plugin-ai/adapter` | `./src/adapter/plugin.ts` | [`NetScriptPlugin` connector](#connector-netscriptplugin-aiadapter) consumed by the CLI (install, resources, doctor). |
| `@netscript/plugin-ai/adapter-cli` | `./cli.ts` | Published CLI entrypoint (`createPluginAdapter(...).toCli()`). |
| `@netscript/plugin-ai/scaffold` | `./scaffold.ts` | Scaffolder protocol entrypoint (`createPluginAdapter(...).toScaffold()`). |
| `@netscript/plugin-ai/contracts` | `./contracts/v1/mod.ts` | Re-export of the [`/v1/ai` contract](#contract-netscriptplugin-aicontracts) owned by `@netscript/plugin-ai-core`. |

## Plugin manifest (`@netscript/plugin-ai`)

The plugin manifest consumed by the NetScript host and its stable identifiers. The manifest is built
with `definePlugin` from `@netscript/plugin`, which also provides `inspectPlugin`. It declares only
its contribution axes (one runtime-config topic and one contract version) and bundles no service or
background processor.

| Symbol | Kind | Value | Description |
| --- | --- | --- | --- |
| `aiPlugin` | const | `PluginManifest` | Plugin manifest for the NetScript AI plugin. |
| `AI_PLUGIN_ID` | const | `"@netscript/plugin-ai"` | Canonical plugin id used across the manifest, connector, and scaffolder. |
| `AI_PLUGIN_VERSION` | const | package version | Plugin version, single-sourced from the package `deno.json`. |
| `AI_WORKSPACE_NAME` | const | `"ai"` | Runtime-config topic name and generated userland workspace directory. |
| `AiPluginManifest` | type alias | `PluginManifest` | Named handle consumers annotate a host plugin list with. |
| `AiPluginId` | type alias | `"@netscript/plugin-ai"` | Literal type of the plugin id. |
| `AiWorkspaceName` | type alias | `"ai"` | Literal type of the workspace name. |

Manifest contributions:

- `type` is `"utility"`, with no contributed `services` and no `backgroundProcessors`.
- `contributions.runtimeConfigTopics` includes the `"ai"` topic.
- `contributions.contractVersions` includes `{ version: "v1", loader: "./contracts/v1/mod.ts" }`.
- `permissions` are `--allow-net`, `--allow-env`, `--allow-read`: the host permissions the
  scaffolded in-process chat route needs to reach a provider, read its API key, and materialize
  durable sessions.

```ts
import { aiPlugin } from "@netscript/plugin-ai";

console.log(aiPlugin.name); // "@netscript/plugin-ai"
console.log(aiPlugin.contributions.runtimeConfigTopics); // includes the "ai" topic
```

## Connector (`@netscript/plugin-ai/adapter`)

The `NetScriptPlugin` connector the CLI drives to install the plugin, add resources and run doctor.
Its install seams are pure data, so a host can preview what an install will emit before writing any
file.

| Symbol | Kind | Description |
| --- | --- | --- |
| `aiAdapterPlugin` | const | The AI `NetScriptPlugin` connector (kind `"ai"`). |
| `aiStarterResources` | const | The ordered starter resources emitted by the default install. |

The connector declares:

| Field | Value |
| --- | --- |
| `install.starterResources` | The six starter scaffolders emitted by a default install (see [scaffolded output](#scaffolded-output)). |
| `install.dependencySpecifier` / `update.targetSpecifier` | An exact `jsr:@netscript/plugin-ai@<release>` specifier derived from package metadata. |
| `install.configParams` | `["AI_MODEL", "ANTHROPIC_API_KEY"]` (see [configuration](#configuration)). |
| `doctor.requiredConfigKeys` | `["ANTHROPIC_API_KEY"]` (see [doctor](#doctor)). |
| `resources` | The add-only resources `tool`, `agent`, and `thread-store`, plus the app-targeted `chat-route` starter. |
| `remove.strategy` / `update.strategy` | `"manifest-only"` / `"dependency"`. |

```ts
import { aiAdapterPlugin } from "@netscript/plugin-ai/adapter";
import { collectInstallArtifacts } from "@netscript/plugin/adapter";

// Paths emitted by the default (in-process) install topology.
for (const artifact of collectInstallArtifacts(aiAdapterPlugin)) {
  console.log(artifact.path); // e.g. "ai/ai.ts", "ai/routes/api/ai/chat-stream.ts"
}

// Add-only and app-targeted resources you can scaffold incrementally.
console.log(aiAdapterPlugin.resources?.map((resource) => resource.name));
// ["tool", "agent", "thread-store", "chat-route"]
```

## Contract (`@netscript/plugin-ai/contracts`)

Re-exports the `/v1/ai` oRPC contract owned by `@netscript/plugin-ai-core/contracts/v1`, so a host
binds the AI plugin against one pinned contract. The chat starter only serves its own POST route.
Use `createAiRouter` and `aiContractV1` from `@netscript/plugin-ai-core` to mount a full router.

Route paths are relative; the `/v1/ai` prefix is applied where the service host mounts the router.

| Procedure | Route | Input schema | Output |
| --- | --- | --- | --- |
| `describe` | `GET /describe` | — | `AiCapabilities` capability document. |
| `chat` | `POST /chat` | `ChatInputSchema` | SSE-framed stream of `ChatChunk` (text, tool-call, tool-result, usage, done, error). |
| `models` | `GET /models` | `ModelsInputSchema` | `ModelsResponse` (available model descriptors). |
| `invokeTool` | `POST /tools/{name}` | `ToolInvokeInputSchema` | `ToolInvokeResponse`. |
| `embed` | `POST /embed` | `EmbedInputSchema` | `EmbedResponse` (embeddings, model, usage). |
| `transcribe` | `POST /transcribe` | `TranscribeInputSchema` | `TranscribeResponse`. |

Key exported symbols; the [`@netscript/plugin-ai-core`](/reference/plugin-ai-core/) reference has
the full surface:

| Symbol | Kind | Description |
| --- | --- | --- |
| `aiContract` / `aiContractV1` | const | The versioned `/v1/ai` oRPC contract handle. |
| `ChatInputSchema` / `ChatChunkSchema` | const | Zod schemas for the streaming chat route IO. |
| `ModelsInputSchema` / `ModelsResponseSchema` | const | Zod schemas for the models route IO. |
| `ToolInvokeInputSchema` / `ToolInvokeResponseSchema` | const | Zod schemas for the tool-invocation route IO. |
| `EmbedInputSchema` / `EmbedResponseSchema` | const | Zod schemas for the embeddings route IO. |
| `TranscribeInputSchema` / `TranscribeResponseSchema` | const | Zod schemas for the transcription route IO. |
| `AiContract` / `AiContractV1` / `AiRouter` | type alias | Contract and router types derived from the contract. |

## MCP servers through service discovery

Add an app-owned MCP server by its Aspire resource name:

```sh
netscript plugin ai mcp add orders --service=orders-mcp --path=/mcp --auth=ORDERS_MCP_TOKEN
```

This creates `ai/mcp/orders.ts` and updates `ai/mcp/registry.ts`. The generated configuration uses
`getServiceUrl` from `@netscript/sdk/discovery` and joins the MCP path with Web `URL`. The endpoint
is resolved when the configuration module loads in the app process, so generation needs no running
server. Configure discovery before importing the registry. For this example, the default endpoint
comes from `services__orders-mcp__http__0`; a missing value throws an error naming the service and
expected variable. There is no fallback port.

Make the consuming app reference the MCP server resource in your Aspire AppHost so that Aspire
injects its endpoint. Your app owns that server, its tools and authorization. `--auth` names an
environment variable containing the Authorization header value (include `Bearer ` if the server
expects bearer authentication); the generated source stores the variable name, not the token. The plugin's scaffold `--mcp` option emits the skill-loader tool and does not create
this app-data MCP server.

| Option | Service mode behavior |
| --- | --- |
| `--service=<name>` | Logical Aspire resource name, using letters, digits and hyphens; starts with a letter. |
| `--path=/mcp` | Defaults to `/mcp`; a root-relative path replaces any path in the discovered base URL. |
| `--protocol=http` | `http` by default; `https` selects `services__<name>__https__0`. |
| `--auth=<ENV>` | Optional existing HTTP token configuration; the value becomes the Authorization header. |

Exactly one of `--service`, `--url` or `--stdio` is required. Empty or valueless flags, invalid
protocols and ambiguous transport selections fail before changing the server file or registry.
`--path` and `--protocol` require service mode. Paths cannot contain an origin, query, fragment,
dot segments, whitespace or encoded separators.

Fixed URLs and stdio commands remain available:

```sh
netscript plugin ai mcp add docs --url=https://docs.example.test/mcp --auth=DOCS_MCP_TOKEN
netscript plugin ai mcp add local --stdio=mcp-local-server
netscript plugin ai mcp list
```

New JSR installs receive the SDK alias through the CLI's plugin import wiring. For an existing
JSR project installed before service mode was added, add the SDK to the root import map before
loading the new config: run `deno add jsr:@netscript/sdk@<version>` from the project root, replacing
`<version>` with the exact NetScript version already used by the project. Local-source projects
resolve the copied SDK workspace member and must not add a published SDK pin.

## Install and variants

Install the plugin into a scaffolded NetScript app. Its `officialSource.canonicalName` is `ai`, so
the bare kind resolves to `@netscript/plugin-ai`:

```bash
netscript plugin install ai
```

The command installs the JSR package, then runs the plugin's scaffolder, which emits the six default
files under `ai/`. The default topology is fully in-process: the generated stream route calls
`@netscript/ai` directly inside your app's Fresh server, with no AI gateway or network hop.

### Variants

The plugin defines three install shapes:

| Variant | Intended effect | Status |
| --- | --- | --- |
| _default_ | Emit the six in-process starter files under `ai/`. | Wired. |
| `--persist-threads` | Also scaffold `ai/thread-store.ts` (a `Deno.Kv`-backed thread store). | Available as the `thread-store` adapter resource; not a public install flag. |
| `--mcp` | Scaffold the skill-loader tool. | Separate from MCP server client configuration above. |

> [!WARNING]
> `netscript plugin install` does not forward plugin-specific install flags, so `--persist-threads`
> is not a wired CLI flag. The scaffold protocol's `--mcp` option emits only the skill-loader tool.
> Get the thread store from the adapter
> resource layer (`threadStoreResource`) as described in [add-only and app-targeted resources](#add-only-and-app-targeted-resources).

The thread-store scaffolder is an add-only adapter resource rather than part of the default install
set, so an app that does not want durable threads never receives a bundled store.

### Add-only and app-targeted resources

The connector exposes four adapter resources:

| Resource | Artifact | Purpose |
| --- | --- | --- |
| `tool` | `ai/tools/<id>.ts` | A Standard-Schema AI tool over `@netscript/ai/tools`. |
| `agent` | `ai/agents/<id>.ts` | A bounded agent loop over `@netscript/ai/agent`. |
| `thread-store` | `ai/thread-store.ts` | An opt-in `Deno.Kv`-backed durable-thread store (`--persist-threads`). |
| `chat-route` | `<app>/routes/chat.tsx`, `<app>/islands/ChatIsland.tsx`, `<app>/routes/api/ai/chat-stream.ts`, `<app>/components/ui/chat-markdown.tsx` | App-owned frontend chat starter (`chatRouteResource`, `target: 'frontend'`) landed via `netscript plugin resource add ai chat-route --app <target>`. |

`tool` and `agent` derive their file and exported-symbol names from a user-supplied id via the shared
`fileStem` / `exportStem` helpers, so `summarize` emits `ai/tools/summarize.ts` exporting
`summarizeTool`, and `researcher` emits `ai/agents/researcher.ts` exporting
`createResearcherAgent`. `thread-store` writes the fixed `ai/thread-store.ts` module, and
`chat-route` lands the fixed multi-file chat route, island, stream handler, and markdown renderer
into the target frontend application.

## Configuration

The connector records two config params at install time (`install.configParams`):

| Key | Required | Read by | Notes |
| --- | --- | --- | --- |
| `ANTHROPIC_API_KEY` | Yes | `@netscript/ai`'s Anthropic provider (self-registered by the `@netscript/ai/anthropic` side-effect import). | Enforced by `netscript plugin doctor` — see below. |
| `AI_MODEL` | No | App-owned `ai/models.ts` (the starter pins model refs directly). | Recorded as a config param; the generated `models.ts` resolves `provider:model-id` refs and can read this key if you wire it. |

The scaffolded runtime resolves models by `provider:model-id` ref (for example
`anthropic:claude-sonnet-4-5`), which `@netscript/ai`'s `getModel` resolves against the
self-registered provider. The starter `ai/models.ts` is app-owned; edit it to pin the providers and
models your app uses.

## Doctor

`netscript plugin doctor <pkg>` dispatches the `doctor` verb to the plugin's published CLI, which
runs the core-owned doctor algorithm against the connector's `doctor.requiredConfigKeys`. For the
AI plugin that is `ANTHROPIC_API_KEY`, producing a single config check:

| Check name | Passes when | Failure message |
| --- | --- | --- |
| `config:ANTHROPIC_API_KEY` | `ANTHROPIC_API_KEY` is present in the resolved app config. | `Missing config key ANTHROPIC_API_KEY` |

An empty config reports `ok: false` with the missing-key message; a config carrying the key reports
`ok: true`.

## Scaffolded output

`netscript plugin install ai` emits these app-owned files under `ai/`, in this order. Every file is
yours: the scaffolder writes a typed wrapper importing the installed dependency, never a copy of
framework source.

| File | Scaffolder | Purpose |
| --- | --- | --- |
| `ai/models.ts` | `modelsScaffolder` | Provider ids + `provider:model-id` refs (edit freely). |
| `ai/ai.ts` | `barrelScaffolder` | Composition root: wires `@netscript/ai` once and re-exports the client, model resolver, and tool registry. |
| `ai/tools/echo.ts` | `toolResource` | Starter Standard-Schema tool over `@netscript/ai/tools`. |
| `ai/agents/assistant.ts` | `agentResource` | Starter bounded agent loop over `@netscript/ai/agent`. |
| `ai/routes/chat.tsx` | `chatRouteScaffolder` | Thin Fresh chat page route mounting `ChatIsland`. |
| `ai/islands/ChatIsland.tsx` | `chatRouteScaffolder` | Hydrated chat island posting `{ message }` to `/api/ai/chat-stream` and rendering streamed SSE chunks (works without `@netscript/plugin-streams`). |
| `ai/routes/api/ai/chat-stream.ts` | `chatRouteScaffolder` | In-process POST API route: validates `{ message, model?, a2ui?, screen? }`, runs the workspace agent loop directly (no HTTP forwarding and no streams service required), streams `AgentChunk` SSE frames. |
| `ai/components/ui/chat-markdown.tsx` | `chatRouteScaffolder` | Self-contained app-owned Markdown renderer used by `ChatIsland`. |

The opt-in thread store adds one more file:

| File | Scaffolder | Purpose |
| --- | --- | --- |
| `ai/thread-store.ts` | `threadStoreScaffolder` | App-owned `ThreadStore` port + starter `Deno.Kv` store (opt-in). |

```tree
ai/
├── ai.ts                            # composition root: ai(), chatModel(), aiTools
├── models.ts                        # AI_PROVIDERS, AI_MODELS, DEFAULT_CHAT_MODEL
├── components/ui/
│   └── chat-markdown.tsx            # app-owned Markdown renderer for chat replies
├── islands/
│   └── ChatIsland.tsx               # hydrated chat island (posts to /api/ai/chat-stream)
├── routes/
│   ├── chat.tsx                     # thin Fresh page route mounting ChatIsland
│   └── api/ai/chat-stream.ts        # in-process POST SSE handler + createAiRouter(...) for /v1/ai
├── tools/
│   └── echo.ts                      # starter defineAiTool
├── agents/
│   └── assistant.ts                 # starter createAgentLoop factory
└── thread-store.ts                  # opt-in Deno.Kv ThreadStore (--persist-threads)
```

### Runtime registries

`scaffold.runtime.json` declares two generated registries that compiled runtimes use to statically
import app-owned tools and agents:

| Registry kind | Source directory | Generated path | Item type |
| --- | --- | --- | --- |
| `ai-tools` | `ai/tools` | `.netscript/generated/plugin-ai/tools.registry.ts` | `AiToolDefinition` (`@netscript/ai/tools`) |
| `ai-agents` | `ai/agents` | `.netscript/generated/plugin-ai/agents.registry.ts` | `AgentLoop` (`@netscript/ai/agent`) |

## Examples

### Compose the runtime and stream a reply

The generated `ai/ai.ts` wires `@netscript/ai` once and re-exports the client, model resolver, and
tool registry. The starter agent and chat route build on it:

```ts
import { createAgentLoop, slidingWindowHistory } from "@netscript/ai/agent";
import { ai, chatModelId, DEFAULT_CHAT_MODEL } from "./ai.ts";

const loop = createAgentLoop({
  modelProvider: ai().getModelProvider(),
  history: slidingWindowHistory({ maxMessages: 32 }),
  tools: ai().tools,
});

for await (const chunk of loop.run({
  model: chatModelId(DEFAULT_CHAT_MODEL),
  messages: [{ role: "user", content: "Summarize the release notes." }],
  system: "You are the assistant. Be concise and precise.",
})) {
  // stream text/tool chunks to the client
}
```

### Cancellable in-process chat route

The generated `routes/api/ai/chat-stream.ts` (landed under `<app>/routes/api/ai/chat-stream.ts` by
`netscript plugin resource add ai chat-route --app <target>`, or `ai/routes/api/ai/chat-stream.ts`
during headless install) runs the workspace agent loop directly inside the Fresh server with no
HTTP gateway hop and no `@netscript/plugin-streams` requirement. The route accepts a single turn in the form
`{ message: { role: "user", text }, model? }`. The island displays earlier turns locally.
The server sends only the current prompt to the agent. It ignores extra transcript fields and
keeps no session history. A request over 64 KiB returns HTTP 413 before JSON parsing.
Choose a `provider:model-id` from `AI_MODELS` in `ai/models.ts`. The starter uses one provider.
If you omit the model, request an unknown model or choose another provider, it uses
`DEFAULT_CHAT_MODEL`. Cancelling the response stream stops the agent loop.

The route also accepts `a2ui`, the A2UI capabilities of the client's renderer, and `screen`, a name
of 1 to 128 characters. Invalid values return HTTP 400. Both fields have an effect only when the
workspace has an `ai/a2ui.ts` that exports `resolveA2uiOutput({ request, screen })`. The route then
wraps the agent with `withA2uiOutput` and streams `a2ui-message` and `a2ui-stream-status` frames.
Without `ai/a2ui.ts` or without `a2ui` in the request, the client gets text.
[A2UI in the scaffolded chat route](/ai/a2ui/#a2ui-in-the-scaffolded-chat-route) has the file.

### Protect the chat route

**The starter is unauthenticated.** Anyone who can reach it can spend your provider budget and
invoke the tools you register. Install `@netscript/plugin-auth` and configure
[browser sign-in](/identity-access/auth/) before exposing the route. For an app under
`apps/web`, replace the generated handler in `routes/api/ai/chat-stream.ts` with this guard.
Set `APP_ORIGIN` to your public origin, including the scheme and port.

```ts
import { handleBrowserAuth } from "../../../../../auth/bff.ts";

export async function handler({ req }: ChatStreamRouteContext): Promise<Response> {
  if (req.headers.get("origin") !== Deno.env.get("APP_ORIGIN")) {
    return new Response("Forbidden", { status: 403 });
  }
  const lookup = new Request(req.url, { headers: req.headers });
  const session = await handleBrowserAuth(lookup, "session");
  if (!session.ok) return session;
  if ((await session.json()).authenticated !== true) {
    return new Response("Sign in first", { status: 401 });
  }
  return handleChatRequest(req);
}
```

When a workspace import fails, inspect the server logs. Run `netscript plugin ai sync` from
the project root to rebuild the agent and tool registries under `.netscript/generated/plugin-ai/`.
It preserves your edits under `ai/`.

The generated chat island (`islands/ChatIsland.tsx`, mounted by `routes/chat.tsx`) posts
`{ message: { role: "user", text } }` directly to `/api/ai/chat-stream`,
streams SSE `text`/`error`/`done` frames into `ChatMarkdown`, and shows a **Stop** button while
streaming that aborts the in-flight request. No streams environment variables are required at
startup. If you later want multi-tab durable replay sessions backed by `@netscript/plugin-streams`,
upgrade the route and island with `@netscript/fresh/ai` following
[Build a durable chat](/ai/how-to/build-a-durable-chat/).

### Define an app-owned tool

`netscript plugin ai add tool summarize` (or the `tool` adapter resource) emits a thin
Standard-Schema tool over `@netscript/ai/tools`:

```ts
import { defineAiTool } from "@netscript/ai/tools";

export const summarizeTool = defineAiTool("summarize")
  .describe("Describe what summarize does so the model knows when to call it.")
  .parameters({
    type: "object",
    properties: { query: { type: "string", description: "The primary input for summarize." } },
    required: ["query"],
  })
  .input(/* Standard-Schema validator */)
  .server(({ query }) => {
    // App-owned business logic.
    return { ok: true, echo: query };
  });
```

## Related guides

- [MCP client & Aspire MCP discovery](/ai/mcp/#discover-mcp-servers-through-aspire)
- [Durable chat](/ai/durable-chat/)
