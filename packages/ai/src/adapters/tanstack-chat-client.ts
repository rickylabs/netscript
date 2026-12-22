/**
 * Internal bridge: wrap a `@tanstack/ai` text adapter as an **owned**
 * {@linkcode ChatClientPort}.
 *
 * This is the single anti-corruption boundary between the framework's owned
 * chat vocabulary and TanStack AI. The E2 provider adapters call
 * {@linkcode toTanstackChatClient} so their `createChatClient` returns a
 * `ChatClientPort` — no TanStack adapter class ever reaches the published
 * `deno doc --lint` surface (closing the D3 `private-type-ref` leak).
 *
 * **Bundle isolation:** this module imports `@tanstack/ai` and must be imported
 * *only* by the provider adapter files (each already pulls a provider SDK).
 * `src/agent/*` and the base `@netscript/ai` graph never import it, so those
 * graphs stay TanStack-free.
 *
 * **Client-tool design:** owned {@linkcode ToolDescriptor}s are converted to
 * TanStack tools **without** an `execute` (client tools). `chat()` therefore
 * surfaces `TOOL_CALL_*` events and ends the turn (`finishReason: tool_calls`)
 * *without* auto-executing — the agent loop (E3) owns execution via the injected
 * `ToolRegistryPort` and resumes with a fresh turn carrying tool-result messages.
 *
 * @module
 */

import { chat, EventType, fromSpecTokenUsage, maxIterations } from '@tanstack/ai';
import { REDACTED_THINKING_ID_PREFIX } from '@tanstack/ai/adapter-internals';
import type {
  AnyTextAdapter,
  AnyTool,
  ChatMiddleware,
  ContentPart as TanstackContentPart,
  FetchWrapper,
  JSONSchema as TanstackJsonSchema,
  ModelMessage,
  ReasoningOption,
  SpecTokenUsage,
  StreamChunk,
  TokenUsage as TanstackTokenUsage,
  ToolCall as TanstackToolCall,
} from '@tanstack/ai';

import type { ContentPart, MessageContent } from '../contracts/content.ts';
import { AiRateLimitError } from '../contracts/errors.ts';
import type { GenerationOptions } from '../contracts/generation.ts';
import type { ToolCall, ToolDescriptor, ToolParameters } from '../contracts/tool.ts';
import type { Usage } from '../contracts/usage.ts';
import type {
  ChatClientCallOptions,
  ChatClientConnectionOptions,
  ChatClientEvent,
  ChatClientPort,
  ChatClientRequest,
  ChatFinishReason,
} from '../ports/chat-client.ts';

// Keep known busy codes closed: quota exhaustion and unknown symbols are not transient.
const BUSY_PROVIDER_STATUSES = new Map<string, number>([
  ['429', 429],
  ['503', 503],
  ['529', 529],
  ['rate_limit_exceeded', 429],
  ['overloaded_error', 529],
]);

/** Build the provider SDK adapter for one call's connection values. */
export type ChatAdapterResolver = (
  connection: ChatClientConnectionOptions | undefined,
) => AnyTextAdapter;

/** Per-turn projection of provider frames onto the owned usage contract. */
export interface ProviderUsageObserver {
  /** Inspect a frame without retaining or logging its message/credential fields. */
  readonly observe: (frame: unknown) => void;
  /** Read cumulative reported usage, or undefined when the provider reported none. */
  readonly read: () => Usage | undefined;
}

