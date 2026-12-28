/**
 * Provider-neutral per-turn generation options.
 *
 * {@linkcode GenerationOptions} is the **owned** vocabulary a caller uses to tune
 * a single model turn — reasoning, tool choice, prompt caching, an output-token
 * cap, and a provider-options escape hatch — without naming any provider SDK
 * type. The agent loop threads it from
 * {@linkcode import('../ports/agent-loop.ts').AgentLoopInput} into the
 * {@linkcode import('../ports/chat-client.ts').ChatClientRequest}, and each E2
 * provider adapter maps it to that provider's native request shape (Anthropic
 * `chat({ reasoning, toolChoice, promptCache })`, OpenAI `reasoning_effort` /
 * `reasoning.effort` / `tool_choice`, OpenRouter `reasoning:{effort}`; Ollama
 * has no reasoning wire and treats reasoning as a no-op).
 *
 * Every field is optional: omitting `GenerationOptions` entirely leaves
 * provider defaults untouched.
 *
 * @module
 */

/**
 * Reasoning effort level, normalized across providers (aligned with
 * `@tanstack/ai` 1.x `ReasoningLevel`).
 *
 * `'off'` disables reasoning/extended-thinking where the model allows it
 * (omitting thinking on Claude 4.5–4.8 Opus / 4.6 Sonnet, sending `disabled`
 * on models that support it, mapping to `between_tools` on Sonnet 5.5, and
 * clamping to the minimum supported tier on models with mandatory adaptive
 * thinking such as Opus 5.5 / Fable 5.x). `'minimal' | 'low' | 'medium' |
 * 'high' | 'xhigh' | 'max'` map to each provider's native effort tier. When
 * unset, the provider's own default applies.
 */
export type ReasoningEffort =
  | 'off'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

/**
 * Structured reasoning configuration for a single turn.
 *
 * Allows callers to specify an explicit token budget (for budget-thinking
 * models) and whether reasoning summaries should be streamed alongside the
 * effort tier.
 */
export interface ReasoningConfig {
  /** Reasoning effort tier (`'off'` disables reasoning where supported). */
  readonly level: ReasoningEffort;
  /** Optional explicit thinking token budget (for budget-thinking models). */
  readonly budgetTokens?: number;
  /**
   * Whether the provider should stream reasoning text/summaries when supported.
   * Defaults to `true` when omitted.
   */
  readonly summary?: boolean;
}

/**
 * Reasoning setting for a turn: either a shorthand {@linkcode ReasoningEffort}
 * tier or a structured {@linkcode ReasoningConfig}.
 */
export type ReasoningOption = ReasoningEffort | ReasoningConfig;

/**
 * Provider-neutral tool selection policy for a turn (aligned with
 * `@tanstack/ai` 1.x `ToolChoice`).
 *
 * - `'auto'`: the model decides whether to call a tool.
 * - `'none'`: the model must not call any tool.
 * - `'required'`: the model must call at least one tool (mapped to Anthropic
 *   `{ type: 'any' }` / OpenAI `'required'`).
 * - `{ type: 'tool', name }`: the model must call the named tool.
 */
export type ToolChoice =
  | 'auto'
  | 'none'
  | 'required'
  | { readonly type: 'tool'; readonly name: string };

/**
 * Automatic prompt-cache retention policy forwarded to `@tanstack/ai` 1.x.
 *
 * `'short'` (default in `@tanstack/ai` 1.x) enables ephemeral caching, `'long'`
 * requests extended retention (e.g. Anthropic 1h ephemeral TTL or OpenAI 24h
 * retention when opted in), and `'none'` disables automatic cache markers.
 */
export type PromptCacheRetention = 'none' | 'short' | 'long';

