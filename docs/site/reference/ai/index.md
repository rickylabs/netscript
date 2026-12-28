---
layout: layouts/base.vto
title: "@netscript/ai"
---

# `@netscript/ai`

The provider-agnostic AI engine core for NetScript: a composition root, a global model registry, the
domain vocabulary and capability ports for chat, embeddings, vision, tools, agents and MCP, and
opt-in provider adapters. Use it to call language models from NetScript code without binding to one
provider SDK.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/ai` | `./mod.ts` | [Composition root](#composition-root-and-model-registry-netscriptai) (`createAiRuntime` / `getAiRuntime`) and the model registry accessors. |
| `@netscript/ai/contracts` | `./src/contracts/mod.ts` | [Domain vocabulary](#domain-contracts-netscriptaicontracts): messages, content parts, model identity, agent chunks, usage, errors. |
| `@netscript/ai/ports` | `./src/ports/mod.ts` | [Capability port interfaces](#capability-ports-netscriptaiports), their no-op/unconfigured defaults, and the provider registries. |
| `@netscript/ai/skills` | `./src/skills/mod.ts` | [Validated Agent Skills](/reference/ai/skills/) parsing, loading, tag and semantic matching, and an in-memory content source. |
| `@netscript/ai/a2ui` | `./src/a2ui/mod.ts` | [A2UI v1.0 protocol core](#a2ui-v10-protocol-core-netscriptaia2ui): wire schemas, atomic surface store, Basic Catalog functions, and security guards. |
| `@netscript/ai/a2ui/inference` | `./src/a2ui/inference/mod.ts` | [A2UI inference formats](#a2ui-inference-formats-netscriptaia2uiinference): the contract of a format, the response stream, the catalog checks, and the error class. |
| `@netscript/ai/a2ui/express` | `./src/a2ui/express/mod.ts` | [A2UI Express streaming](#a2ui-express-streaming-netscriptaia2uiexpress): zero-dependency `Express.g4` parser, compiler, decompiler, prompt generator, and `openA2uiStream`. |
| `@netscript/ai/a2ui/decision` | `./src/a2ui/decision/mod.ts` | [A2UI screens and decision models](#a2ui-screens-and-decision-models-netscriptaia2uidecision): known screens with typed slots, their inference format, and a router. |
| `@netscript/ai/a2ui/elemental` | `./src/a2ui/elemental/mod.ts` | [A2UI Elemental](#a2ui-elemental-experimental-netscriptaia2uielemental): experimental compiler and decompiler for elements in the style of HTML. |
| `@netscript/ai/a2ui/agent` | `./src/a2ui/agent/mod.ts` | [A2UI from an agent](#a2ui-from-an-agent-netscriptaia2uiagent): `withA2uiOutput` and the negotiation of catalogs. |
| `@netscript/ai/a2ui/macros` | `./src/a2ui/macros/mod.ts` | [A2UI TypeScript macros](#a2ui-typescript-macros-netscriptaia2uimacros): design-system-agnostic `defineA2uiMacro`, Basic Catalog builders, and transactional `createA2uiMacroExpander`. |
| `@netscript/ai/a2ui/mcp` | `./src/a2ui/mcp/mod.ts` | [A2UI MCP Catalog & A2UI-over-MCP](#a2ui-mcp-catalog-netscriptaia2uimcp): `McpApp`, `callMcpTool`, pure-TS JMESPath `transformData`, `regexCapture`, and `application/a2ui+json` resource helpers. |
| `@netscript/ai/mcp-apps` | `./src/mcp-apps/mod.ts` | [MCP Apps protocol & security](#mcp-apps-netscriptaimcp-apps): `io.modelcontextprotocol/ui` types, visibility enforcement, Proxy/Guest CSP builders, and pre-serialization bridge guards. |
| `@netscript/ai/anthropic` | `./anthropic.ts` | [Anthropic model provider](#netscriptaianthropic) (wraps `@tanstack/ai-anthropic`). |
| `@netscript/ai/openai-compatible` | `./openai-compatible.ts` | [OpenAI-compatible model provider](#netscriptaiopenai-compatible) (any base URL / key / model list). |
| `@netscript/ai/openrouter` | `./openrouter.ts` | [OpenRouter model provider](#netscriptaiopenrouter) with reasoning-effort passthrough. |
| `@netscript/ai/ollama` | `./ollama.ts` | [Local Ollama model provider](#netscriptaiollama) with a reachability preflight. |
| `@netscript/ai/openai-embeddings` | `./openai-embeddings.ts` | [OpenAI-compatible embeddings and vision provider](#netscriptaiopenai-embeddings). |
| `@netscript/ai/tools` | `./tools.ts` | [Standard Schema tool definitions](#tools-netscriptaitools), in-memory registry, and the `render_ui` wire contract. |
| `@netscript/ai/agent` | `./agent.ts` | The [agent loop](#agent-loop-netscriptaiagent), typestate, and history strategies. |
| `@netscript/ai/mcp` | `./mcp.ts` | [MCP transports](#mcp-netscriptaimcp) (stdio, Streamable-HTTP), auth modes, and tool registration. |
| `@netscript/ai/testing` | `./src/testing/mod.ts` | [Deterministic fakes](#testing-netscriptaitesting) for downstream unit tests. |

The root entrypoint has no `@netscript/*` runtime dependency and pulls no provider SDK into the
module graph. Each provider adapter lives on its own sub-path and registers itself in the shared
registry when imported, so you choose providers with side-effect imports and only those SDKs enter
the graph:

```ts
import "@netscript/ai/anthropic"; // self-registers the 'anthropic' provider
import { getModel } from "@netscript/ai";

const handle = await getModel("anthropic:claude-sonnet-5-5");
```

## Composition root and model registry (`@netscript/ai`)

The composition root plus the model-registry accessors. Model providers are resolved through a
module-level registry, not stored on the runtime, so provider packages register independently of
runtime construction.

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `createAiRuntime` | function | `createAiRuntime(config?: AiRuntimeConfig): AiRuntime` | Compose a runtime, defaulting every unspecified port. Pure wiring — no IO, no global mutation. |
| `getAiRuntime` | function | `getAiRuntime(config?: AiRuntimeConfig): AiRuntime` | Lazy process singleton (shaped like `@netscript/kv`'s `getKv()`); config is used only on first call. |
| `isAiRuntimeInitialized` | function | `isAiRuntimeInitialized(): boolean` | Whether the singleton has been constructed. |
| `resetAiRuntime` | function | `resetAiRuntime(): void` | Clear the singleton (test isolation). |
| `registerModelProvider` | function | `registerModelProvider(id, factory): void` | Register a provider factory under an id (re-registering overwrites). |
| `getModelProvider` | function | `getModelProvider(id, config?): ModelProviderPort` | Resolve a fresh provider instance, or throw `ModelProviderNotFoundError`. |
| `getModel` | function | `getModel(ref: ModelRef, config?): Promise<ModelHandle>` | Resolve a `"<provider>:<model>"` ref (or `ModelSelector`) end-to-end. |
| `listModelProviders` | function | `listModelProviders(): readonly string[]` | Ids of all currently-registered providers. |
| `resetModelRegistry` | function | `resetModelRegistry(): void` | Clear the provider registry (test isolation). |
| `getEmbeddingProvider` / `getVisionProvider` | function | `(id, config?) => …ProviderPort` | Resolve a registered embedding / vision provider. |
| `registerEmbeddingProvider` / `registerVisionProvider` | function | `(id, factory) => void` | Register an embedding / vision provider factory. |
| `listEmbeddingProviders` / `listVisionProviders` | function | `() => readonly string[]` | Ids of registered embedding / vision providers. |
| `resetEmbeddingRegistry` / `resetVisionRegistry` | function | `() => void` | Clear the embedding / vision registries (test isolation). |
| `AiRuntime` | interface | - | Composed runtime: resolved ports plus `getModelProvider` / `getModel` bound to the default provider. |
| `AiRuntimeConfig` | interface | - | Optional ports injected into `createAiRuntime`; each omitted capability falls back to its default. |
| `ModelProviderPort` | interface | - | A concrete model backend (`listModels` / `getModel` / `supports` / optional `createChatClient`). |
| `ModelProviderConfig` | type alias | `Readonly<Record<string, unknown>>` | Opaque, provider-defined config bag passed to a provider factory. |
| `ModelHandle` / `ModelRef` | type alias | - | Resolved model (descriptor + provider id) and its `"<provider>:<model>"`-or-selector reference. |
| `AiError` | class | - | Base error for the AI stack. |
| `AiNotConfiguredError` | class | - | Thrown when a capability/provider is used without required configuration. |
| `ModelProviderNotFoundError` | class | - | Thrown when a ref names an unregistered provider id. |
| `withRetryingChatClient` | function | `withRetryingChatClient(client, policy): ChatClientPort` | Wrap a chat client with opt-in rate-limit retries. |
| `withRetryingEmbeddingProvider` | function | `withRetryingEmbeddingProvider(provider, policy): EmbeddingProviderPort` | Wrap an embedding provider with opt-in rate-limit retries. |
| `AiRetryPolicy` | interface | - | Opt-in retry config (maxAttempts, delays, factor, classifiers). |

### Runtime capability ports and their defaults

`createAiRuntime` injects each capability port, defaulting any omitted field to a no-op or a
throwing "unconfigured" port. Model providers are not on the runtime; they are resolved from the
global registry.

| `AiRuntimeConfig` field | Port | Default when omitted |
| --- | --- | --- |
| `telemetry` | `TelemetryPort` | No-op (`createNoopTelemetryPort`). |
| `tools` | `ToolRegistryPort` | No-op (`createNoopToolRegistry`). |
| `embeddings` | `EmbeddingProviderPort` | Throwing unconfigured port. |
| `vision` | `VisionProviderPort` | Throwing unconfigured port. |
| `mcp` | `McpTransportPort` | Throwing unconfigured port. |
| `skills` | `SkillLoaderPort` | No-op returning no skills. |
| `agentLoop` | `AgentLoopPort` | Throwing unconfigured port. |
| `memory` | `AgentMemoryPort` | No-op store. |
| `defaultModelProvider` | `string` | Unset — `getModelProvider()` then requires an explicit id. |

## Domain contracts (`@netscript/ai/contracts`)

The provider-neutral vocabulary. The table lists the primary surface; `deno doc` on the module lists
everything.

| Group | Symbols |
| --- | --- |
| Messages | `Message`, `MessageRole`, `MessageContent`, `ThinkingBlock`, `ContentPart`, `TextContentPart`, `ImageContentPart`, `AudioContentPart`, `VideoContentPart`, `DocumentContentPart`, `ContentModality`, `ContentSource`, `DataContentSource`, `UrlContentSource` |
| Model identity | `ModelId`, `ModelDescriptor`, `ModelCapabilities`, `ModelSelector`, `ModelRef`, `ModelHandle` |
| Agent stream chunks | `AgentChunk`, `AgentChunkType`, `TextChunk`, `ReasoningChunk`, `ToolCallChunk`, `ToolResultChunk`, `A2uiMessageChunk`, `A2uiStreamStatusChunk`, `McpAppResourceChunk`, `MessageChunk`, `UsageChunk`, `ErrorChunk`, `DoneChunk` |
| Tools | `ToolDescriptor`, `ToolParameters`, `ToolCall`, `ToolResult`, `ToolCallState`, `ToolResultState`, `ToolInputIssue`, `JsonSchema`, `RenderUiToolDescriptor`, `RenderUiResult`, `UiResource` |
| Generation options | `GenerationOptions`, `ReasoningEffort`, `ReasoningConfig`, `ReasoningOption`, `ToolChoice`, `PromptCacheRetention`, `PromptCacheOptions`, `resolveGenerationReasoning` |
| Usage | `Usage`, `BilledUsage`, `UsageCostBreakdown`, `PromptTokensDetails`, `CompletionTokensDetails`, `ProviderUsageDetails` |
| Request context | `RequestContext` — opaque, request-local app state a run carries. Reaches middleware and tool handlers; never a provider wire request. |
| Errors | `AiError`, `AiNotConfiguredError`, `InvalidModelRefError`, `ModelProviderNotFoundError`, `ToolNotFoundError`, `ToolInputValidationError` |

## Capability ports (`@netscript/ai/ports`)

The capability seams the engine is programmed against, their default implementations, and the
model, embedding and vision registries. Primary surface:

| Group | Symbols |
| --- | --- |
| Model registry | `registerModelProvider`, `getModelProvider`, `getModel`, `parseModelRef`, `listModelProviders`, `isModelProviderRegistered`, `resetModelRegistry`, `ModelProviderPort`, `ModelProviderFactory`, `ModelProviderConfig` |
| Embedding / vision registries | `registerEmbeddingProvider`, `getEmbeddingProvider`, `listEmbeddingProviders`, `isEmbeddingProviderRegistered`, `resetEmbeddingRegistry`, `registerVisionProvider`, `getVisionProvider`, `listVisionProviders`, `isVisionProviderRegistered`, `resetVisionRegistry` |
| Chat | `ChatClientPort`, `ChatModelProviderPort`, `ChatClientRequest` (incl. `threadId` and provider-invisible `context`), `ChatClientCallOptions`, `ChatClientEvent`, `ChatTextEvent`, `ChatToolCallEvent`, `ChatFinishEvent`, `ChatErrorEvent`, `ChatFinishReason` |
| Embeddings / vision | `EmbeddingProviderPort`, `EmbeddingCallOptions`, `EmbeddingResponse`, `VisionProviderPort`, `VisionCallOptions`, `VisionResponse` |
| Agent | `AgentLoopPort`, `AgentLoopInput` (incl. `threadId` and provider-invisible `context`), `AgentLoopOptions`, `AgentMemoryPort`, `MemoryRecord`, `RecallQuery`, `RecallResult` |
| Tools / skills / telemetry | `ToolRegistryPort`, `ToolHandler`, `ToolInvocationOptions`, `SkillLoaderPort`, `SkillDescriptor`, `TelemetryPort`, `TelemetrySpan`, `TelemetryAttributes`, `TelemetryAttributeValue` |
| MCP | `McpTransportPort`, `McpTransportKind`, `McpConnectorConfig`, `McpClientConnection`, `McpConnectOptions`, `McpConnectionState`, `McpAuthConfig`, `McpAuthMode`, `McpToolRegistry`, `McpToolDescriptor`, `McpToolResult` |
| Retrieval | `RetrieverPort`, `RetrievalResult`, `CitationProvenance`, `CitationSpan`, `RetrievalMatchKind`, `RETRIEVAL_MATCH_KINDS` |
| Reachability | `ReachabilityPort`, `ReachabilityCheckOptions`, `ReachabilityResult`, `createAssumeReachablePort` |
| Default factories | `createNoopTelemetryPort`, `createNoopToolRegistry`, `createNoopSkillLoader`, `createNoopAgentMemory`, `createUnconfiguredAgentLoop`, `createUnconfiguredEmbeddingProvider`, `createUnconfiguredVisionProvider`, `createUnconfiguredMcpTransport` |

## Model providers

Each provider lives on its own sub-path. Importing it registers the provider under its stable id
and re-exports the adapter class and config type for direct construction. Chat adapters translate
the wrapped SDK to the owned chat vocabulary, so no provider-SDK type escapes the public surface,
and support per-turn cancellation through the chat client's `stream(_, { signal })` option.

### `@netscript/ai/anthropic`

Registry id `"anthropic"`. Wraps `@tanstack/ai-anthropic`; the model catalog is taken verbatim
from the wrapped package's `ANTHROPIC_MODELS`.

| Symbol | Kind | Description |
| --- | --- | --- |
| `AnthropicModelProvider` | class | `ModelProviderPort` backed by `@tanstack/ai-anthropic`. |
| `ANTHROPIC_PROVIDER_ID` | const | `"anthropic"`. |
| `AnthropicModelProviderConfig` | interface | Provider configuration (below). |

| Config field | Type | Default |
| --- | --- | --- |
| `apiKey` | `string` | Explicit request/provider credentials win. Otherwise checks `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_OAUTH_TOKEN`, then `ANTHROPIC_API_KEY` when a turn starts. |
| `baseURL` | `string` | Anthropic default (override to route through a gateway/proxy). |
| `models` | `readonly string[]` | Optional explicit additive API model IDs merged with `ANTHROPIC_MODELS`. |
| `maxRetries` | `number` | SDK retry count (`0` when `withRetryingChatClient` owns retries). |

### `@netscript/ai/openai-compatible`

Registry id `"openai-compatible"`. Wraps `@tanstack/ai-openai/compatible` for any endpoint that
speaks the OpenAI wire (its own base URL, key, and model list).

| Symbol | Kind | Description |
| --- | --- | --- |
| `OpenAiCompatibleModelProvider` | class | `ModelProviderPort` backed by `@tanstack/ai-openai/compatible`. |
| `OPENAI_COMPATIBLE_PROVIDER_ID` | const | `"openai-compatible"`. |
| `OpenAiCompatibleModelProviderConfig` | interface | Provider configuration (below). |
| `OpenAiCompatibleApi` | type alias | `"chat-completions" \| "responses"`. |

| Config field | Type | Default |
| --- | --- | --- |
| `baseURL` | `string` | Required to construct a client (e.g. `https://api.deepseek.com/v1`). |
| `apiKey` | `string` | Required to construct a client. No environment fallback — pass it yourself. |
| `models` | `readonly string[]` | Empty; when unset the provider is optimistic (`supports` returns `true`). |
| `api` | `OpenAiCompatibleApi` | `"chat-completions"`. |
| `name` | `string` | `"openai-compatible"`. |
| `maxRetries` | `number` | SDK retry count (`0` when `withRetryingChatClient` owns retries). |
| `promptCacheKey` | `boolean` | `false`. Set `true` to send `prompt_cache_key` (from `promptCache.key` or `threadId`) and `prompt_cache_retention`. |
| `replayReasoningAs` | `string` | Unset. Set e.g. `"reasoning_content"` to replay thinking across tool turns on Chat Completions endpoints. |

When `baseURL` or `apiKey` is missing, `createChatClient` throws `AiNotConfiguredError` (the
provider still lists and reports its configured `models`).

### `@netscript/ai/openrouter`

Registry id `"openrouter"`. Reuses the OpenAI-compatible transport pinned to OpenRouter, with the
one wire divergence being reasoning: OpenRouter expects a top-level `reasoning: { effort }` object.

| Symbol | Kind | Description |
| --- | --- | --- |
| `OpenRouterModelProvider` | class | `ModelProviderPort` pinned to the OpenRouter endpoint. |
| `OPENROUTER_PROVIDER_ID` | const | `"openrouter"`. |
| `DEFAULT_OPENROUTER_BASE_URL` | const | `"https://openrouter.ai/api/v1"`. |
| `OPENROUTER_API_KEY_ENV` | const | `"OPENROUTER_API_KEY"` — the env var read when `apiKey` is omitted. |
| `openRouterReasoningModelOptions` | function | Pure normalizer: `ReasoningEffort` → `{ reasoning: { effort } }` (or `undefined`). |
| `OpenRouterModelProviderConfig` | interface | Provider configuration (below). |
| `ReasoningEffort` | type alias | `"off" \| "minimal" \| "low" \| "medium" \| "high" \| "xhigh" \| "max"`. |

| Config field | Type | Default |
| --- | --- | --- |
| `apiKey` | `string` | Falls back to the `OPENROUTER_API_KEY` environment variable. `createChatClient` throws `AiNotConfiguredError` when neither is present. |
| `baseURL` | `string` | Falls back to the OpenRouter gateway URL (above). |
| `models` | `readonly string[]` | List of models to advertise via `listModels` / `supports` (none by default). |

### `@netscript/ai/ollama`

Registry id `"ollama"`. Reuses the OpenAI-compatible transport pinned to a local Ollama daemon at
`{host}/v1`, with a reachability preflight and a placeholder key (Ollama ignores authorization).

| Symbol | Kind | Description |
| --- | --- | --- |
| `OllamaModelProvider` | class | `ModelProviderPort` for a local Ollama daemon; exposes `checkReachable()`. |
| `OLLAMA_PROVIDER_ID` | const | `"ollama"`. |
| `DEFAULT_OLLAMA_HOST` | const | `"http://localhost:11434"`. |
| `createHttpReachabilityPort` / `HttpReachabilityAdapter` | function / class | Fetch-backed probe of `GET {host}/api/tags`. |
| `DEFAULT_REACHABILITY_PATH` | const | Default probe path. |
| `createAssumeReachablePort` | function | A port that reports reachable without probing (tests). |
| `OllamaModelProviderConfig` | interface | Provider configuration (below). |
| `ReachabilityPort` / `ReachabilityCheckOptions` / `ReachabilityResult` | interface | Reachability seam and its non-throwing result. |

| Config field | Type | Default |
| --- | --- | --- |
| `host` | `string` | `http://localhost:11434`. |
| `models` | `readonly string[]` | Empty; optimistic `supports` when unset. |
| `reachability` | `ReachabilityPort` | Fetch-backed probe of `GET {host}/api/tags`. |
| `fetch` | `typeof fetch` | Global `fetch` (override for the default probe in tests). |

### `@netscript/ai/openai-embeddings`

Registry id `"openai-embeddings"`, registered for **both** the embedding and vision capabilities.
Speaks the OpenAI-compatible HTTP API directly with Web `fetch` (no provider SDK).

| Symbol | Kind | Description |
| --- | --- | --- |
| `OpenAiEmbeddingsProvider` | class | Implements `EmbeddingProviderPort` (`embed`) and `VisionProviderPort` (`analyze`). |
| `OPENAI_EMBEDDINGS_PROVIDER_ID` | const | `"openai-embeddings"`. |
| `DEFAULT_OPENAI_EMBEDDING_MODEL` | const | `"text-embedding-3-small"`. |
| `DEFAULT_OPENAI_VISION_MODEL` | const | `"gpt-4o-mini"`. |
| `OpenAiEmbeddingsProviderConfig` | interface | Provider configuration (below). |

| Config field | Type | Default |
| --- | --- | --- |
| `apiKey` | `string` | Required; sent as a bearer token. No environment fallback. `embed` / `analyze` throw `AiNotConfiguredError` when absent. |
| `baseURL` | `string` | `https://api.openai.com/v1`. |
| `embeddingModel` | `string` | `text-embedding-3-small`. |
| `visionModel` | `string` | `gpt-4o-mini`. |
| `fetch` | `typeof fetch` | Global `fetch` (override in tests). |

## Tools (`@netscript/ai/tools`)

Define server-executable or client-deferred tools, validate their input with any Standard Schema
(zod, valibot, arktype or hand-written), and dispatch them through an in-memory registry that
satisfies `ToolRegistryPort`. The core adds no schema DSL and takes no `@netscript/*` dependency.

| Symbol | Kind | Description |
| --- | --- | --- |
| `defineAiTool` | function | Start a tool definition chain (`.parameters(...).input(schema).server(handler)`). |
| `createToolRegistry` | function | Build an in-memory registry from tool definitions. |
| `renderUiTool` | const | Built-in `render_ui` wire contract (input schema + metadata only, no renderer). |
| `AiToolRegistry` | interface | Registry surface extending `ToolRegistryPort`. |
| `AiToolBuilder` / `AiToolBuilderWithInput` | interface | Typestate builder surfaces. |
| `AiToolDefinition` | interface | A defined tool (input/output typed). |
| `AiToolExecutionResult` | interface | Result of a dispatch (`output`, or `deferred` for client tools). |
| `AiToolInvocationContext` | interface | Context passed to a server handler. Its `metadata` carries the run's `RequestContext` when dispatched through the agent loop. |
| `AiToolServerHandler` | type alias | The server execution function. |
| `AiToolExecutionKind` | type alias | `"server" \| "client"`. |
| `RenderUiToolInput` | interface | Input shape of the `render_ui` contract. |
| `ToolInputValidationError` | class | Thrown when a tool's input fails schema validation. |

## Agent loop (`@netscript/ai/agent`)

The agent loop drives a bounded, cancellable model/tool interaction and emits `AgentChunk`s. It
receives its collaborators by factory injection, so importing this sub-path pulls no provider SDK.

| Symbol | Kind | Description |
| --- | --- | --- |
| `createAgentLoop` | function | Construct a loop from `AgentLoopDeps` (a `ChatModelProviderPort`, a `ToolRegistryPort`, an optional history strategy). |
| `DEFAULT_MAX_STEPS` | const | Default step ceiling for a run. |
| `slidingWindowHistory` | function | A `HistoryStrategy` that keeps the last N messages. |
| `DEFAULT_HISTORY_WINDOW` | const | Default window used by `slidingWindowHistory`. |
| `SlidingWindowOptions` | interface | `{ maxMessages }` for the sliding-window strategy. |
| `tokenBudgetHistory` | function | A `HistoryStrategy` that keeps system messages and truncates older messages by token budget. |
| `TokenBudgetHistoryOptions` | interface | `{ budget, estimator }` for the token-budget strategy. |
| `TokenEstimator` | type alias | Estimator signature: `(message: Readonly<Message>) => number`. |
| `HistoryStrategy` | interface | History-trimming seam. |
| `isTerminalState` | function | Narrow an `AgentLoopState` to a terminal state. |
| `AgentLoopState` | type alias | `"idle" \| "running" \| "awaiting-tool" \| "done" \| "aborted" \| "errored"`. |
| `TerminalAgentLoopState` | type alias | `"done" \| "aborted" \| "errored"`. |
| `AgentMaxStepsExceededError` | class | Thrown when a run exceeds its step ceiling. |

The subpath also re-exports the seams the loop is programmed against (`AgentLoopPort`,
`ChatClientPort` / `ChatModelProviderPort` and their event types, `ToolRegistryPort`), so it is a
self-contained wiring surface.

## MCP (`@netscript/ai/mcp`)

MCP transport adapters, raw Streamable-HTTP connector, multi-server pooling, delegated per-call
context, and tool registration:

| Symbol | Kind | Description |
| --- | --- | --- |
| `createMcpTransport` | function | Build a transport from `McpTransportConfig` (`kind: "stdio"` or `"streamable-http"`). |
| `createRawHttpMcpConnector` | function | Raw Streamable-HTTP JSON-RPC 2.0 connector preserving `_meta`, `structuredContent`, `contentBlocks`, `resources/list`, `resources/read`, and `2025-11-25` / `2026-07-28` negotiation. |
| `createMcpTransportPool` / `McpTransportPool` | function / class | Multi-server pool with visibility enforcement, `readResource(serverId, uri, options?)`, `listResources`, and `ui://` + `application/a2ui+json` extraction. |
| `registerMcpTools` | function | Discover model-visible tools (`filterModelVisibleTools`) and register them with `caller: "model"` into a `ToolRegistry`. |
| `StdioMcpTransport` / `StdioMcpTransportConfig` | class / interface | Stdio transport and its config. |
| `StreamableHttpMcpTransport` / `StreamableHttpMcpTransportConfig` | class / interface | Reconnectable Streamable-HTTP transport (supports `mode: "raw"` and `protocolVersion`). |
| `McpTransportPort` / `McpInvocationContext` | interface | Transport seam and per-call delegated auth/principal/trace/caller context. |
| `McpAuthConfig` / `McpAuthMode` | type alias | Injected auth: `"none"`, `"api-token"`, or `"oauth"`. |
| `McpConnectionState` | type alias | `"disconnected" \| "connecting" \| "connected" \| "reconnecting" \| "closed"`. |
| `McpToolRegistration` / `McpToolDescriptor` / `McpToolResult` / `McpPooledToolResult` | interface | Registration, tool-call, and extracted UI/A2UI resource vocabulary. |

## MCP Apps (`@netscript/ai/mcp-apps`)

Zero-dependency browser- and server-safe MCP Apps (`io.modelcontextprotocol/ui`, `2026-01-26`)
protocol contracts, metadata validators, separate Proxy/Guest CSP builders, and pre-serialization
bridge payload guards:

| Symbol | Kind | Description |
| --- | --- | --- |
| `MCP_APPS_EXTENSION_ID` / `MCP_APP_RESOURCE_MIME_TYPE` / `MCP_UI_STYLE_VARIABLE_KEYS` | const | Protocol extension ID, `text/html;profile=mcp-app` MIME type, and all 76 standard CSS variable keys. |
| `parseMcpUiToolMeta` / `parseMcpUiResourceMeta` / `resolveResourceUiMeta` | function | Strict tool-level vs resource-level `_meta.ui` parsers (`resources/read` precedence over `resources/list`). |
| `filterModelVisibleTools` / `assertToolCallableByCaller` / `supportsMcpAppsUiExtension` | function | Discovery and invocation visibility enforcement (`model` vs `app`) and capability negotiation check. |
| `sanitizeMcpUiCsp` / `buildProxyCspHeader` / `buildGuestCspMeta` / `buildDirectResourceCspHeader` / `buildPermissionsAllowAttribute` | function | Strict origin sanitization and separate outer proxy vs inner opaque-origin guest CSP and Permission Policy builders. |
| `validateBridgePayload` / `parseBridgePayloadJson` / `isSandboxControlMethod` / `validateMcpUiBridgeMessage` | function | Pre-serialization cycle/depth/node/byte/prototype-key payload guards and JSON-RPC 2.0 bridge message validation. |
| `clampWidgetDimensions` / `createDimensionThrottle` | function | Safe widget dimension clamping (`100..2000` H, `200..3000` W) and resize throttling. |

## A2UI MCP Catalog (`@netscript/ai/a2ui/mcp`)

Pure-TypeScript A2UI MCP Catalog v1.0 (`McpApp` + 5 standard functions) and `application/a2ui+json`
A2UI-over-MCP resource helpers:

| Symbol | Kind | Description |
| --- | --- | --- |
| `A2UI_MCP_CATALOG_ID` / `A2UI_MEDIA_TYPE` / `MCP_CATALOG_DEFINITION` | const | Official A2UI MCP Catalog URI, `application/a2ui+json` media type, and closed catalog definition. |
| `createMcpCatalogFunctionRuntime` / `decodeMcpAppHtmlContent` | function | Executable runtime for `callMcpTool` (latest-call-wins race guard), `transformData`, `updateDataModel`, `split`, and `regexCapture`. |
| `evaluateJmespath` / `isJmesTruthy` / `JmespathError` | function / class | Zero-dependency spec-compliant JMESPath evaluator with all 26 standard built-in functions. |
| `safeRegexCapture` | function | Linear-time PikeVM capture-group matcher immune to catastrophic backtracking. |
| `createA2uiMcpResource` / `createA2uiToolResource` / `extractA2uiMcpResources` | function | Build and extract validated `application/a2ui+json` MCP resources with result-level override precedence. |

## A2UI v1.0 protocol core (`@netscript/ai/a2ui`)

Zero-dependency TypeScript core for A2UI v1.0 declarative surfaces, bidirectional messaging, RFC 6901
JSON Pointer resolution, Basic Catalog validation/functions, and fail-closed link/secret security
guards.

| Symbol | Kind | Description |
| --- | --- | --- |
| `A2UI_PROTOCOL_VERSION` / `A2UI_BASIC_CATALOG_ID` | const | Protocol version (`"1.0"`) and Basic Catalog URI. |
| `parseAgentToRendererMessage` / `parseRendererToAgentMessage` | function | Strict A2UI v1.0 wire-envelope validators returning `{ ok: true, value }` or `{ ok: false, issues }`. |
| `createA2uiSurfaceStore` / `A2uiSurfaceStore` | function / interface | Atomic per-surface component graph, data model, dynamic value evaluation, and topology validation. |
| `createRendererToAgentProcessor` / `RendererToAgentMessageProcessor` / `createRendererFunctionCalls` | function / interface | Bidirectional action, agent/renderer function-call (`functionCallId`), and error dispatcher. |
| `BASIC_CATALOG_COMPONENTS` / `BASIC_CATALOG_DEFINITION` / `BASIC_CATALOG_FUNCTIONS` / `createBasicCatalogFunctionRuntime` | const / function | Closed Basic Catalog component descriptors and ReDoS-safe / Intl built-in function runtime. |
| `createOriginCheckedLinkPolicy` / `OriginCheckedLinkPolicy` | function / interface | Scheme and privileged-origin guard for `openUrl` and navigation links. |
| `assertNoUnredactedSecrets` / `isRedactedSecretHandle` | function | Fail-closed recursive secret-leak detector and strict redacted-handle guard. |

## A2UI inference formats (`@netscript/ai/a2ui/inference`)

The contract that every inference format implements, and what the formats share. The guide is
[A2UI declarative UI](/ai/a2ui/#inference-formats-netscriptaia2uiinference).

| Symbol | Kind | Description |
| --- | --- | --- |
| `A2uiInferenceFormat` / `A2uiInferenceFormatFactory` / `A2uiInferenceFormatName` | interface / type | A notation with `compile` and `promptSnippet`, and optionally `decompile`, `isComplete` and `createBlockScanner`. A factory creates it for a set of catalogs. |
| `defineA2uiInferenceFormat` | function | Declares a format of an application. Checks its name and its catalogs, and checks the messages that `compile` returns. |
| `openA2uiInferenceStream` / `OpenA2uiInferenceStreamOptions` / `A2uiResponseStream` | function / interface | Reads a response in any format, chunk by chunk, into a surface store. |
| `A2uiStreamPart` / `A2uiStreamTextPart` / `A2uiStreamMessagesPart` / `A2uiStreamErrorPart` | type / interface | The parts that a stream returns: text, the messages of one accepted block, or the error of a rejected block. |
| `assertClosedCatalogMessages` / `AssertClosedCatalogMessagesOptions` | function / interface | Throws when messages use something that the catalogs do not declare, hold a prototype key, or hold a secret. |
| `A2uiInferenceError` / `isA2uiInferenceError` / `A2uiInferenceErrorCategory` / `A2uiInferenceErrorDetails` / `A2uiInferencePartialPart` | class / function / type | The error of a rejected block, with `category`, `code`, `line`, `column`, `truncated` and `partialResults`. |
| `A2UI_BLOCK_OPEN_TAG` / `A2UI_BLOCK_CLOSE_TAG` / `A2UI_MAX_BLOCK_LENGTH` / `A2uiBlockScanner` | const / interface | The tags around a block, its longest length of 262,144 characters, and the function that finds its end. |

## A2UI Express streaming (`@netscript/ai/a2ui/express`)

Zero-dependency `Express.g4` parser, catalog-validated compiler, round-trip decompiler, prompt
snippet generator, and chunked response stream with explicit `isFinal` / `truncated` signaling.

| Symbol | Kind | Description |
| --- | --- | --- |
| `tokenizeExpress` / `parseExpressProgram` | function | Strict `Express.g4` lexer and recursive-descent AST parser (double-quoted strings only). |
| `compileExpress` / `decompileToExpress` | function | Catalog-validated compiler to A2UI `"1.0"` messages and round-trip decompiler preserving falsy values. |
| `generateA2uiPromptSnippet` | function | Deterministic system-prompt generator for `express` and `direct-json` formats. |
| `createExpressInferenceFormat` / `createDirectJsonInferenceFormat` / `A2uiInferenceFormat` | function / interface | Create the inference formats for Express and Direct JSON. |
| `openA2uiStream` / `A2uiResponseStream` | function / interface | Incremental `<a2ui>` stream parser with chunk-boundary invariance and explicit `isFinal` / `truncated` signaling. |
| `A2uiExpressError` / `ParseError` / `ExpressValidationError` / `ExpressIdCollisionError` / `ExpressForbiddenDatabindingError` / `ExpressCatalogError` / `isA2uiExpressError` | class / function | Categorized (`parse` \| `validation` \| `catalog`) error hierarchy carrying partial stream results and truncation flags. |

## A2UI screens and decision models (`@netscript/ai/a2ui/decision`)

Screens that an application has built, for a model to choose. The guide is
[A2UI declarative UI](/ai/a2ui/#known-screens-and-decision-models-netscriptaia2uidecision).

| Symbol | Kind | Description |
| --- | --- | --- |
| `defineA2uiScreen` / `A2uiScreen` / `A2uiScreenDefinition` | function / interface | Declares a screen with an ID, a description, slots, components and catalogs. |
| `A2uiSlots` / `A2uiSlot` / `A2uiListSlot` / `A2uiSlotField` / `A2uiSlotValue` / `A2uiSlotValues` | type / interface | The typed values of a screen: `text`, `number`, `boolean`, `choice` or `list`. |
| `createDecisionInferenceFormat` / `A2uiDecisionFormatOptions` | function / interface | Creates the format in which a language model names a screen and its values. |
| `createA2uiDecisionRouter` / `A2uiDecisionRouter` / `A2uiDecisionRouterOptions` / `A2uiDecisionRouteRequest` | function / interface | Answers a request with a screen, with at most two calls of a decision model. |
| `A2uiDecisionOutcome` / `A2uiDecisionFallbackReason` | type | The result of a route: `surface`, `text`, or `fallback` with a reason. |
| `A2uiDecisionModel` / `A2uiDecisionRequest` / `A2uiDecisionQuestion` / `A2uiDecisionOption` / `A2uiDecisionAnswer` | interface / type | The port for a decision model. It answers closed questions with a confidence from 0 to 1. |

## A2UI Elemental, experimental (`@netscript/ai/a2ui/elemental`)

A format that follows a proposal of the A2UI project. A release may change or remove this entry.

| Symbol | Kind | Description |
| --- | --- | --- |
| `compileElemental` / `CompileElementalOptions` | function / interface | Compiles elements to A2UI messages. Rejects HTML elements, executable scripts and unknown attributes. |
| `decompileToElemental` | function | Writes A2UI messages as elements. Throws for a message that the format cannot write. |
| `createElementalInferenceFormat` | function | Creates the inference format for a set of catalogs. |
| `A2uiElementalError` | class | The error of a rejected document. Extends `A2uiInferenceError`. |

## A2UI from an agent (`@netscript/ai/a2ui/agent`)

A wrapper that lets an agent loop answer with surfaces. The guide is
[A2UI declarative UI](/ai/a2ui/#a2ui-from-an-agent-netscriptaia2uiagent).

| Symbol | Kind | Description |
| --- | --- | --- |
| `withA2uiOutput` | function | Wraps an `AgentLoop` or `AgentLoopPort` for one request and returns the same type. |
| `A2uiOutputOptions` | interface | `catalogs`, `format`, `capabilities`, `route`, `macros`, `surfaces`, `maxBlockLength` and `onRejectedBlock`. |
| `A2uiOutputRoute` / `A2uiOutputRouteContext` | type / interface | Answers a run before the language model, usually with a decision router. |
| `A2uiOutputMacros` / `A2uiMacroRunContext` | interface | The macro expander, and the authenticated caller of the run. |
| `negotiateA2uiCatalogs` | function | Returns the catalogs of the application that the renderer supports. Ignores inline catalogs. |

## A2UI TypeScript macros (`@netscript/ai/a2ui/macros`)

Design-system-agnostic server-side TypeScript macro engine enforcing `StandardSchemaV1` argument
validation, principal/tenant authorization, transactional `ctx.setData` staging/rollback, and
`'host-only'` data-isolation boundaries.

| Symbol | Kind | Description |
| --- | --- | --- |
| `defineA2uiMacro` / `macroParamsObject` / `A2uiMacroDefinition` | function / interface | Register typed sync/async macros accepting any `StandardSchemaV1` validator and rejecting `@path`/`@call` on plain scalars. |
| `a2uiDynamicString` / `a2uiDynamicNumber` / `a2uiDynamicBoolean` / `a2uiActionParam` / `a2uiChildParam` / `a2uiChildListParam` / `isReactiveParamSchema` | function | Branded reactive parameter marker schemas for macro declarations. |
| `basicComponents` / `createComponentBuilder` / `dataPath` / `eventAction` / `templateList` / `flattenBuilderTree` | const / function | Basic Catalog v1.0 component builders and extensible catalog-stamped builder primitives. |
| `createA2uiMacroExpander` / `A2uiMacroExpander` / `A2UI_MACRO_SIDECAR_CATALOG_ID` | function / interface / const | Pre-inference sidecar catalog transformer and transactional depth-bounded macro expander. |
| `computeVisibilityManifest` / `filterDataModelForBoundary` / `assertActionContextExcludesHostOnly` / `formatSafeDiagnosticForModel` | function | Per-surface visibility manifest (`sendDataModel: false` lock), outbound model/guest filtering, action leak guard, and canary-safe diagnostics. |
| `A2uiMacroError` / `A2uiRecursionError` / `A2uiMacroAuthzError` / `A2uiMacroStructuralError` / `A2uiMacroValidationError` / `A2uiMacroDomainError` | class | Structural-abort vs recoverable domain macro error hierarchy. |

## Testing (`@netscript/ai/testing`)

Deterministic fakes for unit-testing code built on the ports. This sub-path is outside the provider
dependency graph.

| Symbol | Kind | Description |
| --- | --- | --- |
| `createFakeModelProvider` | function | A `ModelProviderPort` over a fixed descriptor list. |
| `createFakeChatModelProvider` | function | A chat provider that replays scripted turns of `ChatClientEvent`s. |
| `createFakeEmbeddingProvider` | function | An `EmbeddingProviderPort` returning a fixed vector. |
| `createFakeVisionProvider` | function | A `VisionProviderPort` returning fixed text. |
| `createFakeAgentLoop` | function | An `AgentLoopPort` that yields a fixed `AgentChunk[]`. |
| `createFakeAgentMemory` | function | An `AgentMemoryPort` with toggleable recall. |
| `createFakeTelemetryPort` | function | A recording `TelemetryPort` (`FakeTelemetryPort`). |
| `createInMemoryToolRegistry` | function | A `ToolRegistryPort` for tests. |

## Configuration

`@netscript/ai` reads no `@netscript/*` config surface. Capabilities are wired through
`AiRuntimeConfig` (see [runtime capability ports](#runtime-capability-ports-and-their-defaults))
and providers through their config objects. Two adapters resolve an API key from the environment when
`apiKey` is omitted:

| Environment variable | Read by | When |
| --- | --- | --- |
| `ANTHROPIC_AUTH_TOKEN` | `@netscript/ai/anthropic` | First environment fallback when `apiKey` is omitted; bearer auth, or OAuth for an `sk-ant-oat` token. |
| `ANTHROPIC_OAUTH_TOKEN` | `@netscript/ai/anthropic` | Second environment fallback; enables upstream Claude Code OAuth identity headers/system block. |
| `ANTHROPIC_API_KEY` | `@netscript/ai/anthropic` | Final environment fallback when `apiKey` is omitted (via the wrapped `@tanstack/ai-anthropic` client). |
| `OPENROUTER_API_KEY` | `@netscript/ai/openrouter` | When `apiKey` is omitted (exported as `OPENROUTER_API_KEY_ENV`). |

> [!NOTE]
> The `openai-compatible`, `openai-embeddings`, and `ollama` providers do not read the
> environment. Pass `apiKey` (and `baseURL`/`host`) explicitly, commonly from `Deno.env.get(...)`
> in your composition code. Reading a key from the environment requires `--allow-env` for that
> variable.

Provider keys have no typed config surface by design. Unlike service topology, which is typed
through `@netscript/config`, AI provider credentials are not modelled in `netscript.config.ts`.
Reading the key with `Deno.env.get(...)`, or letting the Anthropic and OpenRouter adapters resolve
their variable, is the supported path: secrets stay out of committed config and come from the
runtime environment.

## Examples

### Compose a runtime

```ts
import { createAiRuntime } from "@netscript/ai";

const ai = createAiRuntime();
// Telemetry defaults to a no-op port — safe to call with nothing wired.
ai.telemetry.recordEvent("agent.start");
```

### Register a provider and resolve a model

```ts
import "@netscript/ai/anthropic"; // self-registers the 'anthropic' provider
import { getModel } from "@netscript/ai";

const handle = await getModel("anthropic:claude-sonnet-5-5");
```

### Configure an OpenAI-compatible endpoint

```ts
import "@netscript/ai/openai-compatible"; // self-registers the provider
import { getModelProvider } from "@netscript/ai";

const provider = getModelProvider("openai-compatible", {
  baseURL: "https://api.deepseek.com/v1",
  apiKey: Deno.env.get("DEEPSEEK_KEY"),
  models: ["deepseek-chat", "deepseek-reasoner"],
});
```

### Stream a reasoning turn through OpenRouter

```ts
import "@netscript/ai/openrouter"; // self-registers the provider
import { getModelProvider } from "@netscript/ai";

const provider = getModelProvider("openrouter", {
  apiKey: Deno.env.get("OPENROUTER_API_KEY"),
  models: ["anthropic/claude-sonnet-4.5"],
  reasoningEffort: "high",
});
```

### Preflight a local Ollama daemon

```ts
import { getModelProvider } from "@netscript/ai";
import { OllamaModelProvider } from "@netscript/ai/ollama"; // self-registers the provider

const provider = getModelProvider("ollama", { models: ["llama3.2"] }) as OllamaModelProvider;
const health = await provider.checkReachable();
if (!health.reachable) {
  console.warn(`Ollama is down: ${health.detail}`);
}
```

### Define, register, and dispatch a tool

```ts
import { createToolRegistry, defineAiTool } from "@netscript/ai/tools";

const add = defineAiTool("add")
  .parameters({
    type: "object",
    properties: { a: { type: "number" }, b: { type: "number" } },
    required: ["a", "b"],
  })
  .input(myAddSchema) // any StandardSchemaV1<unknown, { a: number; b: number }>
  .server(({ a, b }) => ({ sum: a + b }));

const registry = createToolRegistry([add]);
const { output } = await registry.dispatch("add", { a: 2, b: 3 });
```

### Drive a bounded, cancellable agent loop

```ts
import { createAgentLoop, slidingWindowHistory } from "@netscript/ai/agent";

const loop = createAgentLoop({
  modelProvider, // a ChatModelProviderPort
  tools, // a ToolRegistryPort
  history: slidingWindowHistory({ maxMessages: 12 }),
});

for await (const chunk of loop.run({ model: "anthropic:claude-sonnet-5-5", messages })) {
  if (chunk.type === "text") console.log(chunk.delta);
  if (chunk.type === "done") console.log(chunk.usage);
}
```

### Register MCP tools over Streamable-HTTP

```ts
import { createMcpTransport, registerMcpTools } from "@netscript/ai/mcp";
import { createToolRegistry } from "@netscript/ai/tools";

const transport = createMcpTransport({
  kind: "streamable-http",
  serverId: "search",
  url: "https://mcp.example.com",
  auth: { mode: "api-token", token: "injected-at-runtime", scheme: "Bearer" },
});

const registry = createToolRegistry();
await registerMcpTools(registry, transport);
```

### Opt-in rate-limit retries

Wrap a `ChatClientPort` or `EmbeddingProviderPort` with `withRetryingChatClient` /
`withRetryingEmbeddingProvider` to add exponential backoff with full jitter for rate limits.

- Only rate-limit failures (HTTP `429`, `AiRateLimitError`, or errors classified by
  `isRateLimitError`) trigger a retry.
- Bounded delays respect `Retry-After` headers (seconds or HTTP date) or fall back to exponential
  delay, capped by `maxDelayMs`.
- Chat streams are never replayed after the first chunk reaches the caller, so half-written
  responses are not duplicated or restarted mid-stream.

```ts
import { getModelProvider, AiRateLimitError } from "@netscript/ai";
import { withRetryingChatClient, type AiRetryPolicy } from "@netscript/ai";

const baseProvider = getModelProvider("openrouter");
const baseClient = baseProvider.createChatClient("anthropic/claude-3-5-sonnet");

const retryPolicy: AiRetryPolicy = {
  maxAttempts: 3,
  initialDelayMs: 200,
  maxDelayMs: 3000,
  factor: 2,
};

const retryingClient = withRetryingChatClient(baseClient, retryPolicy);

try {
  const stream = retryingClient.stream({
    model: "anthropic/claude-3-5-sonnet",
    messages: [{ role: "user", content: "Hello!" }],
  }, {
    signal: new AbortController().signal,
  });
  
  for await (const event of stream) {
    if (event.type === "text") {
      console.log(event.delta);
    }
  }
} catch (error) {
  if (error instanceof AiRateLimitError) {
    console.error(`Rate limits exhausted after ${error.attempts} attempts.`);
  } else {
    throw error;
  }
}
```

### Manage token budgets in agent loops

`tokenBudgetHistory` is a token-aware alternative to a sliding message window. It keeps the context
bounded by measuring message token sizes and trimming the history.

- All leading system messages are kept, even if their size alone exceeds the budget.
- The strategy scans backwards from the most recent message and keeps the newest contiguous suffix
  that fits the remaining budget.
- The default estimator assumes 1 token per 4 characters; supply a model-specific estimator for
  exact counts.

```ts
import { createAgentLoop, tokenBudgetHistory } from "@netscript/ai/agent";
import type { Message } from "@netscript/ai";

// 1. Choose budget (e.g., 4000 tokens) and define loop
const loop = createAgentLoop({
  modelProvider,
  tools,
  history: tokenBudgetHistory({
    budget: 4000,
    // Optional: a custom estimator using a model-specific tokenizer
    estimator: (message: Readonly<Message>) => {
      const text = typeof message.content === "string" 
        ? message.content 
        : JSON.stringify(message.content);
      return Math.ceil(text.length / 3.8); // approximate token count
    },
  }),
});
```

### Citation-ready RAG retrieval

`RetrieverPort` is a provider-neutral interface for retrieval-augmented generation (RAG) that emits
citation-ready provenance.

- The relevance score is normalized to `0.0`–`1.0`, in descending order.
- The match channel is one of `"vector"`, `"keyword"`, or `"hybrid"`.
- Provenance specifies a stable `sourceId` for the citation.
- Character spans use zero-based offsets with an exclusive end offset (`span.end`).

```ts
import type { RetrieverPort, RetrievalResult } from "@netscript/ai";

// 1. Implement RetrieverPort
class LocalDocumentRetriever implements RetrieverPort {
  async retrieve(query: string, k: number): Promise<readonly RetrievalResult[]> {
    const textSegment = "NetScript is built on Deno and uses V8 sandboxing.";
    const score = 0.89; // Normalized score [0-1]
    
    return [{
      id: "doc-v8-segment-1",
      content: textSegment,
      score,
      matchedBy: "hybrid",
      provenance: {
        sourceId: "netscript-sandbox-docs", // Stable source identity
        title: "NetScript Sandboxing Architecture",
        span: {
          start: 27,
          end: 48, // Exclusive end index (points to "V8 sandboxing.")
          text: "V8 sandboxing",
        },
      },
    }];
  }
}

// 2. Consume RetrieverPort
const retriever = new LocalDocumentRetriever();
const docs = await retriever.retrieve("sandboxing", 1);
for (const doc of docs) {
  console.log(`Matched by: ${doc.matchedBy} with score ${doc.score}`);
  console.log(`Source: ${doc.provenance.title} (ID: ${doc.provenance.sourceId})`);
  console.log(`Passage: "${doc.content}"`);
  console.log(`Exact Match span [${doc.provenance.span.start}-${doc.provenance.span.end}]: "${doc.provenance.span.text}"`);
}
```