/** Identifying metadata for the wrapped client, surfaced on the owned port. */
export interface ChatClientMeta {
  /** Provider name (e.g. `"anthropic"`). */
  readonly name: string;
  /** Adapter kind (e.g. `"text"`). */
  readonly kind: string;
  /**
   * Static provider-specific request options forwarded to the TanStack
   * `chat()` call on every turn (its `modelOptions` passthrough). Providers
   * that carry a fixed wire override — e.g. OpenRouter's top-level
   * `{ reasoning: { effort } }` — normalize it once and pass it here. The
   * OpenAI-compatible provider options type is an open `Record`, so the value
   * is threaded into the request body without a provider SDK type escaping the
   * owned surface. Omit for providers with no override (Anthropic, Ollama).
   */
  readonly modelOptions?: Readonly<Record<string, unknown>>;
  /**
   * Provider-native mapper for per-turn {@linkcode GenerationOptions}. Each E2
   * adapter supplies the pure function that maps the owned neutral options
   * (output-token cap, reasoning on OpenAI/OpenRouter, opt-in prompt-cache key
   * on OpenAI-compatible) to that provider's `modelOptions` keys. The result is
   * merged over the static {@linkcode ChatClientMeta.modelOptions}, followed by
   * the request escape hatch and the call's `modelOptions` (highest priority).
   * Omit for providers that ignore per-turn options entirely.
   */
  readonly mapModelOptions?: (
    options: GenerationOptions,
    context?: { readonly threadId: string },
  ) => Readonly<Record<string, unknown>> | undefined;
  /**
   * Provider-native mapper for `@tanstack/ai` 1.x's top-level `chat({ reasoning })`
   * option. Adapters whose upstream TanStack adapter consumes `options.reasoning`
   * natively (such as Anthropic) supply this instead of writing `thinking` or
   * `output_config` into `modelOptions`. Receives the effective resolved
   * `max_tokens` cap so budget-thinking models never silently exceed it.
   */
  readonly mapReasoning?: (
    options: GenerationOptions,
    context?: { readonly maxTokens?: number },
  ) => ReasoningOption | undefined;
  /**
   * Optional per-turn fetch wrapper forwarded to `@tanstack/ai` 1.x's
   * `chat({ wrapFetch })` seam (for example, forwarding reasoning overrides for
   * day-0 additive or dated model IDs outside the bundled upstream table).
   */
  readonly createWrapFetch?: (
    request: ChatClientRequest,
    context?: { readonly maxTokens?: number },
  ) => FetchWrapper | undefined;
  /** Validate provider-native per-call options and neutral request options before transport IO. */
  readonly validateModelOptions?: (
    options: Readonly<Record<string, unknown>>,
    request?: ChatClientRequest,
  ) => void;
  /** Preserve raw reported usage when the SDK drops fields during normalization. */
  readonly createUsageObserver?: () => ProviderUsageObserver;
}

/**
 * Merge model-option layers left-to-right (later wins), returning `undefined`
 * when every layer is empty so no `modelOptions` key is sent for a default turn.
 */
export function mergeModelOptions(
  ...layers: readonly (Readonly<Record<string, unknown>> | undefined)[]
): Readonly<Record<string, unknown>> | undefined {
  const merged: Record<string, unknown> = {};
  let seen = false;
  for (const layer of layers) {
    if (layer === undefined) {
      continue;
    }
    for (const [key, value] of Object.entries(layer)) {
      merged[key] = value;
      seen = true;
    }
  }
  return seen ? merged : undefined;
}

/**
 * Resolve the exact model-options bag handed to the provider transport.
 * Layers are static defaults, neutral mapping, request escape hatch, then the
 * per-call bag; later layers override earlier ones.
 */
export function resolveModelOptions(
  meta: ChatClientMeta,
  request: ChatClientRequest,
  options?: ChatClientCallOptions,
  threadId?: string,
): Readonly<Record<string, unknown>> | undefined {
  const perTurn = meta.mapModelOptions?.(
    request.options ?? {},
    threadId !== undefined ? { threadId } : undefined,
  );
  const merged = mergeModelOptions(
    meta.modelOptions,
    perTurn,
    request.options?.providerOptions,
    options?.modelOptions,
  );
  if (merged !== undefined || request.options !== undefined) {
    meta.validateModelOptions?.(merged ?? {}, request);
  }
  return merged;
}

