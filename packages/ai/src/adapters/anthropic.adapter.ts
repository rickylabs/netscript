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
import type { FetchWrapper, ReasoningOption as TanstackReasoningOption } from '@tanstack/ai';
import { ANTHROPIC_MODELS, anthropicText, createAnthropicChat } from '@tanstack/ai-anthropic';

import {
  type GenerationOptions,
  type ReasoningEffort,
  resolveGenerationReasoning,
} from '../contracts/generation.ts';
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

/** Exact `modelOptions` allowlist honored by `@tanstack/ai-anthropic` 1.x. */
const SUPPORTED_ANTHROPIC_MODEL_OPTION_KEYS = new Set<string>([
  'cache_control',
  'container',
  'context_management',
  'fallbacks',
  'max_tokens',
  'mcp_servers',
  'service_tier',
  'stop_sequences',
  'temperature',
  'tool_choice',
  'top_k',
  'top_p',
]);

/**
 * Bundled models that have no `off` entry in `ANTHROPIC_MODEL_REASONING` and
 * run without thinking when `thinking` is omitted from the Messages request.
 */
const OMIT_THINKING_ON_OFF_MODELS = new Set<string>([
  'claude-opus-4-5',
  'claude-opus-4-6',
  'claude-sonnet-4-6',
  'claude-opus-4-7',
  'claude-opus-4-8',
]);

/** Matches Claude models with native adaptive thinking (4.6+ and 5.x). */
const ADAPTIVE_THINKING_RE = /opus-4-[6-9]|sonnet-4-[6-9]|opus-5|sonnet-5|fable-5|mythos-5/;

/** Matches `@tanstack/ai` 1.x's default thinking budgets per effort tier. */
const DEFAULT_REASONING_BUDGETS: Readonly<Record<Exclude<ReasoningEffort, 'off'>, number>> = {
  minimal: 1_024,
  low: 2_048,
  medium: 8_192,
  high: 16_384,
  xhigh: 16_384,
  max: 16_384,
};

const MIN_THINKING_BUDGET = 1_024;

/** Bundled models whose upstream reasoning table supports budget-based thinking. */
const BUDGET_CAPABLE_MODELS = new Set<string>([
  'claude-opus-4-5',
  'claude-opus-4-6',
  'claude-sonnet-4-5',
  'claude-sonnet-4-6',
  'claude-haiku-4-5',
]);

/** Bundled models whose upstream reasoning table supports native `'off'` -> `disabled`. */
const NATIVE_DISABLED_ON_OFF_MODELS = new Set<string>([
  'claude-sonnet-4-5',
  'claude-haiku-4-5',
  'claude-sonnet-5',
  'claude-haiku-5-5',
]);

/** Strip a trailing `-YYYYMMDD` snapshot suffix for capability/reasoning lookups. */
function canonicalAnthropicModelId(model: ModelId): string {
  return model.replace(/-\d{8}$/, '');
}

function rejectsSampling(model: ModelId | undefined): boolean {
  if (model === undefined) return false;
  const canonical = canonicalAnthropicModelId(model);
  return /^claude-(?:opus|sonnet|haiku|fable|mythos)-(?:4-(?:[7-9]|[1-9]\d+)|[5-9]\b|[1-9]\d+\b)/
    .test(canonical);
}

function rejectsForcedTool(model: ModelId | undefined): boolean {
  if (model === undefined) return false;
  const canonical = canonicalAnthropicModelId(model);
  return /^claude-(?:(?:fable|mythos)-5-(?:[1-9]\d*)|(?:opus|sonnet)-5-(?:[5-9]|[1-9]\d+))/
    .test(canonical);
}

function usesBudgetThinking(
  canonical: string,
  budgetTokens: number | undefined,
): boolean {
  if (!BUDGET_CAPABLE_MODELS.has(canonical)) return false;
  return !ADAPTIVE_THINKING_RE.test(canonical) || budgetTokens !== undefined;
}

