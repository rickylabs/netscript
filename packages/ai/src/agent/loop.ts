/**
 * `createAgentLoop()` — the E3 agent loop.
 *
 * Drives the model↔tool cycle as an explicit typestate machine
 * (`idle → running → awaiting-tool → running → done | aborted | errored`) and
 * yields the {@linkcode AgentChunk} stream. Both collaborators — the chat client
 * source ({@linkcode ChatModelProviderPort}) and the tool registry
 * ({@linkcode ToolRegistryPort}) — are supplied by **factory injection** (A10);
 * this module imports no concrete provider or registry.
 *
 * Design highlights:
 * - **Bounded steps.** `maxSteps` caps model↔tool iterations; exceeding it
 *   settles the run in `errored` with an {@linkcode AgentMaxStepsExceededError}.
 * - **Bounded context.** A {@linkcode HistoryStrategy} (default sliding window)
 *   truncates the transcript sent to the model each turn.
 * - **Real usage.** Per-turn usage comes from the provider's finish event; the
 *   loop sums those real numbers — it never estimates from string length.
 * - **Cancellation.** `stop()` and the per-run `AbortSignal` unwind to the
 *   `aborted` terminal state and a final `done` chunk; nothing hangs or leaks.
 *
 * @module
 */

import type { AgentChunk } from '../contracts/chunk.ts';
import type { Message, ThinkingBlock } from '../contracts/message.ts';
import type { ModelId, ModelRef } from '../contracts/model.ts';
import type { ToolCall, ToolResult } from '../contracts/tool.ts';
import type { CompletionTokensDetails, PromptTokensDetails, Usage } from '../contracts/usage.ts';
import type { ChatFinishReason, ChatModelProviderPort } from '../ports/chat-client.ts';
import type { TelemetryPort, TelemetrySpan } from '../ports/telemetry.ts';
import { createNoopTelemetryPort } from '../ports/telemetry.ts';
import type { ToolInvocationOptions, ToolRegistryPort } from '../ports/tool-registry.ts';
import { createNoopToolRegistry } from '../ports/tool-registry.ts';
import type { AgentLoopInput, AgentLoopOptions, AgentLoopPort } from '../ports/agent-loop.ts';
import type { HistoryStrategy } from './history.ts';
import { slidingWindowHistory } from './history.ts';
import type { AgentLoopState } from './state.ts';
import { AgentMaxStepsExceededError } from './errors.ts';

/** Default `maxSteps` when neither the run options nor the deps set one. */
export const DEFAULT_MAX_STEPS = 8;

/**
 * Dependencies for {@linkcode createAgentLoop}. Every collaborator is injected;
 * the loop constructs none of them itself (A10).
 */
export interface AgentLoopDeps {
  /** Source of single-turn chat clients, bound per model id. */
  readonly modelProvider: ChatModelProviderPort;
  /** Registry resolving tool handlers. Defaults to a no-op (no tools). */
  readonly tools?: ToolRegistryPort;
  /** Telemetry port used to record AI spans/events. Defaults to a no-op. */
  readonly telemetry?: TelemetryPort;
  /** Transcript-truncation strategy. Defaults to a sliding window. */
  readonly history?: HistoryStrategy;
  /** Step bound used when a run supplies no `maxSteps`. */
  readonly defaultMaxSteps?: number;
}

/**
 * A live agent loop: an {@linkcode AgentLoopPort} plus its observable
 * {@linkcode AgentLoop.state} and a {@linkcode AgentLoop.stop} control.
 */
export interface AgentLoop extends AgentLoopPort {
  /** The current typestate of the loop. */
  readonly state: AgentLoopState;
  /**
   * Request cancellation of the in-flight run. The active run unwinds to the
   * `aborted` terminal state and completes; calling it with no active run is a
   * no-op.
   */
  stop(): void;
}

/**
 * Create an agent loop from injected collaborators.
 *
 * @example Run a bounded loop and consume its chunk stream
 * ```ts
 * import { type ChatModelProviderPort, createAgentLoop, type ToolRegistryPort } from "@netscript/ai/agent";
 * import type { Message } from "@netscript/ai/contracts";
 *
 * declare const modelProvider: ChatModelProviderPort;
 * declare const tools: ToolRegistryPort;
 * declare const messages: Message[];
 *
 * const loop = createAgentLoop({ modelProvider, tools });
 * const abort = new AbortController();
 * for await (const chunk of loop.run({ model: "anthropic:claude-sonnet-5-5", messages }, {
 *   signal: abort.signal,
 *   maxSteps: 6,
 * })) {
 *   if (chunk.type === "text") Deno.stdout.writeSync(new TextEncoder().encode(chunk.delta));
 *   if (chunk.type === "done") break;
 * }
 * // abort.abort() (or loop.stop()) settles the run in the `aborted` state.
 * ```
 */
