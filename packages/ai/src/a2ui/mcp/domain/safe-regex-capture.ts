/**
 * Linear-time PikeVM capture-group matcher for the A2UI MCP Catalog v1.0 `regexCapture` dialect.
 *
 * Implements ECMAScript `'u'` capture-reset and optional empty-iteration semantics (§22.2.2.5.1)
 * with zero backtracking (immune to ReDoS) and bounded total step budgets across single strings
 * and string arrays. Returns `[group1, group2, ...]` from the first leftmost match (unmatched
 * optional groups as `""`), or `null` when unmatched.
 *
 * @module
 */

import {
  CAPTURE_WORD_RE,
  type CaptureAssertKind,
  parseSafeCaptureAst,
} from './safe-regex-capture-ast.ts';
import { compilePikeProgram } from './safe-regex-capture-compiler.ts';

const MAX_PATTERN_CODE_POINTS = 256;
const MAX_INPUT_CODE_POINTS = 4_096;
const MAX_ARRAY_TOTAL_CODE_POINTS = 16_384;
const DEFAULT_MAX_REGEX_STEPS = 250_000;

/** Shared mutable execution step budget across single or batched `regexCapture` calls. */
export interface SafeRegexWorkBudget {
  /** Number of PikeVM execution steps consumed so far. */
  steps: number;
  /** Maximum cumulative PikeVM steps permitted before aborting. */
  readonly maxSteps: number;
}

/** Precompiled safe PikeVM capture matcher reusable across array elements. */
export interface CompiledSafeRegexCapture {
  /** Execute the compiled matcher against one input string under an optional shared work budget. */
  readonly exec: (input: string, budget?: SafeRegexWorkBudget) => readonly string[] | null;
}

