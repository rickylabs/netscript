/**
 * Anthropic model-provider adapter — wraps `@tanstack/ai-anthropic`.
 *
 * This adapter surfaces the TanStack Anthropic model catalog through the E1
 * {@linkcode ModelProviderPort} (discovery: `listModels` / `getModel` /
 * `supports`) and constructs the underlying TanStack text client on demand
 * ({@linkcode AnthropicModelProvider.createChatClient}). It is registered into
 * the shared model registry by the `@netscript/ai/anthropic` subpath entrypoint;
 * this file holds the implementation and takes the heavy provider SDK
 * dependency, keeping the base `@netscript/ai` entrypoint free of it.
 *
 * @module
 */

import { createModel, extendAdapter } from '@tanstack/ai';
import type { FetchWrapper, ReasoningOption } from '@tanstack/ai';
import { ANTHROPIC_MODELS, anthropicText, createAnthropicChat } from '@tanstack/ai-anthropic';

import type { GenerationOptions, ReasoningEffort } from '../contracts/generation.ts';
import type { ModelDescriptor, ModelHandle, ModelId } from '../contracts/model.ts';
import { AiError, InvalidModelOptionsError } from '../contracts/errors.ts';
import type { ModelProviderPort } from '../ports/model-provider.ts';
import type { ChatClientPort, ChatClientRequest } from '../ports/chat-client.ts';
import { type ProviderUsageObserver, toTanstackChatClient } from './tanstack-chat-client.ts';

/**
 * Registry id under which {@linkcode AnthropicModelProvider} self-registers.
 */
export const ANTHROPIC_PROVIDER_ID = 'anthropic' as const;

const BUNDLED_MODEL_IDS: readonly string[] = ANTHROPIC_MODELS;

/**
 * Map per-turn {@linkcode GenerationOptions} to Anthropic's native `modelOptions`
 * request-body keys.
 *
 * In `@tanstack/ai-anthropic` 1.x, thinking and `output_config.effort` moved to
 * the top-level `chat({ reasoning })` option (mapped by
 * {@linkcode anthropicReasoningOption}); `modelOptions` carries only non-reasoning
 * fields such as `max_tokens`. Returns `undefined` when nothing is set.
 */
export function anthropicGenerationModelOptions(
  options: GenerationOptions,
): Readonly<Record<string, unknown>> | undefined {
  if (options.maxOutputTokens === undefined) return undefined;
  return { max_tokens: options.maxOutputTokens };
}

/**
 * Map per-turn {@linkcode GenerationOptions} to `@tanstack/ai` 1.x's top-level
 * `chat({ reasoning })` option for bundled Anthropic models.
 *
 * Cataloged models in `ANTHROPIC_MODELS` (including Sonnet 5.5, Opus 5.5,
 * Fable 5.1/5.2, and Sonnet 4.5) are translated natively by
 * `@tanstack/ai-anthropic` 1.x using each model's exact reasoning table
 * (`between_tools`, mandatory adaptive thinking, `output_config.effort`, or
 * legacy budget-based thinking). Uncataloged day-0 additive model IDs return
 * `undefined` here and are handled via {@linkcode createAdditiveReasoningWrapFetch}
 * so the upstream adapter never emits an ignored-reasoning warning.
 */
export function anthropicReasoningOption(
  options: GenerationOptions,
  model?: ModelId,
): ReasoningOption | undefined {
  if (options.reasoningEffort === undefined) return undefined;
  if (model !== undefined && !BUNDLED_MODEL_IDS.includes(model)) return undefined;
  return options.reasoningEffort;
}

/**
 * Validate Anthropic `modelOptions` before transport IO.
 *
 * Rejects `thinking` and `output_config` in `modelOptions` / `providerOptions`
 * because `@tanstack/ai-anthropic` 1.x drops unknown `modelOptions` keys and
 * reads reasoning solely from `chat({ reasoning })` (`options.reasoningEffort`).
 * Also rejects incompatible sampling (`temperature`, `top_p`, `top_k`) and
 * forced `tool_choice` values on Claude 4.7+/5.x models before hitting the wire.
 */
