/**
 * Pure TypeScript JMESPath evaluator (`evaluateJmespath`) conforming to `jmespath.org`.
 *
 * Strictly data-only (never evaluates `@path`/`@call` objects inside data), zero `eval`,
 * prototype-safe (`Object.hasOwn` + `Object.defineProperty`), step-bounded, and protected against
 * DAG amplification via logical tree-weight accounting.
 *
 * @module
 */

import { invokeJmesFunction } from './jmespath-functions.ts';
import { JmespathError } from './jmespath-lexer.ts';
import { type JmesAstNode, parseJmespath } from './jmespath-parser.ts';
import {
  computeJmesSlice,
  createJmesExpRef,
  defineOwnJmesProperty,
  isJmesExpRef,
  jmesDeepEquals,
  type JmesEvalBudgetHooks,
} from './jmespath-runtime.ts';

const MAX_EVAL_WORK = 50_000;
const MAX_VALUE_WEIGHT = 100_000;

/** Determine JMESPath truthiness (note: `0` is truthy; `""`, `[]`, `{}`, `false`, `null` are falsy). */
export function isJmesTruthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === 'string') return value.length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') {
    if (isJmesExpRef(value)) return false;
    return Object.keys(value as Record<string, unknown>).length > 0;
  }
  return true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    !isJmesExpRef(value);
}

/**
 * Evaluate a standard JMESPath expression against JSON data.
 *
 * @param expression Standard JMESPath query string (`https://jmespath.org/specification.html`).
 * @param data Input JSON value (treated strictly as inert data; never evaluates `@path`/`@call`).
 * @returns Evaluated result (or `null` for missing fields).
 */
