/**
 * Transitional local model identifiers for the agentic suite.
 *
 * Model routing — which model builds and which reviews — is the `routing`
 * section of the root `harness.config.json`, loaded by
 * `config/harness-config.ts` (#2801). The pinned Harness catalog re-exported
 * here only names the launch ids the interim fallback launcher can dispatch.
 * Opus, Sol and Fable launch ids resolve from that catalog through the
 * policy's `latest` globs when first read, so no version of them is pinned in
 * this repository and importing this module needs no file access.
 * Local preset IDs feed `runtime/provider-profiles.ts` `OPENROUTER_PRESETS`.
 *
 * There is no other hardcoded model-id literal under `.llm/tools/agentic/**`
 * (enforced by `config/no-hardcoded-volatile_test.ts`).
 */

/** Preview Agent Tasks create catalog; never infer these from connector capabilities. */
export const COPILOT_AGENT_TASK_MODEL_IDS = [
  'claude-sonnet-4.6',
  'claude-opus-4.6',
  'gpt-5.2-codex',
  'gpt-5.3-codex',
  'gpt-5.4',
] as const;

/**
 * The newest launch id the pinned Harness catalog offers for a policy model
 * with a `latest` glob. Fails loudly rather than falling back to a pinned id.
 */
function latestLaunchId(model: 'opus' | 'sol' | 'fable'): string {
  const { routing } = loadHarnessConfig();
  const id = resolveModelId(routing, model, Object.values(ROUTING_MODEL_IDS));
  if (id === undefined) {
    throw new RangeError(
      `no pinned launch id matches ${HARNESS_CONFIG_PATH} routing model "${model}"`,
    );
  }
  return id;
}

/** First-party model ids used by transitional local provider tools. */
export const MODEL_IDS: Readonly<{
  codexSol: string;
  codexLuna: typeof ROUTING_MODEL_IDS.lunaNative;
  fable: string;
  opus: string;
  antigravity: 'agy';
  antigravityDocs: 'gemini-3.6-flash-high';
}> = Object.freeze(
  {
    /** Latest Sol (policy `latest` glob) in the pinned launch catalog. */
    get codexSol(): string {
      return latestLaunchId('sol');
    },
    /** OpenAI/Codex compatibility capability; not a route in the routing policy. */
    codexLuna: ROUTING_MODEL_IDS.lunaNative,
    /** Latest Fable (policy `latest` glob) in the pinned launch catalog. */
    get fable(): string {
      return latestLaunchId('fable');
    },
    /** Latest Opus (policy `latest` glob) in the pinned launch catalog. */
    get opus(): string {
      return latestLaunchId('opus');
    },
    /** Google/Antigravity CLI identifier. */
    antigravity: 'agy',
    /** Google/Antigravity documentation and evidence model. */
    antigravityDocs: 'gemini-3.6-flash-high',
  } as const,
);

/** The pinned Harness catalog names the launch ids the interim fallback launcher can dispatch. */
import { ROUTING_MODEL_IDS } from '@harness/models';
import { HARNESS_CONFIG_PATH, loadHarnessConfig, resolveModelId } from './harness-config.ts';
import { OPENROUTER_LAUNCHER_MODEL_IDS } from '@harness/openrouter-launcher-policy';
export { ROUTING_MODEL_IDS };

/**
 * Native-provider model ids in the CLI-argument spelling the rollout canary
 * passes to `provider-canary` (`claude`/`codex` `--model` args). These use the
 * provider CLIs' own dashed spelling and follow the latest Opus and Sol globs.
 */
export const NATIVE_CANARY_MODEL_ARGS: Readonly<{
  claudeOpus: string;
  codex: string;
}> = Object.freeze({
  get claudeOpus(): string {
    return MODEL_IDS.opus;
  },
  get codex(): string {
    return MODEL_IDS.codexSol;
  },
});

/**
 * API launcher approvals projected from the pinned Harness routing document.
 * INTERIM #270: remaining native/legacy presets in this module still need the
 * configuration/discovery boundary (https://github.com/rickylabs/harness/issues/270).
 * Catalog membership alone never grants API spending or evaluation certification.
 */
export const OPENROUTER_MODEL_IDS: Readonly<Record<string, string>> = OPENROUTER_LAUNCHER_MODEL_IDS;

/**
 * Retired OpenRouter model ids accepted only while deserializing historical
 * run state. They are deliberately absent from every active selector.
 */
export const LEGACY_OPENROUTER_MODEL_IDS = {
  minimaxM3: 'minimax/minimax-m3',
  deepseekV4Flash0731: 'deepseek/deepseek-v4-flash-0731',
  qwen38Max: 'qwen/qwen3.8-max',
  grok45: 'x-ai/grok-4.5',
} as const;

/** OpenRouter models approved for explicit Claude hybrid delegation. */
export type CurrentOpenRouterModelId =
  typeof OPENROUTER_MODEL_IDS[keyof typeof OPENROUTER_MODEL_IDS];
export type LegacyOpenRouterModelId =
  typeof LEGACY_OPENROUTER_MODEL_IDS[keyof typeof LEGACY_OPENROUTER_MODEL_IDS];
export type HybridDelegationModelId =
  | typeof OPENROUTER_MODEL_IDS.implEvaluator
  | typeof OPENROUTER_MODEL_IDS.planEvaluator;
export const HYBRID_DELEGATION_MODEL_IDS: readonly HybridDelegationModelId[] = [
  OPENROUTER_MODEL_IDS.implEvaluator,
  OPENROUTER_MODEL_IDS.planEvaluator,
] as const;

/** Default OpenRouter worker for Claude hybrid delegation. */
export const HYBRID_DELEGATION_DEFAULT_MODEL: HybridDelegationModelId =
  OPENROUTER_MODEL_IDS.implEvaluator;

/** Open models approved for formal evaluation without paid closed-model routing. */
export const OPEN_EVALUATOR_MODEL_IDS: readonly [
  typeof OPENROUTER_MODEL_IDS.planEvaluator,
  typeof OPENROUTER_MODEL_IDS.implEvaluator,
] = [
  OPENROUTER_MODEL_IDS.planEvaluator,
  OPENROUTER_MODEL_IDS.implEvaluator,
] as const;
export type OpenEvaluatorModelId = typeof OPEN_EVALUATOR_MODEL_IDS[number];

/** OpenRouter model ids invoked through the native OpenCode lane. */
export const OPENCODE_MODEL_IDS: Readonly<Record<string, string>> = {
  /** Vision-capable adversarial design evaluator. */
  visionEval: ROUTING_MODEL_IDS.kimiK3OpenRouter,
  grok: ROUTING_MODEL_IDS.grok47OpenRouter,
  grokGo: ROUTING_MODEL_IDS.grok47Go,
  museSpark: ROUTING_MODEL_IDS.museSpark13StandardOpenRouter,
} as const;
