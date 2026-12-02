/**
 * Pure TypeScript JMESPath lexer implementing the official jmespath.org specification.
 *
 * Zero dependencies, prototype-safe, handles unquoted/quoted identifiers, raw strings,
 * JSON backtick literals, slices, projections, expression references (`&`), and operators.
 *
 * @module
 */

/** Token kind emitted by {@link tokenizeJmespath}. */
export type JmesTokenKind =
  | 'ident'
  | 'quoted-ident'
  | 'raw-string'
  | 'literal'
  | 'number'
  | 'dot'
  | 'star'
  | 'flatten'
  | 'lbracket'
  | 'rbracket'
  | 'filter'
  | 'lbrace'
  | 'rbrace'
  | 'lparen'
  | 'rparen'
  | 'colon'
  | 'comma'
  | 'pipe'
  | 'or'
  | 'and'
  | 'not'
  | 'at'
  | 'amp'
  | 'eq'
  | 'ne'
  | 'lt'
  | 'lte'
  | 'gt'
  | 'gte'
  | 'eof';

/** Single JMESPath lexical token with 0-based source offset. */
export interface JmesToken {
  readonly kind: JmesTokenKind;
  readonly value: unknown;
  readonly pos: number;
}

/** Typed syntax or evaluation error raised by the JMESPath engine. */
export class JmespathError extends Error {
  /** Machine-readable JMESPath error category (`'syntax' | 'type' | 'value'`). */
  readonly category: 'syntax' | 'type' | 'value';

  /** Create a typed JMESPath error. */
  constructor(message: string, category: 'syntax' | 'type' | 'value' = 'syntax') {
    super(message);
    this.name = 'JmespathError';
    this.category = category;
  }
}

const MAX_EXPRESSION_LENGTH = 4_096;
const IDENT_START_RE = /^[A-Za-z_]$/;
const IDENT_CONT_RE = /^[A-Za-z0-9_]$/;
const DIGIT_RE = /^[0-9]$/;
const WS_RE = /^[ \t\n\r]$/;

function readQuotedIdentifier(src: string, start: number): { value: string; next: number } {
  let i = start + 1;
  let raw = '"';
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '\\') {
      if (i + 1 >= src.length) throw new JmespathError('Unterminated quoted identifier.');
      raw += ch + src[i + 1]!;
      i += 2;
      continue;
    }
    if (ch === '"') {
      raw += '"';
      try {
        return { value: JSON.parse(raw) as string, next: i + 1 };
      } catch {
        throw new JmespathError(`Invalid escape in quoted identifier at offset ${start}.`);
      }
    }
    raw += ch;
    i++;
  }
  throw new JmespathError(`Unterminated quoted identifier at offset ${start}.`);
}

function readRawString(src: string, start: number): { value: string; next: number } {
  let i = start + 1;
  let out = '';
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '\\' && i + 1 < src.length) {
      const next = src[i + 1]!;
      if (next === "'") {
        out += "'";
        i += 2;
        continue;
      }
      // Per JMESPath raw-string ABNF, backslash before any non-quote char is preserved literally.
      out += ch + next;
      i += 2;
      continue;
    }
    if (ch === "'") return { value: out, next: i + 1 };
    out += ch;
    i++;
  }
  throw new JmespathError(`Unterminated raw string literal at offset ${start}.`);
}

function readJsonLiteral(src: string, start: number): { value: unknown; next: number } {
  let i = start + 1;
  let raw = '';
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '\\' && src[i + 1] === '`') {
      raw += '`';
      i += 2;
      continue;
    }
    if (ch === '`') {
      try {
        return { value: JSON.parse(raw.trim()), next: i + 1 };
      } catch {
        throw new JmespathError(`Invalid JSON literal at offset ${start}.`);
      }
    }
    raw += ch;
    i++;
  }
  throw new JmespathError(`Unterminated JSON literal at offset ${start}.`);
}