/**
 * Wrap a TanStack text adapter as an owned {@linkcode ChatClientPort}.
 *
 * @param adapter - A TanStack text adapter (from a provider factory).
 * @param meta - Owned `name`/`kind` (+ optional `modelOptions`) to expose.
 * @returns A provider-neutral chat client that translates to/from TanStack.
 */
export function toTanstackChatClient(
  adapter: AnyTextAdapter | ChatAdapterResolver,
  meta: ChatClientMeta,
): ChatClientPort {
  return {
    kind: meta.kind,
    name: meta.name,
    async *stream(
      request: ChatClientRequest,
      options?: ChatClientCallOptions,
    ): AsyncIterable<ChatClientEvent> {
      const external = options?.signal;
      if (external?.aborted) {
        return;
      }
      const threadId = request.threadId !== undefined && request.threadId.trim().length > 0
        ? request.threadId
        : crypto.randomUUID();
      const modelOptions = resolveModelOptions(meta, request, options, threadId);
      const effectiveMaxTokens = readEffectiveMaxTokens(modelOptions, request.options);
      const controller = new AbortController();
      const forwardAbort = () => controller.abort();
      external?.addEventListener('abort', forwardAbort, { once: true });

      const { systemPrompts, messages } = toTanstackMessages(request);
      const tools = toTanstackTools(request.tools);

      // Accumulate streamed tool-call fragments keyed by call id.
      const pending = new Map<string, { name: string; args: string }>();
      const rawUsageByRunId = new Map<string, TanstackTokenUsage>();
      const usageObserver = meta.createUsageObserver?.();
      const preserveUsageIdentity: ChatMiddleware = {
        name: 'netscript-preserve-usage-identity',
        onChunk(_context, chunk) {
          // TanStack AI normalizes canonical usage through AG-UI and rebuilds
          // it before yielding; retain the adapter's original owned-compatible
          // object at the last raw-chunk seam.
          if (
            chunk.type === EventType.RUN_FINISHED &&
            chunk.usage !== undefined &&
            !Array.isArray(chunk.usage)
          ) {
            rawUsageByRunId.set(chunk.runId, chunk.usage);
          }
        },
      };

      try {
        const resolvedAdapter = typeof adapter === 'function'
          ? adapter(options?.connection)
          : adapter;
        const reasoning = request.options !== undefined
          ? meta.mapReasoning?.(request.options, { maxTokens: effectiveMaxTokens })
          : undefined;
        const wrapFetch = meta.createWrapFetch?.(request, { maxTokens: effectiveMaxTokens });
        const chatOptions = {
          adapter: resolvedAdapter,
          messages,
          systemPrompts,
          tools,
          // `@tanstack/ai` 1.x requires a non-empty AG-UI threadId per `chat()` call.
          // Reuse caller-supplied `request.threadId`, or mint a fresh opaque UUID
          // so `request.context` never reaches the wire.
          threadId,
          ...(reasoning !== undefined ? { reasoning } : {}),
          ...(request.options?.toolChoice !== undefined
            ? { toolChoice: request.options.toolChoice }
            : {}),
          ...(request.options?.promptCache !== undefined
            ? { promptCache: request.options.promptCache }
            : {}),
          ...(wrapFetch !== undefined ? { wrapFetch } : {}),
          abortController: controller,
          // This port owns one model turn; the NetScript agent loop executes
          // tools and supplies their results in the next call. TanStack's
          // default loop otherwise retries client tools with placeholder results.
          agentLoopStrategy: maxIterations(1),
          // `AnyTextAdapter` erases the provider-options type to `any`, so this
          // owned `Record` threads into `modelOptions` without a cast (D3-safe).
          modelOptions,
          middleware: [preserveUsageIdentity],
          // The public Logger seam exposes provider frames before adapter
          // normalization. Keep this observer silent and enable only that
          // category: raw prompts, credentials and error objects never log.
          debug: usageObserver === undefined ? undefined : {
            provider: true,
            output: false,
            middleware: false,
            tools: false,
            agentLoop: false,
            config: false,
            errors: false,
            request: false,
            sandbox: false,
            logger: {
              debug: (_message: string, data?: Readonly<Record<string, unknown>>) =>
                usageObserver.observe(data?.chunk),
              info: () => {},
              warn: () => {},
              error: () => {},
            },
          },
        };
        // The owned `RequestContext` reaches ONLY `chat({ context })` (handing
        // it to local middleware and server tools). Do NOT forward it to
        // `metadata` — `@tanstack/openai-base` serializes `options.metadata`
        // onto OpenAI Responses wire requests (`responses-text.js`), which
        // would violate the "never reaches the model" guarantee.
        const streamed = request.context !== undefined
          ? chat({ ...chatOptions, context: request.context })
          : chat(chatOptions);
        for await (const chunk of streamed) {
          if (external?.aborted) {
            return;
          }
          const event = translateChunk(chunk, pending, rawUsageByRunId);
          if (event) {
            if (event.type === 'finish' && usageObserver !== undefined) {
              yield { ...event, usage: usageObserver.read() ?? event.usage };
            } else if (event.type === 'error' && usageObserver !== undefined) {
              const observedUsage = usageObserver.read() ?? event.usage;
              yield observedUsage !== undefined ? { ...event, usage: observedUsage } : event;
            } else {
              yield event;
            }
          }
        }
      } catch (cause) {
        if (external?.aborted) {
          return;
        }
        yield { type: 'error', message: errorMessage(cause), cause };
      } finally {
        external?.removeEventListener('abort', forwardAbort);
      }
    },
  };
}

