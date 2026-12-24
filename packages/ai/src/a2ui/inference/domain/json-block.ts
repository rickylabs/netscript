/**
 * Block scanner, completeness check and value check for formats that write JSON.
 *
 * @module
 */

import { A2UI_BLOCK_CLOSE_TAG, type A2uiBlockScanner, createWindowScanner } from './format.ts';

interface JsonScanState {
  position: number;
  depth: number;
  inString: boolean;
}

/** Reads on from `state.position` and stops at a closing tag outside a string. */
function advance(state: JsonScanState, source: string, stopTag?: string): number {
  while (state.position < source.length) {
    const char = source[state.position]!;
    if (state.inString) {
      if (char === '\\') {
        if (state.position + 1 >= source.length) return -1;
        state.position += 2;
        continue;
      }
      if (char === '"') state.inString = false;
    } else if (char === '"') {
      state.inString = true;
    } else if (char === '[' || char === '{') {
      state.depth++;
    } else if (char === ']' || char === '}') {
      state.depth--;
    } else if (char === '<' && stopTag !== undefined) {
      const rest = source.slice(state.position, state.position + stopTag.length);
      if (rest === stopTag) return state.position;
      if (stopTag.startsWith(rest)) return -1;
    }
    state.position++;
  }
  return -1;
}

/** Creates a scanner that skips closing tags inside JSON strings. */
export function createJsonBlockScanner(): A2uiBlockScanner {
  const state: JsonScanState = { position: 0, depth: 0, inString: false };
  return createWindowScanner((text, position) => {
    state.position = position;
    const isEnd = advance(state, text, A2UI_BLOCK_CLOSE_TAG) !== -1;
    return [state.position, isEnd];
  });
}

/** Tells whether every string, list and object of a JSON source is closed. */
export function isCompleteJsonBlock(source: string): boolean {
  const state: JsonScanState = { position: 0, depth: 0, inString: false };
  advance(state, source);
  return state.position >= source.length && !state.inString && state.depth <= 0;
}

/** Result of {@link parseJsonBlock}. */
export type JsonBlockResult =
  | { readonly ok: true; readonly value: unknown }
  | {
    readonly ok: false;
    /** Where the JSON breaks, when the engine reports it. */
    readonly position?: { readonly line: number; readonly column: number };
  };

/**
 * Parses the JSON of a block.
 *
 * The message of `JSON.parse` repeats a part of the source, so only the position is passed on.
 */
export function parseJsonBlock(source: string): JsonBlockResult {
  try {
    return { ok: true, value: JSON.parse(source) };
  } catch (cause) {
    const match = /at position (\d+)/.exec(cause instanceof Error ? cause.message : '');
    if (!match) return { ok: false };
    const lines = source.slice(0, Number(match[1])).split('\n');
    return { ok: false, position: { line: lines.length, column: lines.at(-1)!.length + 1 } };
  }
}

/**
 * Names the first value that `JSON.stringify` drops, replaces by another one or cannot write.
 *
 * A key without a value counts as absent, and an object of a class counts by its own fields, as it
 * does in the surface store. The value may not contain itself.
 */
export function findNonJson(value: unknown): string | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return undefined;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? undefined : `The number ${value}`;
  }
  if (typeof value !== 'object') return `A value of type "${typeof value}"`;
  if (typeof (value as Readonly<Record<string, unknown>>).toJSON === 'function') {
    return 'An object with a "toJSON" method';
  }
  if (Array.isArray(value)) return findFirstNonJson(value);
  return Object.prototype.toString.call(value) === '[object Object]'
    ? findFirstNonJson(Object.values(value).filter((entry) => entry !== undefined))
    : 'An object that is not a plain map';
}

function findFirstNonJson(values: readonly unknown[]): string | undefined {
  // Unlike the methods of an array, this loop also visits the gaps.
  for (const value of values) {
    const found = findNonJson(value);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Copies a value that {@link findNonJson} accepts without the keys that have no value. */
export function withoutAbsentKeys(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(withoutAbsentKeys);
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) =>
      entry === undefined ? [] : [[key, withoutAbsentKeys(entry)]]
    ),
  );
}
