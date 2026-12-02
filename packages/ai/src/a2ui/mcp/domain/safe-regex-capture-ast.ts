/**
 * Safe A2UI `regexCapture` AST parser enforcing the normative A2UI MCP Catalog regex dialect
 * (<= 256 code points, no backreferences, lookarounds, named groups, `\p`/`\P`, or inline flags).
 *
 * @module
 */

const MAX_GROUP_DEPTH = 16;
const MAX_REPEAT_BOUND = 100;

/** Single-Unicode-code-point predicate used by PikeVM match instructions. */
export type CaptureCharMatcher = (cp: string) => boolean;
/** Zero-width assertion kinds supported in linear time. */
export type CaptureAssertKind = 'start' | 'end' | 'word' | 'non-word';

/** Bounded AST node produced by {@link parseSafeCaptureAst}. */
export type CaptureAst =
  | { readonly kind: 'empty' }
  | { readonly kind: 'atom'; readonly matcher: CaptureCharMatcher }
  | { readonly kind: 'assert'; readonly test: CaptureAssertKind }
  | { readonly kind: 'seq'; readonly items: readonly CaptureAst[] }
  | { readonly kind: 'alt'; readonly branches: readonly CaptureAst[] }
  | { readonly kind: 'group'; readonly slot: number; readonly body: CaptureAst }
  | {
    readonly kind: 'repeat';
    readonly body: CaptureAst;
    readonly min: number;
    readonly max: number;
    readonly lazy: boolean;
  };

const DIGIT_RE = /^[0-9]$/;
/** ASCII word character predicate matching ECMAScript `\w` in `'u'` mode without `'i'`. */
export const CAPTURE_WORD_RE: RegExp = /^[A-Za-z0-9_]$/;
const SPACE_RE = /^\s$/u;
const SIMPLE_ESC: Readonly<Record<string, string>> = {
  t: '\t',
  n: '\n',
  r: '\r',
  f: '\f',
  v: '\v',
  '0': '\0',
};

const matchDot: CaptureCharMatcher = (cp) =>
  cp !== '\n' && cp !== '\r' && cp !== '\u2028' && cp !== '\u2029';

function charClassMatcher(source: string): CaptureCharMatcher {
  const re = new RegExp(`^(?:${source})$`, 'u');
  return (cp: string): boolean => re.test(cp);
}

