/**
 * Reads the markup of a document into elements.
 *
 * The parser is strict on purpose. An HTML parser repairs a crossed or unclosed element, and the
 * repaired tree can say something that the model did not write.
 *
 * @module
 */

import { namesSecret } from '../../domain/schema/safe-text.ts';
import { decodeReferences } from './characters.ts';
import { invalid, type SourcePosition, unreadable } from './errors.ts';
import { isElementName } from './names.ts';

/** Longest document, in characters. */
export const MAX_SOURCE_LENGTH = 262_144;

/** Most elements of a document. */
export const MAX_ELEMENTS = 2_000;

/** Deepest nesting of elements, of an expression and of the JSON in a script. */
export const MAX_DEPTH = 64;

/** One attribute. */
export interface MarkupAttribute {
  readonly name: string;
  /** The decoded value, or nothing for an attribute without one. */
  readonly value?: string;
  readonly position: SourcePosition;
}

/** One element with its content. */
export interface MarkupElement {
  readonly name: string;
  /** Attributes by name, in the order of the document. */
  readonly attributes: ReadonlyMap<string, MarkupAttribute>;
  readonly children: readonly MarkupElement[];
  /** Raw content of a `<script>`. Every other element holds elements only. */
  readonly text: string;
  readonly position: SourcePosition;
}

interface OpenElement extends MarkupElement {
  readonly children: MarkupElement[];
}

const SPACE_RE = /[ \t\r\n\f]*/y;
const NAME_RE = /[\p{XID_Start}_][\p{XID_Continue}-]*/uy;
const SCRIPT_CLOSE = '</script';

/** Creates a function that finds the line and the column of an offset. */
function createPositionIndex(source: string): (offset: number) => SourcePosition {
  const starts = [0];
  for (let index = source.indexOf('\n'); index !== -1; index = source.indexOf('\n', index + 1)) {
    starts.push(index + 1);
  }
  return (offset) => {
    let low = 0;
    let high = starts.length;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (starts[middle]! <= offset) low = middle;
      else high = middle;
    }
    return { line: low + 1, column: offset - starts[low]! + 1 };
  };
}

/** Error code of a document that ends too early. */
const UNCLOSED = 'UNCLOSED';

/** Tells whether an error says that the document ends too early. */
export function isUnclosedError(error: unknown): boolean {
  return error instanceof Error && 'code' in error &&
    error.code === `A2UI_ELEMENTAL_${UNCLOSED}`;
}

class MarkupReader {
  readonly #source: string;
  readonly #positionAt: (offset: number) => SourcePosition;
  #offset = 0;
  #count = 0;

  constructor(source: string) {
    this.#source = source;
    this.#positionAt = createPositionIndex(source);
  }

  /** Reads the whole document. */
  read(): readonly MarkupElement[] {
    const roots: MarkupElement[] = [];
    const open: OpenElement[] = [];
    while (this.#skipText()) {
      const start = this.#offset;
      if (this.#source.startsWith('</', start)) {
        this.#readClosingTag(open);
        continue;
      }
      const { element, isClosed } = this.#readOpeningTag();
      (open.at(-1)?.children ?? roots).push(element);
      if (isClosed) continue;
      open.push(element);
      if (open.length > MAX_DEPTH) {
        throw this.#error('TOO_DEEP', `Elements are nested deeper than ${MAX_DEPTH} levels.`);
      }
    }
    const last = open.at(-1);
    if (last) {
      throw unreadable(UNCLOSED, `The element <${last.name}> is not closed.`, last.position);
    }
    return roots;
  }

  #error(code: string, message: string, offset = this.#offset): Error {
    return unreadable(code, message, this.#positionAt(offset));
  }

  #match(pattern: RegExp): string {
    pattern.lastIndex = this.#offset;
    const text = pattern.exec(this.#source)?.[0] ?? '';
    this.#offset += text.length;
    return text;
  }

  /** Reads a name. Other code spells it differently, so a credential has to stop here. */
  #readName(): string {
    const start = this.#offset;
    const name = this.#match(NAME_RE);
    if (!namesSecret(name)) return name;
    const problem = 'The name of an element or attribute looks like a secret.';
    throw invalid('A2UI_SECRET', problem, this.#positionAt(start));
  }

  /** Skips spaces and comments. Returns `false` at the end of the document. */
  #skipText(): boolean {
    for (;;) {
      this.#match(SPACE_RE);
      if (this.#offset >= this.#source.length) return false;
      if (this.#source[this.#offset] !== '<') {
        throw this.#error(
          'TEXT',
          'Text may not stand between elements. Put it into an attribute of a component.',
        );
      }
      if (!this.#source.startsWith('<!--', this.#offset)) return true;
      const end = this.#source.indexOf('-->', this.#offset + 4);
      if (end === -1) throw this.#error(UNCLOSED, 'A comment is not closed.');
      this.#offset = end + 3;
    }
  }