export function createAgentLoop(deps: AgentLoopDeps): AgentLoop {
  const provider = deps.modelProvider;
  const tools = deps.tools ?? createNoopToolRegistry();
  const telemetry = deps.telemetry ?? createNoopTelemetryPort();
  const history = deps.history ?? slidingWindowHistory();
  const configuredMaxSteps = deps.defaultMaxSteps ?? DEFAULT_MAX_STEPS;

  let state: AgentLoopState = 'idle';
  let activeController: AbortController | null = null;

  async function* run(
    input: AgentLoopInput,
    options?: AgentLoopOptions,
  ): AsyncGenerator<AgentChunk> {
    const maxSteps = options?.maxSteps ?? configuredMaxSteps;
    const controller = new AbortController();
    activeController = controller;
    const signal = combineSignals(options?.signal, controller.signal);

    const aggregate: MutableUsage = {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      promptDetails: {},
      completionDetails: {},
    };
    let sawUsage = false;
    const working: Message[] = [...input.messages];
    const modelId = resolveModelId(input.model);
    const threadId = input.threadId !== undefined && input.threadId.trim().length > 0
      ? input.threadId
      : crypto.randomUUID();
    const runSpan = telemetry.startSpan('gen_ai.chat', {
      'gen_ai.provider.name': provider.id,
      'gen_ai.request.model': modelId,
      'gen_ai.operation.name': 'chat',
      'netscript.ai.max_steps': maxSteps,
    });

    state = 'running';
    try {
      for (let step = 0;; step++) {
        if (signal.aborted) {
          state = 'aborted';
          yield doneChunk(sawUsage, aggregate);
          return;
        }
        if (step >= maxSteps) {
          state = 'errored';
          const error = new AgentMaxStepsExceededError(maxSteps);
          yield { type: 'error', error: error.message, cause: error };
          yield doneChunk(sawUsage, aggregate);
          return;
        }

        const client = provider.createChatClient(modelId);
        const messages = history.apply(working);
        const turnSpan = telemetry.startSpan('gen_ai.chat.turn', {
          'gen_ai.provider.name': provider.id,
          'gen_ai.request.model': modelId,
          'gen_ai.operation.name': 'chat',
          'netscript.ai.step': step,
          'netscript.ai.tool_count': input.tools?.length ?? 0,
        });

        let assistantText = '';
        let pendingThinkingText = '';
        const turnThinking: ThinkingBlock[] = [];
        const turnToolCalls: ToolCall[] = [];
        let turnFinishReason: ChatFinishReason | undefined;
        let turnErrored = false;

        try {
          for await (
            const event of client.stream(
              {
                messages,
                system: input.system,
                tools: input.tools,
                options: input.options,
                threadId,
                context: input.context,
              },
              { signal },
            )
          ) {
            if (signal.aborted) {
              break;
            }
            switch (event.type) {
              case 'text': {
                assistantText += event.delta;
                yield { type: 'text', delta: event.delta };
                break;
              }
              case 'reasoning': {
                if (event.redacted && event.signature !== undefined) {
                  if (pendingThinkingText.length > 0) {
                    turnThinking.push({ content: pendingThinkingText });
                    pendingThinkingText = '';
                  }
                  turnThinking.push({
                    content: '',
                    signature: event.signature,
                    redacted: true,
                  });
                } else if (event.signature !== undefined) {
                  turnThinking.push({
                    content: pendingThinkingText + event.delta,
                    signature: event.signature,
                  });
                  pendingThinkingText = '';
                } else if (event.delta.length > 0) {
                  pendingThinkingText += event.delta;
                }
                if (event.delta.length > 0) {
                  // Reasoning deltas are surfaced verbatim but not folded into the
                  // committed assistant transcript text (they are a separate trace).
                  yield { type: 'reasoning', delta: event.delta };
                }
                break;
              }
              case 'tool-call': {
                turnToolCalls.push(event.toolCall);
                telemetry.recordEvent('gen_ai.tool.call', {
                  'gen_ai.provider.name': provider.id,
                  'gen_ai.request.model': modelId,
                  'gen_ai.tool.name': event.toolCall.name,
                  'netscript.ai.step': step,
                });
                yield { type: 'tool-call', toolCall: event.toolCall };
                break;
              }
              case 'finish': {
                turnFinishReason = event.finishReason;
                if (event.usage) {
                  sawUsage = true;
                  addUsage(aggregate, event.usage);
                  recordUsage(turnSpan, event.usage);
                  yield { type: 'usage', usage: event.usage };
                }
                break;
              }
              case 'error': {
                turnErrored = true;
                if (event.usage) {
                  sawUsage = true;
                  addUsage(aggregate, event.usage);
                  recordUsage(turnSpan, event.usage);
                  yield { type: 'usage', usage: event.usage };
                }
                turnSpan.recordException(event.cause ?? event.message);
                yield { type: 'error', error: event.message, cause: event.cause };
                break;
              }
            }
            if (turnErrored) {
              break;
            }
          }
        } finally {
          turnSpan.setAttribute('netscript.ai.tool_calls', turnToolCalls.length);
          turnSpan.end();
        }

        if (signal.aborted) {
          state = 'aborted';
          yield doneChunk(sawUsage, aggregate);
          return;
        }
        if (turnErrored) {
          state = 'errored';
          yield doneChunk(sawUsage, aggregate);
          return;
        }

        if (pendingThinkingText.length > 0) {
          turnThinking.push({ content: pendingThinkingText });
        }

        const assistantMessage: Message = {
          role: 'assistant',
          content: assistantText,
          ...(turnToolCalls.length > 0 ? { toolCalls: turnToolCalls } : {}),
          ...(turnThinking.length > 0 ? { thinking: turnThinking } : {}),
        };
        working.push(assistantMessage);
        yield { type: 'message', message: assistantMessage };

        // Do not dispatch tool calls when the turn was truncated (`length`):
        // tool call arguments may be incomplete or malformed.
        if (turnToolCalls.length === 0 || turnFinishReason === 'length') {
          state = 'done';
          yield doneChunk(sawUsage, aggregate);
          return;
        }

        state = 'awaiting-tool';
        for (const call of turnToolCalls) {
          if (signal.aborted) {
            state = 'aborted';
            yield doneChunk(sawUsage, aggregate);
            return;
          }
          const result = await executeToolCall(tools, call, {
            signal,
            context: input.context,
          });
          yield { type: 'tool-result', result };
          working.push(toToolMessage(result, call));
        }
        state = 'running';
      }
    } catch (cause) {
      runSpan.recordException(cause);
      if (signal.aborted) {
        state = 'aborted';
        yield doneChunk(sawUsage, aggregate);
        return;
      }
      state = 'errored';
      yield { type: 'error', error: errorMessage(cause), cause };
      yield doneChunk(sawUsage, aggregate);
    } finally {
      if (sawUsage) {
        recordUsage(runSpan, buildAggregateUsage(aggregate));
      }
      runSpan.end();
      if (activeController === controller) {
        activeController = null;
      }
    }
  }

  return {
    get state(): AgentLoopState {
      return state;
    },
    run(input: AgentLoopInput, options?: AgentLoopOptions): AsyncIterable<AgentChunk> {
      return run(input, options);
    },
    stop(): void {
      activeController?.abort(new DOMException('Agent loop stopped.', 'AbortError'));
    },
  };
}

