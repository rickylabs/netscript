/**
 * Asks a decision model and accepts only answers to the questions.
 *
 * @module
 */

import { isRecord } from '../../domain/schema-primitives.ts';
import type {
  A2uiDecisionAnswer,
  A2uiDecisionModel,
  A2uiDecisionQuestion,
  A2uiDecisionRequest,
} from '../ports/decision-model.ts';

/** Answers by the ID of their question, or the reason why there are none. */
export type AskResult =
  | { readonly ok: true; readonly answers: ReadonlyMap<string, A2uiDecisionAnswer> }
  | { readonly ok: false; readonly reason: 'invalid-answer' | 'model-error' };

function fits(value: unknown, question: A2uiDecisionQuestion): value is boolean | string {
  return question.kind === 'yes-no'
    ? typeof value === 'boolean'
    : question.options.some(({ id }) => id === value);
}

function readAnswers(raw: unknown, questions: readonly A2uiDecisionQuestion[]): AskResult {
  const invalid: AskResult = { ok: false, reason: 'invalid-answer' };
  if (!Array.isArray(raw) || raw.length !== questions.length) return invalid;
  const byId = new Map(questions.map((question) => [question.id, question]));
  const answers = new Map<string, A2uiDecisionAnswer>();
  for (const answer of raw) {
    if (!isRecord(answer) || typeof answer.id !== 'string' || answers.has(answer.id)) {
      return invalid;
    }
    const { id, value, confidence } = answer;
    const question = byId.get(id);
    if (!question || !fits(value, question)) return invalid;
    if (typeof confidence !== 'number' || !(confidence >= 0 && confidence <= 1)) return invalid;
    answers.set(id, { id, value, confidence });
  }
  return { ok: true, answers };
}

/**
 * Asks the model once, within a time limit.
 *
 * @throws The reason of `signal`, when the caller aborts.
 */
export async function askModel(
  model: A2uiDecisionModel,
  request: A2uiDecisionRequest,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<AskResult> {
  signal?.throwIfAborted();
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  const either = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
  // A model may ignore the signal, so its promise races against it.
  const stopped = Promise.withResolvers<never>();
  const onAbort = () => stopped.reject(either.reason);
  either.addEventListener('abort', onAbort, { once: true });
  try {
    const answers = await Promise.race([
      stopped.promise,
      Promise.resolve().then(() => model.decide(request, { signal: either })),
    ]);
    return readAnswers(answers, request.questions);
  } catch {
    signal?.throwIfAborted();
    return { ok: false, reason: 'model-error' };
  } finally {
    clearTimeout(timer);
    either.removeEventListener('abort', onAbort);
  }
}
