/**
 * Finds the end of an Elemental block in a response that is still arriving.
 *
 * @module
 */

import {
  A2UI_BLOCK_CLOSE_TAG,
  type A2uiBlockScanner,
  createWindowScanner,
} from '../../inference/domain/format.ts';

const SCRIPT_OPEN = '<script';
const SCRIPT_CLOSE = '</script';
const COMMENT_OPEN = '<!--';
const COMMENT_CLOSE = '-->';

type Place = 'content' | 'tag' | 'comment' | 'script' | '"' | "'";

/** Tells whether a text could still become `tag` when more of it arrives. */
function isStartOf(tag: string, text: string): boolean {
  return text.length < tag.length && tag.startsWith(text);
}

class ElementalReader {
  #offset = 0;
  #place: Place = 'content';
  /** Whether the open tag is the opening tag of a script. */
  #opensScript = false;
  /** Last character of the open tag that is not a space. A quote opens a value after `=` only. */
  #last = '';

  /** Reads on from a position. Returns the one it reaches, and whether the closing tag is there. */
  read(source: string, position: number): readonly [position: number, isEnd: boolean] {
    this.#offset = position;
    while (this.#offset < source.length) {
      const before = this.#offset;
      const place = this.#place;
      if (this.#step(source) !== undefined) return [this.#offset, true];
      if (this.#offset === before && this.#place === place) break;
    }
    return [this.#offset, false];
  }

  /** Moves on to the next place. It stays where it is when it needs more text. */
  #step(source: string): number | undefined {
    switch (this.#place) {
      case 'content':
        return this.#readContent(source);
      case 'tag':
        return this.#readTag(source);
      case 'comment':
        return this.#skipPast(source, COMMENT_CLOSE, 'content');
      case 'script':
        return this.#skipPast(source, SCRIPT_CLOSE, 'tag');
      default:
        return this.#skipPast(source, this.#place, 'tag');
    }
  }

  #skipPast(source: string, mark: string, next: Place): undefined {
    const index = source.indexOf(mark, this.#offset);
    if (index === -1) {
      this.#offset = Math.max(this.#offset, source.length - mark.length + 1);
      return;
    }
    this.#offset = index + mark.length;
    this.#place = next;
    this.#last = '';
  }

  #readContent(source: string): number | undefined {
    const index = source.indexOf('<', this.#offset);
    this.#offset = index === -1 ? source.length : index;
    if (index === -1) return undefined;
    const rest = source.slice(index, index + SCRIPT_OPEN.length + 1);
    if (rest.startsWith(A2UI_BLOCK_CLOSE_TAG)) return index;
    if (rest.startsWith(COMMENT_OPEN)) {
      this.#offset += COMMENT_OPEN.length;
      this.#place = 'comment';
      return undefined;
    }
    const mayChange = [A2UI_BLOCK_CLOSE_TAG, COMMENT_OPEN, `${SCRIPT_OPEN} `]
      .some((tag) => isStartOf(tag, rest));
    if (mayChange) return undefined;
    this.#opensScript = /^<script[\s>/]/.test(rest);
    this.#offset++;
    this.#place = 'tag';
    this.#last = '';
    return undefined;
  }

  #readTag(source: string): undefined {
    for (; this.#offset < source.length; this.#offset++) {
      const character = source[this.#offset]!;
      if (character === '<') {
        // The tag is broken. The block may still end here.
        this.#place = 'content';
        return;
      }
      if (character === '>') {
        this.#offset++;
        this.#place = this.#opensScript && this.#last !== '/' ? 'script' : 'content';
        this.#opensScript = false;
        return;
      }
      if ((character === '"' || character === "'") && this.#last === '=') {
        this.#offset++;
        this.#place = character;
        return;
      }
      if (!/\s/.test(character)) this.#last = character;
    }
  }
}

/** Creates a scanner that skips closing tags inside values, scripts and comments. */
export function createElementalBlockScanner(): A2uiBlockScanner {
  const reader = new ElementalReader();
  return createWindowScanner((text, position) => reader.read(text, position));
}
