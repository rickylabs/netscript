/**
 * Reads the expression of an attribute value: `{$/path}`, `{4}`, `{[…]}`, `{{…}}` or `{call(…)}`.
 *
 * @module
 */

import {
  type A2uiElementalError,
  isForbiddenKey,
  type SourcePosition,
  unreadable,
} from './errors.ts';
import { MAX_DEPTH } from './markup.ts';
import { readQuoted } from './quoted-text.ts';

/** An argument of a call. The arguments of one call have either all a name or none. */
export interface ExpressionArgument {
  readonly name?: string;
  readonly value: Expression;
}

/** One expression. */
export type Expression =
  | { readonly kind: 'literal'; readonly value: string | number | boolean | null }
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'list'; readonly items: readonly Expression[] }
  | { readonly kind: 'map'; readonly entries: ReadonlyMap<string, Expression> }
  | {
    readonly kind: 'call';
    readonly name: string;
    readonly args: readonly ExpressionArgument[];
  };

const SPACE_RE = /\s*/y;
const NAME_RE = /[\p{XID_Start}_][\p{XID_Continue}]*/uy;
const SYSTEM_NAME_RE = /@[A-Za-z]+/y;
const NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** Matches a path behind its `$`: absolute, or relative to the item of a list. */
const PATH_RE = /\/?(?:[\p{XID_Continue}~-]+(?:\/[\p{XID_Continue}~-]+)*)?/uy;

const LITERALS: ReadonlyMap<string, boolean | null> = new Map([
  ['true', true],
  ['false', false],
  ['null', null],
]);

/** Name of the path that stands for the whole item of a list. */
const ITEM_NAME = 'this';

class ExpressionReader {
  readonly #text: string;
  readonly #position?: SourcePosition;
  #offset = 0;
  #depth = 0;

  constructor(text: string, position?: SourcePosition) {
    this.#text = text;
    this.#position = position;
  }

  /** Reads the text as one expression. */
  read(): Expression {
    const expression = this.#readValue();
    this.#skipSpace();
    if (this.#offset < this.#text.length) {
      throw this.#error('Something follows the end of the expression.');
    }
    return expression;
  }

  #error(message: string, code = 'EXPRESSION'): A2uiElementalError {
    return unreadable(code, message, this.#position);
  }

  #match(pattern: RegExp): string {
    pattern.lastIndex = this.#offset;
    const text = pattern.exec(this.#text)?.[0] ?? '';
    this.#offset += text.length;
    return text;
  }

