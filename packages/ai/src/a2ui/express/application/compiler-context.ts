/**
 * Types and guards that the lowering steps of {@link compileExpress} share.
 *
 * @module
 */

import type { ExpressExpressionNode, ExpressSpan } from '../domain/ast.ts';
import { ExpressValidationError } from '../domain/errors.ts';
import type { ExpressCatalogIndex } from './compiler-catalog.ts';

/** Property schema of a catalog. */
export type PropertySchema = Readonly<Record<string, unknown>>;

/** Place of an expression inside a component property. */
export interface InlineSlot {
  /** ID that an inline component at this place receives. */
  readonly inlineId: string;
  /** Schema of the place, when the catalog declares one. */
  readonly schema?: PropertySchema;
  /** Work to do after the parent component is written, so that a parent precedes its children. */
  readonly deferred: Array<() => void>;
}

/** Evaluates an expression. `null` as the slot means that no component may stand there. */
export type ExpressEvaluator = (expr: ExpressExpressionNode, slot: InlineSlot | null) => unknown;

/** What a lowering step needs to know about the scope that it works in. */
export interface LoweringContext {
  readonly index: ExpressCatalogIndex;
  /** Catalog of the surface. */
  readonly catalogId: string;
  /**
   * Whether components and calls always name their catalog.
   *
   * An update may change a surface whose catalog the source does not say, so nothing can be left
   * out when several catalogs are active.
   */
  readonly namesEveryCatalog: boolean;
  readonly evaluate: ExpressEvaluator;
}

/** Returns the catalog ID that the wire needs, or nothing when the surface implies it. */
export function wireCatalogId(context: LoweringContext, catalogId: string): string | undefined {
  return context.namesEveryCatalog || catalogId !== context.catalogId ? catalogId : undefined;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Rejects a key that would reach an object prototype. */
export function assertSafeExpressKey(key: string, context: string, span?: ExpressSpan): void {
  if (FORBIDDEN_KEYS.has(key)) {
    throw new ExpressValidationError(`Forbidden prototype key "${key}" in ${context}.`, {
      code: 'A2UI_EXPRESS_FORBIDDEN_KEY',
      ...span,
    });
  }
}

/** Turns the path of a data statement into an absolute JSON pointer. */
export function assertSafeExpressDataPath(rawPath: string, span?: ExpressSpan): string {
  if (rawPath === '' || rawPath === '/') return '/';
  const pointer = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  for (const segment of pointer.slice(1).split('/')) {
    assertSafeExpressKey(segment, 'data path', span);
  }
  return pointer;
}

/**
 * Checks the path of a binding and returns it as written.
 *
 * `$` is the current item of a template, `$name` is relative to it, and `$/name` is absolute.
 */
export function assertSafeExpressReadPath(rawPath: string, span?: ExpressSpan): string {
  for (const segment of rawPath.split('/')) assertSafeExpressKey(segment, 'data path', span);
  return rawPath;
}

/** Rejects a repeated argument, which would otherwise replace the first one without a word. */
export function assertNotAssigned(
  target: Readonly<Record<string, unknown>> | ReadonlyMap<string, unknown>,
  name: string,
  owner: string,
  span: ExpressSpan,
): void {
  const isAssigned = target instanceof Map ? target.has(name) : Object.hasOwn(target, name);
  if (isAssigned) {
    throw new ExpressValidationError(`"${name}" is given twice for ${owner}.`, {
      code: 'A2UI_EXPRESS_DUPLICATE_ARG',
      ...span,
    });
  }
}