/**
 * Automatic prompt-cache configuration for a turn.
 *
 * Pass a retention string directly or an object with retention and an optional
 * cache key. Anthropic honors `retention` (`'none' | 'short' | 'long'`) via
 * `cache_control` breakpoints and ignores `key`. OpenAI-compatible endpoints
 * honor `key` (falling back to `threadId`) and `retention` when the provider
 * opts into `promptCacheKey: true`; OpenRouter and Ollama send no automatic
 * cache fields.
 */
export type PromptCacheOptions =
  | PromptCacheRetention
  | {
    /** Cache retention window (`'none'` disables automatic cache markers). */
    readonly retention: PromptCacheRetention;
    /**
     * Optional explicit cache key for providers that accept `prompt_cache_key`
     * (such as OpenAI-compatible providers configured with
     * `promptCacheKey: true`). Ignored by Anthropic.
     */
    readonly key?: string;
  };

/**
 * Per-turn generation options threaded provider-neutrally through the chat seam.
 *
 * @example Per-message effort picker (eis-chat-shaped)
 * ```ts
 * import type { GenerationOptions, ReasoningEffort } from '@netscript/ai/contracts';
 *
 * const perMessage = (effort: ReasoningEffort): GenerationOptions => ({
 *   reasoningEffort: effort,
 *   maxOutputTokens: 2_048,
 *   promptCache: 'short',
 * });
 * ```
 */
export interface GenerationOptions {
  /**
   * Shorthand reasoning/extended-thinking effort for this turn. When both
   * {@linkcode GenerationOptions.reasoning} and `reasoningEffort` are set,
   * `reasoning` takes precedence. Providers without a reasoning wire (Ollama)
   * treat reasoning as a no-op.
   */
  readonly reasoningEffort?: ReasoningEffort;
  /**
   * Structured reasoning configuration (effort tier, optional `budgetTokens`,
   * optional `summary` toggle). Takes precedence over
   * {@linkcode GenerationOptions.reasoningEffort} when both are provided.
   */
  readonly reasoning?: ReasoningOption;
  /**
   * Provider-neutral tool selection policy for this turn. Replaces raw
   * provider-specific `tool_choice` keys in `providerOptions` / `modelOptions`.
   */
  readonly toolChoice?: ToolChoice;
  /**
   * Upper bound on output tokens for this turn, mapped to each provider's native
   * max-output field (Anthropic/OpenAI-compatible/OpenRouter `max_tokens`,
   * OpenAI Responses `max_output_tokens`). On Anthropic budget-thinking models,
   * the thinking budget is clamped below this cap (or dropped when the cap is
   * `<= 1024`) so `max_tokens` is never silently raised above the requested cap.
   */
  readonly maxOutputTokens?: number;
  /**
   * Automatic prompt-caching policy for this turn. Defaults to `@tanstack/ai`
   * 1.x's `'short'` when omitted; set `'none'` to disable automatic markers.
   * Anthropic honors `retention` via `cache_control`; OpenAI-compatible
   * endpoints emit `prompt_cache_key` / `prompt_cache_retention` when
   * `promptCacheKey: true` is configured on the provider.
   */
  readonly promptCache?: PromptCacheOptions;
  /**
   * Provider-specific request-body options merged into the adapter's
   * `modelOptions` after the normalized fields. Escape hatch for provider wire
   * keys the neutral surface does not model; keys here override the normalized
   * mapping. Provider adapters validate keys against their supported transport
   * allowlist and reject unsupported or silently dropped keys before IO.
   */
  readonly providerOptions?: Readonly<Record<string, unknown>>;
}

/**
 * Resolve either {@linkcode GenerationOptions.reasoning} or
 * {@linkcode GenerationOptions.reasoningEffort} into a normalized
 * {@linkcode ReasoningConfig}, or `undefined` when neither is set.
 */
export function resolveGenerationReasoning(
  options: GenerationOptions | undefined,
): ReasoningConfig | undefined {
  if (options === undefined) return undefined;
  const raw = options.reasoning ?? options.reasoningEffort;
  if (raw === undefined) return undefined;
  return typeof raw === 'string' ? { level: raw } : raw;
}