/** Compile a safe A2UI MCP Catalog `regexCapture` pattern once for single or batch execution. */
export function compileSafeRegexCapture(pattern: string): CompiledSafeRegexCapture {
  if (Array.from(pattern).length > MAX_PATTERN_CODE_POINTS) {
    throw new Error(`Regex pattern exceeds max length of ${MAX_PATTERN_CODE_POINTS} code points.`);
  }
  new RegExp(pattern, 'u');
  const { ast, groups } = parseSafeCaptureAst(pattern);
  const { insts, start } = compilePikeProgram(ast);
  const slotCount = (groups + 1) * 2;
  const emptySlots = new Int32Array(slotCount).fill(-1);

  return {
    exec(
      input: string,
      budget: SafeRegexWorkBudget = { steps: 0, maxSteps: DEFAULT_MAX_REGEX_STEPS },
    ): readonly string[] | null {
      const cps = Array.from(input);
      if (cps.length > MAX_INPUT_CODE_POINTS) {
        throw new Error(
          `regexCapture input exceeds max length (${MAX_INPUT_CODE_POINTS} code points).`,
        );
      }

      const checkAssert = (test: CaptureAssertKind, pos: number): boolean => {
        if (test === 'start') return pos === 0;
        if (test === 'end') return pos === cps.length;
        const prev = pos > 0 && CAPTURE_WORD_RE.test(cps[pos - 1]!);
        const next = pos < cps.length && CAPTURE_WORD_RE.test(cps[pos]!);
        return test === 'word' ? prev !== next : prev === next;
      };

      const visited = new Int32Array(insts.length);
      let gen = 1;
      let visitedMasked = new Set<number>();

      interface Thread {
        readonly pc: number;
        readonly slots: Int32Array;
      }

      const addThread = (
        list: Thread[],
        pc: number,
        slots: Int32Array,
        emptyMask: number,
        pos: number,
      ): void => {
        if (++budget.steps > budget.maxSteps) {
          throw new Error(
            `regexCapture exceeded maximum execution step budget (${budget.maxSteps}).`,
          );
        }
        if (emptyMask === 0) {
          if (visited[pc] === gen) return;
          visited[pc] = gen;
        } else {
          const key = pc * 0x40000000 + emptyMask;
          if (visitedMasked.has(key)) return;
          visitedMasked.add(key);
        }
        const inst = insts[pc]!;
        if (inst.op === 'split') {
          addThread(list, inst.out1, slots, emptyMask, pos);
          addThread(list, inst.out2, slots, emptyMask, pos);
        } else if (inst.op === 'save') {
          const copy = slots.slice();
          copy[inst.slot] = pos;
          addThread(list, inst.out, copy, emptyMask, pos);
        } else if (inst.op === 'reset') {
          const copy = slots.slice();
          for (let g = inst.fromGroup; g <= inst.toGroup; g++) {
            copy[g * 2] = -1;
            copy[g * 2 + 1] = -1;
          }
          addThread(list, inst.out, copy, emptyMask, pos);
        } else if (inst.op === 'mark-start') {
          addThread(list, inst.out, slots, emptyMask | (1 << inst.repeatId), pos);
        } else if (inst.op === 'check-nonempty') {
          if ((emptyMask & (1 << inst.repeatId)) !== 0) return;
          addThread(list, inst.out, slots, emptyMask, pos);
        } else if (inst.op === 'assert') {
          if (checkAssert(inst.test, pos)) addThread(list, inst.out, slots, emptyMask, pos);
        } else {
          list.push({ pc, slots });
        }
      };

      let active: Thread[] = [];
      let bestSlots: Int32Array | null = null;

      for (let pos = 0; pos <= cps.length; pos++) {
        gen++;
        visitedMasked = new Set<number>();
        if (bestSlots === null) addThread(active, start, emptySlots, 0, pos);

        const nextList: Thread[] = [];
        const cp = pos < cps.length ? cps[pos] : undefined;
        gen++;
        visitedMasked = new Set<number>();
        for (const th of active) {
          const inst = insts[th.pc]!;
          if (inst.op === 'accept') {
            bestSlots = th.slots;
            break;
          }
          if (inst.op === 'match' && cp !== undefined && inst.matcher(cp)) {
            addThread(nextList, inst.out, th.slots, 0, pos + 1);
          }
        }
        active = nextList;
        if (bestSlots !== null && active.length === 0) break;
      }

      if (bestSlots === null) return null;
      const captures: string[] = [];
      for (let g = 1; g <= groups; g++) {
        const s = bestSlots[g * 2]!;
        const e = bestSlots[g * 2 + 1]!;
        captures.push(s >= 0 && e >= s ? cps.slice(s, e).join('') : '');
      }
      return captures;
    },
  };
}

/**
 * Execute A2UI MCP Catalog `regexCapture` on a single string in guaranteed linear time.
 *
 * Returns `[group1, group2, ...]` from the first leftmost match (with unmatched optional
 * capture groups as `""`), or `null` when there is no match.
 */
export function safeRegexCapture(
  input: string,
  pattern: string,
  budget?: SafeRegexWorkBudget,
): readonly string[] | null {
  return compileSafeRegexCapture(pattern).exec(input, budget);
}

/**
 * Execute A2UI MCP Catalog `regexCapture` across an array of strings with a single compiled
 * automaton, shared step budget, and bounded total input size.
 */
export function safeRegexCaptureMany(
  inputs: readonly string[],
  pattern: string,
): readonly (readonly string[] | null)[] {
  const compiled = compileSafeRegexCapture(pattern);
  const budget: SafeRegexWorkBudget = { steps: 0, maxSteps: DEFAULT_MAX_REGEX_STEPS };
  let totalCodePoints = 0;
  const results: (readonly string[] | null)[] = [];
  for (const item of inputs) {
    totalCodePoints += Array.from(item).length;
    if (totalCodePoints > MAX_ARRAY_TOTAL_CODE_POINTS) {
      throw new Error(
        `regexCapture array input exceeds max total length (${MAX_ARRAY_TOTAL_CODE_POINTS} code points).`,
      );
    }
    results.push(compiled.exec(item, budget));
  }
  return results;
}