  #skipSpace(): void {
    this.#match(SPACE_RE);
  }

  #peek(): string {
    return this.#text[this.#offset] ?? '';
  }

  #take(character: string): boolean {
    this.#skipSpace();
    if (this.#peek() !== character) return false;
    this.#offset++;
    return true;
  }

  #readValue(): Expression {
    if (++this.#depth > MAX_DEPTH) {
      throw this.#error(`An expression is nested deeper than ${MAX_DEPTH} levels.`, 'TOO_DEEP');
    }
    this.#skipSpace();
    const expression = this.#readOne();
    this.#depth--;
    return expression;
  }

  #readOne(): Expression {
    const first = this.#peek();
    if (first === '"' || first === "'") return { kind: 'literal', value: this.#readString() };
    if (first === '$') return this.#readPath();
    if (first === '[') return this.#readList();
    if (first === '{') return this.#readMap();
    if (first === '@') {
      const name = this.#match(SYSTEM_NAME_RE);
      if (name === '') throw this.#error('An "@" needs the name of a function.');
      return { kind: 'call', name, args: this.#peek() === '(' ? this.#readArguments(name) : [] };
    }
    const number = this.#match(NUMBER_RE);
    if (number !== '') return this.#numberOf(number);
    const name = this.#match(NAME_RE);
    if (name === '') {
      throw this.#error(
        first === '' ? 'The expression ends too early.' : 'The expression has an unknown sign.',
      );
    }
    if (this.#peek() === '(') return { kind: 'call', name, args: this.#readArguments(name) };
    if (LITERALS.has(name)) return { kind: 'literal', value: LITERALS.get(name)! };
    throw this.#error(
      'A bare name is not a value. A text needs quotes, a path a "$", and a function "()".',
    );
  }

  #numberOf(text: string): Expression {
    const value = Number(text);
    if (Number.isFinite(value) && !/[\p{XID_Continue}.]/u.test(this.#peek())) {
      return { kind: 'literal', value };
    }
    throw this.#error('A number is not written correctly or is too large.');
  }

  #readPath(): Expression {
    this.#offset++;
    if (this.#peek() === '.') {
      this.#offset++;
      return { kind: 'path', path: '' };
    }
    const path = this.#match(PATH_RE);
    if (path === '') throw this.#error('A "$" needs a path.');
    if (path === ITEM_NAME) return { kind: 'path', path: '' };
    if (path.startsWith(`${ITEM_NAME}/`)) {
      throw this.#error('A path starts at the item, so "$name" is enough for "$this/name".');
    }
    if (/^[./\\]/.test(this.#peek())) {
      throw this.#error('The parts of a path are separated by one "/".');
    }
    if (path.split('/').some(isForbiddenKey)) {
      throw this.#error('A path names a key that is not allowed.', 'FORBIDDEN_KEY');
    }
    return { kind: 'path', path };
  }

  #readList(): Expression {
    this.#offset++;
    const items: Expression[] = [];
    while (!this.#take(']')) {
      if (items.length > 0) this.#expectComma('a list');
      if (items.length > 0 && this.#take(']')) break;
      items.push(this.#readValue());
    }
    return { kind: 'list', items };
  }

  #readMap(): Expression {
    this.#offset++;
    const entries = new Map<string, Expression>();
    while (!this.#take('}')) {
      if (entries.size > 0) this.#expectComma('a map');
      if (entries.size > 0 && this.#take('}')) break;
      this.#skipSpace();
      const isQuoted = this.#peek() === '"' || this.#peek() === "'";
      const key = isQuoted ? this.#readString() : this.#match(NAME_RE);
      if (!isQuoted && key === '') throw this.#error('A map needs a name or a text as its key.');
      if (isForbiddenKey(key)) {
        throw this.#error('A map has a key that is not allowed.', 'FORBIDDEN_KEY');
      }
      if (entries.has(key)) throw this.#error('A map has the same key twice.', 'DUPLICATE_KEY');
      if (!this.#take(':')) throw this.#error('A key of a map needs a ":" and a value.');
      entries.set(key, this.#readValue());
    }
    return { kind: 'map', entries };
  }

  #readArguments(owner: string): readonly ExpressionArgument[] {
    this.#offset++;
    const args: ExpressionArgument[] = [];
    while (!this.#take(')')) {
      if (args.length > 0) this.#expectComma('the arguments of a function');
      if (args.length > 0 && this.#take(')')) break;
      const name = this.#readArgumentName();
      args.push({ ...(name === undefined ? {} : { name }), value: this.#readValue() });
    }
    const names = args.flatMap(({ name }) => name ?? []);
    if (names.length > 0 && names.length < args.length) {
      throw this.#error(`The arguments of "${owner}" need a name each, or none has one.`);
    }
    if (new Set(names).size < names.length) {
      throw this.#error(`"${owner}" has the same argument twice.`, 'DUPLICATE_ARGUMENT');
    }
    if (names.some(isForbiddenKey)) {
      throw this.#error(`"${owner}" has an argument that is not allowed.`, 'FORBIDDEN_KEY');
    }
    return args;
  }

  #readArgumentName(): string | undefined {
    this.#skipSpace();
    const start = this.#offset;
    const name = this.#match(NAME_RE);
    if (name !== '' && this.#take(':')) return name;
    this.#offset = start;
    return undefined;
  }

  #expectComma(owner: string): void {
    if (this.#take(',')) return;
    const isCut = this.#offset >= this.#text.length;
    throw this.#error(
      isCut ? `The end of ${owner} is missing.` : `A "," has to separate the parts of ${owner}.`,
    );
  }

  /** Reads a string. A quote inside `${…}` does not end it, as in the texts of `formatString`. */
  #readString(): string {
    const quote = this.#peek();
    const { text, end } = readQuoted(this.#text, this.#offset + 1, quote);
    if (text === undefined) throw this.#error('A text has a wrong "\\u" escape.');
    if (end === -1) throw this.#error('A text is not closed.');
    this.#offset = end + 1;
    return text;
  }
}

/**
 * Reads the value of an attribute: an expression in braces, or a text.
 *
 * A text that starts like an expression or holds a path in braces is an error, because the model
 * meant something else than those characters.
 */
export function readAttributeValue(value: string, position?: SourcePosition): Expression {
  const text = value.trim();
  if (text.startsWith('{') && text.endsWith('}')) {
    return new ExpressionReader(text.slice(1, -1), position).read();
  }
  if (text.startsWith('{') || value.includes('{$')) {
    throw unreadable(
      'MIXED_TEXT',
      'A text and an expression cannot share one attribute. Use a function that joins texts.',
      position,
    );
  }
  return { kind: 'literal', value };
}

/** Tells whether a text means itself as an attribute value. */
export function isPlainAttributeText(value: string): boolean {
  return !value.trim().startsWith('{') && !value.includes('{$');
}