export function evaluateJmespath(expression: string, data: unknown): unknown {
  const ast = parseJmespath(expression);
  let work = 0;
  const weights = new WeakMap<object, number>();
  const measuring = new WeakSet<object>();

  const chargeWork = (amount = 1): void => {
    work += amount;
    if (work > MAX_EVAL_WORK) {
      throw new JmespathError(
        `JMESPath evaluation exceeded maximum work budget (${MAX_EVAL_WORK}).`,
        'value',
      );
    }
  };

  const measureValueWeight = (val: unknown): number => {
    if (val === null || val === undefined || typeof val === 'boolean' || typeof val === 'number') {
      return 1;
    }
    if (typeof val === 'string') return 1 + Math.ceil(val.length / 64);
    if (typeof val !== 'object') return 1;
    const obj = val as object;
    const cached = weights.get(obj);
    if (cached !== undefined) return cached;
    if (measuring.has(obj)) {
      throw new JmespathError('Cyclic value encountered during JMESPath evaluation.', 'value');
    }
    measuring.add(obj);
    try {
      let total = 1;
      const items = Array.isArray(obj) ? obj : Object.values(obj as Record<string, unknown>);
      for (const item of items) {
        total += measureValueWeight(item);
        if (total > MAX_VALUE_WEIGHT) {
          throw new JmespathError(
            `JMESPath value exceeded maximum logical node budget (${MAX_VALUE_WEIGHT}).`,
            'value',
          );
        }
      }
      weights.set(obj, total);
      return total;
    } finally {
      measuring.delete(obj);
    }
  };

  const recordContainer = (obj: object, children: Iterable<unknown>): void => {
    let total = 1;
    for (const child of children) {
      total += measureValueWeight(child);
      if (total > MAX_VALUE_WEIGHT) {
        throw new JmespathError(
          `JMESPath intermediate value exceeded maximum logical node budget (${MAX_VALUE_WEIGHT}).`,
          'value',
        );
      }
    }
    weights.set(obj, total);
  };

  const budget: JmesEvalBudgetHooks = { chargeWork, recordContainer, measureValueWeight };

  const evalNode = (node: JmesAstNode, current: unknown): unknown => {
    chargeWork(1);
    const val = current === undefined ? null : current;

    switch (node.type) {
      case 'identity':
      case 'current':
        return val;
      case 'literal':
        return node.value === undefined ? null : structuredClone(node.value);
      case 'expref':
        return createJmesExpRef(node.child);
      case 'field': {
        if (!isPlainObject(val)) return null;
        return Object.hasOwn(val, node.name) ? (val[node.name] ?? null) : null;
      }
      case 'index': {
        if (!Array.isArray(val)) return null;
        const idx = node.index < 0 ? val.length + node.index : node.index;
        return idx >= 0 && idx < val.length ? (val[idx] ?? null) : null;
      }
      case 'slice': {
        if (!Array.isArray(val)) return null;
        const sliced = computeJmesSlice(val, node.start, node.stop, node.step, chargeWork);
        recordContainer(sliced, sliced);
        return sliced;
      }
      case 'subexpression':
      case 'index-expression': {
        const leftVal = evalNode(node.left, val);
        return leftVal === null ? null : evalNode(node.right, leftVal);
      }
      case 'flatten': {
        const target = evalNode(node.child, val);
        if (!Array.isArray(target)) return null;
        const flat: unknown[] = [];
        for (const item of target) {
          if (Array.isArray(item)) {
            for (let i = 0; i < item.length; i++) {
              chargeWork(1);
              flat.push(item[i]);
            }
          } else {
            chargeWork(1);
            flat.push(item);
          }
        }
        recordContainer(flat, flat);
        return flat;
      }
      case 'projection': {
        const base = evalNode(node.left, val);
        if (!Array.isArray(base)) return null;
        const collected: unknown[] = [];
        for (const item of base) {
          const projected = evalNode(node.right, item);
          if (projected !== null) {
            chargeWork(1);
            collected.push(projected);
          }
        }
        recordContainer(collected, collected);
        return collected;
      }
      case 'value-projection': {
        const base = evalNode(node.left, val);
        if (!isPlainObject(base)) return null;
        const collected: unknown[] = [];
        for (const item of Object.values(base)) {
          const projected = evalNode(node.right, item);
          if (projected !== null) {
            chargeWork(1);
            collected.push(projected);
          }
        }
        recordContainer(collected, collected);
        return collected;
      }
      case 'filter-projection': {
        const base = evalNode(node.left, val);
        if (!Array.isArray(base)) return null;
        const collected: unknown[] = [];
        for (const item of base) {
          if (isJmesTruthy(evalNode(node.condition, item))) {
            const projected = evalNode(node.right, item);
            if (projected !== null) {
              chargeWork(1);
              collected.push(projected);
            }
          }
        }
        recordContainer(collected, collected);
        return collected;
      }
      case 'pipe':
        return evalNode(node.right, evalNode(node.left, val));
      case 'or': {
        const leftVal = evalNode(node.left, val);
        return isJmesTruthy(leftVal) ? leftVal : evalNode(node.right, val);
      }
      case 'and': {
        const leftVal = evalNode(node.left, val);
        return isJmesTruthy(leftVal) ? evalNode(node.right, val) : leftVal;
      }
      case 'not':
        return !isJmesTruthy(evalNode(node.child, val));
      case 'comparator': {
        const l = evalNode(node.left, val);
        const r = evalNode(node.right, val);
        if (node.op === '==') return jmesDeepEquals(l, r);
        if (node.op === '!=') return !jmesDeepEquals(l, r);
        if (typeof l !== 'number' || typeof r !== 'number') return null;
        if (node.op === '<') return l < r;
        if (node.op === '<=') return l <= r;
        if (node.op === '>') return l > r;
        return l >= r;
      }
      case 'multiselect-list': {
        if (val === null) return null;
        const list = node.elements.map((el) => evalNode(el, val));
        chargeWork(list.length);
        recordContainer(list, list);
        return list;
      }
      case 'multiselect-hash': {
        if (val === null) return null;
        const out: Record<string, unknown> = {};
        const vals: unknown[] = [];
        for (const entry of node.entries) {
          const entryVal = evalNode(entry.value, val);
          chargeWork(1);
          defineOwnJmesProperty(out, entry.key, entryVal);
          vals.push(entryVal);
        }
        recordContainer(out, vals);
        return out;
      }
      case 'function': {
        const evaluatedArgs = node.args.map((arg) => evalNode(arg, val));
        return invokeJmesFunction(node.name, evaluatedArgs, evalNode, budget);
      }
    }
  };

  return evalNode(ast, data);
}
