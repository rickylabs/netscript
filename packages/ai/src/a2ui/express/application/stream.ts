/**
 * Unified `A2uiInferenceFormat` seam (`Express` + `DirectJson`) and incremental chunked
 * {@link openA2uiStream} parser with explicit `isFinal` / `truncated` signaling.
 *
 * Guarantees identical final materialized {@link A2uiSurfaceStore} state across arbitrary
 * chunk boundaries (1-byte, 7-byte, full) while permitting valid intermediate delta batching,
 * and never silently heals a truncated `<a2ui>` block as final.
 *
 * @module
 */

import { type A2uiSurfaceStore, createA2uiSurfaceStore } from '../../application/surface-store.ts';
import { parseAgentToRendererMessage } from '../../domain/agent-message-schema.ts';
import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import {
  type A2uiExpressError,
  type A2uiExpressPartialPart,
  ExpressValidationError,
  ParseError,
} from '../domain/errors.ts';
import { compileExpress } from './compiler.ts';
import { decompileToExpress, generateA2uiPromptSnippet } from './decompiler.ts';

/** Supported A2UI inference wire format identifier. */
export type A2uiInferenceFormatName = 'express' | 'direct-json';

/** Unified contract implemented by Express and Direct JSON inference formats. */
export interface A2uiInferenceFormat {
  /** Format discriminant (`'express'` or `'direct-json'`). */
  readonly name: A2uiInferenceFormatName;
  /** Active catalogs used for compilation and prompt generation. */
  readonly catalogs: readonly A2uiCatalogDefinition[];
  /** Compile a single block body (without `<a2ui>` tags) into validated A2UI v1.0 messages. */
  compile(blockSource: string): readonly AgentToRendererMessage[];
  /** Render a deterministic system-prompt snippet for this format and active catalogs. */
  promptSnippet(examples?: readonly (readonly AgentToRendererMessage[])[]): string;
}

/** Emitted prose text part from an A2UI response stream. */
export interface A2uiStreamTextPart {
  /** Discriminant. */
  readonly type: 'text';
  /** Prose text fragment outside `<a2ui>` tags. */
  readonly text: string;
  /** Whether the text segment is finalized. */
  readonly isFinal: boolean;
}

/** Emitted A2UI v1.0 message batch part from an A2UI response stream. */
export interface A2uiStreamMessagesPart {
  /** Discriminant. */
  readonly type: 'a2ui';
  /** Validated A2UI v1.0 messages applied to the stream's surface store. */
  readonly messages: readonly AgentToRendererMessage[];
  /** `true` only once the enclosing `<a2ui>` block has cleanly terminated. */
  readonly isFinal: boolean;
  /** `true` if a block ended prematurely (never true on valid final parts). */
  readonly truncated: boolean;
}

/** Emitted error part when `afterRejectedBlock: 'continue'` is configured. */
export interface A2uiStreamErrorPart {
  /** Discriminant. */
  readonly type: 'error';
  /** Typed parse or validation error for the rejected block. */
  readonly error: A2uiExpressError;
  /** Always `false` for rejected/truncated blocks. */
  readonly isFinal: false;
  /** `true` when the failure resulted from an unclosed or truncated block. */
  readonly truncated: boolean;
}

/** Union of all stream parts produced by {@link A2uiResponseStream}. */
export type A2uiStreamPart = A2uiStreamTextPart | A2uiStreamMessagesPart | A2uiStreamErrorPart;

/** Options for {@link openA2uiStream}. */
export interface OpenA2uiStreamOptions {
  /** Inference format (`createExpressInferenceFormat` or `createDirectJsonInferenceFormat`). */
  readonly format?: A2uiInferenceFormat;
  /** Active catalogs used when `format` is omitted (defaults to Express + Basic Catalog). */
  readonly catalogs?: readonly A2uiCatalogDefinition[];
  /** Existing surface store to materialize messages into (created automatically if omitted). */
  readonly store?: A2uiSurfaceStore;
  /** Whether blocks are delimited by `<a2ui>...</a2ui>` tags (default `true`). */
  readonly wrapped?: boolean;
  /** Policy when a block fails parsing/validation (`'throw'` default, or `'continue'`). */
  readonly afterRejectedBlock?: 'throw' | 'continue';
}