/** Translate one TanStack stream chunk into an owned event (or `null` to skip). */
function translateChunk(
  chunk: StreamChunk,
  pending: Map<string, { name: string; args: string }>,
  rawUsageByRunId: Map<string, TanstackTokenUsage>,
): ChatClientEvent | null {
  switch (chunk.type) {
    case EventType.TEXT_MESSAGE_CONTENT: {
      return { type: 'text', delta: chunk.delta };
    }
    case EventType.REASONING_MESSAGE_CONTENT: {
      // The AG-UI reasoning-content event becomes the owned reasoning event.
      return { type: 'reasoning', delta: chunk.delta };
    }
    case EventType.REASONING_ENCRYPTED_VALUE: {
      // Only message-level thinking signatures belong on assistant `thinking`
      // blocks; ignore `subtype: 'tool-call'` (tool-call thought signatures).
      if (
        chunk.subtype !== 'message' ||
        typeof chunk.encryptedValue !== 'string' ||
        chunk.encryptedValue.length === 0
      ) {
        return null;
      }
      // Upstream AG-UI marks Anthropic `redacted_thinking` blocks via the
      // canonical `REDACTED_THINKING_ID_PREFIX` (`'redacted_thinking-'`),
      // distinguishing them from omitted-summary (`summary: false`) thinking
      // blocks that emit a signature with zero `thinking_delta` chunks.
      const isRedacted = typeof chunk.entityId === 'string' &&
        chunk.entityId.startsWith(REDACTED_THINKING_ID_PREFIX);
      return {
        type: 'reasoning',
        delta: '',
        signature: chunk.encryptedValue,
        ...(isRedacted ? { redacted: true } : {}),
      };
    }
    case EventType.TOOL_CALL_START: {
      pending.set(chunk.toolCallId, {
        name: chunk.toolCallName ?? '',
        args: '',
      });
      return null;
    }
    case EventType.TOOL_CALL_ARGS: {
      const entry = pending.get(chunk.toolCallId);
      if (entry) {
        entry.args += chunk.delta;
      }
      return null;
    }
    case EventType.TOOL_CALL_END: {
      const entry = pending.get(chunk.toolCallId);
      pending.delete(chunk.toolCallId);
      // TOOL_CALL_END carries id and parsed input; the name is owned by the
      // preceding TOOL_CALL_START event.
      const name = entry?.name ?? '';
      const args = entry && entry.args.length > 0
        ? entry.args
        : chunk.input !== undefined
        ? JSON.stringify(chunk.input)
        : '{}';
      const toolCall: ToolCall = { id: chunk.toolCallId, name, arguments: args };
      return { type: 'tool-call', toolCall };
    }
    case EventType.RUN_FINISHED: {
      const rawUsage = rawUsageByRunId.get(chunk.runId);
      rawUsageByRunId.delete(chunk.runId);
      return {
        type: 'finish',
        usage: rawUsage ?? toOwnedUsage(chunk.usage),
        // Prefer the top-level finishReason, falling back to `metadata.tanstack`.
        finishReason: toFinishReason(
          chunk.finishReason ?? chunk.metadata?.tanstack?.finishReason,
        ),
      };
    }
    case EventType.RUN_ERROR: {
      const errorUsage = toOwnedUsage(chunk.usage);
      // `@tanstack/ai-anthropic` emits `RUN_ERROR` with `code: 'max_tokens'`
      // when a response truncates at the output token limit; normalize it to a
      // terminal `finish` event with `finishReason: 'length'` and preserved usage.
      if (chunk.code === 'max_tokens') {
        return {
          type: 'finish',
          finishReason: 'length',
          ...(errorUsage !== undefined ? { usage: errorUsage } : {}),
        };
      }
      const busy = resolveBusyError(chunk);
      const retryAfterMs = chunk.metadata?.tanstack?.retryAfterMs ?? chunk.retryAfterMs;
      return {
        type: 'error',
        message: chunk.message,
        ...(errorUsage !== undefined ? { usage: errorUsage } : {}),
        cause: busy === undefined ? chunk.code : new AiRateLimitError(chunk.message, {
          status: busy.status,
          cause: busy.safeCode,
          retryAfterMs: typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) &&
              retryAfterMs >= 0
            ? retryAfterMs
            : undefined,
        }),
      };
    }
    default: {
      return null;
    }
  }
}

