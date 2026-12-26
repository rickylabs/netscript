/**
 * The port that every A2UI inference format implements.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';

/**
 * Name of an inference format.
 *
 * The four names belong to the formats of NetScript. Any other name is free for an application, see
 * {@link defineA2uiInferenceFormat}.
 */
export type A2uiInferenceFormatName =
  | 'express'
  | 'direct-json'
  | 'decision-model'
  | 'elemental'
  | (string & Record<never, never>);

/** Finds the end of one block while its source arrives. */
export interface A2uiBlockScanner {
  /**
   * Reads on and returns where the closing tag starts, or `-1` while the block is open.
   *
   * The position counts from the start of the block, because the tag can start in an earlier chunk.
   *
   * @param chunk The next part of the source. A stream passes every part once and in order.
   */
  scan(chunk: string): number;
}

/**
 * Creates a scanner that keeps only the text that `read` has not read.
 *
 * `read` gets that text, with one character before it, and the position to read from. It returns the
 * position that it has reached, and whether the closing tag starts there.
 *
 * @internal
 */
export function createWindowScanner(
  read: (text: string, position: number) => readonly [position: number, isEnd: boolean],
): A2uiBlockScanner {
  let text = '';
  let position = 0;
  /** How many characters of the block stand before `text`. */
  let dropped = 0;
  return {
    scan(chunk) {
      const start = Math.max(0, position - 1);
      text = text.slice(start) + chunk;
      dropped += start;
      const [reached, isEnd] = read(text, position - start);
      position = reached;
      return isEnd ? dropped + reached : -1;
    },
  };
}

/** A notation in which a model writes A2UI, with everything a stream needs to read it. */
export interface A2uiInferenceFormat {
  /** Name of the format. */
  readonly name: A2uiInferenceFormatName;
  /** Catalogs that the format compiles against. */
  readonly catalogs: readonly A2uiCatalogDefinition[];
  /** Compiles the source of one block, without its tags, into A2UI messages. */
  compile(blockSource: string): readonly AgentToRendererMessage[];
  /** Writes the part of the system prompt that teaches the format and the catalogs. */
  promptSnippet(examples?: readonly (readonly AgentToRendererMessage[])[]): string;
  /** Writes messages in this format, for prompt examples and round trips. */
  decompile?(messages: readonly AgentToRendererMessage[]): string;
  /**
   * Tells whether a source without tags is complete.
   *
   * A stream without tags has no other sign that the model stopped early. Without this method, a
   * parse error counts as an early stop.
   */
  isComplete?(blockSource: string): boolean;
  /**
   * Creates a scanner that skips closing tags inside strings and comments.
   *
   * Without this method, the first closing tag ends the block.
   */
  createBlockScanner?(): A2uiBlockScanner;
}

/** Creates a format for a set of catalogs, for example `createExpressInferenceFormat`. */
export type A2uiInferenceFormatFactory = (
  catalogs: readonly A2uiCatalogDefinition[],
) => A2uiInferenceFormat;

/** Tag that opens a block in a model response. */
export const A2UI_BLOCK_OPEN_TAG = '<a2ui>';

/** Tag that closes a block in a model response. */
export const A2UI_BLOCK_CLOSE_TAG = '</a2ui>';

/** Removes the tags around the source of one block, where they are present. */
export function stripBlockTags(source: string): string {
  const text = source.trim();
  if (!text.startsWith(A2UI_BLOCK_OPEN_TAG)) return source;
  const inner = text.slice(A2UI_BLOCK_OPEN_TAG.length);
  return inner.endsWith(A2UI_BLOCK_CLOSE_TAG)
    ? inner.slice(0, -A2UI_BLOCK_CLOSE_TAG.length)
    : source;
}
