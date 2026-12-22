/**
 * Provider-neutral per-turn generation options.
 *
 * {@linkcode GenerationOptions} is the **owned** vocabulary a caller uses to tune
 * a single model turn — reasoning effort, an output-token cap, and an open
 * provider-options escape hatch — without naming any provider SDK type. The
 * agent loop threads it from {@linkcode import('../ports/agent-loop.ts').AgentLoopInput}
 * into the {@linkcode import('../ports/chat-client.ts').ChatClientRequest}, and each
 * E2 provider adapter maps it to that provider's native request shape
 * (Anthropic `thinking`/`output_config.effort`, OpenAI `reasoning_effort`,
 * OpenRouter `reasoning:{effort}`; Ollama has no reasoning wire and treats
 * `reasoningEffort` as a no-op).
 *
 * Every field is optional and additive: omitting `GenerationOptions` entirely
 * leaves existing adapter call sites unchanged.
 *
 * @module
 */

/**
 * Reasoning effort level, normalized across providers (aligned with
 * `@tanstack/ai` 1.x `ReasoningLevel`).
 *
 * `'off'` explicitly disables reasoning/extended-thinking where the model
 * allows it (models with mandatory thinking clamp up to their minimum tier;
 * Sonnet 5.5 maps `'off'` to `between_tools`). `'minimal' | 'low' | 'medium' |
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
 * Automatic prompt-cache retention policy forwarded to `@tanstack/ai` 1.x.
 *
 * `'short'` (default in `@tanstack/ai` 1.x) enables ephemeral caching, `'long'`
 * requests extended retention (e.g. Anthropic 1h ephemeral TTL), and `'none'`
 * disables automatic cache markers.
 */
export type PromptCacheRetention = 'none' | 'short' | 'long';

/**
 * Automatic prompt-cache configuration for a turn.
 *
 * Pass a retention string directly or an object to supply an explicit cache
 * key (otherwise `@tanstack/ai` defaults the cache key to `threadId`).
 */
export type PromptCacheOptions =
  | PromptCacheRetention
  | {
    /** Cache retention window (`'none'` disables automatic cache markers). */
    readonly retention: PromptCacheRetention;
    /** Optional explicit cache key (defaults to the turn's `threadId`). */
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
   * Reasoning/extended-thinking effort for this turn. Adapters map it natively;
   * providers without a reasoning wire (Ollama) treat it as a no-op.
   */
  readonly reasoningEffort?: ReasoningEffort;
  /**
   * Upper bound on output tokens for this turn, mapped to each provider's native
   * max-output field (Anthropic/OpenAI-compatible/OpenRouter `max_tokens`).
   */
  readonly maxOutputTokens?: number;
  /**
   * Automatic prompt-caching policy for this turn. Defaults to `@tanstack/ai`
   * 1.x's `'short'` when omitted; set `'none'` to disable automatic markers.
   */
  readonly promptCache?: PromptCacheOptions;
  /**
   * Open, provider-specific request-body options merged verbatim into the
   * adapter's `modelOptions` after the normalized fields. Escape hatch for wire
   * keys the neutral surface does not model; keys here override the normalized
   * mapping. Values are provider-defined and pass through untouched.
   */
  readonly providerOptions?: Readonly<Record<string, unknown>>;
}
