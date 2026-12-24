/**
 * Zero-dependency lexer strictly conforming to pinned `Express.g4`.
 *
 * Enforces double-quoted strings only (`"..."`, `"""..."""`, `r"..."`, `r"""..."""`),
 * `$` paths, `?check` rules, UAX 31 identifiers, `@system` identifiers, numeric literals
 * (including leading `+`, `1.`, and `.5`), and skips `#`, `//`, `--`, `/*...*\/`, `;`, and whitespace.
 *
 * @module
 */

import { ParseError } from './errors.ts';
import {
  advanceCursor,
  type LexerCursor,
  readEscapedExpressString,
  readRawExpressString,
} from './string-literal.ts';

/** Lexical token kind matching `Express.g4`. */
export type ExpressTokenKind =
  | 'STRING'
  | 'PATH'
  | 'CHECK'
  | 'NUMBER'
  | 'BOOLEAN'
  | 'NULL'
  | 'IDENTIFIER'
  | 'SYSTEM_IDENTIFIER'
  | 'LPAREN'
  | 'RPAREN'
  | 'LBRACKET'
  | 'RBRACKET'
  | 'LBRACE'
  | 'RBRACE'
  | 'COMMA'
  | 'COLON'
  | 'EQUALS'
  | 'EOF';

/** Single lexed Express token with 1-based position metadata. */
export interface ExpressToken {
  /** Token kind. */
  readonly kind: ExpressTokenKind;
  /** Decoded lexeme or string text. */
  readonly value: string;
  /** Raw source slice (preserved for numeric formatting). */
  readonly raw: string;
  /** 1-based line number. */
  readonly line: number;
  /** 1-based column number. */
  readonly column: number;
}

const XID_START_RE = /^[\p{XID_Start}_]/u;
const XID_CONTINUE_RE = /^[\p{XID_Continue}]/u;
const PATH_CHAR_RE = /[a-zA-Z0-9_/]/;
const NUMBER_RE = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/;
const PUNCT_MAP: Readonly<Record<string, ExpressTokenKind>> = Object.freeze({
  '(': 'LPAREN',
  ')': 'RPAREN',
  '[': 'LBRACKET',
  ']': 'RBRACKET',
  '{': 'LBRACE',
  '}': 'RBRACE',
  ',': 'COMMA',
  ':': 'COLON',
  '=': 'EQUALS',
});

function matchCharAt(src: string, pos: number, re: RegExp): string | null {
  const cp = src.codePointAt(pos);
  if (cp === undefined) return null;
  const ch = String.fromCodePoint(cp);
  return re.test(ch) ? ch : null;
}

function readIdentifierBody(cursor: LexerCursor): string {
  const start = cursor.pos;
  const first = matchCharAt(cursor.source, cursor.pos, XID_START_RE);
  if (!first) return '';
  advanceCursor(cursor, first.length);
  while (cursor.pos < cursor.source.length) {
    const next = matchCharAt(cursor.source, cursor.pos, XID_CONTINUE_RE);
    if (!next) break;
    advanceCursor(cursor, next.length);
  }
  return cursor.source.slice(start, cursor.pos);
}

