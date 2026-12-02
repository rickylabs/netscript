/**
 * Typed error hierarchy for `@netscript/ai/a2ui/express`.
 *
 * Every error exposes a uniform `category` (`'parse' | 'validation' | 'catalog'`) and stable
 * machine-readable `code` so callers can handle failures across Express and Direct JSON formats
 * without brittle class-hierarchy assumptions.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';

/** Coarse error category shared across A2UI inference formats. */
export type A2uiExpressErrorCategory = 'parse' | 'validation' | 'catalog';

/** Partial stream output emitted prior to a parse or validation failure. */
export interface A2uiExpressPartialPart {
  /** Discriminant for text or A2UI message batches emitted before the error. */
  readonly type: 'text' | 'a2ui';
  /** Prose fragment when `type === 'text'`. */
  readonly text?: string;
  /** Validated A2UI messages when `type === 'a2ui'`. */
  readonly messages?: readonly AgentToRendererMessage[];
  /** Whether the part was finalized before failure. */
  readonly isFinal: boolean;
}

/** Optional structured metadata attached to an {@link A2uiExpressError}. */
export interface A2uiExpressErrorDetails {
  /** Stable machine-readable error code. */
  readonly code: string;
  /** 1-based line number in the input source when known. */
  readonly line?: number;
  /** 1-based column number in the input source when known. */
  readonly column?: number;
  /** Whether the failure represents an unclosed/truncated stream block. */
  readonly truncated?: boolean;
  /** Valid parts produced before the error occurred. */
  readonly partialResults?: readonly A2uiExpressPartialPart[];
}

/** Base error class for A2UI Express lexing, parsing, compilation, and streaming failures. */
export class A2uiExpressError extends Error {
  /** Coarse error category for cross-format error handling. */
  readonly category: A2uiExpressErrorCategory;
  /** Stable machine-readable error code. */
  readonly code: string;
  /** 1-based source line when available. */
  readonly line?: number;
  /** 1-based source column when available. */
  readonly column?: number;
  /** `true` when raised due to stream truncation before block termination. */
  readonly truncated: boolean;
  /** Valid parts already materialized before the error was raised. */
  readonly partialResults: readonly A2uiExpressPartialPart[];

  /** Create a typed Express error with category and optional source location. */
  constructor(
    category: A2uiExpressErrorCategory,
    message: string,
    details: A2uiExpressErrorDetails,
  ) {
    super(message);
    this.name = 'A2uiExpressError';
    this.category = category;
    this.code = details.code;
    if (details.line !== undefined) this.line = details.line;
    if (details.column !== undefined) this.column = details.column;
    this.truncated = details.truncated ?? false;
    this.partialResults = details.partialResults ?? [];
  }
}

/** Syntax or stream-truncation error (`category: 'parse'`). */
export class ParseError extends A2uiExpressError {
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
export class ExpressValidationError extends A2uiExpressError {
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
export class ExpressIdCollisionError extends A2uiExpressError {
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
export class ExpressForbiddenDatabindingError extends A2uiExpressError {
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
export class ExpressCatalogError extends A2uiExpressError {
  /** Create a catalog resolution error. */
  constructor(message: string, details: Partial<A2uiExpressErrorDetails> = {}) {
    super('catalog', message, {
      code: details.code ?? 'A2UI_EXPRESS_CATALOG_ERROR',
      ...details,
    });
    this.name = 'ExpressCatalogError';
  }
}

/** Type guard checking whether an unknown thrown value is an {@link A2uiExpressError}. */
export function isA2uiExpressError(
  value: unknown,
  category?: A2uiExpressErrorCategory,
): value is A2uiExpressError {
  if (!(value instanceof A2uiExpressError)) return false;
  return category === undefined ? true : value.category === category;
}
