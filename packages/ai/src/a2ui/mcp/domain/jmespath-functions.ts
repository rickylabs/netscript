/**
 * All 26 standard JMESPath built-in functions with strict spec-compliant type checking,
 * Unicode code-point string indexing, prototype-pollution guards, and stable sorting.
 *
 * @module
 */

import { JmespathError } from './jmespath-lexer.ts';
import type { JmesAstNode } from './jmespath-parser.ts';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Runtime wrapper representing an unevaluated JMESPath expression reference (`&expr`). */
export interface JmesExpRefValue {
  readonly __jmesExpRef: true;
  readonly ast: JmesAstNode;
}

/** Evaluator callback invoked by higher-order JMESPath functions (`map`, `sort_by`, `min_by`, `max_by`). */
export type JmesSubEvaluator = (node: JmesAstNode, data: unknown) => unknown;

/** Return the JMESPath spec type string for a JSON value. */
export function jmesTypeOf(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') {
    if ((value as Partial<JmesExpRefValue>).__jmesExpRef === true) return 'expref';
    return 'object';
  }
  return typeof value;
}

/** Structural deep equality per the JMESPath specification. */
export function jmesDeepEquals(a: unknown, b: unknown): boolean {
  const na = a === undefined ? null : a;
  const nb = b === undefined ? null : b;
  if (na === nb) return true;
  if (na === null || nb === null || typeof na !== typeof nb || typeof na !== 'object') return false;
  if (Array.isArray(na) || Array.isArray(nb)) {
    if (!Array.isArray(na) || !Array.isArray(nb) || na.length !== nb.length) return false;
    return na.every((item, idx) => jmesDeepEquals(item, nb[idx]));
  }
  const ra = na as Record<string, unknown>;
  const rb = nb as Record<string, unknown>;
  const ka = Object.keys(ra);
  const kb = Object.keys(rb);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(rb, k) && jmesDeepEquals(ra[k], rb[k]));
}

function assertArity(name: string, args: readonly unknown[], exact: number): void {
  if (args.length !== exact) {
    throw new JmespathError(`${name}() expects ${exact} arg(s), got ${args.length}.`, 'type');
  }
}

function assertMinArity(name: string, args: readonly unknown[], min: number): void {
  if (args.length < min) {
    throw new JmespathError(`${name}() expects at least ${min} arg(s).`, 'type');
  }
}

function asNumber(name: string, v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new JmespathError(`${name}() expects number, got ${jmesTypeOf(v)}.`, 'type');
  }
  return v;
}

function asString(name: string, v: unknown): string {
  if (typeof v !== 'string') {
    throw new JmespathError(`${name}() expects string, got ${jmesTypeOf(v)}.`, 'type');
  }
  return v;
}

function asArray(name: string, v: unknown): readonly unknown[] {
  if (!Array.isArray(v)) {
    throw new JmespathError(`${name}() expects array, got ${jmesTypeOf(v)}.`, 'type');
  }
  return v;
}

function asExpRef(name: string, v: unknown): JmesAstNode {
  if (typeof v !== 'object' || v === null || !(v as Partial<JmesExpRefValue>).__jmesExpRef) {
    throw new JmespathError(`${name}() expects expression reference (&expr).`, 'type');
  }
  return (v as JmesExpRefValue).ast;
}

