/**
 * @module kernel/adapters/database/adoption/prisma/schema-lexer
 *
 * Splits one `.prisma` file into tokens. Comments are dropped, and line ends stay visible because a
 * field declaration ends with its line.
 */

/** Position-aware failure in one `.prisma` file. */
export class PrismaSyntaxError extends Error {
  /** Line of the failure, counted from 1. */
  readonly line: number;

  /** Construct a syntax failure at one line. */
  constructor(message: string, line: number) {
    super(message);
    this.name = 'PrismaSyntaxError';
    this.line = line;
  }
}

/** One token with the line on which it starts. */
export interface PrismaToken {
  readonly kind: 'name' | 'string' | 'number' | 'symbol' | 'newline' | 'end';
  /** Decoded text of a string, or the source text of any other token. */
  readonly text: string;
  readonly line: number;
}

const NAME = /[\p{L}\p{N}_][\p{L}\p{N}_-]*/uy;
const NUMBER = /-?\d+(?:\.\d+)?(?![\p{L}\p{N}_])/uy;
const STRING = /"(?:[^"\\\n\r]|\\.)*"/uy;
const SYMBOLS = new Set(['{', '}', '(', ')', '[', ']', ',', ':', '.', '?', '=']);

function matchAt(pattern: RegExp, source: string, index: number): string | undefined {
  pattern.lastIndex = index;
  return pattern.exec(source)?.[0];
}

function decodeString(raw: string, line: number): string {
  try {
    return JSON.parse(raw) as string;
  } catch {
    throw new PrismaSyntaxError(`The text ${raw} has an escape that Prisma does not know.`, line);
  }
}

/** Split Prisma schema text into tokens. */
export function tokenizePrismaSchema(source: string): readonly PrismaToken[] {
  const tokens: PrismaToken[] = [];
  let line = 1;
  let index = 0;
  const push = (kind: PrismaToken['kind'], text: string, length: number): void => {
    tokens.push({ kind, text, line });
    index += length;
  };
  while (index < source.length) {
    const char = source[index];
    if (char === '\n') {
      push('newline', '\n', 1);
      line++;
    } else if (/\s/.test(char) || char === '\uFEFF') {
      index++;
    } else if (source.startsWith('//', index)) {
      const end = source.indexOf('\n', index);
      index = end < 0 ? source.length : end;
    } else if (source.startsWith('/*', index)) {
      const end = source.indexOf('*/', index + 2);
      if (end < 0) throw new PrismaSyntaxError('A comment has no end.', line);
      line += source.slice(index, end).split('\n').length - 1;
      index = end + 2;
    } else if (char === '"') {
      const raw = matchAt(STRING, source, index);
      if (raw === undefined) throw new PrismaSyntaxError('A text has no closing quote.', line);
      push('string', decodeString(raw, line), raw.length);
    } else if (char === '@') {
      const text = source.startsWith('@@', index) ? '@@' : '@';
      push('symbol', text, text.length);
    } else if (SYMBOLS.has(char)) {
      push('symbol', char, 1);
    } else {
      const number = matchAt(NUMBER, source, index);
      const name = number === undefined ? matchAt(NAME, source, index) : undefined;
      if (number !== undefined) push('number', number, number.length);
      else if (name !== undefined) push('name', name, name.length);
      else throw new PrismaSyntaxError(`Unexpected character "${char}".`, line);
    }
  }
  tokens.push({ kind: 'end', text: '', line });
  return tokens;
}
