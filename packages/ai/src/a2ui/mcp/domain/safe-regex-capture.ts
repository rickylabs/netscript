/**
 * Linear-time PikeVM capture-group matcher for the A2UI MCP Catalog v1.0 `regexCapture` dialect.
 *
 * Guarantees linear `O(states * groups * input)` runtime with zero backtracking (immune to ReDoS)
 * and returns `[group1, group2, ...]` from the first leftmost match (unmatched optional groups as
 * `""`), or `null` when unmatched.
 *
 * @module
 */

import {
  CAPTURE_WORD_RE,
  type CaptureAssertKind,
  type CaptureAst,
  type CaptureCharMatcher,
  parseSafeCaptureAst,
} from './safe-regex-capture-ast.ts';

const MAX_PATTERN_CODE_POINTS = 256;
const MAX_INPUT_CODE_POINTS = 4_096;
const MAX_NFA_STATES = 512;

type VmInst =
  | { readonly op: 'match'; readonly matcher: CaptureCharMatcher; readonly out: number }
  | { readonly op: 'assert'; readonly test: CaptureAssertKind; readonly out: number }
  | { readonly op: 'save'; readonly slot: number; readonly out: number }
  | { readonly op: 'split'; out1: number; out2: number }
  | { readonly op: 'accept' };

function compilePikeProgram(
  ast: CaptureAst,
): { readonly insts: readonly VmInst[]; readonly start: number } {
  const insts: VmInst[] = [{ op: 'accept' }];
  const add = (inst: VmInst): number => {
    if (insts.length >= MAX_NFA_STATES) {
      throw new Error(`Compiled regex exceeds max NFA state limit (${MAX_NFA_STATES}).`);
    }
    insts.push(inst);
    return insts.length - 1;
  };

  const emit = (node: CaptureAst, next: number): number => {
    switch (node.kind) {
      case 'empty':
        return next;
      case 'atom':
        return add({ op: 'match', matcher: node.matcher, out: next });
      case 'assert':
        return add({ op: 'assert', test: node.test, out: next });
      case 'group': {
        const endSave = add({ op: 'save', slot: node.slot * 2 + 1, out: next });
        const inner = emit(node.body, endSave);
        return add({ op: 'save', slot: node.slot * 2, out: inner });
      }
      case 'seq': {
        let target = next;
        for (let i = node.items.length - 1; i >= 0; i--) target = emit(node.items[i]!, target);
        return target;
      }
      case 'alt': {
        let cur = emit(node.branches[node.branches.length - 1]!, next);
        for (let i = node.branches.length - 2; i >= 0; i--) {
          const left = emit(node.branches[i]!, next);
          cur = add({ op: 'split', out1: left, out2: cur });
        }
        return cur;
      }
      case 'repeat': {
        if (node.max === 0 || node.body.kind === 'empty') return next;
        let target = next;
        if (!Number.isFinite(node.max)) {
          const splitIdx = add({ op: 'split', out1: -1, out2: -1 });
          const bodyStart = emit(node.body, splitIdx);
          const sp = insts[splitIdx] as { op: 'split'; out1: number; out2: number };
          if (node.lazy) {
            sp.out1 = target;
            sp.out2 = bodyStart;
          } else {
            sp.out1 = bodyStart;
            sp.out2 = target;
          }
          target = splitIdx;
        } else {
          for (let i = 0; i < node.max - node.min; i++) {
            const optStart = emit(node.body, target);
            target = node.lazy
              ? add({ op: 'split', out1: target, out2: optStart })
              : add({ op: 'split', out1: optStart, out2: target });
          }
        }
        for (let i = 0; i < node.min; i++) target = emit(node.body, target);
        return target;
      }
    }
  };

  const end0 = add({ op: 'save', slot: 1, out: 0 });
  const body = emit(ast, end0);
  const start = add({ op: 'save', slot: 0, out: body });
  return { insts, start };
}

/**
 * Execute A2UI MCP Catalog `regexCapture` on a single string in guaranteed linear time.
 *
 * Returns `[group1, group2, ...]` from the first leftmost match (with unmatched optional
 * capture groups as `""`), or `null` when there is no match.
 */
export function safeRegexCapture(input: string, pattern: string): readonly string[] | null {
  if (Array.from(pattern).length > MAX_PATTERN_CODE_POINTS) {
    throw new Error(`Regex pattern exceeds max length of ${MAX_PATTERN_CODE_POINTS} code points.`);
  }
  new RegExp(pattern, 'u');
  const { ast, groups } = parseSafeCaptureAst(pattern);
  const { insts, start } = compilePikeProgram(ast);

  const cps = Array.from(input);
  if (cps.length > MAX_INPUT_CODE_POINTS) {
    throw new Error(
      `regexCapture input exceeds max length (${MAX_INPUT_CODE_POINTS} code points).`,
    );
  }
  const slotCount = (groups + 1) * 2;
  const checkAssert = (test: CaptureAssertKind, pos: number): boolean => {
    if (test === 'start') return pos === 0;
    if (test === 'end') return pos === cps.length;
    const prev = pos > 0 && CAPTURE_WORD_RE.test(cps[pos - 1]!);
    const next = pos < cps.length && CAPTURE_WORD_RE.test(cps[pos]!);
    return test === 'word' ? prev !== next : prev === next;
  };

  const visited = new Int32Array(insts.length);
  let gen = 1;
  interface Thread {
    readonly pc: number;
    readonly slots: Int32Array;
  }

  const addThread = (list: Thread[], pc: number, slots: Int32Array, pos: number): void => {
    if (visited[pc] === gen) return;
    visited[pc] = gen;
    const inst = insts[pc]!;
    if (inst.op === 'split') {
      addThread(list, inst.out1, slots, pos);
      addThread(list, inst.out2, slots, pos);
    } else if (inst.op === 'save') {
      const copy = slots.slice();
      copy[inst.slot] = pos;
      addThread(list, inst.out, copy, pos);
    } else if (inst.op === 'assert') {
      if (checkAssert(inst.test, pos)) addThread(list, inst.out, slots, pos);
    } else {
      list.push({ pc, slots });
    }
  };

  let active: Thread[] = [];
  let bestSlots: Int32Array | null = null;
  const emptySlots = new Int32Array(slotCount).fill(-1);

  for (let pos = 0; pos <= cps.length; pos++) {
    gen++;
    const nextList: Thread[] = [];
    if (bestSlots === null) addThread(active, start, emptySlots, pos);

    const cp = pos < cps.length ? cps[pos] : undefined;
    gen++;
    for (const th of active) {
      const inst = insts[th.pc]!;
      if (inst.op === 'accept') {
        bestSlots = th.slots;
        break;
      }
      if (inst.op === 'match' && cp !== undefined && inst.matcher(cp)) {
        addThread(nextList, inst.out, th.slots, pos + 1);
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
}