function resolveBusyError(
  chunk: Extract<StreamChunk, { type: typeof EventType.RUN_ERROR }>,
): { readonly status: number; readonly safeCode: string } | undefined {
  if (chunk.code !== undefined) {
    const status = BUSY_PROVIDER_STATUSES.get(chunk.code);
    if (status !== undefined) return { status, safeCode: chunk.code };
  }
  if (isOverloadedRawEvent(chunk.rawEvent)) {
    return { status: 529, safeCode: 'overloaded_error' };
  }
  if (
    (chunk.code === undefined || chunk.code === 'undefined') &&
    /\boverloaded(?:_error)?\b/i.test(chunk.message)
  ) {
    return { status: 529, safeCode: 'overloaded_error' };
  }
  return undefined;
}

function isOverloadedRawEvent(raw: unknown): boolean {
  if (typeof raw !== 'object' || raw === null) return false;
  const record = raw as Readonly<Record<string, unknown>>;
  if (record.type === 'overloaded_error') return true;
  const nested = record.error;
  return typeof nested === 'object' && nested !== null &&
    (nested as Readonly<Record<string, unknown>>).type === 'overloaded_error';
}

function readEffectiveMaxTokens(
  modelOptions: Readonly<Record<string, unknown>> | undefined,
  options: GenerationOptions | undefined,
): number | undefined {
  const fromModel = modelOptions?.max_tokens ?? modelOptions?.max_output_tokens;
  if (typeof fromModel === 'number' && Number.isFinite(fromModel)) return fromModel;
  return options?.maxOutputTokens;
}

