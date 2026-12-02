/**
 * Structural ReDoS-safe regular expression compiler for A2UI Basic Catalog `regex`.
 *
 * Rejects backreferences, lookbehinds, excessive length/depth/repeat bounds, and any quantified
 * group containing nested quantifiers, `{n,m}` repeats, or alternations `|` at any nesting depth.
 *
 * @module
 */

const MAX_SAFE_REGEX_LENGTH = 256;
const MAX_REGEX_GROUP_DEPTH = 8;
const MAX_REGEX_REPEAT_BOUND = 100;
const BACKREFERENCE_RE = /\\[1-9]|\\k</;
const LOOKBEHIND_RE = /\(\?<[=!]/;

interface GroupFrame {
  hasQuantifier: boolean;
  hasAlternation: boolean;
}

/**
 * Compile a regex pattern after structurally verifying it cannot trigger catastrophic backtracking.
 *
 * @param pattern Untrusted regular expression pattern string.
 * @returns Compiled `RegExp` with Unicode mode enabled.
 * @throws {Error} When the pattern violates length, syntax, or ReDoS structural invariants.
 */
export function compileSafeA2uiRegex(pattern: string): RegExp {
  if (Array.from(pattern).length > MAX_SAFE_REGEX_LENGTH) {
    throw new Error(`Regex exceeds max length of ${MAX_SAFE_REGEX_LENGTH} code points.`);
  }
  if (BACKREFERENCE_RE.test(pattern) || LOOKBEHIND_RE.test(pattern)) {
    throw new Error(
      'Regex backreferences and lookbehinds are forbidden by A2UI safe regex policy.',
    );
  }

  const stack: GroupFrame[] = [{ hasQuantifier: false, hasAlternation: false }];
  let inCharClass = false;
  let lastClosedGroup: GroupFrame | undefined;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      i++;
      lastClosedGroup = undefined;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      lastClosedGroup = undefined;
      continue;
    }
    if (ch === '(') {
      if (stack.length >= MAX_REGEX_GROUP_DEPTH) {
        throw new Error(`Regex group nesting exceeds max depth of ${MAX_REGEX_GROUP_DEPTH}.`);
      }
      stack.push({ hasQuantifier: false, hasAlternation: false });
      lastClosedGroup = undefined;
      continue;
    }
    if (ch === ')') {
      if (stack.length > 1) {
        const closed = stack.pop()!;
        const parent = stack[stack.length - 1]!;
        if (closed.hasQuantifier) parent.hasQuantifier = true;
        if (closed.hasAlternation) parent.hasAlternation = true;
        lastClosedGroup = closed;
      }
      continue;
    }
    if (ch === '|') {
      stack[stack.length - 1]!.hasAlternation = true;
      lastClosedGroup = undefined;
      continue;
    }
    if (ch === '+' || ch === '*' || ch === '{') {
      let isRepeating = true;
      if (ch === '{') {
        const closeBrace = pattern.indexOf('}', i + 1);
        const body = closeBrace !== -1 ? pattern.slice(i + 1, closeBrace) : '';
        const match = /^(\d+)(?:,(\d*))?$/.exec(body);
        if (!match) {
          lastClosedGroup = undefined;
          continue;
        }
        const min = Number(match[1]);
        const max = match[2] === undefined ? min : match[2] === '' ? Infinity : Number(match[2]);
        if (
          min > MAX_REGEX_REPEAT_BOUND || (Number.isFinite(max) && max > MAX_REGEX_REPEAT_BOUND)
        ) {
          throw new Error(`Regex repeat bound exceeds safe limit (${MAX_REGEX_REPEAT_BOUND}).`);
        }
        isRepeating = max > 1;
        i = closeBrace;
      }
      if (
        isRepeating && lastClosedGroup &&
        (lastClosedGroup.hasQuantifier || lastClosedGroup.hasAlternation)
      ) {
        throw new Error(
          'Quantified group containing nested quantifiers or alternation is rejected (ReDoS guard).',
        );
      }
      if (isRepeating) {
        stack[stack.length - 1]!.hasQuantifier = true;
      }
      lastClosedGroup = undefined;
      continue;
    }
    lastClosedGroup = undefined;
  }

  return new RegExp(pattern, 'u');
}
