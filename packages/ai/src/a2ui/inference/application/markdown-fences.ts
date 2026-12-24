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

/** Tells whether a response starts with a fence that does not close. */
export function hasOpenFence(raw: string): boolean {
  const text = raw.trim();
  return text.startsWith('```') && !(text.includes('\n') && text.endsWith('```'));
}

/** A fence that opens before a block and closes after it. */
type OuterFence = '```' | '`';

// A stream holds back text that may belong to a fence. The limits keep that text short, so reading
// it again with every chunk costs no time. The same limits apply when the text arrives at once.
const MAX_GAP = 32;
const OPENING_TAIL = /(```)[a-zA-Z0-9_-]{0,32}\s{0,32}$|(`)\s{0,32}$/;
const HELD_TAIL = /`{1,3}[a-zA-Z0-9_-]{0,32}\s{0,32}(?:<a2ui|<a2u|<a2|<a|<)?$/;
const CLOSING_START = /^\s{0,32}`{0,2}$/;

function count(text: string, mark: string): number {
  return text.split(mark).length - 1;
}

/** Counts the single backticks of the last line. */
function countInline(text: string): number {
  return count(text.slice(text.lastIndexOf('\n') + 1).replaceAll('```', ''), '`');
}

/**
 * Tracks the fences in the prose of a response, to tell a fence around a block from inline code or
 * a code sample next to it.
 */
export class ProseFences {
  #blockFences = 0;
  /** Single backticks on the current line. */
  #inline = 0;
  #outer: OuterFence | undefined;

  /** Records prose that the stream emits. */
  record(text: string): void {
    this.#blockFences += count(text, '```');
    this.#inline = this.#inlineAfter(text);
  }

  #inlineAfter(text: string): number {
    return countInline(text) + (text.includes('\n') ? 0 : this.#inline);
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
    const earlier = fence === '```'
      ? this.#blockFences + count(before, '```')
      : this.#inlineAfter(before);
    // An odd number of earlier fences means that this one closes something before the block.
    if (earlier % 2 === 1) return text;
    this.#outer = fence;
    return before;
  }

  /** Tells whether prose after a block is too short to show whether the outer fence closes. */
  awaitsClosingFence(text: string): boolean {
    return this.#outer !== undefined && CLOSING_START.test(text);
  }

  /** Removes the fence that {@link beforeBlock} found, where it closes after the block. */
  afterBlock(text: string): string {
    const fence = this.#outer;
    this.#outer = undefined;
    if (fence === undefined) return text;
    const start = text.length - text.trimStart().length;
    return start <= MAX_GAP && text.startsWith(fence, start)
      ? text.slice(start + fence.length)
      : text;
  }
}
