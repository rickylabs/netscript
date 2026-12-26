/**
 * The error class of A2UI Elemental.
 *
 * @module
 */

import {
  A2uiInferenceError,
  type A2uiInferenceErrorCategory,
  type A2uiInferenceErrorDetails,
} from '../../inference/domain/errors.ts';

/**
 * Reports a document that Elemental cannot turn into valid A2UI messages, or messages that it has no
 * notation for.
 *
 * @experimental A release may change or remove it.
 */
export class A2uiElementalError extends A2uiInferenceError {
  /** Creates an error with a category and a code. */
  constructor(
    category: A2uiInferenceErrorCategory,
    message: string,
    details: A2uiInferenceErrorDetails,
  ) {
    super(category, message, details);
    this.name = 'A2uiElementalError';
  }
}

/** Place in a document. Both numbers start at 1. */
export interface SourcePosition {
  readonly line: number;
  readonly column: number;
}

/** Creates an error about something that the document may not say. */
export function invalid(
  code: string,
  message: string,
  position?: SourcePosition,
): A2uiElementalError {
  return new A2uiElementalError('validation', message, {
    code: code.startsWith('A2UI_') ? code : `A2UI_ELEMENTAL_${code}`,
    ...position,
  });
}

/** Creates an error about markup or an expression that cannot be read. */
export function unreadable(
  code: string,
  message: string,
  position?: SourcePosition,
): A2uiElementalError {
  return new A2uiElementalError('parse', message, { code: `A2UI_ELEMENTAL_${code}`, ...position });
}

/** Creates an error about a value of a message that Elemental cannot write. */
export function unrepresentable(subject: string): A2uiElementalError {
  return invalid('UNREPRESENTABLE', `${subject} has no Elemental notation.`);
}

/** Keys that would reach the prototype of an object. */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** Tells whether a key would reach the prototype of an object. */
export function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEYS.has(key);
}