export function validateAnthropicModelOptions(
  options: Readonly<Record<string, unknown>>,
  model?: ModelId,
): void {
  if ('thinking' in options && options.thinking !== undefined) {
    throw new InvalidModelOptionsError(
      ANTHROPIC_PROVIDER_ID,
      '`modelOptions.thinking` is not honored by `@tanstack/ai-anthropic` 1.x; ' +
        'set `options.reasoningEffort` instead.',
    );
  }
  if ('output_config' in options && options.output_config !== undefined) {
    throw new InvalidModelOptionsError(
      ANTHROPIC_PROVIDER_ID,
      '`modelOptions.output_config` is not honored by `@tanstack/ai-anthropic` 1.x; ' +
        'set `options.reasoningEffort` instead.',
    );
  }
  if (!isCurrentClaude(model)) return;

  const reject = (message: string): never => {
    throw new InvalidModelOptionsError(ANTHROPIC_PROVIDER_ID, message);
  };

  const toolChoice = options.tool_choice;
  const toolType = typeof toolChoice === 'string'
    ? toolChoice
    : typeof toolChoice === 'object' && toolChoice !== null && 'type' in toolChoice
    ? toolChoice.type
    : undefined;
  if (toolChoice !== undefined && toolType !== 'auto' && toolType !== 'none') {
    reject('This model accepts only auto or none tool_choice.');
  }
  if (options.top_k !== undefined) reject('This model requires omitted top_k.');
  for (const [key, defaultValue] of [['temperature', 1], ['top_p', 1]] as const) {
    if (options[key] !== undefined && options[key] !== defaultValue) {
      reject('This model requires omitted or default sampling parameters.');
    }
  }
}

function isCurrentClaude(model: ModelId | undefined): boolean {
  return model !== undefined &&
    /^claude-(?:opus|sonnet|haiku|fable|mythos)-(?:4-[7-9]|5\b)/.test(model);
}

/**
 * Forward `options.reasoningEffort` onto the Anthropic Messages JSON body for
 * explicitly configured day-0 additive models outside `ANTHROPIC_MODELS`.
 */
function createAdditiveReasoningWrapFetch(
  model: ModelId,
): (request: ChatClientRequest) => FetchWrapper | undefined {
  if (BUNDLED_MODEL_IDS.includes(model)) return () => undefined;
  return (request) => {
    const effort: ReasoningEffort | undefined = request.options?.reasoningEffort;
    if (effort === undefined) return undefined;
    return (next) => async (input, init) => {
      if (typeof init?.body !== 'string') return await next(input, init);
      let parsed: unknown;
      try {
        parsed = JSON.parse(init.body);
      } catch {
        return await next(input, init);
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return await next(input, init);
      }
      const patched: Record<string, unknown> = { ...(parsed as Record<string, unknown>) };
      if (effort === 'off') {
        patched.thinking = { type: 'disabled' };
      } else {
        const existingOutputConfig =
          typeof patched.output_config === 'object' && patched.output_config !== null &&
            !Array.isArray(patched.output_config)
            ? patched.output_config as Record<string, unknown>
            : {};
        patched.output_config = {
          ...existingOutputConfig,
          effort: effort === 'minimal' ? 'low' : effort,
        };
      }
      return await next(input, { ...init, body: JSON.stringify(patched) });
    };
  };
}

/**
 * Configuration for {@linkcode AnthropicModelProvider}.
 *
 * All fields are optional: when `apiKey` is omitted the wrapped TanStack client
 * checks `ANTHROPIC_AUTH_TOKEN`, then `ANTHROPIC_OAUTH_TOKEN`, then
 * `ANTHROPIC_API_KEY` when the stream starts. Explicit request/provider keys win.
 */
export interface AnthropicModelProviderConfig {
  /** Anthropic credential. When omitted, uses the wrapped client's environment fallback. */
  readonly apiKey?: string;
  /** Override the API base URL (e.g. to route through a gateway/proxy). */
  readonly baseURL?: string;
  /**
   * Explicit additional API model IDs, merged with the bundled catalog.
   * Discovery and construction stay offline; an ID alone supplies no unknown
   * capabilities or token limits. The provider snapshots and deduplicates IDs.
   */
  readonly models?: readonly string[];
}

const INPUT_MODALITIES = ['text', 'image', 'document'] as const;

/**
 * A {@linkcode ModelProviderPort} backed by `@tanstack/ai-anthropic`.
 *
 * The model catalog is taken verbatim from the wrapped package's
 * `ANTHROPIC_MODELS`, extended with explicitly configured API IDs through
 * TanStack's public model extension seam. Additional IDs do not imply
 * capability metadata.
 * Streaming clients created by
 * {@linkcode AnthropicModelProvider.createChatClient} are cancelled by passing
 * an `AbortController` to the TanStack `chat()` / `chatStream()` call — the
 * documented stop path for long-lived streams (F-13).
 *
 * @example Register and resolve a model
 * ```ts
 * import '@netscript/ai/anthropic'; // self-registers the provider
 * import { getModel } from '@netscript/ai';
 *
 * const handle = await getModel('anthropic:claude-sonnet-5-5');
 * ```
 */
