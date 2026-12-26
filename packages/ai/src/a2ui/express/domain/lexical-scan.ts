/**
 * Follows strings, comments and brackets of an Express source that is still arriving.
 *
 * The scanner has to agree with the lexer about where a string starts and ends, because a closing
 * tag inside a string or a block comment does not end the block.
 *
 * @module
 */

import {
  A2UI_BLOCK_CLOSE_TAG,
  type A2uiBlockScanner,
  createWindowScanner,
} from '../../inference/domain/format.ts';
import { type ExpressToken, tokenizeExpress } from './lexer.ts';

type Mode = 'code' | 'line-comment' | 'block-comment' | 'string' | 'triple' | 'raw' | 'raw-triple';

interface ScanState {
  position: number;
  mode: Mode;
  depth: number;
  /** What the previous character belongs to. Only a path can contain a slash. */
  word: 'none' | 'identifier' | 'path';
  /** Whether the last character of code needs something after it. */
  isOpen: boolean;
}

const IDENTIFIER_START = /[\p{XID_Start}_]/u;
const IDENTIFIER_PART = /\p{XID_Continue}/u;
const PATH_PART = /[a-zA-Z0-9_/]/;
/** What may stand before a number such as `.5`. */
const BEFORE_NUMBER = /^[\s=,:([{+-]?$/;

function createState(): ScanState {
  return { position: 0, mode: 'code', depth: 0, word: 'none', isOpen: false };
}

/** Tells whether the token at the current position needs characters that have not arrived. */
function isUndecided(state: ScanState, source: string): boolean {
  const rest = source.slice(state.position, state.position + A2UI_BLOCK_CLOSE_TAG.length);
  const mayBeTag = rest.length < A2UI_BLOCK_CLOSE_TAG.length &&
    A2UI_BLOCK_CLOSE_TAG.startsWith(rest);
  switch (state.mode) {
    case 'code':
      return mayBeTag || rest === '/' || rest === '-' || /^(?:[rR]|[rR]?"{1,2})$/.test(rest);
    case 'line-comment':
      return mayBeTag;
    case 'block-comment':
      return rest === '*';
    case 'string':
      return rest === '\\';
    case 'triple':
      return rest === '\\' || /^"{1,2}$/.test(rest);
    case 'raw-triple':
      return /^"{1,2}$/.test(rest);
    case 'raw':
      return false;
  }
}

/** Tells what a character of code belongs to, given what the character before it belongs to. */
function nextWord(word: ScanState['word'], char: string): ScanState['word'] {
  if (word === 'path' && PATH_PART.test(char)) return 'path';
  if (word === 'identifier' && IDENTIFIER_PART.test(char)) return 'identifier';
  if (char === '$') return 'path';
  return IDENTIFIER_START.test(char) ? 'identifier' : 'none';
}

/** Reads one token of code and returns its length. */
function readCode(state: ScanState, source: string): number {
  const { position } = state;
  const char = source[position]!;
  const word = nextWord(state.word, char);
  const pair = source.slice(position, position + 2);
  if (word === 'none' && (char === '#' || pair === '//' || pair === '--' || pair === '/*')) {
    state.mode = pair === '/*' ? 'block-comment' : 'line-comment';
    state.word = 'none';
    return char === '#' ? 1 : 2;
  }
  const isRaw = state.word === 'none' && (pair === 'r"' || pair === 'R"');
  if (char === '"' || isRaw) {
    const isTriple = source.startsWith('"""', isRaw ? position + 1 : position);
    state.mode = isRaw ? (isTriple ? 'raw-triple' : 'raw') : isTriple ? 'triple' : 'string';
    state.word = 'none';
    state.isOpen = false;
    return (isRaw ? 1 : 0) + (isTriple ? 3 : 1);
  }
  if ('([{'.includes(char)) state.depth++;
  if (')]}'.includes(char)) state.depth--;
  if (!/\s/.test(char)) {
    state.isOpen = '=,:'.includes(char) || (word === 'none' && '+-/?@'.includes(char)) ||
      (char === '.' && BEFORE_NUMBER.test(source[position - 1] ?? ''));
  }
  state.word = word;
  return 1;
}

/** Reads one token inside a string or a comment and returns its length. */
function readEnclosed(state: ScanState, source: string): number {
  const { position, mode } = state;
  const char = source[position]!;
  const close = (length: number): number => {
    state.mode = 'code';
    return length;
  };
  switch (mode) {
    case 'line-comment':
      return char === '\n' || char === '\r' ? close(1) : 1;
    case 'block-comment':
      return source.startsWith('*/', position) ? close(2) : 1;
    case 'string':
      return char === '\\' ? 2 : char === '"' ? close(1) : 1;
    case 'triple':
      return char === '\\' ? 2 : source.startsWith('"""', position) ? close(3) : 1;
    case 'raw-triple':
      return source.startsWith('"""', position) ? close(3) : 1;
    default:
      // A raw string cannot span lines. The parser reports the error, and the block still ends.
      return char === '"' || char === '\n' || char === '\r' ? close(1) : 1;
  }
}

function readToken(state: ScanState, source: string): void {
  state.position += state.mode === 'code' ? readCode(state, source) : readEnclosed(state, source);
}

/**
 * Creates a scanner that skips closing tags inside strings and block comments.
 *
 * A closing tag at the end of a line comment does end the block, because models write one there.
 */
export function createExpressBlockScanner(): A2uiBlockScanner {
  const state = createState();
  return createWindowScanner((text, position) => {
    state.position = position;
    while (state.position < text.length) {
      const mayEnd = state.mode === 'code' || state.mode === 'line-comment';
      if (mayEnd && text.startsWith(A2UI_BLOCK_CLOSE_TAG, state.position)) {
        return [state.position, true];
      }
      if (isUndecided(state, text)) break;
      readToken(state, text);
    }
    return [state.position, false];
  });
}

/** Lists the names that a program declares. A name with `=` inside brackets is an argument. */
function declaredNames(tokens: readonly ExpressToken[]): ReadonlySet<string> {
  const names = new Set<string>();
  let depth = 0;
  for (const [index, { kind, value }] of tokens.entries()) {
    if (kind === 'LPAREN' || kind === 'LBRACKET' || kind === 'LBRACE') depth++;
    if (kind === 'RPAREN' || kind === 'RBRACKET' || kind === 'RBRACE') depth--;
    if (depth === 0 && kind === 'IDENTIFIER' && tokens[index + 1]?.kind === 'EQUALS') {
      names.add(value);
    }
  }
  return names;
}

/**
 * Tells whether a source stops at a name that nothing explains.
 *
 * `root` and `$/user` alone need a value, and `root = Text` needs the arguments of `Text`, unless
 * another statement declares that name.
 */
function endsAtOpenName(source: string): boolean {
  let tokens: readonly ExpressToken[];
  try {
    tokens = tokenizeExpress(source).filter(({ kind }) => kind !== 'EOF');
  } catch {
    // The compiler reports the mistake with its position.
    return false;
  }
  const last = tokens.at(-1);
  if (last?.kind === 'SYSTEM_IDENTIFIER') return true;
  const isValue = tokens.at(-2)?.kind === 'EQUALS';
  if (last?.kind === 'PATH') return !isValue;
  return last?.kind === 'IDENTIFIER' && !(isValue && declaredNames(tokens).has(last.value));
}

/** Tells whether every string, comment and bracket is closed and the last statement has a value. */
export function isCompleteExpressSource(source: string): boolean {
  const state = createState();
  while (state.position < source.length) readToken(state, source);
  const isClosed = state.mode === 'code' || state.mode === 'line-comment';
  return isClosed && state.position === source.length && state.depth <= 0 && !state.isOpen &&
    !endsAtOpenName(source);
}
