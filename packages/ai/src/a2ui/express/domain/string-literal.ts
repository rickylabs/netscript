/**
 * Double-quoted string literal readers (`"..."`, `"""..."""`, `r"..."`, `r"""..."""`)
 * strictly implementing `Express.g4`.
 *
 * @module
 */

import { ParseError } from './errors.ts';

/** Mutable lexer cursor shared with string-literal readers. */
export interface LexerCursor {
  /** Full source string. */
  readonly source: string;
  /** Current UTF-16 offset. */
  pos: number;
  /** Current 1-based line number. */
  line: number;
  /** Current 1-based column number. */
  col: number;
}

const HEX4_RE = /^[0-9a-fA-F]{4}$/;

/** Advance a {@link LexerCursor} by `count` UTF-16 code units, updating line/column tracking. */
export function advanceCursor(cursor: LexerCursor, count = 1): void {
  for (let i = 0; i < count; i++) {
    if (cursor.source[cursor.pos] === '\n') {
      cursor.line++;
      cursor.col = 1;
    } else {
      cursor.col++;
    }
    cursor.pos++;
  }
}

/**
 * Read a standard (`"..."`) or triple-quoted (`"""..."""`) escaped Express string.
 *
 * Models put the quotes of a long text on lines of their own, so unescaped line breaks at the edges
 * of a standard string are layout. An escaped `\n` and every triple-quoted line break stay.
 */
export function readEscapedExpressString(
  cursor: LexerCursor,
  triple: boolean,
  startLine: number,
  startCol: number,
): string {
  const { source } = cursor;
  const len = source.length;
  advanceCursor(cursor, triple ? 3 : 1);
  let out = '';
  /** Length of `out` up to the last character that is no unescaped line break. */
  let kept = 0;
  const isLineBreak = (ch: string | undefined): boolean => ch === '\n' || ch === '\r';
  if (!triple) { while (isLineBreak(source[cursor.pos])) advanceCursor(cursor, 1); }

  while (cursor.pos < len) {
    if (triple && source.startsWith('"""', cursor.pos)) {
      advanceCursor(cursor, 3);
      return out;
    }
    const ch = source[cursor.pos]!;
    if (!triple && ch === '"') {
      advanceCursor(cursor, 1);
      return out.slice(0, kept);
    }
    if (ch === '\\') {
      if (cursor.pos + 1 >= len) {
        throw new ParseError('Unterminated escape sequence in string literal.', {
          code: 'A2UI_EXPRESS_UNTERMINATED_STRING',
          line: startLine,
          column: startCol,
        });
      }
      const esc = source[cursor.pos + 1]!;
      advanceCursor(cursor, 2);
      switch (esc) {
        case '"':
          out += '"';
          break;
        case '\\':
          out += '\\';
          break;
        case '/':
          out += '/';
          break;
        case 'b':
          out += '\b';
          break;
        case 'f':
          out += '\f';
          break;
        case 'n':
          out += '\n';
          break;
        case 'r':
          out += '\r';
          break;
        case 't':
          out += '\t';
          break;
        case 'u': {
          const hex = source.slice(cursor.pos, cursor.pos + 4);
          if (!HEX4_RE.test(hex)) {
            throw new ParseError('Invalid Unicode escape. "\\u" needs four hexadecimal digits.', {
              code: 'A2UI_EXPRESS_INVALID_ESCAPE',
              line: cursor.line,
              column: cursor.col,
            });
          }
          out += String.fromCharCode(Number.parseInt(hex, 16));
          advanceCursor(cursor, 4);
          break;
        }
        default:
          out += '\\' + esc;
          break;
      }
      kept = out.length;
      continue;
    }
    out += ch;
    if (!isLineBreak(ch)) kept = out.length;
    advanceCursor(cursor, 1);
  }

  throw new ParseError(
    `Unterminated ${triple ? 'triple-quoted' : 'double-quoted'} string literal.`,
    { code: 'A2UI_EXPRESS_UNTERMINATED_STRING', line: startLine, column: startCol },
  );
}

/** Read a raw (`r"..."`) or raw triple-quoted (`r"""..."""`) Express string without escape processing. */
export function readRawExpressString(
  cursor: LexerCursor,
  triple: boolean,
  startLine: number,
  startCol: number,
): string {
  const { source } = cursor;
  const len = source.length;
  advanceCursor(cursor, triple ? 4 : 2);
  let out = '';

  while (cursor.pos < len) {
    if (triple && source.startsWith('"""', cursor.pos)) {
      advanceCursor(cursor, 3);
      return out;
    }
    const ch = source[cursor.pos]!;
    if (!triple && ch === '"') {
      advanceCursor(cursor, 1);
      return out;
    }
    if (!triple && (ch === '\n' || ch === '\r')) {
      throw new ParseError('Unterminated raw string literal before newline.', {
        code: 'A2UI_EXPRESS_UNTERMINATED_STRING',
        line: startLine,
        column: startCol,
      });
    }
    out += ch;
    advanceCursor(cursor, 1);
  }

  throw new ParseError('Unterminated raw string literal at end of input.', {
    code: 'A2UI_EXPRESS_UNTERMINATED_STRING',
    line: startLine,
    column: startCol,
  });
}