type MutablePromptDetails = { -readonly [K in keyof PromptTokensDetails]?: number };
type MutableCompletionDetails = { -readonly [K in keyof CompletionTokensDetails]?: number };

/** Mutable accumulator mirror of the readonly {@linkcode Usage} fields. */
interface MutableUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  promptDetails: MutablePromptDetails;
  completionDetails: MutableCompletionDetails;
}

const PROMPT_DETAIL_KEYS: readonly (keyof PromptTokensDetails)[] = [
  'cachedTokens',
  'cacheWriteTokens',
  'cacheWrite1hTokens',
  'audioTokens',
  'imageTokens',
  'textTokens',
  'documentTokens',
];

const COMPLETION_DETAIL_KEYS: readonly (keyof CompletionTokensDetails)[] = [
  'reasoningTokens',
  'audioTokens',
  'imageTokens',
  'textTokens',
];

/** Sum a turn's real usage (including cache and reasoning details) into the run aggregate. */
function addUsage(aggregate: MutableUsage, usage: Usage): void {
  aggregate.promptTokens += usage.promptTokens;
  aggregate.completionTokens += usage.completionTokens;
  aggregate.totalTokens += usage.totalTokens;
  const promptDetails = usage.promptTokensDetails;
  if (promptDetails !== undefined) {
    for (const key of PROMPT_DETAIL_KEYS) {
      const value = promptDetails[key];
      if (typeof value === 'number') {
        aggregate.promptDetails[key] = (aggregate.promptDetails[key] ?? 0) + value;
      }
    }
  }
  const completionDetails = usage.completionTokensDetails;
  if (completionDetails !== undefined) {
    for (const key of COMPLETION_DETAIL_KEYS) {
      const value = completionDetails[key];
      if (typeof value === 'number') {
        aggregate.completionDetails[key] = (aggregate.completionDetails[key] ?? 0) + value;
      }
    }
  }
}

