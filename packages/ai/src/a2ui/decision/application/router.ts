/**
 * Answers a request with a known screen, when a decision model is sure enough.
 *
 * @module
 */

import { checkSafeData } from '../../application/catalog-check.ts';
import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { isPrototypeKey } from '../../domain/schema/guards.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import { assertClosedCatalogMessages } from '../../inference/application/assert-messages.ts';
import { A2uiInferenceError } from '../../inference/domain/errors.ts';
import { type A2uiScreen, isScreenAvailable } from '../domain/screen.ts';
import type { A2uiSlot, SlotData } from '../domain/slots.ts';
import type { A2uiDecisionModel, A2uiDecisionQuestion } from '../ports/decision-model.ts';
import { askModel } from './ask-model.ts';
import { NO_OPTION } from './define-screen.ts';
import { type Candidate, type Fact, findCandidates, previewCandidate, readFacts } from './facts.ts';
import { createScreen, indexScreens } from './screen-notation.ts';

/** Most values among which a decision model chooses for one slot. */
const MAX_CANDIDATES = 64;
const DEFAULT_MIN_CONFIDENCE = 0.7;
const DEFAULT_TIMEOUT_MS = 5_000;

/** Why a router gives no screen. */
export type A2uiDecisionFallbackReason =
  | 'no-screen'
  | 'low-confidence'
  | 'missing-slot'
  | 'too-many-candidates'
  | 'invalid-answer'
  | 'model-error';

/** The result of {@link A2uiDecisionRouter.route}. */
export type A2uiDecisionOutcome =
  | {
    /** A screen answers the request. */
    readonly kind: 'surface';
    /** ID of the screen. */
    readonly screen: string;
    /** ID of the new surface. */
    readonly surfaceId: string;
    /** Messages that show the screen. */
    readonly messages: readonly AgentToRendererMessage[];
    /** The lowest confidence among the answers that led here, or 1 without a question. */
    readonly confidence: number;
  }
  | {
    /** The request needs no screen. */
    readonly kind: 'text';
    readonly confidence: number;
  }
  | {
    /** The router cannot decide, so the caller answers in another way. */
    readonly kind: 'fallback';
    readonly reason: A2uiDecisionFallbackReason;
  };

/** Options of {@link createA2uiDecisionRouter}. */
export interface A2uiDecisionRouterOptions {
  /** The screens to choose from. */
  readonly screens: readonly A2uiScreen[];
  /** The model that answers the questions. */
  readonly model: A2uiDecisionModel;
  /** Catalogs of the renderer. The default is the Basic Catalog. A request can name others. */
  readonly catalogs?: readonly A2uiCatalogDefinition[];
  /** Lowest confidence that counts, from 0 to 1. The default is 0.7. */
  readonly minConfidence?: number;
  /** Time limit of one model call in milliseconds. The default is 5,000. */
  readonly timeoutMs?: number;
}

/** A request to {@link A2uiDecisionRouter.route}. */
export interface A2uiDecisionRouteRequest {
  /** The situation, for example the last message of the user. The model reads it. */
  readonly state: string;
  /**
   * The values that a screen may show, as plain data.
   *
   * The model reads up to 80 characters of each value that fits a slot, so pass only what it may
   * know. Nothing else can appear on the screen.
   */
  readonly facts?: Readonly<Record<string, unknown>>;
  /** ID of a screen that the caller has chosen. The router then only fills its slots. */
  readonly screen?: string;
  /** Catalogs that this renderer supports. The default is the option of the router. */
  readonly catalogs?: readonly A2uiCatalogDefinition[];
  /** ID of the new surface. The default is the ID of the screen with a random suffix. */
  readonly surfaceId?: string;
  /** Stops the request. */
  readonly signal?: AbortSignal;
}

/** Chooses a screen and fills it from facts. */
export interface A2uiDecisionRouter {
  /**
   * Answers one request with at most two model calls.
   *
   * @throws {A2uiInferenceError} When `state` or `facts` holds a secret, or `facts` is no plain
   * data within the limits. The model is not called then.
   */
  route(request: A2uiDecisionRouteRequest): Promise<A2uiDecisionOutcome>;
}

type Step<Value> =
  | { readonly ok: true; readonly value: Value; readonly confidence: number }
  | { readonly ok: false; readonly outcome: A2uiDecisionOutcome };

