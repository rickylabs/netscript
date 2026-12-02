/**
 * ECMAScript `'u'`-flag safe subset AST parser for {@link compileSafeA2uiRegex}.
 *
 * Rejects backreferences, lookarounds, inline modifiers, excessive group depth, and excessive
 * repeat bounds so the Thompson NFA compiler produces a strictly bounded linear-time automaton.
 *
 * @module
 */

const MAX_REPEAT_BOUND = 100;
const MAX_GROUP_DEPTH = 16;
const ASCII_DIGIT_RE = /^[0-9]$/;
const ASCII_WORD_RE = /^[A-Za-z0-9_]$/;
const WHITESPACE_RE = /^\s$/u;

/** Single-Unicode-code-point predicate used by NFA match transitions. */
export type SafeRegexCharMatcher = (cp: string) => boolean;

/** Zero-width assertion kinds supported in linear time. */
export type SafeRegexAssertKind = 'start' | 'end' | 'word' | 'non-word';

/** Bounded AST node produced by {@link parseSafeRegexAst}. */
export type SafeRegexAstNode =
  | { readonly kind: 'empty' }
  | { readonly kind: 'atom'; readonly matcher: SafeRegexCharMatcher }
  | { readonly kind: 'assert'; readonly test: SafeRegexAssertKind }
  | { readonly kind: 'seq'; readonly items: readonly SafeRegexAstNode[] }
  | { readonly kind: 'alt'; readonly branches: readonly SafeRegexAstNode[] }
  | {
    readonly kind: 'repeat';
    readonly body: SafeRegexAstNode;
    readonly min: number;
    readonly max: number;
  };

/** ASCII word character predicate matching ECMAScript `\w` in `'u'` mode without `'i'`. */
export const isAsciiWordChar: SafeRegexCharMatcher = (cp) => ASCII_WORD_RE.test(cp);

const matchDot: SafeRegexCharMatcher = (cp) =>
  cp !== '\n' && cp !== '\r' && cp !== '\u2028' && cp !== '\u2029';
const matchDigit: SafeRegexCharMatcher = (cp) => ASCII_DIGIT_RE.test(cp);
const matchNonDigit: SafeRegexCharMatcher = (cp) => !ASCII_DIGIT_RE.test(cp);
const matchNonWord: SafeRegexCharMatcher = (cp) => !ASCII_WORD_RE.test(cp);
const matchSpace: SafeRegexCharMatcher = (cp) => WHITESPACE_RE.test(cp);
const matchNonSpace: SafeRegexCharMatcher = (cp) => !WHITESPACE_RE.test(cp);

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  t: '\t',
  n: '\n',
  r: '\r',
  f: '\f',
  v: '\v',
  '0': '\0',
};

function singleCodePointMatcher(source: string): SafeRegexCharMatcher {
  const re = new RegExp(`^(?:${source})$`, 'u');
  return (cp: string): boolean => re.test(cp);
}

/**
 * Parse a syntax-validated ECMAScript `'u'` regex pattern into a bounded AST.
 *
 * @param pattern Regex source already validated by `new RegExp(pattern, 'u')`.
 * @returns Root {@link SafeRegexAstNode}.
 * @throws {Error} On backreferences, lookarounds, inline modifiers, or excess depth/repeat bounds.
 */
