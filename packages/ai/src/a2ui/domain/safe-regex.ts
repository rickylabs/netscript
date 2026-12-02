/**
 * Structural ReDoS-safe regular expression compiler for A2UI Basic Catalog `regex`.
 *
 * Rejects backreferences, lookbehinds, excessive length/depth/repeat bounds, quantified groups
 * containing any variable quantifier (`?`, `*`, `+`, `{n,m}` with `n !== m`), alternation `|`, or
 * lookahead at any nesting depth, adjacent/nullable-separated wide quantifiers, and excessive
 * per-branch wide or sequential branching quantifiers.
 *
 * @module
 */

const MAX_SAFE_REGEX_LENGTH = 256;
const MAX_REGEX_GROUP_DEPTH = 8;
const MAX_REGEX_REPEAT_BOUND = 100;
const MAX_WIDE_QUANTIFIERS_PER_BRANCH = 3;
const MAX_BRANCHING_FACTORS = 8;
const BACKREFERENCE_RE = /\\[1-9]|\\k</;

interface GroupFrame {
  hasBranching: boolean;
  hasAlternation: boolean;
  branchWideQuantifiers: number;
  maxBranchWideQuantifiers: number;
  canFollowWide: boolean;
  branchSawAnyToken: boolean;
  allBranchesLeadWithNonNullable: boolean;
}

function isFollowedByQuantifier(pattern: string, nextIdx: number): boolean {
  if (nextIdx >= pattern.length) return false;
  const ch = pattern[nextIdx];
  return ch === '?' || ch === '*' || ch === '+' || ch === '{';
}

function consumeGroupHeader(pattern: string, openParenIdx: number): {
  readonly nextIdx: number;
  readonly isLookahead: boolean;
} {
  if (pattern[openParenIdx + 1] !== '?') {
    return { nextIdx: openParenIdx, isLookahead: false };
  }
  const rest = pattern.slice(openParenIdx + 2);
  if (rest.startsWith('<=') || rest.startsWith('<!')) {
    throw new Error('Regex lookbehinds are forbidden by A2UI safe regex policy.');
  }
  if (rest.startsWith('=') || rest.startsWith('!')) {
    return { nextIdx: openParenIdx + 2, isLookahead: true };
  }
  if (rest.startsWith(':')) {
    return { nextIdx: openParenIdx + 2, isLookahead: false };
  }
  if (rest.startsWith('<')) {
    const close = pattern.indexOf('>', openParenIdx + 3);
    if (close !== -1) return { nextIdx: close, isLookahead: false };
  }
  const modMatch = /^[a-zA-Z-]*:/.exec(rest);
  if (modMatch) {
    return { nextIdx: openParenIdx + 1 + modMatch[0].length, isLookahead: false };
  }
  return { nextIdx: openParenIdx + 1, isLookahead: false };
}