function fallback(reason: A2uiDecisionFallbackReason): { ok: false; outcome: A2uiDecisionOutcome } {
  return { ok: false, outcome: { kind: 'fallback', reason } };
}

/** How a slot gets its value: from a known place, from a closed answer, or by choosing a fact. */
type SlotPlan =
  | { readonly kind: 'value'; readonly value: SlotData | undefined }
  | { readonly kind: 'answer'; readonly question: A2uiDecisionQuestion }
  | {
    readonly kind: 'candidates';
    readonly question: A2uiDecisionQuestion;
    readonly candidates: readonly Candidate[];
  };

function planSlot(
  name: string,
  slot: A2uiSlot,
  facts: readonly Fact[],
): SlotPlan | 'too-many-candidates' {
  const subject = slot.description ?? name;
  if (slot.from !== undefined) {
    const known = facts.filter(({ pointer }) => pointer === slot.from);
    return { kind: 'value', value: findCandidates(known, slot)[0]?.value };
  }
  if (slot.type === 'boolean') {
    return {
      kind: 'answer',
      question: { id: name, kind: 'yes-no', text: `Is this true: ${subject}?` },
    };
  }
  if (slot.type === 'choice') {
    const options = slot.options.map((option) => ({ id: option, description: option }));
    return {
      kind: 'answer',
      question: { id: name, kind: 'choice', text: `Which option is right: ${subject}?`, options },
    };
  }
  const candidates = findCandidates(facts, slot);
  if (candidates.length > MAX_CANDIDATES) return 'too-many-candidates';
  if (candidates.length === 0) return { kind: 'value', value: undefined };
  return {
    kind: 'candidates',
    candidates,
    question: {
      id: name,
      kind: 'choice',
      text: `Which value belongs here: ${subject}?`,
      options: [
        ...candidates.map((candidate) => ({
          id: candidate.pointer,
          description: previewCandidate(candidate),
        })),
        { id: NO_OPTION, description: 'None of these values.' },
      ],
    },
  };
}

function assertReadable(state: string): void {
  const violation = checkSafeData(state, 'The value of "state"');
  if (violation) {
    throw new A2uiInferenceError('validation', violation.message, {
      code: 'A2UI_DECISION_STATE_REJECTED',
    });
  }
}

/** Rejects a surface ID that no message may carry, before a model is asked. */
function assertSurfaceId(surfaceId: string | undefined): void {
  if (surfaceId !== '' && !(surfaceId !== undefined && isPrototypeKey(surfaceId))) return;
  throw new A2uiInferenceError('validation', '"surfaceId" is empty or a prototype key.', {
    code: 'A2UI_DECISION_INVALID_SURFACE_ID',
  });
}

/**
 * Creates a router that answers with one of your screens and needs no language model for it.
 *
 * A decision model chooses the screen and picks each value from `facts`. It never writes a value,
 * so it cannot invent one. When it is not sure, the outcome is a `fallback`, and the caller answers
 * in another way.
 *
 * @example Show the state of an order
 * ```ts
 * import {
 *   type A2uiDecisionModel,
 *   createA2uiDecisionRouter,
 *   defineA2uiScreen,
 * } from '@netscript/ai/a2ui/decision';
 *
 * const orderStatus = defineA2uiScreen({
 *   id: 'order-status',
 *   description: 'The state of one order.',
 *   slots: { number: { type: 'text', required: true, from: '/order/number' } },
 *   components: [{ id: 'root', component: 'Text', text: { '@path': '/number' } }],
 * });
 *
 * // Connect a model here. This one always chooses the first option.
 * const model: A2uiDecisionModel = {
 *   decide: ({ questions }) =>
 *     Promise.resolve(questions.map((question) => ({
 *       id: question.id,
 *       value: question.kind === 'yes-no' ? true : question.options[0]!.id,
 *       confidence: 0.9,
 *     }))),
 * };
 *
 * const router = createA2uiDecisionRouter({ screens: [orderStatus], model });
 * const outcome = await router.route({
 *   state: 'Where is my order?',
 *   facts: { order: { number: '8492' } },
 * });
 * outcome.kind; // "surface"
 * ```
 */