function asHomogeneousKind(name: string, items: readonly unknown[]): 'number' | 'string' | null {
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

function compareHomogeneous(a: unknown, b: unknown, kind: 'number' | 'string'): number {
  if (kind === 'number') return (a as number) - (b as number);
  return (a as string) < (b as string) ? -1 : (a as string) > (b as string) ? 1 : 0;
}

/** Invoke any of the 26 standard JMESPath built-in functions. */
export function invokeJmesFunction(
  name: string,
  args: readonly unknown[],
  evalSub: JmesSubEvaluator,
): unknown {
  switch (name) {
    case 'abs':
      assertArity(name, args, 1);
      return Math.abs(asNumber(name, args[0]));
    case 'avg': {
      assertArity(name, args, 1);
      const arr = asArray(name, args[0]);
      if (arr.length === 0) return null;
      let total = 0;
      for (const x of arr) total += asNumber(name, x);
      return total / arr.length;
    }
    case 'contains': {
      assertArity(name, args, 2);
      const [subject, search] = args;
      if (typeof subject === 'string') {
        return typeof search === 'string' ? subject.includes(search) : false;
      }
      if (Array.isArray(subject)) return subject.some((item) => jmesDeepEquals(item, search));
      throw new JmespathError('contains() expects array or string.', 'type');
    }
    case 'ceil':
      assertArity(name, args, 1);
      return Math.ceil(asNumber(name, args[0]));
    case 'ends_with':
      assertArity(name, args, 2);
      return asString(name, args[0]).endsWith(asString(name, args[1]));
    case 'floor':
      assertArity(name, args, 1);
      return Math.floor(asNumber(name, args[0]));
    case 'join':
      assertArity(name, args, 2);
      return asArray(name, args[1]).map((item) => asString(name, item)).join(
        asString(name, args[0]),
      );
    case 'keys':
      assertArity(name, args, 1);
      if (jmesTypeOf(args[0]) !== 'object') {
        throw new JmespathError('keys() expects an object.', 'type');
      }
      return Object.keys(args[0] as Record<string, unknown>);
    case 'length': {
      assertArity(name, args, 1);
      const subject = args[0];
      if (typeof subject === 'string') return Array.from(subject).length;
      if (Array.isArray(subject)) return subject.length;
      if (jmesTypeOf(subject) === 'object') {
        return Object.keys(subject as Record<string, unknown>).length;
      }
      throw new JmespathError('Function length() expects string, array, or object.', 'type');
    }
    case 'map': {
      assertArity(name, args, 2);
      const expr = asExpRef(name, args[0]);
      const arr = asArray(name, args[1]);
      return arr.map((item) => evalSub(expr, item));
    }
    case 'max':
    case 'min': {
      assertArity(name, args, 1);
      const arr = asArray(name, args[0]);
      const kind = asHomogeneousKind(name, arr);
      if (kind === null) return null;
      let best = arr[0];
      for (let i = 1; i < arr.length; i++) {
        const cmp = compareHomogeneous(arr[i], best, kind);
        if (name === 'max' ? cmp > 0 : cmp < 0) best = arr[i];
      }
      return best;
    }
    case 'max_by':
    case 'min_by': {
      assertArity(name, args, 2);
      const arr = asArray(name, args[0]);
      const expr = asExpRef(name, args[1]);
      if (arr.length === 0) return null;
      const keys = arr.map((item) => evalSub(expr, item));
      const kind = asHomogeneousKind(name, keys);
      if (kind === null) return null;
      let bestIdx = 0;
      for (let i = 1; i < arr.length; i++) {
        const cmp = compareHomogeneous(keys[i], keys[bestIdx], kind);
        if (name === 'max_by' ? cmp > 0 : cmp < 0) bestIdx = i;
      }
      return arr[bestIdx];
    }
    case 'merge': {
      assertMinArity(name, args, 1);
      const out: Record<string, unknown> = {};
      for (const obj of args) {
        if (jmesTypeOf(obj) !== 'object') {
          throw new JmespathError('Function merge() expects object arguments.', 'type');
        }
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
          if (!FORBIDDEN_KEYS.has(k)) out[k] = v;
        }
      }
      return out;
    }
    case 'not_null': {
      assertMinArity(name, args, 1);
      for (const item of args) {
        if (item !== null && item !== undefined) return item;
      }
      return null;
    }
    case 'reverse': {
      assertArity(name, args, 1);
      const subject = args[0];
      if (typeof subject === 'string') return Array.from(subject).reverse().join('');
      if (Array.isArray(subject)) return [...subject].reverse();
      throw new JmespathError('Function reverse() expects string or array.', 'type');
    }
    case 'sort': {
      assertArity(name, args, 1);
      const arr = asArray(name, args[0]);
      const kind = asHomogeneousKind(name, arr);
      if (kind === null) return [];
      return [...arr].sort((a, b) => compareHomogeneous(a, b, kind));
    }
    case 'sort_by': {
      assertArity(name, args, 2);
      const arr = asArray(name, args[0]);
      const expr = asExpRef(name, args[1]);
      if (arr.length === 0) return [];
      const paired = arr.map((item, idx) => ({ item, key: evalSub(expr, item), idx }));
      const kind = asHomogeneousKind(name, paired.map((p) => p.key));
      if (kind === null) return [];
      paired.sort((a, b) => compareHomogeneous(a.key, b.key, kind) || a.idx - b.idx);
      return paired.map((p) => p.item);
    }
    case 'starts_with': {
      assertArity(name, args, 2);
      return asString(name, args[0]).startsWith(asString(name, args[1]));
    }
    case 'sum': {
      assertArity(name, args, 1);
      const arr = asArray(name, args[0]);
      let total = 0;
      for (const x of arr) total += asNumber(name, x);
      return total;
    }
    case 'to_array': {
      assertArity(name, args, 1);
      return Array.isArray(args[0]) ? args[0] : [args[0]];
    }
    case 'to_string': {
      assertArity(name, args, 1);
      const v = args[0];
      return typeof v === 'string' ? v : JSON.stringify(v ?? null);
    }
    case 'to_number': {
      assertArity(name, args, 1);
      const v = args[0];
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (typeof v === 'string' && v.trim().length > 0) {
        const parsed = Number(v);
        return Number.isFinite(parsed) ? parsed : null;
      }
      return null;
    }
    case 'type': {
      assertArity(name, args, 1);
      return jmesTypeOf(args[0]);
    }
    case 'values': {
      assertArity(name, args, 1);
      if (jmesTypeOf(args[0]) !== 'object') {
        throw new JmespathError('Function values() expects an object.', 'type');
      }
      return Object.values(args[0] as Record<string, unknown>);
    }
    default:
      throw new JmespathError(`Unknown JMESPath function "${name}".`, 'type');
  }
}
