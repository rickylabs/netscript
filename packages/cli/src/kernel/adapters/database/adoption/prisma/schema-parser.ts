/**
 * @module kernel/adapters/database/adoption/prisma/schema-parser
 *
 * Reads the blocks, fields and attributes of a `.prisma` file into a tree. It knows the grammar only.
 * What an attribute means for the database is decided by the resolvers.
 */

import { PrismaSyntaxError, type PrismaToken, tokenizePrismaSchema } from './schema-lexer.ts';

/** Value of an attribute argument or a block setting. */
export type PrismaValue =
  | { readonly kind: 'string'; readonly text: string }
  | { readonly kind: 'number'; readonly text: string }
  | { readonly kind: 'name'; readonly text: string }
  | {
    readonly kind: 'call';
    readonly text: string;
    readonly args: readonly PrismaArgument[];
  }
  | { readonly kind: 'list'; readonly items: readonly PrismaValue[] }
  | {
    readonly kind: 'object';
    readonly entries: readonly (readonly [string, PrismaValue])[];
  };

/** One argument of an attribute or a function. */
export interface PrismaArgument {
  readonly name?: string;
  readonly value: PrismaValue;
}

/** One `@name(...)` or `@@name(...)`. The name keeps its path, such as `db.VarChar`. */
export interface PrismaAttribute {
  readonly name: string;
  readonly args: readonly PrismaArgument[];
  readonly line: number;
}

/** One field of a model. */
export interface PrismaField {
  readonly name: string;
  readonly type: string;
  /** PostgreSQL type of an `Unsupported("...")` field. */
  readonly unsupported?: string;
  readonly arity: 'required' | 'optional' | 'list';
  readonly attributes: readonly PrismaAttribute[];
  readonly line: number;
}

/** One value of an enum. */
export interface PrismaEnumValue {
  readonly name: string;
  readonly attributes: readonly PrismaAttribute[];
}

/** One `model`, `view` or `type` block. */
export interface PrismaModelBlock {
  readonly kind: 'model' | 'view' | 'type';
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly fields: readonly PrismaField[];
  readonly attributes: readonly PrismaAttribute[];
}

/** One `enum` block. */
export interface PrismaEnumBlock {
  readonly kind: 'enum';
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly values: readonly PrismaEnumValue[];
  readonly attributes: readonly PrismaAttribute[];
}

/** One `datasource` or `generator` block. */
export interface PrismaSettingsBlock {
  readonly kind: 'datasource' | 'generator';
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly settings: ReadonlyMap<string, PrismaValue>;
}

/** Any top-level block. */
export type PrismaBlock = PrismaModelBlock | PrismaEnumBlock | PrismaSettingsBlock;

class PrismaParser {
  readonly #tokens: readonly PrismaToken[];
  readonly #file: string;
  #index = 0;

  constructor(tokens: readonly PrismaToken[], file: string) {
    this.#tokens = tokens;
    this.#file = file;
  }

  parse(): readonly PrismaBlock[] {
    const blocks: PrismaBlock[] = [];
    for (this.#skipLines(); this.#peek().kind !== 'end'; this.#skipLines()) {
      blocks.push(this.#block());
    }
    return blocks;
  }

  #peek(): PrismaToken {
    return this.#tokens[this.#index];
  }