export function createA2uiDecisionRouter(options: A2uiDecisionRouterOptions): A2uiDecisionRouter {
  const { model, minConfidence = DEFAULT_MIN_CONFIDENCE, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  if (!(minConfidence >= 0 && minConfidence <= 1)) {
    throw new RangeError('"minConfidence" is a number from 0 to 1.');
  }
  const index = indexScreens(options.screens);

  const ask = (
    { state, signal }: A2uiDecisionRouteRequest,
    questions: readonly A2uiDecisionQuestion[],
  ) => askModel(model, { state, questions }, timeoutMs, signal);

  const chooseScreen = async (
    request: A2uiDecisionRouteRequest,
    screens: readonly A2uiScreen[],
  ): Promise<Step<A2uiScreen>> => {
    if (request.screen !== undefined) {
      const screen = screens.find(({ id }) => id === request.screen);
      return screen ? { ok: true, value: screen, confidence: 1 } : fallback('no-screen');
    }
    if (screens.length === 0) return fallback('no-screen');
    const asked = await ask(request, [
      { id: 'needed', kind: 'yes-no', text: 'Does the answer need one of the screens?' },
      {
        id: 'screen',
        kind: 'choice',
        text: 'Which screen answers the request?',
        options: [
          ...screens.map(({ id, description }) => ({ id, description })),
          { id: NO_OPTION, description: 'None of these screens.' },
        ],
      },
    ]);
    if (!asked.ok) return fallback(asked.reason);
    const needed = asked.answers.get('needed')!;
    const chosen = asked.answers.get('screen')!;
    if (needed.confidence < minConfidence) return fallback('low-confidence');
    if (needed.value === false) {
      return { ok: false, outcome: { kind: 'text', confidence: needed.confidence } };
    }
    const screen = screens.find(({ id }) => id === chosen.value);
    return screen && chosen.confidence >= minConfidence
      ? { ok: true, value: screen, confidence: Math.min(needed.confidence, chosen.confidence) }
      : fallback('low-confidence');
  };

  const fillSlots = async (
    request: A2uiDecisionRouteRequest,
    { slots }: A2uiScreen,
    facts: readonly Fact[],
  ): Promise<Step<Readonly<Record<string, SlotData>>>> => {
    const plans = new Map<string, SlotPlan>();
    for (const [name, slot] of Object.entries(slots)) {
      const plan = planSlot(name, slot, facts);
      if (plan === 'too-many-candidates') return fallback(plan);
      if (plan.kind === 'value' && plan.value === undefined && slot.required) {
        return fallback('missing-slot');
      }
      plans.set(name, plan);
    }
    const questions = [...plans.values()].flatMap((plan) =>
      plan.kind === 'value' ? [] : [plan.question]
    );
    const asked = questions.length === 0
      ? { ok: true as const, answers: new Map() }
      : await ask(request, questions);
    if (!asked.ok) return fallback(asked.reason);

    const values: Record<string, SlotData> = {};
    let confidence = 1;
    for (const [name, plan] of plans) {
      let value = plan.kind === 'value' ? plan.value : undefined;
      if (plan.kind !== 'value') {
        const answer = asked.answers.get(name)!;
        if (answer.confidence >= minConfidence) {
          value = plan.kind === 'answer'
            ? answer.value
            : plan.candidates.find(({ pointer }) => pointer === answer.value)?.value;
          if (value !== undefined) confidence = Math.min(confidence, answer.confidence);
        }
      }
      if (value !== undefined) values[name] = value;
      else if (slots[name]!.required) return fallback('missing-slot');
    }
    return { ok: true, value: values, confidence };
  };

  return {
    async route(request) {
      const { signal, facts = {}, state } = request;
      signal?.throwIfAborted();
      assertReadable(state);
      assertSurfaceId(request.surfaceId);
      const known = readFacts(facts);
      const catalogs = request.catalogs ?? options.catalogs ?? [BASIC_CATALOG_DEFINITION];
      const screens = [...index.values()].filter((screen) => isScreenAvailable(screen, catalogs));
      const chosen = await chooseScreen(request, screens);
      if (!chosen.ok) return chosen.outcome;
      const filled = await fillSlots(request, chosen.value, known);
      if (!filled.ok) return filled.outcome;
      signal?.throwIfAborted();
      const { id } = chosen.value;
      const surfaceId = request.surfaceId ?? `${id}-${crypto.randomUUID()}`;
      const messages = createScreen(chosen.value, surfaceId, filled.value);
      assertClosedCatalogMessages(messages, catalogs);
      return {
        kind: 'surface',
        screen: id,
        surfaceId,
        messages,
        confidence: Math.min(chosen.confidence, filled.confidence),
      };
    },
  };
}
