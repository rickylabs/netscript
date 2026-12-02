/**
 * Linear-time Thompson NFA regular expression engine for A2UI Basic Catalog `regex`.
 *
 * Guarantees strict `O(states * input)` worst-case runtime with zero backtracking (eliminating
 * both exponential and polynomial ReDoS across anchored and unanchored patterns), while enforcing
 * ECMAScript `'u'`-flag syntax validation, code-point length caps, NFA state caps, and rejection
 * of backreferences and lookarounds.
 *
 * @module
 */

import {
  isAsciiWordChar,
  parseSafeRegexAst,
  type SafeRegexAssertKind,
  type SafeRegexAstNode,
  type SafeRegexCharMatcher,
} from './safe-regex-ast.ts';

const MAX_SAFE_REGEX_LENGTH = 256;
const MAX_NFA_STATES = 512;

type NfaState =
  | { readonly kind: 'match'; readonly matcher: SafeRegexCharMatcher; readonly out: number }
  | { readonly kind: 'assert'; readonly test: SafeRegexAssertKind; readonly out: number }
  | { readonly kind: 'split'; out1: number; readonly out2: number }
  | { readonly kind: 'accept' };

/** Compiled ReDoS-safe regular expression executing in guaranteed linear `O(states * input)` time. */
export interface SafeA2uiRegex {
  /** Test whether the pattern matches anywhere in `input` without backtracking. */
  readonly test: (input: string) => boolean;
}

function buildNfa(
  ast: SafeRegexAstNode,
): { readonly states: readonly NfaState[]; readonly start: number } {
  const states: NfaState[] = [{ kind: 'accept' }];
  let compileSteps = 0;
  const addState = (state: NfaState): number => {
    if (states.length >= MAX_NFA_STATES) {
      throw new Error(`Compiled regex exceeds max NFA state limit (${MAX_NFA_STATES}).`);
    }
    states.push(state);
    return states.length - 1;
  };

  const compile = (node: SafeRegexAstNode, next: number): number => {
    if (++compileSteps > MAX_NFA_STATES * 4) {
      throw new Error('Compiled regex exceeds safe compilation budget.');
    }
    switch (node.kind) {
      case 'empty':
        return next;
      case 'atom':
        return addState({ kind: 'match', matcher: node.matcher, out: next });
      case 'assert':
        return addState({ kind: 'assert', test: node.test, out: next });
      case 'seq': {
        let target = next;
        for (let i = node.items.length - 1; i >= 0; i--) target = compile(node.items[i]!, target);
        return target;
      }
      case 'alt': {
        let current = compile(node.branches[node.branches.length - 1]!, next);
        for (let i = node.branches.length - 2; i >= 0; i--) {
          const left = compile(node.branches[i]!, next);
          current = addState({ kind: 'split', out1: left, out2: current });
        }
        return current;
      }
      case 'repeat': {
        if (node.max === 0 || node.body.kind === 'empty') return next;
        let target = next;
        if (!Number.isFinite(node.max)) {
          const splitIdx = addState({ kind: 'split', out1: -1, out2: target });
          const bodyStart = compile(node.body, splitIdx);
          (states[splitIdx] as { kind: 'split'; out1: number; readonly out2: number }).out1 =
            bodyStart;
          target = splitIdx;
        } else {
          for (let i = 0; i < node.max - node.min; i++) {
            const optStart = compile(node.body, target);
            target = addState({ kind: 'split', out1: optStart, out2: target });
          }
        }
        for (let i = 0; i < node.min; i++) target = compile(node.body, target);
        return target;
      }
    }
  };

  return { states, start: compile(ast, 0) };
}

function runThompsonNfa(states: readonly NfaState[], start: number, input: string): boolean {
  const cps = Array.from(input);
  const visited = new Int32Array(states.length);
  let mark = 1;
  let current: number[] = [];
  let nextList: number[] = [];

  const checkAssert = (test: SafeRegexAssertKind, pos: number): boolean => {
    if (test === 'start') return pos === 0;
    if (test === 'end') return pos === cps.length;
    const prevWord = pos > 0 && isAsciiWordChar(cps[pos - 1]!);
    const nextWord = pos < cps.length && isAsciiWordChar(cps[pos]!);
    return test === 'word' ? prevWord !== nextWord : prevWord === nextWord;
  };

  const addClosure = (stateIdx: number, pos: number, out: number[]): boolean => {
    const work: number[] = [stateIdx];
    while (work.length > 0) {
      const idx = work.pop()!;
      if (visited[idx] === mark) continue;
      visited[idx] = mark;
      const st = states[idx]!;
      if (st.kind === 'accept') return true;
      if (st.kind === 'split') work.push(st.out2, st.out1);
      else if (st.kind === 'assert') {
        if (checkAssert(st.test, pos)) work.push(st.out);
      } else out.push(idx);
    }
    return false;
  };

  if (addClosure(start, 0, current)) return true;
  for (let pos = 0; pos < cps.length; pos++) {
    const cp = cps[pos]!;
    mark++;
    nextList.length = 0;
    for (let i = 0; i < current.length; i++) {
      const st = states[current[i]!]!;
      if (st.kind === 'match' && st.matcher(cp) && addClosure(st.out, pos + 1, nextList)) {
        return true;
      }
    }
    if (addClosure(start, pos + 1, nextList)) return true;
    const tmp = current;
    current = nextList;
    nextList = tmp;
  }
  return false;
}

/**
 * Compile a regex pattern into a linear-time Thompson NFA matcher guaranteed free of ReDoS.
 *
 * @param pattern Untrusted regular expression pattern string.
 * @returns Linear-time matcher exposing `.test(input)`.
 * @throws {Error} When the pattern violates syntax, length, NFA state, or feature-policy limits.
 */
export function compileSafeA2uiRegex(pattern: string): SafeA2uiRegex {
  if (Array.from(pattern).length > MAX_SAFE_REGEX_LENGTH) {
    throw new Error(`Regex exceeds max length of ${MAX_SAFE_REGEX_LENGTH} code points.`);
  }
  // Syntax-check with ECMAScript Unicode mode before building the linear-time Thompson NFA.
  new RegExp(pattern, 'u');
  const { states, start } = buildNfa(parseSafeRegexAst(pattern));
  return { test: (input: string): boolean => runThompsonNfa(states, start, input) };
}