function clampBudgetForCap(
  level: Exclude<ReasoningEffort, 'off'>,
  requestedBudget: number | undefined,
  maxTokens: number | undefined,
): number | null | undefined {
  if (maxTokens === undefined) return requestedBudget;
  if (maxTokens <= MIN_THINKING_BUDGET) return null;
  const desired = requestedBudget ?? DEFAULT_REASONING_BUDGETS[level];
  return Math.max(MIN_THINKING_BUDGET, Math.min(desired, maxTokens - 1));
}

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
 * - Models whose upstream table lacks an `off` tier but run without thinking
 *   when omitted (`claude-opus-4-5`, `claude-opus-4-6`, `claude-sonnet-4-6`,
 *   `claude-opus-4-7`, `claude-opus-4-8`) return `undefined` for `'off'` so
 *   thinking is not accidentally clamped up to `'low'`.
 * - `claude-opus-5` returns `undefined` for `'off'` here and receives
 *   `thinking: { type: 'disabled' }` via {@linkcode createAnthropicWrapFetch}.
 * - Budget-thinking models clamp `budgetTokens` below `maxTokens` (or drop
 *   reasoning when `maxTokens <= 1024`) so `max_tokens` is never silently raised
 *   above the caller's requested cap.
 * - Uncataloged additive or dated model IDs return `undefined` here and are
 *   handled via {@linkcode createAnthropicWrapFetch} without triggering upstream
 *   ignored-reasoning warnings.
 */
export function anthropicReasoningOption(
  options: GenerationOptions,
  model?: ModelId,
  maxTokens?: number,
): TanstackReasoningOption | undefined {
  const reasoning = resolveGenerationReasoning(options);
  if (reasoning === undefined) return undefined;
  if (model !== undefined && !BUNDLED_MODEL_IDS.includes(model)) return undefined;

  const canonical = model === undefined ? undefined : canonicalAnthropicModelId(model);
  if (reasoning.level === 'off') {
    if (
      canonical !== undefined &&
      (OMIT_THINKING_ON_OFF_MODELS.has(canonical) || canonical === 'claude-opus-5')
    ) {
      return undefined;
    }
    return reasoning.summary !== undefined ? { level: 'off', summary: reasoning.summary } : 'off';
  }

  let budgetTokens = reasoning.budgetTokens;
  if (canonical !== undefined && usesBudgetThinking(canonical, reasoning.budgetTokens)) {
    const cap = maxTokens ?? options.maxOutputTokens;
    const clamped = clampBudgetForCap(reasoning.level, reasoning.budgetTokens, cap);
    if (clamped === null) return undefined;
    budgetTokens = clamped;
  }

  if (budgetTokens !== undefined || reasoning.summary !== undefined) {
    return {
      level: reasoning.level,
      ...(budgetTokens !== undefined ? { budgetTokens } : {}),
      ...(reasoning.summary !== undefined ? { summary: reasoning.summary } : {}),
    };
  }
  return reasoning.level;
}

/**
 * Validate Anthropic `modelOptions` and neutral request options before transport IO.
 *
 * - Rejects `thinking` and `output_config` in `modelOptions` / `providerOptions`
 *   with a migration error pointing to `options.reasoning` / `options.reasoningEffort`.
 * - Rejects unknown `modelOptions` keys that `@tanstack/ai-anthropic` 1.x would
 *   silently drop (`inference_geo`, `metadata`, `speed`, `betas`, etc.).
 * - Rejects non-default sampling (`temperature`, `top_p`, `top_k`) on Claude
 *   4.7+/5.x models (`rejectsSampling`).
 * - Rejects forced tool choice (`any` / `required` / named `tool`) on models
 *   that forbid forced tools (`rejectsForcedTool`) and on budget-thinking models
 *   when reasoning is active on the turn.
 */
