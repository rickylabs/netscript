/**
 * Errors shared by every A2UI inference format.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { looksLikeSecret } from '../../domain/security.ts';

/** What failed: the notation, a value against its schema, or the choice of a catalog. */
export type A2uiInferenceErrorCategory = 'parse' | 'validation' | 'catalog';

/** A part that a stream emitted before an error. */
export interface A2uiInferencePartialPart {
  /** `text` for prose, `a2ui` for a batch of messages. */
  readonly type: 'text' | 'a2ui';
  /** The prose, when `type` is `text`. */
  readonly text?: string;
  /** The messages, when `type` is `a2ui`. */
  readonly messages?: readonly AgentToRendererMessage[];
  /** Whether the part was complete before the error. */
  readonly isFinal: boolean;
}

/** Details of an {@link A2uiInferenceError}. */
export interface A2uiInferenceErrorDetails {
  /** Stable, machine-readable code. */
  readonly code: string;
  /** Line in the source, from 1. */
  readonly line?: number;
  /** Column in the source, from 1. */
  readonly column?: number;
  /** Whether the source ended before the block did. */
  readonly truncated?: boolean;
  /** The parts that the stream emitted before the error. */
  readonly partialResults?: readonly A2uiInferencePartialPart[];
  /** The original error of a format that raises errors of another class. */
  readonly cause?: unknown;
}

/** A run of characters that is too long for a name. */
const LONG_NAME_RE = /[\p{XID_Continue}-]{65,}/gu;

/** Replaces a text that holds a secret. The code and the position still say what is wrong. */
function withoutSecret(message: string): string {
  // A tag such as `<ui-text>` would otherwise hide the start of its name from the pattern.
  return looksLikeSecret(message.replace(/<\/?(?:ui-)?/g, ' '))
    ? 'The block is not valid. The details hold a text that looks like a secret.'
    : message.replace(LONG_NAME_RE, '…');
}

/** Fills the private field behind {@link A2uiInferenceError.partialResults}. */
let assignPartialResults: (
  error: A2uiInferenceError,
  read: () => readonly A2uiInferencePartialPart[],
) => void;

/**
 * Reports a block that an inference format cannot turn into valid A2UI messages.
 *
 * The message names the component, the property and the rule. It never repeats a value, because a
 * value can hold a secret or text that somebody else controls.
 */
export class A2uiInferenceError extends Error {
  /** What failed. */
  readonly category: A2uiInferenceErrorCategory;
  /** Stable, machine-readable code. */
  readonly code: string;
  /** Line in the source, from 1. */
  readonly line?: number;
  /** Column in the source, from 1. */
  readonly column?: number;
  /** Whether the source ended before the block did. */
  readonly truncated: boolean;
  #readPartialResults: () => readonly A2uiInferencePartialPart[];

  static {
    assignPartialResults = (error, read) => {
      error.#readPartialResults = read;
    };
  }

  /** Creates an error with a category and a code. */
  constructor(
    category: A2uiInferenceErrorCategory,
    message: string,
    details: A2uiInferenceErrorDetails,
  ) {
    super(
      withoutSecret(message),
      details.cause === undefined ? undefined : { cause: details.cause },
    );
    this.name = 'A2uiInferenceError';
    this.category = category;
    this.code = details.code;
    if (details.line !== undefined) this.line = details.line;
    if (details.column !== undefined) this.column = details.column;
    this.truncated = details.truncated ?? false;
    const { partialResults = [] } = details;
    this.#readPartialResults = () => partialResults;
  }

  /** The parts that the stream emitted before the error. Empty when no stream was involved. */
  get partialResults(): readonly A2uiInferencePartialPart[] {
    return this.#readPartialResults();
  }
}

/** Tells whether a thrown value is an {@link A2uiInferenceError}, optionally of one category. */
export function isA2uiInferenceError(
  value: unknown,
  category?: A2uiInferenceErrorCategory,
): value is A2uiInferenceError {
  return value instanceof A2uiInferenceError &&
    (category === undefined || value.category === category);
}

/**
 * Creates the errors of one entry point.
 *
 * `@netscript/ai/a2ui/express` exports subclasses of its own, so its stream has to raise those.
 *
 * @internal
 */
export type A2uiInferenceErrorFactory = (
  category: A2uiInferenceErrorCategory,
  message: string,
  details: A2uiInferenceErrorDetails,
) => A2uiInferenceError;

/** Creates an {@link A2uiInferenceError}. */
export const createInferenceError: A2uiInferenceErrorFactory = (category, message, details) =>
  new A2uiInferenceError(category, message, details);

/**
 * Records what a stream emitted before an error. The object, and with it the class, stays the same.
 *
 * The error reads the first parts of a history that only grows. A copy for each error would cost
 * quadratic memory in a response with many rejected blocks.
 *
 * @internal
 */
export function withPartialResults<E extends A2uiInferenceError>(
  error: E,
  history: readonly A2uiInferencePartialPart[],
): E {
  const { length } = history;
  assignPartialResults(error, () => history.slice(0, length));
  return error;
}
