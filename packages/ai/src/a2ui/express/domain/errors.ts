/**
 * Error classes of `@netscript/ai/a2ui/express`.
 *
 * Every class extends {@link A2uiInferenceError} directly. Test `category` or `code` rather than the
 * class to handle a failure of any format.
 *
 * @module
 */

import {
  A2uiInferenceError,
  type A2uiInferenceErrorCategory,
  type A2uiInferenceErrorDetails,
  type A2uiInferenceErrorFactory,
  type A2uiInferencePartialPart,
} from '../../inference/domain/errors.ts';

export {
  A2uiInferenceError as A2uiExpressError,
  isA2uiInferenceError as isA2uiExpressError,
} from '../../inference/domain/errors.ts';

/** Coarse error category shared across A2UI inference formats. */
export type A2uiExpressErrorCategory = A2uiInferenceErrorCategory;

/** Partial stream output emitted prior to a parse or validation failure. */
export type A2uiExpressPartialPart = A2uiInferencePartialPart;

/** Optional structured metadata attached to an {@link A2uiExpressError}. */
export type A2uiExpressErrorDetails = A2uiInferenceErrorDetails;

/** Syntax or stream-truncation error (`category: 'parse'`). */
export class ParseError extends A2uiInferenceError {
  /** Create a syntax or truncation parse error. */
  constructor(message: string, details: Partial<A2uiExpressErrorDetails> = {}) {
    super('parse', message, {
      code: details.code ?? 'A2UI_PARSE_ERROR',
      ...details,
    });
    this.name = 'ParseError';
  }
}

/** Catalog schema or semantic validation error (`category: 'validation'`). */
export class ExpressValidationError extends A2uiInferenceError {
  /** Create a compiler or decompiler schema validation error. */
  constructor(message: string, details: Partial<A2uiExpressErrorDetails> = {}) {
    super('validation', message, {
      code: details.code ?? 'A2UI_EXPRESS_VALIDATION_ERROR',
      ...details,
    });
    this.name = 'ExpressValidationError';
  }
}

/** Raised when an auto-generated inline component ID collides with a declared variable. */
export class ExpressIdCollisionError extends A2uiInferenceError {
  /** Create a component identifier collision error. */
  constructor(id: string, details: Partial<A2uiExpressErrorDetails> = {}) {
    super('validation', `Component identifier "${id}" collides with an existing declaration.`, {
      code: 'A2UI_EXPRESS_ID_COLLISION',
      ...details,
    });
    this.name = 'ExpressIdCollisionError';
  }
}

/** Raised when a data binding (`$path` or `@call`) targets a literal-only property. */
export class ExpressForbiddenDatabindingError extends A2uiInferenceError {
  /** Create a forbidden data-binding error. */
  constructor(
    component: string,
    property: string,
    details: Partial<A2uiExpressErrorDetails> = {},
  ) {
    super(
      'validation',
      `Property "${property}" on component "${component}" is literal-only and forbids dynamic data bindings.`,
      { code: 'A2UI_EXPRESS_FORBIDDEN_DATABINDING', ...details },
    );
    this.name = 'ExpressForbiddenDatabindingError';
  }
}

/** Raised when a required catalog cannot be resolved or versions conflict. */
export class ExpressCatalogError extends A2uiInferenceError {
  /** Create a catalog resolution error. */
  constructor(message: string, details: Partial<A2uiExpressErrorDetails> = {}) {
    super('catalog', message, {
      code: details.code ?? 'A2UI_EXPRESS_CATALOG_ERROR',
      ...details,
    });
    this.name = 'ExpressCatalogError';
  }
}

/**
 * Creates errors of the classes that this entry exports.
 *
 * @internal
 */
export const createExpressError: A2uiInferenceErrorFactory = (category, message, details) =>
  category === 'parse'
    ? new ParseError(message, details)
    : category === 'catalog'
    ? new ExpressCatalogError(message, details)
    : new ExpressValidationError(message, details);
