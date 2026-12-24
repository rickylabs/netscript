/**
 * Removes the Markdown code fences that models put around and inside `<a2ui>` blocks.
 *
 * @module
 */

/** Removes a code fence, or a pair of backticks, around the source of one block. */
export function stripMarkdownFences(raw: string): string {
  let text = raw.trim();
  if (text.startsWith('```')) {
    const firstNewline = text.indexOf('\n');
    text = firstNewline === -1 ? '' : text.slice(firstNewline + 1);
  }
  if (text.endsWith('```')) text = text.slice(0, -3);
  text = text.trim();
  if (text.startsWith('`') && text.endsWith('`') && text.length >= 2 && !text.includes('\n')) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

/** A fence that opens before a block and closes after it. */
type OuterFence = '```' | '`';

const OPENING_TAIL = /(```)[a-zA-Z0-9_-]*\s*$|(`)\s*$/;
const HELD_TAIL = /`{1,3}[a-zA-Z0-9_-]*\s*(?:<a2ui|<a2u|<a2|<a|<)?$/;

function count(text: string, mark: string): number {
  return text.split(mark).length - 1;
}

/**
 * Tracks the fences in the prose of a response, to tell a fence around a block from inline code or
 * a code sample next to it.
 */
export class ProseFences {
  #blockFences = 0;
  #line = '';
  #outer: OuterFence | undefined;

  /** Records prose that the stream emits. */
  record(text: string): void {
    this.#blockFences += count(text, '```');
    const newline = text.lastIndexOf('\n');
    this.#line = newline === -1 ? this.#line + text : text.slice(newline + 1);
  }

  /** Returns the length of the tail that may still turn out to be a fence around a block. */
  heldLength(text: string): number {
    return HELD_TAIL.exec(text)?.[0].length ?? 0;
  }

  /** Removes the fence that opens directly before a block. */
  beforeBlock(text: string): string {
    this.#outer = undefined;
    const tail = OPENING_TAIL.exec(text);
    if (!tail) return text;
    const fence: OuterFence = tail[1] ? '```' : '`';
    const before = text.slice(0, tail.index);
    const newline = before.lastIndexOf('\n');
    const line = newline === -1 ? this.#line + before : before.slice(newline + 1);
    const earlier = fence === '```'
      ? this.#blockFences + count(before, '```')
      : count(line.replaceAll('```', ''), '`');
    // An odd number of earlier fences means that this one closes something before the block.
    if (earlier % 2 === 1) return text;
    this.#outer = fence;
    return before;
  }

  /** Tells whether prose after a block is too short to show whether the outer fence closes. */
  awaitsClosingFence(text: string): boolean {
    return this.#outer !== undefined && /^\s*`{0,2}$/.test(text);
  }

  /** Removes the fence that {@link beforeBlock} found, where it closes after the block. */
  afterBlock(text: string): string {
    const fence = this.#outer;
    this.#outer = undefined;
    if (fence === undefined) return text;
    const start = text.length - text.trimStart().length;
    return text.startsWith(fence, start) ? text.slice(start + fence.length) : text;
  }
}