/** Tokenize a JMESPath expression string into a flat token list ending in `'eof'`. */
export function tokenizeJmespath(source: string): readonly JmesToken[] {
  if (source.length > MAX_EXPRESSION_LENGTH) {
    throw new JmespathError(
      `JMESPath expression exceeds maximum length (${MAX_EXPRESSION_LENGTH}).`,
      'value',
    );
  }
  const tokens: JmesToken[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i]!;
    if (WS_RE.test(ch)) {
      i++;
      continue;
    }
    const pos = i;

    if (IDENT_START_RE.test(ch)) {
      let end = i + 1;
      while (end < source.length && IDENT_CONT_RE.test(source[end]!)) end++;
      tokens.push({ kind: 'ident', value: source.slice(i, end), pos });
      i = end;
      continue;
    }
    if (ch === '"') {
      const res = readQuotedIdentifier(source, i);
      tokens.push({ kind: 'quoted-ident', value: res.value, pos });
      i = res.next;
      continue;
    }
    if (ch === "'") {
      const res = readRawString(source, i);
      tokens.push({ kind: 'raw-string', value: res.value, pos });
      i = res.next;
      continue;
    }
    if (ch === '`') {
      const res = readJsonLiteral(source, i);
      tokens.push({ kind: 'literal', value: res.value, pos });
      i = res.next;
      continue;
    }
    if (
      DIGIT_RE.test(ch) || (ch === '-' && i + 1 < source.length && DIGIT_RE.test(source[i + 1]!))
    ) {
      let end = ch === '-' ? i + 1 : i;
      while (end < source.length && DIGIT_RE.test(source[end]!)) end++;
      const num = Number(source.slice(i, end));
      if (!Number.isSafeInteger(num)) {
        throw new JmespathError(`Integer literal out of safe range at offset ${pos}.`);
      }
      tokens.push({ kind: 'number', value: num, pos });
      i = end;
      continue;
    }

    const two = source.slice(i, i + 2);
    if (two === '[]') {
      tokens.push({ kind: 'flatten', value: '[]', pos });
      i += 2;
      continue;
    }
    if (two === '[?') {
      tokens.push({ kind: 'filter', value: '[?', pos });
      i += 2;
      continue;
    }
    if (two === '||') {
      tokens.push({ kind: 'or', value: '||', pos });
      i += 2;
      continue;
    }
    if (two === '&&') {
      tokens.push({ kind: 'and', value: '&&', pos });
      i += 2;
      continue;
    }
    if (two === '==') {
      tokens.push({ kind: 'eq', value: '==', pos });
      i += 2;
      continue;
    }
    if (two === '!=') {
      tokens.push({ kind: 'ne', value: '!=', pos });
      i += 2;
      continue;
    }
    if (two === '<=') {
      tokens.push({ kind: 'lte', value: '<=', pos });
      i += 2;
      continue;
    }
    if (two === '>=') {
      tokens.push({ kind: 'gte', value: '>=', pos });
      i += 2;
      continue;
    }

    const singleMap: Readonly<Record<string, JmesTokenKind>> = {
      '.': 'dot',
      '*': 'star',
      '[': 'lbracket',
      ']': 'rbracket',
      '{': 'lbrace',
      '}': 'rbrace',
      '(': 'lparen',
      ')': 'rparen',
      ':': 'colon',
      ',': 'comma',
      '|': 'pipe',
      '!': 'not',
      '@': 'at',
      '&': 'amp',
      '<': 'lt',
      '>': 'gt',
    };
    if (Object.hasOwn(singleMap, ch)) {
      tokens.push({ kind: singleMap[ch]!, value: ch, pos });
      i++;
      continue;
    }
    throw new JmespathError(`Unexpected character "${ch}" at offset ${pos}.`);
  }

  tokens.push({ kind: 'eof', value: null, pos: source.length });
  return tokens;
}