/** Split owned messages into TanStack system prompts + model messages. */
function toTanstackMessages(
  request: ChatClientRequest,
): { systemPrompts: string[]; messages: ModelMessage[] } {
  const systemPrompts: string[] = [];
  if (request.system !== undefined) {
    systemPrompts.push(request.system);
  }
  const messages: ModelMessage[] = [];
  for (const message of request.messages) {
    if (message.role === 'system') {
      systemPrompts.push(extractText(message.content));
      continue;
    }
    messages.push({
      role: message.role,
      content: toTanstackContent(message.content),
      name: message.name,
      toolCallId: message.toolCallId,
      toolCalls: message.toolCalls?.map(toTanstackToolCall),
      ...(message.thinking && message.thinking.length > 0
        ? {
          thinking: message.thinking.map((block) => ({
            content: block.content,
            ...(block.signature !== undefined ? { signature: block.signature } : {}),
            ...(block.redacted !== undefined ? { redacted: block.redacted } : {}),
          })),
        }
        : {}),
      ...(message.role === 'tool' && message.isError
        ? { error: extractText(message.content) || 'Tool execution failed' }
        : {}),
    });
  }
  return { systemPrompts, messages };
}

/** Convert an owned tool call into a TanStack `ToolCall`. */
function toTanstackToolCall(call: ToolCall): TanstackToolCall {
  return {
    id: call.id,
    type: 'function',
    function: { name: call.name, arguments: call.arguments },
  };
}

/** Convert owned message content into TanStack message content. */
function toTanstackContent(content: MessageContent): string | Array<TanstackContentPart> {
  if (typeof content === 'string') {
    return content;
  }
  return content.map(toTanstackPart);
}

/** Convert a single owned content part into a TanStack content part. */
function toTanstackPart(part: ContentPart): TanstackContentPart {
  if (part.type === 'text') {
    return { type: 'text', content: part.text };
  }
  return { type: part.type, source: part.source };
}

/** Convert owned tool descriptors into TanStack client tools (no `execute`). */
function toTanstackTools(
  descriptors: readonly ToolDescriptor[] | undefined,
): Array<AnyTool> | undefined {
  if (!descriptors || descriptors.length === 0) {
    return undefined;
  }
  return descriptors.map((descriptor): AnyTool => ({
    name: descriptor.name,
    description: descriptor.description ?? '',
    inputSchema: toInputSchema(descriptor.parameters),
  }));
}

/**
 * Deep-clone the owned (open, `unknown`-valued) JSON-schema parameters into a
 * TanStack `JSONSchema`. `JSON.parse` yields `any`, which flows into the
 * structured `JSONSchema` target without an `as` cast or `any` annotation —
 * the localized impedance match at this anti-corruption boundary.
 */
function toInputSchema(parameters: ToolParameters): TanstackJsonSchema {
  const schema: TanstackJsonSchema = JSON.parse(JSON.stringify(parameters));
  return schema;
}

/** Map a TanStack finish reason onto the owned {@linkcode ChatFinishReason}. */
function toFinishReason(
  reason: 'stop' | 'length' | 'content_filter' | 'tool_calls' | null | undefined,
): ChatFinishReason | undefined {
  switch (reason) {
    case 'stop':
      return 'stop';
    case 'length':
      return 'length';
    case 'content_filter':
      return 'content-filter';
    case 'tool_calls':
      return 'tool-calls';
    default:
      return undefined;
  }
}

/** Preserve TanStack real token usage behind the owned {@linkcode Usage} type. */
function toOwnedUsage(
  usage: Array<SpecTokenUsage> | TanstackTokenUsage | undefined,
): Usage | undefined {
  // AG-UI may expose per-provider/model usage arrays. TanStack's own converter
  // preserves canonical selection rules and explicit provider totals, while
  // canonical TokenUsage objects already satisfy the owned structural contract.
  return Array.isArray(usage) ? fromSpecTokenUsage(usage) : usage;
}

/** Extract a plain-text projection of message content (system prompts). */
function extractText(content: MessageContent): string {
  if (typeof content === 'string') {
    return content;
  }
  return content
    .filter((part): part is Extract<ContentPart, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('');
}

/** Reduce an unknown thrown value to a message string. */
function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