/** Parse a validated ECMAScript `'u'` regex pattern into a bounded {@link CaptureAst}. */
export function parseSafeCaptureAst(
  pattern: string,
): { readonly ast: CaptureAst; readonly groups: number } {
  let pos = 0;
  let depth = 0;
  let groups = 0;

  const parseEscape = (): CaptureAst => {
    pos++;
    const ch = pattern[pos];
    if (ch === undefined) throw new SyntaxError('Trailing backslash in regex.');
    if ((ch >= '1' && ch <= '9') || ch === 'k') {
      throw new Error('Regex backreferences are forbidden by A2UI safe regex policy.');
    }
    if (ch === 'p' || ch === 'P') {
      throw new Error(
        'Unicode property escapes (\\p/\\P) are forbidden by A2UI regexCapture policy.',
      );
    }
    if (ch === 'b' || ch === 'B') {
      pos++;
      return { kind: 'assert', test: ch === 'b' ? 'word' : 'non-word' };
    }
    if (ch === 'd' || ch === 'D') {
      pos++;
      return {
        kind: 'atom',
        matcher: (cp) => (ch === 'd' ? DIGIT_RE.test(cp) : !DIGIT_RE.test(cp)),
      };
    }
    if (ch === 'w' || ch === 'W') {
      pos++;
      return {
        kind: 'atom',
        matcher: (cp) => (ch === 'w' ? CAPTURE_WORD_RE.test(cp) : !CAPTURE_WORD_RE.test(cp)),
      };
    }
    if (ch === 's' || ch === 'S') {
      pos++;
      return {
        kind: 'atom',
        matcher: (cp) => (ch === 's' ? SPACE_RE.test(cp) : !SPACE_RE.test(cp)),
      };
    }
    if (Object.hasOwn(SIMPLE_ESC, ch)) {
      pos++;
      const target = SIMPLE_ESC[ch]!;
      return { kind: 'atom', matcher: (cp) => cp === target };
    }
    if (ch === 'c') {
      const ctrl = pattern[pos + 1];
      if (!ctrl || !/^[A-Za-z]$/.test(ctrl)) throw new SyntaxError('Invalid \\c escape.');
      pos += 2;
      const target = String.fromCharCode(ctrl.charCodeAt(0) % 32);
      return { kind: 'atom', matcher: (cp) => cp === target };
    }
    if (ch === 'x') {
      const hex = pattern.slice(pos + 1, pos + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) throw new SyntaxError('Invalid \\x escape.');
      pos += 3;
      const target = String.fromCodePoint(parseInt(hex, 16));
      return { kind: 'atom', matcher: (cp) => cp === target };
    }
    if (ch === 'u') {
      if (pattern[pos + 1] === '{') {
        const close = pattern.indexOf('}', pos + 2);
        if (close === -1) throw new SyntaxError('Unterminated \\u{...} escape.');
        const cpVal = parseInt(pattern.slice(pos + 2, close), 16);
        pos = close + 1;
        const target = String.fromCodePoint(cpVal);
        return { kind: 'atom', matcher: (cp) => cp === target };
      }
      const hex = pattern.slice(pos + 1, pos + 5);
      if (!/^[0-9A-Fa-f]{4}$/.test(hex)) throw new SyntaxError('Invalid \\u escape.');
      const hi = parseInt(hex, 16);
      if (
        hi >= 0xd800 && hi <= 0xdbff &&
        pattern[pos + 5] === '\\' && pattern[pos + 6] === 'u'
      ) {
        const loHex = pattern.slice(pos + 7, pos + 11);
        if (/^[0-9A-Fa-f]{4}$/.test(loHex)) {
          const lo = parseInt(loHex, 16);
          if (lo >= 0xdc00 && lo <= 0xdfff) {
            pos += 11;
            const combined = 0x10000 + ((hi - 0xd800) << 10) + (lo - 0xdc00);
            const target = String.fromCodePoint(combined);
            return { kind: 'atom', matcher: (cp) => cp === target };
          }
        }
      }
      pos += 5;
      const target = String.fromCodePoint(hi);
      return { kind: 'atom', matcher: (cp) => cp === target };
    }
    const lit = String.fromCodePoint(pattern.codePointAt(pos)!);
    pos += lit.length;
    return { kind: 'atom', matcher: (cp) => cp === lit };
  };

  const parseCharClass = (): CaptureAst => {
    const start = pos;
    pos++;
    if (pattern[pos] === '^') pos++;
    while (pos < pattern.length && pattern[pos] !== ']') {
      if (pattern[pos] === '\\') {
        const nextCh = pattern[pos + 1];
        if (nextCh === 'p' || nextCh === 'P') {
          throw new Error(
            'Unicode property escapes (\\p/\\P) are forbidden by A2UI regexCapture policy.',
          );
        }
        pos += 2;
      } else {
        pos++;
      }
    }
    if (pattern[pos] !== ']') throw new SyntaxError('Unterminated character class.');
    pos++;
    return { kind: 'atom', matcher: charClassMatcher(pattern.slice(start, pos)) };
  };

  const parsePrimary = (): CaptureAst => {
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
        throw new Error(`Regex group depth exceeds limit (${MAX_GROUP_DEPTH}).`);
      }
      pos++;
      let groupSlot: number | undefined;
      if (pattern[pos] === '?') {
        if (pattern[pos + 1] === ':') {
          pos += 2;
        } else {
          throw new Error(
            'Lookarounds, named groups, and inline flags are forbidden by A2UI regexCapture policy.',
          );
        }
      } else {
        groupSlot = ++groups;
      }
      const inner = parseAlt();
      if (pattern[pos] !== ')') throw new SyntaxError('Unterminated group.');
      pos++;
      depth--;
      return groupSlot !== undefined ? { kind: 'group', slot: groupSlot, body: inner } : inner;
    }
    const lit = String.fromCodePoint(pattern.codePointAt(pos)!);
    pos += lit.length;
    return { kind: 'atom', matcher: (cp) => cp === lit };
  };

  const parseQuantified = (): CaptureAst => {
    const body = parsePrimary();
    const ch = pattern[pos];
    let min: number | undefined;
    let max: number | undefined;
    if (ch === '?') [min, max, pos] = [0, 1, pos + 1];
    else if (ch === '*') [min, max, pos] = [0, Infinity, pos + 1];
    else if (ch === '+') [min, max, pos] = [1, Infinity, pos + 1];
    else if (ch === '{') {
      const close = pattern.indexOf('}', pos + 1);
      const m = close !== -1 ? /^(\d+)(?:,(\d*))?$/.exec(pattern.slice(pos + 1, close)) : null;
      if (m) {
        min = Number(m[1]);
        max = m[2] === undefined ? min : m[2] === '' ? Infinity : Number(m[2]);
        if (min > MAX_REPEAT_BOUND || (Number.isFinite(max) && max > MAX_REPEAT_BOUND)) {
          throw new Error(`Regex repeat bound exceeds limit (${MAX_REPEAT_BOUND}).`);
        }
        pos = close + 1;
      }
    }
    if (min === undefined || max === undefined) return body;
    const lazy = pattern[pos] === '?';
    if (lazy) pos++;
    return { kind: 'repeat', body, min, max, lazy };
  };

  const parseSeq = (): CaptureAst => {
    const items: CaptureAst[] = [];
    while (pos < pattern.length && pattern[pos] !== '|' && pattern[pos] !== ')') {
      items.push(parseQuantified());
    }
    return items.length === 0 ? { kind: 'empty' } : items.length === 1 ? items[0]! : {
      kind: 'seq',
      items,
    };
  };

  const parseAlt = (): CaptureAst => {
    const branches: CaptureAst[] = [parseSeq()];
    while (pos < pattern.length && pattern[pos] === '|') {
      pos++;
      branches.push(parseSeq());
    }
    return branches.length === 1 ? branches[0]! : { kind: 'alt', branches };
  };

  return { ast: parseAlt(), groups };
}