export function validateAnthropicModelOptions(
  options: Readonly<Record<string, unknown>>,
  model?: ModelId,
  request?: ChatClientRequest,
): void {
  const reject = (message: string): never => {
    throw new InvalidModelOptionsError(ANTHROPIC_PROVIDER_ID, message);
  };

  for (const [key, value] of Object.entries(options)) {
    if (value === undefined) continue;
    if (key === 'thinking') {
      reject(
        '`modelOptions.thinking` is not honored by `@tanstack/ai-anthropic` 1.x; ' +
          'set `options.reasoning` or `options.reasoningEffort` instead.',
      );
    }
    if (key === 'output_config') {
      reject(
        '`modelOptions.output_config` is not honored by `@tanstack/ai-anthropic` 1.x; ' +
          'set `options.reasoning` or `options.reasoningEffort` instead.',
      );
    }
    if (key === 'system') {
      reject(
        '`modelOptions.system` is not honored by `@tanstack/ai-anthropic` 1.x; ' +
          'set `request.system` instead.',
      );
    }
    if (!SUPPORTED_ANTHROPIC_MODEL_OPTION_KEYS.has(key)) {
      reject(
        `Unsupported Anthropic modelOptions key "${key}" is not honored by ` +
          '`@tanstack/ai-anthropic` 1.x and would be dropped silently.',
      );
    }
  }

  const forcedTool = isForcedToolChoice(options.tool_choice, request?.options?.toolChoice);
  if (forcedTool) {
    if (rejectsForcedTool(model)) {
      reject('This model accepts only auto or none tool_choice.');
    }
    if (model !== undefined && isThinkingActive(model, options, request)) {
      reject('Forced tool_choice cannot be combined with active thinking.');
    }
  }

  if (!rejectsSampling(model)) return;

  if (options.top_k !== undefined) reject('This model requires omitted top_k.');
  for (const [key, defaultValue] of [['temperature', 1], ['top_p', 1]] as const) {
    if (options[key] !== undefined && options[key] !== defaultValue) {
      reject('This model requires omitted or default sampling parameters.');
    }
  }
}

function isForcedToolChoice(
  rawToolChoice: unknown,
  neutralToolChoice: GenerationOptions['toolChoice'],
): boolean {
  if (rawToolChoice !== undefined) {
    const toolType = typeof rawToolChoice === 'string'
      ? rawToolChoice
      : typeof rawToolChoice === 'object' && rawToolChoice !== null && 'type' in rawToolChoice
      ? (rawToolChoice as { type?: unknown }).type
      : undefined;
    return toolType !== 'auto' && toolType !== 'none';
  }
  if (neutralToolChoice === undefined) return false;
  return neutralToolChoice === 'required' || typeof neutralToolChoice === 'object';
}

function isThinkingActive(
  model: ModelId,
  options: Readonly<Record<string, unknown>>,
  request: ChatClientRequest | undefined,
): boolean {
  const reasoning = resolveGenerationReasoning(request?.options);
  if (reasoning === undefined) return false;
  const canonical = canonicalAnthropicModelId(model);
  if (reasoning.level === 'off') {
    // Models that omit or disable thinking on `'off'` leave thinking inactive.
    if (
      OMIT_THINKING_ON_OFF_MODELS.has(canonical) ||
      canonical === 'claude-opus-5' ||
      NATIVE_DISABLED_ON_OFF_MODELS.has(canonical)
    ) {
      return false;
    }
    // Mandatory adaptive models (and uncataloged 4.7+/5.x additive IDs) keep
    // thinking active even on `'off'`.
    return BUNDLED_MODEL_IDS.includes(canonical) || rejectsSampling(model);
  }
  if (usesBudgetThinking(canonical, reasoning.budgetTokens)) {
    const cap = typeof options.max_tokens === 'number' && Number.isFinite(options.max_tokens)
      ? options.max_tokens
      : request?.options?.maxOutputTokens;
    return clampBudgetForCap(reasoning.level, reasoning.budgetTokens, cap) !== null;
  }
  return true;
}

/**
 * Forward reasoning wire fields onto the Anthropic Messages JSON body for:
 * - `claude-opus-5` with `off` (`thinking: { type: 'disabled' }`), and
 * - explicitly configured additive or dated model IDs outside `ANTHROPIC_MODELS`.
 */
