/**
 * All 26 standard JMESPath built-in functions with strict spec-compliant type checking,
 * Unicode code-point indexing, prototype-safe own-property handling, and bounded output budgets.
 *
 * @module
 */

import { JmespathError } from './jmespath-lexer.ts';
import {
  asJmesArray,
  asJmesHomogeneousKind,
  asJmesNumber,
  asJmesString,
  assertJmesArity,
  assertJmesMinArity,
  compareJmesHomogeneous,
  defineOwnJmesProperty,
  jmesDeepEquals,
  type JmesEvalBudgetHooks,
  type JmesSubEvaluator,
  jmesTypeOf,
  unwrapJmesExpRef,
} from './jmespath-runtime.ts';

const MAX_STRING_OUTPUT_CHARS = 262_144;
const JSON_NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** Invoke any of the 26 standard JMESPath built-in functions. */
export function invokeJmesFunction(
  name: string,
  args: readonly unknown[],
  evalSub: JmesSubEvaluator,
  budget: JmesEvalBudgetHooks,
): unknown {
  switch (name) {
    case 'abs':
      assertJmesArity(name, args, 1);
      return Math.abs(asJmesNumber(name, args[0]));
    case 'avg': {
      assertJmesArity(name, args, 1);
      const arr = asJmesArray(name, args[0]);
      if (arr.length === 0) return null;
      budget.chargeWork(arr.length);
      let total = 0;
      for (const x of arr) total += asJmesNumber(name, x);
      return total / arr.length;
    }
    case 'contains': {
      assertJmesArity(name, args, 2);
      const [subject, search] = args;
      if (typeof subject === 'string') {
        return typeof search === 'string' ? subject.includes(search) : false;
      }
      if (Array.isArray(subject)) {
        budget.chargeWork(subject.length);
        return subject.some((item) => jmesDeepEquals(item, search));
      }
      throw new JmespathError('contains() expects array or string.', 'type');
    }
    case 'ceil':
      assertJmesArity(name, args, 1);
      return Math.ceil(asJmesNumber(name, args[0]));
    case 'ends_with':
      assertJmesArity(name, args, 2);
      return asJmesString(name, args[0]).endsWith(asJmesString(name, args[1]));
    case 'floor':
      assertJmesArity(name, args, 1);
      return Math.floor(asJmesNumber(name, args[0]));
    case 'join': {
      assertJmesArity(name, args, 2);
      const glue = asJmesString(name, args[0]);
      const arr = asJmesArray(name, args[1]);
      budget.chargeWork(arr.length);
      let estLen = arr.length > 1 ? glue.length * (arr.length - 1) : 0;
      const parts: string[] = [];
      for (const item of arr) {
        const s = asJmesString(name, item);
        estLen += s.length;
        if (estLen > MAX_STRING_OUTPUT_CHARS) {
          throw new JmespathError(
            `join() output exceeds maximum string length (${MAX_STRING_OUTPUT_CHARS}).`,
            'value',
          );
        }
        parts.push(s);
      }
      return parts.join(glue);
    }
    case 'keys':
      assertJmesArity(name, args, 1);
      if (jmesTypeOf(args[0]) !== 'object') {
        throw new JmespathError('keys() expects an object.', 'type');
      }
      return Object.keys(args[0] as Record<string, unknown>);
    case 'length': {
      assertJmesArity(name, args, 1);
      const subject = args[0];
      if (typeof subject === 'string') return Array.from(subject).length;
      if (Array.isArray(subject)) return subject.length;
      if (jmesTypeOf(subject) === 'object') {
        return Object.keys(subject as Record<string, unknown>).length;
      }
      throw new JmespathError('Function length() expects string, array, or object.', 'type');
    }
    case 'map': {
      assertJmesArity(name, args, 2);
      const expr = unwrapJmesExpRef(name, args[0]);
      const arr = asJmesArray(name, args[1]);
      budget.chargeWork(arr.length);
      const out = arr.map((item) => evalSub(expr, item));
      budget.recordContainer(out, out);
      return out;
    }
    case 'max':
    case 'min': {
      assertJmesArity(name, args, 1);
      const arr = asJmesArray(name, args[0]);
      budget.chargeWork(arr.length);
      const kind = asJmesHomogeneousKind(name, arr);
      if (kind === null) return null;
      let best = arr[0];
      for (let i = 1; i < arr.length; i++) {
        const cmp = compareJmesHomogeneous(arr[i], best, kind);
        if (name === 'max' ? cmp > 0 : cmp < 0) best = arr[i];
      }
      return best;
    }
    case 'max_by':
    case 'min_by': {
      assertJmesArity(name, args, 2);
      const arr = asJmesArray(name, args[0]);
      const expr = unwrapJmesExpRef(name, args[1]);
      if (arr.length === 0) return null;
      budget.chargeWork(arr.length);
      const keys = arr.map((item) => evalSub(expr, item));
      const kind = asJmesHomogeneousKind(name, keys);
      if (kind === null) return null;
      let bestIdx = 0;
      for (let i = 1; i < arr.length; i++) {
        const cmp = compareJmesHomogeneous(keys[i], keys[bestIdx], kind);
        if (name === 'max_by' ? cmp > 0 : cmp < 0) bestIdx = i;
      }
      return arr[bestIdx];
    }
    case 'merge': {
      assertJmesMinArity(name, args, 1);
      const out: Record<string, unknown> = {};
      for (const obj of args) {
        if (jmesTypeOf(obj) !== 'object') {
          throw new JmespathError('Function merge() expects object arguments.', 'type');
        }
        const entries = Object.entries(obj as Record<string, unknown>);
        budget.chargeWork(entries.length);
        for (const [k, v] of entries) defineOwnJmesProperty(out, k, v);
      }
      budget.recordContainer(out, Object.values(out));
      return out;
    }
    case 'not_null': {
      assertJmesMinArity(name, args, 1);
      for (const item of args) {
        if (item !== null && item !== undefined) return item;
      }
      return null;
    }
    case 'reverse': {
      assertJmesArity(name, args, 1);
      const subject = args[0];
      if (typeof subject === 'string') return Array.from(subject).reverse().join('');
      if (Array.isArray(subject)) {
        budget.chargeWork(subject.length);
        const out = [...subject].reverse();
        budget.recordContainer(out, out);
        return out;
      }
      throw new JmespathError('Function reverse() expects string or array.', 'type');
    }
    case 'sort': {
      assertJmesArity(name, args, 1);
      const arr = asJmesArray(name, args[0]);
      budget.chargeWork(arr.length);
      const kind = asJmesHomogeneousKind(name, arr);
      if (kind === null) return [];
      const out = [...arr].sort((a, b) => compareJmesHomogeneous(a, b, kind));
      budget.recordContainer(out, out);
      return out;
    }
    case 'sort_by': {
      assertJmesArity(name, args, 2);
      const arr = asJmesArray(name, args[0]);
      const expr = unwrapJmesExpRef(name, args[1]);
      if (arr.length === 0) return [];
      budget.chargeWork(arr.length);
      const paired = arr.map((item, idx) => ({ item, key: evalSub(expr, item), idx }));
      const kind = asJmesHomogeneousKind(name, paired.map((p) => p.key));
      if (kind === null) return [];
      paired.sort((a, b) => compareJmesHomogeneous(a.key, b.key, kind) || a.idx - b.idx);
      const out = paired.map((p) => p.item);
      budget.recordContainer(out, out);
      return out;
    }
    case 'starts_with':
      assertJmesArity(name, args, 2);
      return asJmesString(name, args[0]).startsWith(asJmesString(name, args[1]));
    case 'sum': {
      assertJmesArity(name, args, 1);
      const arr = asJmesArray(name, args[0]);
      budget.chargeWork(arr.length);
      let total = 0;
      for (const x of arr) total += asJmesNumber(name, x);
      return total;
    }
    case 'to_array': {
      assertJmesArity(name, args, 1);
      if (Array.isArray(args[0])) return args[0];
      const out = [args[0]];
      budget.recordContainer(out, out);
      return out;
    }
    case 'to_string': {
      assertJmesArity(name, args, 1);
      const v = args[0];
      if (typeof v === 'string') return v;
      budget.measureValueWeight(v);
      const str = JSON.stringify(v ?? null);
      if (str.length > MAX_STRING_OUTPUT_CHARS) {
        throw new JmespathError(
          `to_string() output exceeds maximum string length (${MAX_STRING_OUTPUT_CHARS}).`,
          'value',
        );
      }
      return str;
    }
    case 'to_number': {
      assertJmesArity(name, args, 1);
      const v = args[0];
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (typeof v === 'string') {
        const trimmed = v.trim();
        if (!JSON_NUMBER_RE.test(trimmed)) return null;
        const parsed = Number(trimmed);
        return Number.isFinite(parsed) ? parsed : null;
      }
      return null;
    }
    case 'type':
      assertJmesArity(name, args, 1);
      return jmesTypeOf(args[0]);
    case 'values': {
      assertJmesArity(name, args, 1);
      if (jmesTypeOf(args[0]) !== 'object') {
        throw new JmespathError('Function values() expects an object.', 'type');
      }
      const out = Object.values(args[0] as Record<string, unknown>);
      budget.recordContainer(out, out);
      return out;
    }
    default:
      throw new JmespathError(`Unknown JMESPath function "${name}".`, 'type');
  }
}