  #readClosingTag(open: OpenElement[]): void {
    const start = this.#offset;
    this.#offset += 2;
    const name = this.#readName();
    this.#match(SPACE_RE);
    this.#expectTagEnd(start);
    const expected = open.pop();
    if (expected?.name === name) return;
    throw this.#error(
      'CROSSED',
      expected
        ? `The element <${expected.name}> has to be closed before </${name}>.`
        : `</${name}> closes an element that was never opened.`,
      start,
    );
  }

  #expectTagEnd(start: number): void {
    if (this.#source[this.#offset] === '>') {
      this.#offset++;
      return;
    }
    const isCut = this.#offset >= this.#source.length;
    throw this.#error(
      isCut ? UNCLOSED : 'TAG',
      isCut ? 'A tag is not closed.' : 'A tag has a character that is not allowed there.',
      isCut ? start : this.#offset,
    );
  }

  #readOpeningTag(): { readonly element: OpenElement; readonly isClosed: boolean } {
    const start = this.#offset;
    this.#offset++;
    const name = this.#readName();
    // The document may also end inside the `<!--` of a comment.
    const isCommentStart = '<!--'.startsWith(this.#source.slice(start, start + 4));
    if (this.#offset >= this.#source.length || isCommentStart) {
      throw this.#error(UNCLOSED, 'A tag is not closed.', start);
    }
    if (name === '') throw this.#error('TAG', 'A "<" needs the name of an element.', start);
    if (!isElementName(name)) {
      throw invalid(
        'UNKNOWN_ELEMENT',
        `The element <${name}> is not allowed.`,
        this.#positionAt(start),
      );
    }
    if (++this.#count > MAX_ELEMENTS) {
      throw this.#error('TOO_MANY', `The document has more than ${MAX_ELEMENTS} elements.`, start);
    }
    const attributes = this.#readAttributes(name);
    const isSelfClosing = this.#source[this.#offset] === '/';
    if (isSelfClosing) this.#offset++;
    this.#expectTagEnd(start);
    const position = this.#positionAt(start);
    if (name === 'script') {
      if (isSelfClosing) throw unreadable('SCRIPT', 'A <script> needs content.', position);
      return {
        element: { name, attributes, children: [], text: this.#readScript(start), position },
        isClosed: true,
      };
    }
    return {
      element: { name, attributes, children: [], text: '', position },
      // `<link>` is the only element that HTML writes without a closing tag.
      isClosed: isSelfClosing || name === 'link',
    };
  }

  #readScript(start: number): string {
    const end = this.#source.indexOf(SCRIPT_CLOSE, this.#offset);
    if (end === -1) throw this.#error(UNCLOSED, 'The element <script> is not closed.', start);
    const text = this.#source.slice(this.#offset, end);
    this.#offset = end + SCRIPT_CLOSE.length;
    this.#match(SPACE_RE);
    this.#expectTagEnd(start);
    return text;
  }

  #readAttributes(element: string): ReadonlyMap<string, MarkupAttribute> {
    const attributes = new Map<string, MarkupAttribute>();
    for (;;) {
      const space = this.#match(SPACE_RE);
      const start = this.#offset;
      const name = this.#readName();
      if (name === '') return attributes;
      if (space === '') {
        throw this.#error('ATTRIBUTE', 'A space has to stand before an attribute.', start);
      }
      const position = this.#positionAt(start);
      if (attributes.has(name)) {
        throw unreadable(
          'DUPLICATE_ATTRIBUTE',
          `The attribute "${name}" of <${element}> is given twice.`,
          position,
        );
      }
      const value = this.#readValue(name);
      attributes.set(name, { name, ...(value === undefined ? {} : { value }), position });
    }
  }

  #readValue(name: string): string | undefined {
    const afterName = this.#offset;
    this.#match(SPACE_RE);
    if (this.#source[this.#offset] !== '=') {
      this.#offset = afterName;
      return undefined;
    }
    this.#offset++;
    this.#match(SPACE_RE);
    const start = this.#offset;
    if (start >= this.#source.length) throw this.#error(UNCLOSED, 'A tag is not closed.');
    const quote = this.#source[start]!;
    if (quote !== '"' && quote !== "'") {
      throw this.#error('ATTRIBUTE', `The value of the attribute "${name}" needs quotes.`);
    }
    const end = this.#source.indexOf(quote, start + 1);
    if (end === -1) {
      throw this.#error(UNCLOSED, `The value of the attribute "${name}" is not closed.`);
    }
    this.#offset = end + 1;
    const value = decodeReferences(this.#source.slice(start + 1, end));
    if (value === undefined) {
      throw this.#error(
        'REFERENCE',
        `The value of the attribute "${name}" has a character reference that is not allowed.`,
        start,
      );
    }
    return value;
  }
}

/** Reads a document into its top-level elements. */
export function parseMarkup(source: string): readonly MarkupElement[] {
  if (source.length > MAX_SOURCE_LENGTH) {
    throw unreadable('TOO_LONG', `The document is longer than ${MAX_SOURCE_LENGTH} characters.`);
  }
  if (source.includes('\0')) throw unreadable('CHARACTER', 'The document has a NUL character.');
  return new MarkupReader(source).read();
}
