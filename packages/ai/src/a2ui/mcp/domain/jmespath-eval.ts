/**
 * Pure TypeScript JMESPath evaluator (`evaluateJmespath`) conforming to `jmespath.org`.
 *
 * Strictly data-only (never evaluates `@path`/`@call` objects inside data), zero `eval`,
 * prototype-safe (`Object.hasOwn` + forbidden key rejection), and step-bounded.
 *
 * @module
 */

import { invokeJmesFunction, jmesDeepEquals, type JmesExpRefValue } from './jmespath-functions.ts';
import { JmespathError } from './jmespath-lexer.ts';
import { type JmesAstNode, parseJmespath } from './jmespath-parser.ts';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_EVAL_STEPS = 50_000;

/** Determine JMESPath truthiness (note: `0` is truthy; `""`, `[]`, `{}`, `false`, `null` are falsy). */
export function isJmesTruthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === 'string') return value.length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length > 0;
  return true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function computeSlice(
  arr: readonly unknown[],
  rawStart: number | null,
  rawStop: number | null,
  rawStep: number | null,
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
    for (let i = start; i < stop; i += step) out.push(arr[i]);
  } else {
    for (let i = start; i > stop; i += step) out.push(arr[i]);
  }
  return out;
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
  let steps = 0;

  const evalNode = (node: JmesAstNode, current: unknown): unknown => {
    if (++steps > MAX_EVAL_STEPS) {
      throw new JmespathError(
        `JMESPath evaluation exceeded maximum step budget (${MAX_EVAL_STEPS}).`,
        'value',
      );
    }
    const val = current === undefined ? null : current;

    switch (node.type) {
      case 'identity':
      case 'current':
        return val;
      case 'literal':
        return node.value === undefined ? null : structuredClone(node.value);
      case 'expref': {
        const ref: JmesExpRefValue = { __jmesExpRef: true, ast: node.child };
        return ref;
      }
      case 'field': {
        if (!isPlainObject(val) || FORBIDDEN_KEYS.has(node.name)) return null;
        return Object.hasOwn(val, node.name) ? (val[node.name] ?? null) : null;
      }
      case 'index': {
        if (!Array.isArray(val)) return null;
        const idx = node.index < 0 ? val.length + node.index : node.index;
        return idx >= 0 && idx < val.length ? (val[idx] ?? null) : null;
      }
      case 'slice':
        return Array.isArray(val) ? computeSlice(val, node.start, node.stop, node.step) : null;
      case 'subexpression': {
        const leftVal = evalNode(node.left, val);
        if (leftVal === null) return null;
        return evalNode(node.right, leftVal);
      }
      case 'index-expression': {
        const leftVal = evalNode(node.left, val);
        if (leftVal === null) return null;
        return evalNode(node.right, leftVal);
      }
      case 'flatten': {
        const target = evalNode(node.child, val);
        if (!Array.isArray(target)) return null;
        const flat: unknown[] = [];
        for (const item of target) {
          if (Array.isArray(item)) flat.push(...item);
          else flat.push(item);
        }
        return flat;
      }
      case 'projection': {
        const base = evalNode(node.left, val);
        if (!Array.isArray(base)) return null;
        const collected: unknown[] = [];
        for (const item of base) {
          const projected = evalNode(node.right, item);
          if (projected !== null) collected.push(projected);
        }
        return collected;
      }
      case 'value-projection': {
        const base = evalNode(node.left, val);
        if (!isPlainObject(base)) return null;
        const collected: unknown[] = [];
        for (const item of Object.values(base)) {
          const projected = evalNode(node.right, item);
          if (projected !== null) collected.push(projected);
        }
        return collected;
      }
      case 'filter-projection': {
        const base = evalNode(node.left, val);
        if (!Array.isArray(base)) return null;
        const collected: unknown[] = [];
        for (const item of base) {
          if (isJmesTruthy(evalNode(node.condition, item))) {
            const projected = evalNode(node.right, item);
            if (projected !== null) collected.push(projected);
          }
        }
        return collected;
      }
      case 'pipe': {
        const leftVal = evalNode(node.left, val);
        return evalNode(node.right, leftVal);
      }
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
        return node.elements.map((el) => evalNode(el, val));
      }
      case 'multiselect-hash': {
        if (val === null) return null;
        const out: Record<string, unknown> = {};
        for (const entry of node.entries) {
          if (FORBIDDEN_KEYS.has(entry.key)) {
            throw new JmespathError(
              `Forbidden prototype key "${entry.key}" in multi-select hash.`,
              'value',
            );
          }
          out[entry.key] = evalNode(entry.value, val);
        }
        return out;
      }
      case 'function': {
        const evaluatedArgs = node.args.map((arg) => evalNode(arg, val));
        return invokeJmesFunction(node.name, evaluatedArgs, evalNode);
      }
    }
  };

  return evalNode(ast, data);
}
