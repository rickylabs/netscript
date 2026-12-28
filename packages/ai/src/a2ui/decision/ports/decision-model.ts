/**
 * The port of a decision model: a model that answers closed questions and writes no text.
 *
 * @module
 */

/** One of the answers that a question allows. */
export interface A2uiDecisionOption {
  /** ID that the answer repeats. */
  readonly id: string;
  /** What the option means. */
  readonly description: string;
}

/** A closed question. */
export type A2uiDecisionQuestion =
  | {
    /** ID that the answer repeats. */
    readonly id: string;
    readonly kind: 'yes-no';
    readonly text: string;
  }
  | {
    /** ID that the answer repeats. */
    readonly id: string;
    readonly kind: 'choice';
    readonly text: string;
    readonly options: readonly A2uiDecisionOption[];
  };

/** The answer to one question. */
export interface A2uiDecisionAnswer {
  /** ID of the question. */
  readonly id: string;
  /** `true` or `false` for `yes-no`, and the ID of an option for `choice`. */
  readonly value: boolean | string;
  /** How sure the model is, from 0 to 1. */
  readonly confidence: number;
}

/** What a decision model has to answer. */
export interface A2uiDecisionRequest {
  /** The situation, for example the last message of the user. */
  readonly state: string;
  /** The questions. Each one needs exactly one answer. */
  readonly questions: readonly A2uiDecisionQuestion[];
}

/** Answers closed questions about a situation. The application connects the model that it uses. */
export interface A2uiDecisionModel {
  /** Answers every question once, in any order. */
  decide(
    request: A2uiDecisionRequest,
    options: { readonly signal?: AbortSignal },
  ): Promise<readonly A2uiDecisionAnswer[]>;
}