function parseQuantifier(pattern: string, idx: number): {
  readonly min: number;
  readonly max: number;
  readonly endIdx: number;
} | undefined {
  const ch = pattern[idx];
  if (ch === '?') return { min: 0, max: 1, endIdx: idx };
  if (ch === '*') return { min: 0, max: Infinity, endIdx: idx };
  if (ch === '+') return { min: 1, max: Infinity, endIdx: idx };
  if (ch === '{') {
    const closeBrace = pattern.indexOf('}', idx + 1);
    if (closeBrace === -1) return undefined;
    const match = /^(\d+)(?:,(\d*))?$/.exec(pattern.slice(idx + 1, closeBrace));
    if (!match) return undefined;
    const min = Number(match[1]);
    const max = match[2] === undefined ? min : match[2] === '' ? Infinity : Number(match[2]);
    if (min > max) {
      throw new Error('Regex repeat lower bound exceeds upper bound.');
    }
    if (min > MAX_REGEX_REPEAT_BOUND || (Number.isFinite(max) && max > MAX_REGEX_REPEAT_BOUND)) {
      throw new Error(`Regex repeat bound exceeds safe limit (${MAX_REGEX_REPEAT_BOUND}).`);
    }
    return { min, max, endIdx: closeBrace };
  }
  return undefined;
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
  if (BACKREFERENCE_RE.test(pattern)) {
    throw new Error('Regex backreferences are forbidden by A2UI safe regex policy.');
  }

  const stack: GroupFrame[] = [{
    hasBranching: false,
    hasAlternation: false,
    branchWideQuantifiers: 0,
    maxBranchWideQuantifiers: 0,
    canFollowWide: false,
    branchSawAnyToken: false,
    allBranchesLeadWithNonNullable: true,
  }];
  let inCharClass = false;
  let lastClosedGroup: GroupFrame | undefined;
  let lastTokenWasQuantifier = false;
  let totalBranchingFactors = 0;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    const current = stack[stack.length - 1]!;

    if (ch === '\\') {
      i++;
      if (!inCharClass) {
        const nonNullable = !isFollowedByQuantifier(pattern, i + 1);
        if (!current.branchSawAnyToken) {
          current.branchSawAnyToken = true;
          if (!nonNullable) current.allBranchesLeadWithNonNullable = false;
        }
        if (nonNullable) current.canFollowWide = false;
      }
      lastClosedGroup = undefined;
      lastTokenWasQuantifier = false;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false;
        const nonNullable = !isFollowedByQuantifier(pattern, i + 1);
        if (!current.branchSawAnyToken) {
          current.branchSawAnyToken = true;
          if (!nonNullable) current.allBranchesLeadWithNonNullable = false;
        }
        if (nonNullable) current.canFollowWide = false;
      }
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      lastClosedGroup = undefined;
      lastTokenWasQuantifier = false;
      continue;
    }
    if (ch === '(') {
      if (stack.length >= MAX_REGEX_GROUP_DEPTH) {
        throw new Error(`Regex group nesting exceeds max depth of ${MAX_REGEX_GROUP_DEPTH}.`);
      }
      const header = consumeGroupHeader(pattern, i);
      i = header.nextIdx;
      stack.push({
        hasBranching: header.isLookahead,
        hasAlternation: false,
        branchWideQuantifiers: 0,
        maxBranchWideQuantifiers: 0,
        canFollowWide: false,
        branchSawAnyToken: false,
        allBranchesLeadWithNonNullable: true,
      });
      lastClosedGroup = undefined;
      lastTokenWasQuantifier = false;
      continue;
    }
    if (ch === ')') {
      if (stack.length > 1) {
        const closed = stack.pop()!;
        const parent = stack[stack.length - 1]!;
        const closedMaxWide = Math.max(
          closed.maxBranchWideQuantifiers,
          closed.branchWideQuantifiers,
        );
        if (closed.hasBranching) parent.hasBranching = true;
        if (closed.hasAlternation) {
          totalBranchingFactors++;
          if (totalBranchingFactors > MAX_BRANCHING_FACTORS) {
            throw new Error(
              `Regex exceeds safe branching factor limit (${MAX_BRANCHING_FACTORS}).`,
            );
          }
        }
        const closedLeadsCleanly = closed.branchSawAnyToken &&
          closed.allBranchesLeadWithNonNullable;
        if (closedMaxWide > 0) {
          if (parent.canFollowWide && !closedLeadsCleanly) {
            throw new Error(
              'Adjacent or nullable-separated unbounded quantifiers are rejected (ReDoS guard).',
            );
          }
          parent.branchWideQuantifiers += closedMaxWide;
          if (parent.branchWideQuantifiers > MAX_WIDE_QUANTIFIERS_PER_BRANCH) {
            throw new Error(
              `Regex exceeds max unbounded quantifiers per branch (${MAX_WIDE_QUANTIFIERS_PER_BRANCH}).`,
            );
          }
          parent.canFollowWide = true;
        } else if (!closed.hasBranching && !isFollowedByQuantifier(pattern, i + 1)) {
          parent.canFollowWide = false;
        }
        if (!parent.branchSawAnyToken) {
          parent.branchSawAnyToken = true;
          if (!closedLeadsCleanly || isFollowedByQuantifier(pattern, i + 1)) {
            parent.allBranchesLeadWithNonNullable = false;
          }
        }
        lastClosedGroup = closed;
      }
      lastTokenWasQuantifier = false;
      continue;
    }
    if (ch === '|') {
      if (!current.branchSawAnyToken) current.allBranchesLeadWithNonNullable = false;
      current.maxBranchWideQuantifiers = Math.max(
        current.maxBranchWideQuantifiers,
        current.branchWideQuantifiers,
      );
      current.branchWideQuantifiers = 0;
      current.canFollowWide = false;
      current.branchSawAnyToken = false;
      current.hasAlternation = true;
      current.hasBranching = true;
      lastClosedGroup = undefined;
      lastTokenWasQuantifier = false;
      continue;
    }
    if (ch === '?' && lastTokenWasQuantifier) {
      lastTokenWasQuantifier = false;
      continue;
    }
    const quant = parseQuantifier(pattern, i);
    if (quant) {
      i = quant.endIdx;
      const isVariable = quant.min !== quant.max;
      const isRepeating = quant.max > 1;
      const isWide = !Number.isFinite(quant.max) || (quant.max - quant.min) >= 2;
      if (isRepeating && lastClosedGroup && lastClosedGroup.hasBranching) {
        throw new Error(
          'Quantified group containing nested quantifiers, optional atoms, alternation, or lookahead is rejected (ReDoS guard).',
        );
      }
      if (isWide) {
        if (current.canFollowWide) {
          throw new Error(
            'Adjacent or nullable-separated unbounded quantifiers are rejected (ReDoS guard).',
          );
        }
        current.branchWideQuantifiers++;
        if (current.branchWideQuantifiers > MAX_WIDE_QUANTIFIERS_PER_BRANCH) {
          throw new Error(
            `Regex exceeds max unbounded quantifiers per branch (${MAX_WIDE_QUANTIFIERS_PER_BRANCH}).`,
          );
        }
        current.canFollowWide = true;
      } else if (!isVariable && quant.min >= 1) {
        current.canFollowWide = false;
      }
      if (isVariable) {
        current.hasBranching = true;
        totalBranchingFactors++;
        if (totalBranchingFactors > MAX_BRANCHING_FACTORS) {
          throw new Error(
            `Regex exceeds safe branching factor limit (${MAX_BRANCHING_FACTORS}).`,
          );
        }
      }
      lastClosedGroup = undefined;
      lastTokenWasQuantifier = true;
      continue;
    }
    if (ch !== '^' && ch !== '$') {
      const nonNullable = !isFollowedByQuantifier(pattern, i + 1);
      if (!current.branchSawAnyToken) {
        current.branchSawAnyToken = true;
        if (!nonNullable) current.allBranchesLeadWithNonNullable = false;
      }
      if (nonNullable) current.canFollowWide = false;
    }
    lastClosedGroup = undefined;
    lastTokenWasQuantifier = false;
  }

  return new RegExp(pattern, 'u');
}