  #next(): PrismaToken {
    const token = this.#tokens[this.#index];
    if (token.kind !== 'end') this.#index++;
    return token;
  }

  #is(text: string): boolean {
    const token = this.#peek();
    return token.kind === 'symbol' && token.text === text;
  }

  #take(text: string): boolean {
    if (!this.#is(text)) return false;
    this.#index++;
    return true;
  }

  #fail(expected: string): never {
    const token = this.#peek();
    const found = token.kind === 'end'
      ? 'the end of the file'
      : token.kind === 'newline'
      ? 'the end of the line'
      : `"${token.text}"`;
    throw new PrismaSyntaxError(`Expected ${expected}, but found ${found}.`, token.line);
  }

  #expect(text: string): void {
    if (!this.#take(text)) this.#fail(`"${text}"`);
  }

  #name(expected: string): string {
    if (this.#peek().kind !== 'name') this.#fail(expected);
    return this.#next().text;
  }

  #skipLines(): void {
    while (this.#peek().kind === 'newline') this.#index++;
  }

  #block(): PrismaBlock {
    const { line } = this.#peek();
    const keyword = this.#name('a block such as "model"');
    const common = { name: this.#name(`the name of the ${keyword}`), file: this.#file, line };
    this.#expect('{');
    switch (keyword) {
      case 'model':
      case 'view':
      case 'type': {
        const attributes: PrismaAttribute[] = [];
        const fields = this.#lines(attributes, () => this.#field());
        return { kind: keyword, ...common, fields, attributes };
      }
      case 'enum': {
        const attributes: PrismaAttribute[] = [];
        const values = this.#lines(attributes, () => ({
          name: this.#name('an enum value'),
          attributes: this.#attributes('@'),
        }));
        return { kind: 'enum', ...common, values, attributes };
      }
      case 'datasource':
      case 'generator': {
        const settings = this.#lines([], () => {
          const name = this.#name('a setting');
          this.#expect('=');
          return [name, this.#value()] as const;
        });
        return { kind: keyword, ...common, settings: new Map(settings) };
      }
      default:
        throw new PrismaSyntaxError(`Unknown block "${keyword}".`, line);
    }
  }

  /** Read the lines of a block up to its closing brace. */
  #lines<T>(attributes: PrismaAttribute[], read: () => T): T[] {
    const items: T[] = [];
    for (this.#skipLines(); !this.#take('}'); this.#skipLines()) {
      if (this.#is('@@')) attributes.push(...this.#attributes('@@'));
      else items.push(read());
      if (this.#peek().kind !== 'newline' && !this.#is('}')) this.#fail('the end of the line');
    }
    return items;
  }

  #field(): PrismaField {
    const { line } = this.#peek();
    const name = this.#name('a field');
    const type = this.#name(`the type of the field "${name}"`);
    let unsupported: string | undefined;
    if (type === 'Unsupported') {
      this.#expect('(');
      if (this.#peek().kind !== 'string') this.#fail('a database type');
      unsupported = this.#next().text;
      this.#expect(')');
    }
    let arity: PrismaField['arity'] = 'required';
    if (this.#take('?')) arity = 'optional';
    else if (this.#take('[')) {
      this.#expect(']');
      arity = 'list';
    }
    return {
      name,
      type,
      ...(unsupported === undefined ? {} : { unsupported }),
      arity,
      attributes: this.#attributes('@'),
      line,
    };
  }

  #attributes(marker: '@' | '@@'): PrismaAttribute[] {
    const attributes: PrismaAttribute[] = [];
    for (let { line } = this.#peek(); this.#take(marker); line = this.#peek().line) {
      let name = this.#name('the name of an attribute');
      while (this.#take('.')) name += `.${this.#name('the rest of the attribute name')}`;
      attributes.push({ name, args: this.#is('(') ? this.#arguments() : [], line });
    }
    return attributes;
  }

  #arguments(): PrismaArgument[] {
    this.#expect('(');
    return this.#items(')', () => {
      const [first, second] = [this.#peek(), this.#tokens[this.#index + 1]];
      if (first.kind === 'name' && second?.kind === 'symbol' && second.text === ':') {
        this.#index += 2;
        return { name: first.text, value: this.#value() };
      }
      return { value: this.#value() };
    });
  }

  /** Read items with commas between them. Line ends inside the brackets do not count. */
  #items<T>(close: string, read: () => T): T[] {
    const items: T[] = [];
    this.#skipLines();
    while (!this.#take(close)) {
      items.push(read());
      this.#skipLines();
      if (!this.#take(',') && !this.#is(close)) this.#fail(`"," or "${close}"`);
      this.#skipLines();
    }
    return items;
  }

  #value(): PrismaValue {
    this.#skipLines();
    if (this.#take('[')) return { kind: 'list', items: this.#items(']', () => this.#value()) };
    if (this.#take('{')) {
      const entries = this.#items('}', () => {
        const name = this.#name('a field');
        this.#expect(':');
        return [name, this.#value()] as const;
      });
      return { kind: 'object', entries };
    }
    const token = this.#peek();
    if (token.kind !== 'string' && token.kind !== 'number' && token.kind !== 'name') {
      this.#fail('a value');
    }
    this.#index++;
    if (token.kind !== 'name') return { kind: token.kind, text: token.text };
    let text = token.text;
    while (this.#take('.')) text += `.${this.#name('the rest of the name')}`;
    return this.#is('(')
      ? { kind: 'call', text, args: this.#arguments() }
      : { kind: 'name', text };
  }
}

/**
 * Parse one `.prisma` file.
 *
 * @param source Text of the file.
 * @param file Path that reports use for the file.
 * @returns The blocks in source order.
 */
export function parsePrismaBlocks(source: string, file: string): readonly PrismaBlock[] {
  return new PrismaParser(tokenizePrismaSchema(source), file).parse();
}