/** Lex an A2UI Express source string into a flat token stream ending with `EOF`. */
export function tokenizeExpress(source: string): readonly ExpressToken[] {
  const tokens: ExpressToken[] = [];
  const cursor: LexerCursor = { source, pos: 0, line: 1, col: 1 };
  const len = source.length;

  while (cursor.pos < len) {
    const ch = source[cursor.pos]!;
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === ';') {
      advanceCursor(cursor, 1);
      continue;
    }
    if (
      ch === '#' || source.startsWith('//', cursor.pos) || source.startsWith('--', cursor.pos)
    ) {
      while (cursor.pos < len && source[cursor.pos] !== '\n' && source[cursor.pos] !== '\r') {
        advanceCursor(cursor, 1);
      }
      continue;
    }
    if (ch === '/' && source[cursor.pos + 1] === '*') {
      const startLine = cursor.line;
      const startCol = cursor.col;
      advanceCursor(cursor, 2);
      const endIdx = source.indexOf('*/', cursor.pos);
      if (endIdx === -1) {
        throw new ParseError('Unterminated block comment.', {
          code: 'A2UI_EXPRESS_UNTERMINATED_COMMENT',
          line: startLine,
          column: startCol,
        });
      }
      advanceCursor(cursor, endIdx - cursor.pos + 2);
      continue;
    }

    const startLine = cursor.line;
    const startCol = cursor.col;
    const rawStart = cursor.pos;

    if (ch === "'") {
      throw new ParseError(
        'Single-quoted strings are forbidden in A2UI Express; use double-quoted strings ("...").',
        { code: 'A2UI_EXPRESS_SINGLE_QUOTE', line: startLine, column: startCol },
      );
    }

    if ((ch === 'r' || ch === 'R') && source[cursor.pos + 1] === '"') {
      const val = readRawExpressString(
        cursor,
        source.startsWith('"""', cursor.pos + 1),
        startLine,
        startCol,
      );
      tokens.push({
        kind: 'STRING',
        value: val,
        raw: source.slice(rawStart, cursor.pos),
        line: startLine,
        column: startCol,
      });
      continue;
    }

    if (ch === '"') {
      const val = readEscapedExpressString(
        cursor,
        source.startsWith('"""', cursor.pos),
        startLine,
        startCol,
      );
      tokens.push({
        kind: 'STRING',
        value: val,
        raw: source.slice(rawStart, cursor.pos),
        line: startLine,
        column: startCol,
      });
      continue;
    }

    if (Object.hasOwn(PUNCT_MAP, ch)) {
      tokens.push({ kind: PUNCT_MAP[ch]!, value: ch, raw: ch, line: startLine, column: startCol });
      advanceCursor(cursor, 1);
      continue;
    }

    if (ch === '$') {
      advanceCursor(cursor, 1);
      while (cursor.pos < len && PATH_CHAR_RE.test(source[cursor.pos]!)) advanceCursor(cursor, 1);
      const raw = source.slice(rawStart, cursor.pos);
      tokens.push({ kind: 'PATH', value: raw.slice(1), raw, line: startLine, column: startCol });
      continue;
    }

    if (ch === '?') {
      advanceCursor(cursor, 1);
      const name = readIdentifierBody(cursor);
      if (!name) {
        throw new ParseError('Expected check identifier after "?".', {
          code: 'A2UI_EXPRESS_INVALID_CHECK',
          line: startLine,
          column: startCol,
        });
      }
      tokens.push({
        kind: 'CHECK',
        value: name,
        raw: source.slice(rawStart, cursor.pos),
        line: startLine,
        column: startCol,
      });
      continue;
    }

    if (ch === '@') {
      advanceCursor(cursor, 1);
      const name = readIdentifierBody(cursor);
      if (!name) {
        throw new ParseError('Expected system identifier after "@".', {
          code: 'A2UI_EXPRESS_INVALID_SYSTEM_ID',
          line: startLine,
          column: startCol,
        });
      }
      const raw = source.slice(rawStart, cursor.pos);
      tokens.push({
        kind: 'SYSTEM_IDENTIFIER',
        value: raw,
        raw,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    const numMatch = NUMBER_RE.exec(source.slice(cursor.pos));
    if (numMatch) {
      const raw = numMatch[0]!;
      advanceCursor(cursor, raw.length);
      tokens.push({ kind: 'NUMBER', value: raw, raw, line: startLine, column: startCol });
      continue;
    }

    if (matchCharAt(source, cursor.pos, XID_START_RE)) {
      const ident = readIdentifierBody(cursor);
      const kind: ExpressTokenKind = ident === 'true' || ident === 'false'
        ? 'BOOLEAN'
        : ident === 'null'
        ? 'NULL'
        : 'IDENTIFIER';
      tokens.push({ kind, value: ident, raw: ident, line: startLine, column: startCol });
      continue;
    }

    throw new ParseError(`Unexpected character ${JSON.stringify(ch)} in Express input.`, {
      code: 'A2UI_EXPRESS_UNEXPECTED_CHAR',
      line: startLine,
      column: startCol,
    });
  }

  tokens.push({ kind: 'EOF', value: '', raw: '', line: cursor.line, column: cursor.col });
  return tokens;
}