function createAnthropicWrapFetch(
  model: ModelId,
): (
  request: ChatClientRequest,
  context?: { readonly maxTokens?: number },
) => FetchWrapper | undefined {
  const bundledExact = BUNDLED_MODEL_IDS.includes(model);
  const canonical = canonicalAnthropicModelId(model);
  const canonicalBundled = BUNDLED_MODEL_IDS.includes(canonical);

  return (request, context) => {
    const reasoning = resolveGenerationReasoning(request.options);
    if (reasoning === undefined) return undefined;

    if (bundledExact) {
      if (canonical === 'claude-opus-5' && reasoning.level === 'off') {
        return patchJsonBody((patched) => {
          patched.thinking = { type: 'disabled' };
        });
      }
      return undefined;
    }

    // Dated snapshot alias of a bundled catalog model (e.g. `claude-sonnet-4-5-20250929`).
    if (canonicalBundled) {
      if (reasoning.level === 'off') {
        if (OMIT_THINKING_ON_OFF_MODELS.has(canonical)) return undefined;
        if (canonical === 'claude-sonnet-5-5') {
          return patchJsonBody((patched) => {
            patched.thinking = { type: 'between_tools' };
          });
        }
        if (canonical === 'claude-opus-5' || NATIVE_DISABLED_ON_OFF_MODELS.has(canonical)) {
          return patchJsonBody((patched) => {
            patched.thinking = { type: 'disabled' };
          });
        }
        return patchJsonBody((patched) => {
          patched.thinking = {
            type: 'adaptive',
            display: reasoning.summary === false ? 'omitted' : 'summarized',
          };
          mergeOutputConfig(patched, { effort: 'low' });
        });
      }

      if (usesBudgetThinking(canonical, reasoning.budgetTokens)) {
        return patchJsonBody((patched) => {
          const cap = context?.maxTokens ??
            (typeof patched.max_tokens === 'number' ? patched.max_tokens : undefined);
          const clamped = clampBudgetForCap(
            reasoning.level as Exclude<ReasoningEffort, 'off'>,
            reasoning.budgetTokens,
            cap,
          );
          if (clamped === null) return;
          patched.thinking = {
            type: 'enabled',
            budget_tokens: clamped ??
              DEFAULT_REASONING_BUDGETS[reasoning.level as Exclude<ReasoningEffort, 'off'>],
          };
        });
      }

      return patchJsonBody((patched) => {
        patched.thinking = {
          type: 'adaptive',
          display: reasoning.summary === false ? 'omitted' : 'summarized',
        };
        mergeOutputConfig(patched, {
          effort: reasoning.level === 'minimal' ? 'low' : reasoning.level,
        });
      });
    }

    // Uncataloged current/future Claude 4.7+/5.x model (e.g. `claude-opus-5-6`, `claude-sonnet-5-6`).
    if (rejectsSampling(model)) {
      return patchJsonBody((patched) => {
        patched.thinking = {
          type: 'adaptive',
          display: reasoning.summary === false ? 'omitted' : 'summarized',
        };
        mergeOutputConfig(patched, {
          effort: reasoning.level === 'off' || reasoning.level === 'minimal'
            ? 'low'
            : reasoning.level,
        });
      });
    }

    // Other unknown additive model ID (e.g. non-Claude test/custom IDs).
    return patchJsonBody((patched) => {
      if (reasoning.level === 'off') {
        patched.thinking = { type: 'disabled' };
      } else {
        mergeOutputConfig(patched, {
          effort: reasoning.level === 'minimal' ? 'low' : reasoning.level,
        });
      }
    });
  };
}

function patchJsonBody(mutate: (body: Record<string, unknown>) => void): FetchWrapper {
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
    mutate(patched);
    return await next(input, { ...init, body: JSON.stringify(patched) });
  };
}

function mergeOutputConfig(
  patched: Record<string, unknown>,
  fields: Readonly<Record<string, unknown>>,
): void {
  const existing = typeof patched.output_config === 'object' && patched.output_config !== null &&
      !Array.isArray(patched.output_config)
    ? patched.output_config as Record<string, unknown>
    : {};
  patched.output_config = { ...existing, ...fields };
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
  /** SDK retry count; set to zero when `withRetryingChatClient` owns retries. Omission keeps the SDK default. */
  readonly maxRetries?: number;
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
    if (
      config.maxRetries !== undefined &&
      (!Number.isInteger(config.maxRetries) || config.maxRetries < 0)
    ) {
      throw new RangeError('AnthropicModelProvider.maxRetries must be a non-negative integer.');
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
      const maxRetries = this.#config.maxRetries;
      const clientConfig = baseURL !== undefined || maxRetries !== undefined
        ? {
          ...(baseURL !== undefined ? { baseURL } : {}),
          ...(maxRetries !== undefined ? { maxRetries } : {}),
        }
        : undefined;
      return apiKey === undefined
        ? anthropicTextWithModels(resolved, clientConfig)
        : createAnthropicChatWithModels(resolved, apiKey, clientConfig);
    }, {
      name: ANTHROPIC_PROVIDER_ID,
      kind: 'text',
      mapModelOptions: anthropicGenerationModelOptions,
      mapReasoning: (options, context) =>
        anthropicReasoningOption(options, resolved, context?.maxTokens),
      createWrapFetch: createAnthropicWrapFetch(resolved),
      validateModelOptions: (options, request) =>
        validateAnthropicModelOptions(options, resolved, request),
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