export class AnthropicModelProvider implements ModelProviderPort {
  /** Stable registry id (`"anthropic"`). */
  readonly id: string = ANTHROPIC_PROVIDER_ID;
  readonly #config: AnthropicModelProviderConfig;
  readonly #modelIds: readonly string[];

  /** Construct a provider bound to the given `config` (defaults to `{}`). */
  constructor(config: AnthropicModelProviderConfig = {}) {
    if (
      config.models !== undefined &&
      (!Array.isArray(config.models) ||
        Array.from(config.models).some((id) =>
          typeof id !== 'string' || id.length === 0 || id.trim() !== id
        ))
    ) {
      throw new AiError('Anthropic models must be an array of non-empty, unpadded API model IDs.');
    }
    this.#config = { ...config };
    this.#modelIds = [...new Set([...BUNDLED_MODEL_IDS, ...(config.models ?? [])])];
  }

  /**
   * List the bundled catalog plus this provider's explicit additional IDs.
   */
  listModels(): Promise<readonly ModelDescriptor[]> {
    return Promise.resolve(this.#modelIds.map((id) => describeAnthropicModel(id)));
  }

  /**
   * Resolve a model id to a {@linkcode ModelHandle}.
   *
   * @throws {AiError} When `modelId` is not part of the Anthropic catalog.
   */
  getModel(modelId: ModelId): Promise<ModelHandle> {
    if (!this.supports(modelId)) {
      return Promise.reject(
        new AiError(
          `Model "${modelId}" is not offered by the "${ANTHROPIC_PROVIDER_ID}" provider.`,
        ),
      );
    }
    return Promise.resolve({
      providerId: this.id,
      descriptor: describeAnthropicModel(modelId),
    });
  }

  /** Whether `modelId` is a member of the Anthropic catalog. */
  supports(modelId: ModelId): boolean {
    return this.#modelIds.includes(modelId);
  }

  /**
   * Construct an owned {@linkcode ChatClientPort} for `model`.
   *
   * The wrapped TanStack Anthropic text adapter is translated to the owned
   * chat vocabulary internally (no provider-SDK type escapes the public
   * surface). Per-turn cancellation flows through the port's
   * `stream(_, { signal })` option, which forwards to the TanStack
   * `AbortController` — the documented stop path so no request is left
   * un-cancellable (F-13).
   *
   * @param model - A model id from the Anthropic catalog.
   * @returns An owned chat client bound to `model`.
   * @throws {AiError} When `model` is not in the Anthropic catalog.
   *
   * @example Stream one turn with cancellation
   * ```ts
   * const provider = new AnthropicModelProvider({ apiKey });
   * const client = provider.createChatClient('claude-sonnet-5-5');
   * const abort = new AbortController();
   * setTimeout(() => abort.abort(), 5_000);
   * for await (const event of client.stream({ messages }, { signal: abort.signal })) {
   *   if (event.type === 'text') console.log(event.delta);
   * }
   * ```
   */
  createChatClient(model: ModelId): ChatClientPort {
    // Narrow the owned string id against the runtime catalog so no
    // `@tanstack/ai-anthropic` type appears in the public signature (D3).
    const resolved = this.#modelIds.find((candidate) => candidate === model);
    if (resolved === undefined) {
      throw new AiError(
        `Model "${model}" is not offered by the "${ANTHROPIC_PROVIDER_ID}" provider.`,
      );
    }
    const models = this.#modelIds.map((id) =>
      createModel(id, BUNDLED_MODEL_IDS.includes(id) ? INPUT_MODALITIES : ['text'] as const)
    );
    const anthropicTextWithModels = extendAdapter(anthropicText, models);
    const createAnthropicChatWithModels = extendAdapter(createAnthropicChat, models);
    return toTanstackChatClient((connection) => {
      const apiKey = nonEmpty(connection?.apiKey) ?? nonEmpty(this.#config.apiKey);
      const baseURL = nonEmpty(connection?.baseURL) ?? nonEmpty(this.#config.baseURL);
      const clientConfig = baseURL === undefined ? undefined : { baseURL };
      return apiKey === undefined
        ? anthropicTextWithModels(resolved, clientConfig)
        : createAnthropicChatWithModels(resolved, apiKey, clientConfig);
    }, {
      name: ANTHROPIC_PROVIDER_ID,
      kind: 'text',
      mapModelOptions: anthropicGenerationModelOptions,
      mapReasoning: (options) => anthropicReasoningOption(options, resolved),
      createWrapFetch: createAdditiveReasoningWrapFetch(resolved),
      validateModelOptions: (options) => validateAnthropicModelOptions(options, resolved),
      createUsageObserver: createAnthropicUsageObserver,
    });
  }
}

/** Preserve cumulative Messages usage spanning message_start and message_delta. */
function createAnthropicUsageObserver(): ProviderUsageObserver {
  const counts: Record<string, number> = {};
  const serverCounts: Record<string, number> = {};
  let iterations: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined;
  const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const recordCounts = (
    source: Readonly<Record<string, unknown>>,
    keys: readonly string[],
    target: Record<string, number>,
  ): void => {
    for (const key of keys) {
      const count = source[key];
      if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) {
        target[key] = count;
      }
    }
  };
  return {
    observe(frame) {
      if (!isRecord(frame)) return;
      const reported = frame.type === 'message_start' && isRecord(frame.message)
        ? frame.message.usage
        : frame.type === 'message_delta'
        ? frame.usage
        : undefined;
      if (!isRecord(reported)) return;
      // Deltas are cumulative snapshots, not increments. Later reported
      // fields replace earlier ones; omitted input/cache fields retain start.
      recordCounts(reported, [
        'input_tokens',
        'output_tokens',
        'cache_creation_input_tokens',
        'cache_read_input_tokens',
      ], counts);
      if (isRecord(reported.cache_creation)) {
        recordCounts(reported.cache_creation, ['ephemeral_1h_input_tokens'], counts);
      }
      if (isRecord(reported.output_tokens_details)) {
        recordCounts(reported.output_tokens_details, ['thinking_tokens'], counts);
      }
      if (isRecord(reported.server_tool_use)) {
        recordCounts(reported.server_tool_use, [
          'web_search_requests',
          'web_fetch_requests',
        ], serverCounts);
      }
      if (Array.isArray(reported.iterations) && reported.iterations.length > 0) {
        const mapped: Record<string, unknown>[] = [];
        for (const item of reported.iterations) {
          if (!isRecord(item)) continue;
          mapped.push({
            ...(item.type !== undefined && { type: item.type }),
            ...(typeof item.model === 'string' && item.model.length > 0 && { model: item.model }),
            ...(item.input_tokens !== undefined && { inputTokens: item.input_tokens }),
            ...(item.output_tokens !== undefined && { outputTokens: item.output_tokens }),
            ...(item.cache_creation_input_tokens !== undefined &&
              { cacheCreationInputTokens: item.cache_creation_input_tokens }),
            ...(item.cache_read_input_tokens !== undefined &&
              { cacheReadInputTokens: item.cache_read_input_tokens }),
          });
        }
        if (mapped.length > 0) iterations = mapped;
      }
    },
    read() {
      if (Object.keys(counts).length === 0) return undefined;
      // Messages input_tokens excludes cache reads/writes. The owned total
      // input contract follows TanStack 1.x and includes both exactly once.
      const promptTokens = (counts.input_tokens ?? 0) +
        (counts.cache_read_input_tokens ?? 0) + (counts.cache_creation_input_tokens ?? 0);
      const completionTokens = counts.output_tokens ?? 0;
      const promptTokensDetails = {
        ...(counts.cache_creation_input_tokens !== undefined &&
          { cacheWriteTokens: counts.cache_creation_input_tokens }),
        ...(counts.ephemeral_1h_input_tokens !== undefined &&
          { cacheWrite1hTokens: counts.ephemeral_1h_input_tokens }),
        ...(counts.cache_read_input_tokens !== undefined &&
          { cachedTokens: counts.cache_read_input_tokens }),
      };
      const completionTokensDetails = {
        ...(counts.thinking_tokens !== undefined &&
          { reasoningTokens: counts.thinking_tokens }),
      };
      const serverToolUse = {
        ...(serverCounts.web_search_requests !== undefined &&
          { webSearchRequests: serverCounts.web_search_requests }),
        ...(serverCounts.web_fetch_requests !== undefined &&
          { webFetchRequests: serverCounts.web_fetch_requests }),
      };
      const providerUsageDetails = {
        ...(Object.keys(serverToolUse).length > 0 && { serverToolUse }),
        ...(iterations !== undefined && { iterations }),
      };
      return {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        ...(Object.keys(promptTokensDetails).length > 0 && { promptTokensDetails }),
        ...(Object.keys(completionTokensDetails).length > 0 && { completionTokensDetails }),
        ...(Object.keys(providerUsageDetails).length > 0 && { providerUsageDetails }),
      };
    },
  };
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.length > 0 ? value : undefined;
}

/** Build the {@linkcode ModelDescriptor} for an Anthropic model id. */
function describeAnthropicModel(id: string): ModelDescriptor {
  return {
    id,
    provider: ANTHROPIC_PROVIDER_ID,
    displayName: id,
    capabilities: BUNDLED_MODEL_IDS.includes(id)
      ? {
        streaming: true,
        tools: true,
        vision: true,
        inputModalities: INPUT_MODALITIES,
      }
      : undefined,
  };
}