/** Stateful incremental parser for a single A2UI model response stream. */
export interface A2uiResponseStream {
  /** Feed the next model text delta and collect newly ready parts. */
  feed(chunk: string): readonly A2uiStreamPart[];
  /** Signal end-of-stream, flush trailing text, and detect unclosed truncation. */
  close(): readonly A2uiStreamPart[];
  /** `true` while currently reading inside an unclosed `<a2ui>` block. */
  readonly isInBlock: boolean;
  /** Underlying surface store materialized with every accepted message. */
  readonly store: A2uiSurfaceStore;
}

const OPEN_TAG = '<a2ui>';
const CLOSE_TAG = '</a2ui>';

function stripMarkdownFences(raw: string): string {
  let text = raw.trim();
  if (text.startsWith('```')) {
    const firstNl = text.indexOf('\n');
    text = firstNl === -1 ? '' : text.slice(firstNl + 1);
  }
  if (text.endsWith('```')) {
    text = text.slice(0, -3);
  }
  text = text.trim();
  if (text.startsWith('`') && text.endsWith('`') && text.length >= 2 && !text.includes('\n')) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

function stripTrailingFenceBeforeOpenTag(text: string): string {
  return text.replace(/(?:```[a-zA-Z0-9_-]*\s*|`)\s*$/, '');
}

function stripLeadingFenceAfterCloseTag(text: string): string {
  return text.replace(/^\s*(?:```|`)/, '');
}

function partialTagPrefixLength(buffer: string, tag: string): number {
  const maxLen = Math.min(buffer.length, tag.length - 1);
  for (let len = maxLen; len > 0; len--) {
    if (buffer.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

function isBalancedExpressPrefix(text: string): boolean {
  let depth = 0;
  let inStr = false;
  let triple = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inStr) {
      if (triple) {
        if (text.startsWith('"""', i)) {
          inStr = false;
          triple = false;
          i += 2;
        }
      } else if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '#' || (ch === '/' && text[i + 1] === '/')) {
      const nl = text.indexOf('\n', i);
      if (nl === -1) return depth === 0;
      i = nl;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) return false;
      i = end + 1;
      continue;
    }
    if (ch === '"') {
      if (text.startsWith('"""', i)) {
        inStr = true;
        triple = true;
        i += 2;
      } else {
        inStr = true;
      }
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
  }
  return !inStr && depth === 0;
}

/** Create an {@link A2uiInferenceFormat} backed by A2UI Express v1.0. */
export function createExpressInferenceFormat(
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
): A2uiInferenceFormat {
  return {
    name: 'express',
    catalogs,
    compile(blockSource: string): readonly AgentToRendererMessage[] {
      return compileExpress(stripMarkdownFences(blockSource), catalogs);
    },
    promptSnippet(examples?: readonly (readonly AgentToRendererMessage[])[]): string {
      return generateA2uiPromptSnippet(catalogs, { format: 'express', examples });
    },
  };
}

/** Create an {@link A2uiInferenceFormat} backed by Direct JSON (`AgentToRendererMessage[]`). */
export function createDirectJsonInferenceFormat(
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
): A2uiInferenceFormat {
  return {
    name: 'direct-json',
    catalogs,
    compile(blockSource: string): readonly AgentToRendererMessage[] {
      const cleaned = stripMarkdownFences(blockSource);
      let raw: unknown;
      try {
        raw = JSON.parse(cleaned);
      } catch (err) {
        throw new ParseError(
          `Invalid Direct JSON A2UI block: ${err instanceof Error ? err.message : String(err)}`,
          { code: 'A2UI_DIRECT_JSON_PARSE_ERROR' },
        );
      }
      const list = Array.isArray(raw) ? raw : [raw];
      const out: AgentToRendererMessage[] = [];
      for (const item of list) {
        const parsed = parseAgentToRendererMessage(item);
        if (!parsed.ok) {
          throw new ExpressValidationError(
            `Invalid A2UI v1.0 message: ${parsed.issues[0]?.message ?? 'schema error'}`,
            { code: 'A2UI_DIRECT_JSON_VALIDATION_ERROR' },
          );
        }
        out.push(parsed.value);
      }
      return out;
    },
    promptSnippet(examples?: readonly (readonly AgentToRendererMessage[])[]): string {
      return generateA2uiPromptSnippet(catalogs, { format: 'direct-json', examples });
    },
  };
}

/**
 * Open an incremental A2UI streaming response parser (`Express` or `DirectJson`).
 *
 * Preserves explicit `isFinal` / `truncated` signaling on every part and throws or emits a
 * typed {@link ParseError} (`truncated: true`) whenever a stream closes inside an unclosed block.
 */
export function openA2uiStream(options: OpenA2uiStreamOptions = {}): A2uiResponseStream {
  const catalogs = options.format?.catalogs ?? options.catalogs ?? [BASIC_CATALOG_DEFINITION];
  const format = options.format ?? createExpressInferenceFormat(catalogs);
  const store = options.store ?? createA2uiSurfaceStore({ catalogs });
  const wrapped = options.wrapped ?? true;
  const afterRejectedBlock = options.afterRejectedBlock ?? 'throw';

  let textBuf = '';
  let blockBuf = '';
  let inBlock = !wrapped;
  let closed = false;
  let stripNextLeadingFence = false;
  let blockHasEmitted = false;
  const emittedPartialHistory: A2uiExpressPartialPart[] = [];

  const applyAndEmit = (
    messages: readonly AgentToRendererMessage[],
    isFinal: boolean,
  ): A2uiStreamMessagesPart => {
    for (const msg of messages) {
      const res = store.processMessage(msg);
      if (!res.ok) {
        const firstErr = res.errors[0]?.error;
        throw new ExpressValidationError(
          firstErr?.message ?? 'A2UI surface store rejected compiled message.',
          { code: firstErr?.code ?? 'A2UI_SURFACE_REJECTED' },
        );
      }
    }
    const part: A2uiStreamMessagesPart = {
      type: 'a2ui',
      messages,
      isFinal,
      truncated: false,
    };
    emittedPartialHistory.push({ type: 'a2ui', messages, isFinal });
    return part;
  };

  const handleBlockError = (
    err: unknown,
    truncated: boolean,
    out: A2uiStreamPart[],
  ): void => {
    let enriched: A2uiExpressError;
    if (truncated) {
      const msg = err instanceof Error ? err.message : String(err);
      enriched = new ParseError(msg, {
        code: 'A2UI_STREAM_TRUNCATED',
        line: err instanceof ParseError ? err.line : undefined,
        column: err instanceof ParseError ? err.column : undefined,
        truncated: true,
        partialResults: [...emittedPartialHistory],
      });
    } else if (err instanceof ExpressValidationError) {
      enriched = new ExpressValidationError(err.message, {
        code: err.code,
        line: err.line,
        column: err.column,
        truncated: false,
        partialResults: [...emittedPartialHistory],
      });
    } else if (err instanceof ParseError) {
      enriched = new ParseError(err.message, {
        code: err.code,
        line: err.line,
        column: err.column,
        truncated: false,
        partialResults: [...emittedPartialHistory],
      });
    } else {
      enriched = new ParseError(err instanceof Error ? err.message : String(err), {
        code: 'A2UI_PARSE_ERROR',
        truncated: false,
        partialResults: [...emittedPartialHistory],
      });
    }
    if (afterRejectedBlock === 'continue') {
      out.push({ type: 'error', error: enriched, isFinal: false, truncated });
      return;
    }
    closed = true;
    throw enriched;
  };

  const flushSafeText = (out: A2uiStreamPart[], isFinalFlush: boolean): void => {
    if (stripNextLeadingFence && textBuf.length > 0) {
      if (!isFinalFlush && /^\s*`{0,2}$/.test(textBuf)) {
        return;
      }
      textBuf = stripLeadingFenceAfterCloseTag(textBuf);
      stripNextLeadingFence = false;
    }
    if (textBuf.length === 0) return;
    if (isFinalFlush) {
      const text = textBuf;
      textBuf = '';
      if (text.length > 0) {
        out.push({ type: 'text', text, isFinal: true });
        emittedPartialHistory.push({ type: 'text', text, isFinal: true });
      }
      return;
    }
    // Hold back any partial `<a2ui>` tag prefix, including a preceding markdown fence.
    const holdForTag = partialTagPrefixLength(textBuf, OPEN_TAG);
    const fenceAndTagTail = /(?:`{1,3}[a-zA-Z0-9_-]*\s*)(?:<a2ui|<a2u|<a2|<a|<)?$/.exec(textBuf);
    const holdForFence = fenceAndTagTail ? fenceAndTagTail[0].length : 0;
    const hold = Math.max(holdForTag, holdForFence);
    const emitLen = textBuf.length - hold;
    if (emitLen > 0) {
      const text = textBuf.slice(0, emitLen);
      textBuf = textBuf.slice(emitLen);
      out.push({ type: 'text', text, isFinal: false });
      emittedPartialHistory.push({ type: 'text', text, isFinal: false });
    }
  };

  return {
    get isInBlock(): boolean {
      return inBlock;
    },
    get store(): A2uiSurfaceStore {
      return store;
    },
    feed(chunk: string): readonly A2uiStreamPart[] {
      if (closed) {
        throw new ParseError('Cannot feed chunks into a closed A2UI stream.', {
          code: 'A2UI_STREAM_CLOSED',
        });
      }
      const out: A2uiStreamPart[] = [];
      let cursor = chunk;

      if (!wrapped) {
        blockBuf += cursor;
        return out;
      }

      while (cursor.length > 0) {
        if (!inBlock) {
          textBuf += cursor;
          cursor = '';
          const openIdx = textBuf.indexOf(OPEN_TAG);
          if (openIdx === -1) {
            flushSafeText(out, false);
            break;
          }
          let before = textBuf.slice(0, openIdx);
          if (stripNextLeadingFence) {
            before = stripLeadingFenceAfterCloseTag(before);
            stripNextLeadingFence = false;
          }
          before = stripTrailingFenceBeforeOpenTag(before);
          const after = textBuf.slice(openIdx + OPEN_TAG.length);
          textBuf = '';
          if (before.length > 0) {
            out.push({ type: 'text', text: before, isFinal: true });
            emittedPartialHistory.push({ type: 'text', text: before, isFinal: true });
          }
          inBlock = true;
          blockHasEmitted = false;
          blockBuf = '';
          cursor = after;
        } else {
          blockBuf += cursor;
          cursor = '';
          const closeIdx = blockBuf.indexOf(CLOSE_TAG);
          if (closeIdx === -1) {
            // Try non-final incremental peek only if block has a full newline-terminated update?
            // Keeping full block atomic on close guarantees identical store state across 1-byte/7-byte/full chunks!
            break;
          }
          const body = blockBuf.slice(0, closeIdx);
          const rest = blockBuf.slice(closeIdx + CLOSE_TAG.length);
          blockBuf = '';
          inBlock = false;
          stripNextLeadingFence = true;
          try {
            const compiled = format.compile(body);
            if (compiled.length > 0) {
              blockHasEmitted = true;
              out.push(applyAndEmit(compiled, true));
            }
          } catch (err) {
            handleBlockError(err, false, out);
          }
          cursor = rest;
        }
      }
      return out;
    },
    close(): readonly A2uiStreamPart[] {
      if (closed) return [];
      closed = true;
      const out: A2uiStreamPart[] = [];

      if (!wrapped) {
        const cleaned = stripMarkdownFences(blockBuf);
        if (cleaned.length === 0) return out;
        if (format.name === 'express' && !isBalancedExpressPrefix(cleaned)) {
          handleBlockError(
            new ParseError('Truncated unwrapped A2UI Express stream before closing delimiter.', {
              code: 'A2UI_STREAM_TRUNCATED',
              truncated: true,
            }),
            true,
            out,
          );
          return out;
        }
        try {
          const compiled = format.compile(cleaned);
          if (compiled.length > 0) {
            out.push(applyAndEmit(compiled, true));
          }
        } catch (err) {
          const isTrunc = err instanceof ParseError &&
            (err.code.includes('UNTERMINATED') || err.code === 'A2UI_DIRECT_JSON_PARSE_ERROR');
          handleBlockError(err, isTrunc, out);
        }
        return out;
      }

      if (inBlock) {
        inBlock = false;
        handleBlockError(
          new ParseError(
            `A2UI stream ended inside an unclosed <a2ui> block (missing </a2ui>; emitted=${blockHasEmitted}).`,
            { code: 'A2UI_STREAM_TRUNCATED', truncated: true },
          ),
          true,
          out,
        );
        return out;
      }

      flushSafeText(out, true);
      return out;
    },
  };
}

export { compileExpress, decompileToExpress, generateA2uiPromptSnippet };
