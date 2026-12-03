/**
 * Bounded PikeVM bytecode compiler for {@link safeRegexCapture} enforcing ECMAScript `'u'`
 * capture-reset and optional empty-iteration semantics (§22.2.2.5.1).
 *
 * @module
 */

import type {
  CaptureAssertKind,
  CaptureAst,
  CaptureCharMatcher,
} from './safe-regex-capture-ast.ts';

const MAX_NFA_STATES = 512;
const MAX_OPTIONAL_REPEATS = 30;

/** Single PikeVM bytecode instruction. */
export type PikeVmInst =
  | { readonly op: 'match'; readonly matcher: CaptureCharMatcher; readonly out: number }
  | { readonly op: 'assert'; readonly test: CaptureAssertKind; readonly out: number }
  | { readonly op: 'save'; readonly slot: number; readonly out: number }
  | {
    readonly op: 'reset';
    readonly fromGroup: number;
    readonly toGroup: number;
    readonly out: number;
  }
  | { readonly op: 'mark-start'; readonly repeatId: number; readonly out: number }
  | { readonly op: 'check-nonempty'; readonly repeatId: number; readonly out: number }
  | { readonly op: 'split'; out1: number; out2: number }
  | { readonly op: 'accept' };

function groupRange(node: CaptureAst): { readonly min: number; readonly max: number } | null {
  switch (node.kind) {
    case 'empty':
    case 'atom':
    case 'assert':
      return null;
    case 'group': {
      const inner = groupRange(node.body);
      return inner
        ? { min: Math.min(node.slot, inner.min), max: Math.max(node.slot, inner.max) }
        : { min: node.slot, max: node.slot };
    }
    case 'repeat':
      return groupRange(node.body);
    case 'seq':
    case 'alt': {
      const list = node.kind === 'seq' ? node.items : node.branches;
      let min = Infinity;
      let max = -Infinity;
      for (const item of list) {
        const r = groupRange(item);
        if (r) {
          if (r.min < min) min = r.min;
          if (r.max > max) max = r.max;
        }
      }
      return Number.isFinite(min) ? { min, max } : null;
    }
  }
}

function canMatchEmpty(node: CaptureAst): boolean {
  switch (node.kind) {
    case 'empty':
    case 'assert':
      return true;
    case 'atom':
      return false;
    case 'group':
      return canMatchEmpty(node.body);
    case 'seq':
      return node.items.every(canMatchEmpty);
    case 'alt':
      return node.branches.some(canMatchEmpty);
    case 'repeat':
      return node.min === 0 || canMatchEmpty(node.body);
  }
}

/** Compile a {@link CaptureAst} into a bounded linear-time PikeVM program. */
export function compilePikeProgram(
  ast: CaptureAst,
): { readonly insts: readonly PikeVmInst[]; readonly start: number } {
  const insts: PikeVmInst[] = [{ op: 'accept' }];
  let nextRepeatId = 0;

  const add = (inst: PikeVmInst): number => {
    if (insts.length >= MAX_NFA_STATES) {
      throw new Error(`Compiled regex exceeds max NFA state limit (${MAX_NFA_STATES}).`);
    }
    insts.push(inst);
    return insts.length - 1;
  };

  const allocRepeatId = (): number => {
    if (nextRepeatId >= MAX_OPTIONAL_REPEATS) {
      throw new Error(`Regex exceeds maximum optional repeat limit (${MAX_OPTIONAL_REPEATS}).`);
    }
    return nextRepeatId++;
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
        const range = groupRange(node.body);
        const nullableBody = canMatchEmpty(node.body);
        const emitBody = (cont: number, optional: boolean): number => {
          const guardEmpty = optional && nullableBody;
          let afterBody = cont;
          let repeatId = -1;
          if (guardEmpty) {
            repeatId = allocRepeatId();
            afterBody = add({ op: 'check-nonempty', repeatId, out: cont });
          }
          let entry = emit(node.body, afterBody);
          if (range) {
            entry = add({ op: 'reset', fromGroup: range.min, toGroup: range.max, out: entry });
          }
          if (guardEmpty) entry = add({ op: 'mark-start', repeatId, out: entry });
          return entry;
        };

        let target = next;
        if (!Number.isFinite(node.max)) {
          const splitIdx = add({ op: 'split', out1: -1, out2: -1 });
          const bodyStart = emitBody(splitIdx, true);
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
            const optStart = emitBody(target, true);
            target = node.lazy
              ? add({ op: 'split', out1: target, out2: optStart })
              : add({ op: 'split', out1: optStart, out2: target });
          }
        }
        for (let i = 0; i < node.min; i++) target = emitBody(target, false);
        return target;
      }
    }
  };

  const end0 = add({ op: 'save', slot: 1, out: 0 });
  const body = emit(ast, end0);
  const start = add({ op: 'save', slot: 0, out: body });
  return { insts, start };
}
