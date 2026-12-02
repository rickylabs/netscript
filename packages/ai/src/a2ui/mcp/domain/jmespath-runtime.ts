/**
 * Shared JMESPath runtime helpers: unforgeable expression-reference branding, spec type
 * classification, bounded deep equality, array slicing, and argument validation helpers.
 *
 * @module
 */

import { JmespathError } from './jmespath-lexer.ts';
import type { JmesAstNode } from './jmespath-parser.ts';

const MAX_DEEP_EQUALS_STEPS = 50_000;
const EXP_REF_ASTS = new WeakMap<object, JmesAstNode>();

/** Opaque unforgeable runtime token representing a JMESPath expression reference (`&expr`). */
export interface JmesExpRefValue {
  readonly brand?: unique symbol;
}

/** Evaluator callback invoked by higher-order JMESPath functions (`map`, `sort_by`, `min_by`, `max_by`). */
export type JmesSubEvaluator = (node: JmesAstNode, data: unknown) => unknown;

/** Budget hooks supplied by the evaluator to bound produced containers and string serialization. */
export interface JmesEvalBudgetHooks {
  readonly chargeWork: (amount?: number) => void;
  readonly recordContainer: (obj: object, children: Iterable<unknown>) => void;
  readonly measureValueWeight: (value: unknown) => number;
}

/** Create an unforgeable expression-reference token backed by a module-private `WeakMap`. */
export function createJmesExpRef(ast: JmesAstNode): JmesExpRefValue {
  const token: JmesExpRefValue = Object.freeze({});
  EXP_REF_ASTS.set(token, ast);
  return token;
}

/** Check whether a value is a genuine parser-produced JMESPath expression reference. */
export function isJmesExpRef(value: unknown): value is JmesExpRefValue {
  return typeof value === 'object' && value !== null && EXP_REF_ASTS.has(value);
}

/** Return the AST behind a verified expression-reference token, or throw a JMESPath type error. */
export function unwrapJmesExpRef(name: string, v: unknown): JmesAstNode {
  if (typeof v === 'object' && v !== null) {
    const ast = EXP_REF_ASTS.get(v);
    if (ast) return ast;
  }
  throw new JmespathError(`${name}() expects expression reference (&expr).`, 'type');
}

/** Return the JMESPath spec type string for a JSON value. */
export function jmesTypeOf(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') {
    if (EXP_REF_ASTS.has(value)) return 'expref';
    return 'object';
  }
  return typeof value;
}

/** Structural deep equality per the JMESPath specification (step-bounded). */
export function jmesDeepEquals(
  a: unknown,
  b: unknown,
  counter: { steps: number } = { steps: 0 },
): boolean {
  if (++counter.steps > MAX_DEEP_EQUALS_STEPS) {
    throw new JmespathError(
      `JMESPath equality comparison exceeded step budget (${MAX_DEEP_EQUALS_STEPS}).`,
      'value',
    );
  }
  const na = a === undefined ? null : a;
  const nb = b === undefined ? null : b;
  if (na === nb) return true;
  if (na === null || nb === null || typeof na !== typeof nb || typeof na !== 'object') return false;
  if (Array.isArray(na) || Array.isArray(nb)) {
    if (!Array.isArray(na) || !Array.isArray(nb) || na.length !== nb.length) return false;
    for (let i = 0; i < na.length; i++) {
      if (!jmesDeepEquals(na[i], nb[i], counter)) return false;
    }
    return true;
  }
  const ra = na as Record<string, unknown>;
  const rb = nb as Record<string, unknown>;
  const ka = Object.keys(ra);
  const kb = Object.keys(rb);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.hasOwn(rb, k) || !jmesDeepEquals(ra[k], rb[k], counter)) return false;
  }
  return true;
}

/** Compute a step-bounded JMESPath array slice `[start:stop:step]`. */
export function computeJmesSlice(
  arr: readonly unknown[],
  rawStart: number | null,
  rawStop: number | null,
  rawStep: number | null,
  chargeWork: (amount?: number) => void,
): unknown[] {
  const step = rawStep ?? 1;
  if (step === 0) throw new JmespathError('Slice step cannot be 0.', 'value');
  const len = arr.length;
  const clamp = (val: number, min: number, max: number): number =>
    Math.max(min, Math.min(max, val));

  let start: number;
  let stop: number;
  if (step > 0) {
    start = rawStart === null
      ? 0
      : rawStart < 0
      ? clamp(len + rawStart, 0, len)
      : clamp(rawStart, 0, len);
    stop = rawStop === null
      ? len
      : rawStop < 0
      ? clamp(len + rawStop, 0, len)
      : clamp(rawStop, 0, len);
  } else {
    start = rawStart === null
      ? len - 1
      : rawStart < 0
      ? clamp(len + rawStart, -1, len - 1)
      : clamp(rawStart, -1, len - 1);
    stop = rawStop === null
      ? -1
      : rawStop < 0
      ? clamp(len + rawStop, -1, len - 1)
      : clamp(rawStop, -1, len - 1);
  }

  const out: unknown[] = [];
  if (step > 0) {
    for (let i = start; i < stop; i += step) {
      chargeWork(1);
      out.push(arr[i]);
    }
  } else {
    for (let i = start; i > stop; i += step) {
      chargeWork(1);
      out.push(arr[i]);
    }
  }
  return out;
}

/** Define an own enumerable data property safely without triggering prototype setters. */
export function defineOwnJmesProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Assert exact function arity. */
export function assertJmesArity(name: string, args: readonly unknown[], exact: number): void {
  if (args.length !== exact) {
    throw new JmespathError(`${name}() expects ${exact} arg(s), got ${args.length}.`, 'type');
  }
}

/** Assert minimum function arity. */
export function assertJmesMinArity(name: string, args: readonly unknown[], min: number): void {
  if (args.length < min) {
    throw new JmespathError(`${name}() expects at least ${min} arg(s).`, 'type');
  }
}

/** Narrow argument to finite number. */
export function asJmesNumber(name: string, v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new JmespathError(`${name}() expects number, got ${jmesTypeOf(v)}.`, 'type');
  }
  return v;
}

/** Narrow argument to string. */
export function asJmesString(name: string, v: unknown): string {
  if (typeof v !== 'string') {
    throw new JmespathError(`${name}() expects string, got ${jmesTypeOf(v)}.`, 'type');
  }
  return v;
}

/** Narrow argument to array. */
export function asJmesArray(name: string, v: unknown): readonly unknown[] {
  if (!Array.isArray(v)) {
    throw new JmespathError(`${name}() expects array, got ${jmesTypeOf(v)}.`, 'type');
  }
  return v;
}

/** Assert homogeneous number or string element kind for sorting / min / max. */
export function asJmesHomogeneousKind(
  name: string,
  items: readonly unknown[],
): 'number' | 'string' | null {
  if (items.length === 0) return null;
  const first = jmesTypeOf(items[0]);
  if (first !== 'number' && first !== 'string') {
    throw new JmespathError(
      `${name}() requires array of numbers or strings, got ${first}.`,
      'type',
    );
  }
  for (const item of items) {
    if (jmesTypeOf(item) !== first) {
      throw new JmespathError(`${name}() received mixed element types.`, 'type');
    }
  }
  return first;
}

/** Compare two homogeneous JMESPath numbers or strings. */
export function compareJmesHomogeneous(a: unknown, b: unknown, kind: 'number' | 'string'): number {
  if (kind === 'number') return (a as number) - (b as number);
  return (a as string) < (b as string) ? -1 : (a as string) > (b as string) ? 1 : 0;
}