export function parseSafeRegexAst(pattern: string): SafeRegexAstNode {
  let pos = 0;
  let depth = 0;

  const parseEscape = (): SafeRegexAstNode => {
    pos++;
    const ch = pattern[pos];
    if (ch === undefined) throw new SyntaxError('Trailing backslash in regex.');
    if ((ch >= '1' && ch <= '9') || ch === 'k') {
      throw new Error('Regex backreferences are forbidden by A2UI safe regex policy.');
    }
    if (ch === 'b' || ch === 'B') {
      pos++;
      return { kind: 'assert', test: ch === 'b' ? 'word' : 'non-word' };
    }
    if (ch === 'd' || ch === 'D') {
      pos++;
      return { kind: 'atom', matcher: ch === 'd' ? matchDigit : matchNonDigit };
    }
    if (ch === 'w' || ch === 'W') {
      pos++;
      return { kind: 'atom', matcher: ch === 'w' ? isAsciiWordChar : matchNonWord };
    }
    if (ch === 's' || ch === 'S') {
      pos++;
      return { kind: 'atom', matcher: ch === 's' ? matchSpace : matchNonSpace };
    }
    if (ch === 'p' || ch === 'P') {
      const end = pattern.indexOf('}', pos + 2);
      if (end === -1) throw new SyntaxError('Unterminated Unicode property escape.');
      const raw = pattern.slice(pos - 1, end + 1);
      pos = end + 1;
      return { kind: 'atom', matcher: singleCodePointMatcher(raw) };
    }
    if (ch === 'x') {
      const literal = String.fromCodePoint(parseInt(pattern.slice(pos + 1, pos + 3), 16));
      pos += 3;
      return { kind: 'atom', matcher: (cp) => cp === literal };
    }
    if (ch === 'u') {
      if (pattern[pos + 1] === '{') {
        const end = pattern.indexOf('}', pos + 2);
        const literal = String.fromCodePoint(parseInt(pattern.slice(pos + 2, end), 16));
        pos = end + 1;
        return { kind: 'atom', matcher: (cp) => cp === literal };
      }
      const code = parseInt(pattern.slice(pos + 1, pos + 5), 16);
      pos += 5;
      if (code >= 0xd800 && code <= 0xdbff && pattern.slice(pos, pos + 2) === '\\u') {
        const low = parseInt(pattern.slice(pos + 2, pos + 6), 16);
        if (low >= 0xdc00 && low <= 0xdfff) {
          pos += 6;
          const pair = String.fromCodePoint(((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000);
          return { kind: 'atom', matcher: (cp) => cp === pair };
        }
      }
      const literal = String.fromCodePoint(code);
      return { kind: 'atom', matcher: (cp) => cp === literal };
    }
    if (ch === 'c') {
      const literal = String.fromCharCode(pattern.charCodeAt(pos + 1) % 32);
      pos += 2;
      return { kind: 'atom', matcher: (cp) => cp === literal };
    }
    if (Object.hasOwn(SIMPLE_ESCAPES, ch)) {
      const literal = SIMPLE_ESCAPES[ch]!;
      pos++;
      return { kind: 'atom', matcher: (cp) => cp === literal };
    }
    const literal = String.fromCodePoint(pattern.codePointAt(pos)!);
    pos += literal.length;
    return { kind: 'atom', matcher: (cp) => cp === literal };
  };

  const parseCharClass = (): SafeRegexAstNode => {
    const start = pos;
    pos++;
    while (pos < pattern.length) {
      if (pattern[pos] === '\\') {
        pos += 2;
        continue;
      }
      if (pattern[pos] === ']') {
        pos++;
        return { kind: 'atom', matcher: singleCodePointMatcher(pattern.slice(start, pos)) };
      }
      pos++;
    }
    throw new SyntaxError('Unterminated character class in regex.');
  };

  const parsePrimary = (): SafeRegexAstNode => {
    const ch = pattern[pos]!;
    if (ch === '^' || ch === '$') {
      pos++;
      return { kind: 'assert', test: ch === '^' ? 'start' : 'end' };
    }
    if (ch === '.') {
      pos++;
      return { kind: 'atom', matcher: matchDot };
    }
    if (ch === '\\') return parseEscape();
    if (ch === '[') return parseCharClass();
    if (ch === '(') {
      if (++depth > MAX_GROUP_DEPTH) {
        throw new Error(`Regex group nesting exceeds max depth of ${MAX_GROUP_DEPTH}.`);
      }
      pos++;
      if (pattern[pos] === '?') {
        if (pattern[pos + 1] === ':') {
          pos += 2;
        } else if (
          pattern[pos + 1] === '<' && pattern[pos + 2] !== '=' && pattern[pos + 2] !== '!'
        ) {
          const close = pattern.indexOf('>', pos + 2);
          if (close === -1) throw new SyntaxError('Unterminated named capture group.');
          pos = close + 1;
        } else {
          throw new Error(
            'Regex lookarounds and inline modifiers are forbidden by A2UI safe regex policy.',
          );
        }
      }
      const inner = parseAlt();
      if (pattern[pos] !== ')') throw new SyntaxError('Unterminated group in regex.');
      pos++;
      depth--;
      return inner;
    }
    const literal = String.fromCodePoint(pattern.codePointAt(pos)!);
    pos += literal.length;
    return { kind: 'atom', matcher: (cp) => cp === literal };
  };

  const parseQuantified = (): SafeRegexAstNode => {
    const body = parsePrimary();
    const ch = pattern[pos];
    let min: number | undefined;
    let max: number | undefined;
    if (ch === '?') [min, max, pos] = [0, 1, pos + 1];
    else if (ch === '*') [min, max, pos] = [0, Infinity, pos + 1];
    else if (ch === '+') [min, max, pos] = [1, Infinity, pos + 1];
    else if (ch === '{') {
      const close = pattern.indexOf('}', pos + 1);
      const match = close !== -1 ? /^(\d+)(?:,(\d*))?$/.exec(pattern.slice(pos + 1, close)) : null;
      if (match) {
        min = Number(match[1]);
        max = match[2] === undefined ? min : match[2] === '' ? Infinity : Number(match[2]);
        if (min > MAX_REPEAT_BOUND || (Number.isFinite(max) && max > MAX_REPEAT_BOUND)) {
          throw new Error(`Regex repeat bound exceeds safe limit (${MAX_REPEAT_BOUND}).`);
        }
        pos = close + 1;
      }
    }
    if (min === undefined || max === undefined) return body;
    if (pattern[pos] === '?') pos++;
    return { kind: 'repeat', body, min, max };
  };

  const parseSeq = (): SafeRegexAstNode => {
    const items: SafeRegexAstNode[] = [];
    while (pos < pattern.length && pattern[pos] !== '|' && pattern[pos] !== ')') {
      items.push(parseQuantified());
    }
    return items.length === 0 ? { kind: 'empty' } : items.length === 1 ? items[0]! : {
      kind: 'seq',
      items,
    };
  };

  const parseAlt = (): SafeRegexAstNode => {
    const branches: SafeRegexAstNode[] = [parseSeq()];
    while (pos < pattern.length && pattern[pos] === '|') {
      pos++;
      branches.push(parseSeq());
    }
    return branches.length === 1 ? branches[0]! : { kind: 'alt', branches };
  };

  return parseAlt();
}