function buildAggregateUsage(aggregate: MutableUsage): Usage {
  const hasPromptDetails = Object.keys(aggregate.promptDetails).length > 0;
  const hasCompletionDetails = Object.keys(aggregate.completionDetails).length > 0;
  return {
    promptTokens: aggregate.promptTokens,
    completionTokens: aggregate.completionTokens,
    totalTokens: aggregate.totalTokens,
    ...(hasPromptDetails ? { promptTokensDetails: { ...aggregate.promptDetails } } : {}),
    ...(hasCompletionDetails
      ? { completionTokensDetails: { ...aggregate.completionDetails } }
      : {}),
  };
}

/** Record provider-reported usage on an injected telemetry span. */
function recordUsage(span: TelemetrySpan, usage: Usage): void {
  span.setAttribute('gen_ai.usage.input_tokens', usage.promptTokens);
  span.setAttribute('gen_ai.usage.output_tokens', usage.completionTokens);
  span.setAttribute('netscript.ai.usage.total_tokens', usage.totalTokens);
  if (usage.promptTokensDetails?.cachedTokens !== undefined) {
    span.setAttribute(
      'gen_ai.usage.cache_read.input_tokens',
      usage.promptTokensDetails.cachedTokens,
    );
  }
  if (usage.promptTokensDetails?.cacheWriteTokens !== undefined) {
    span.setAttribute(
      'gen_ai.usage.cache_creation.input_tokens',
      usage.promptTokensDetails.cacheWriteTokens,
    );
  }
  if (usage.promptTokensDetails?.cacheWrite1hTokens !== undefined) {
    span.setAttribute(
      'netscript.ai.usage.cache_write_1h_tokens',
      usage.promptTokensDetails.cacheWrite1hTokens,
    );
  }
  if (usage.completionTokensDetails?.reasoningTokens !== undefined) {
    span.setAttribute(
      'netscript.ai.usage.reasoning_tokens',
      usage.completionTokensDetails.reasoningTokens,
    );
  }
}

/** Build the terminal `done` chunk, carrying aggregate usage when any was seen. */
function doneChunk(sawUsage: boolean, aggregate: MutableUsage): AgentChunk {
  if (!sawUsage) {
    return { type: 'done' };
  }
  return { type: 'done', usage: buildAggregateUsage(aggregate) };
}

/**
 * Execute one tool call through the injected registry, never throwing.
 *
 * `options` carries the run's ambient, provider-invisible values: the combined
 * abort signal, and the run's
 * {@linkcode import('../contracts/context.ts').RequestContext}. A handler can
 * therefore read request-local application state that never reached the model.
 */
async function executeToolCall(
  tools: ToolRegistryPort,
  call: ToolCall,
  options: ToolInvocationOptions,
): Promise<ToolResult> {
  const handler = tools.resolveHandler(call.name);
  if (!handler) {
    return {
      toolCallId: call.id,
      content: `No handler registered for tool "${call.name}".`,
      state: 'error',
      error: 'tool-not-found',
    };
  }
  try {
    return await handler(call, options);
  } catch (cause) {
    return {
      toolCallId: call.id,
      content: errorMessage(cause),
      state: 'error',
      error: errorMessage(cause),
    };
  }
}

/** Convert an executed tool result into a `tool`-role transcript message. */
function toToolMessage(result: ToolResult, call: ToolCall): Message {
  return {
    role: 'tool',
    content: result.content,
    toolCallId: result.toolCallId,
    name: call.name,
    ...(result.state === 'error' ? { isError: true } : {}),
  };
}

/** Resolve the provider-scoped model id from a {@linkcode ModelRef}. */
function resolveModelId(model: ModelRef): ModelId {
  if (typeof model !== 'string') {
    return model.model;
  }
  const separator = model.indexOf(':');
  return separator >= 0 ? model.slice(separator + 1) : model;
}

/** Merge an optional external signal with the loop's internal stop signal. */
function combineSignals(external: AbortSignal | undefined, internal: AbortSignal): AbortSignal {
  return external ? AbortSignal.any([external, internal]) : internal;
}

/** Reduce an unknown thrown value to a message string. */
function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
