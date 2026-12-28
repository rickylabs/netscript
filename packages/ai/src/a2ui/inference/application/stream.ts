/**
 * Reads a model response in any inference format, chunk by chunk.
 *
 * A block is compiled, checked and applied as a whole when its closing tag arrives, so the result
 * does not depend on the size of the chunks, and a rejected block leaves no trace.
 *
 * @module
 */

import { findCatalogViolation } from '../../application/catalog-check.ts';
import {
  type A2uiProcessResult,
  type A2uiSurfaceStore,
  createA2uiSurfaceStore,
} from '../../application/surface-store.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { isRecord } from '../../domain/schema/guards.ts';
import { A2UI_PROTOCOL_VERSION, type A2uiCatalogDefinition } from '../../domain/types.ts';
import {
  A2uiInferenceError,
  type A2uiInferenceErrorFactory,
  type A2uiInferencePartialPart,
  createInferenceError,
  withPartialResults,
} from '../domain/errors.ts';
import {
  A2UI_BLOCK_CLOSE_TAG,
  A2UI_BLOCK_OPEN_TAG,
  type A2uiBlockScanner,
  type A2uiInferenceFormat,
  createWindowScanner,
} from '../domain/format.ts';
import { hasOpenFence, ProseFences, stripMarkdownFences } from './markdown-fences.ts';

/** Prose between the blocks of a response. */
export interface A2uiStreamTextPart {
  /** Kind of the part. */
  readonly type: 'text';
  /** The prose. */
  readonly text: string;
  /** Whether the prose ends here, at a block or at the end of the response. */
  readonly isFinal: boolean;
}

/** The messages of one accepted block. */
export interface A2uiStreamMessagesPart {
  /** Kind of the part. */
  readonly type: 'a2ui';
  /** Messages that the surface store has accepted. */
  readonly messages: readonly AgentToRendererMessage[];
  /** `true`, because a block is emitted after its closing tag. */
  readonly isFinal: boolean;
  /** `false`, because a truncated block is an error. */
  readonly truncated: boolean;
}

/** A rejected block, when the stream continues after errors. */
export interface A2uiStreamErrorPart {
  /** Kind of the part. */
  readonly type: 'error';
  /** Why the block was rejected. */
  readonly error: A2uiInferenceError;
  /** `false`, because nothing of the block was applied. */
  readonly isFinal: false;
  /** Whether the response ended before the block did. */
  readonly truncated: boolean;
}

/** One part of a model response. */
export type A2uiStreamPart = A2uiStreamTextPart | A2uiStreamMessagesPart | A2uiStreamErrorPart;

/** Reads one model response. */
export interface A2uiResponseStream {
  /** Reads the next chunk and returns the parts that it completes. */
  feed(chunk: string): readonly A2uiStreamPart[];
  /** Ends the response and returns the last parts. */
  close(): readonly A2uiStreamPart[];
  /** Whether the stream is inside a block. */
  readonly isInBlock: boolean;
  /** The store with every accepted message. */
  readonly store: A2uiSurfaceStore;
}

/** Options of {@link openA2uiInferenceStream}. */
export interface OpenA2uiInferenceStreamOptions {
  /** The format of the blocks. */
  readonly format: A2uiInferenceFormat;
  /** Store that receives the messages. The stream creates one when this is omitted. */
  readonly store?: A2uiSurfaceStore;
  /**
   * Whether `<a2ui>` tags delimit the blocks. The default is `true`.
   *
   * Without tags, a response that stops inside a number or a path can look complete.
   */
  readonly wrapped?: boolean;
  /** What happens after a rejected block. The default is `throw`. */
  readonly afterRejectedBlock?: 'throw' | 'continue';
  /**
   * Longest block in characters. The default is {@link A2UI_MAX_BLOCK_LENGTH}.
   *
   * A longer block is an error, and the stream ignores the rest of the response.
   */
  readonly maxBlockLength?: number;
}

/** Longest block that a stream accepts by default, in characters. */
export const A2UI_MAX_BLOCK_LENGTH = 262_144;

/**
 * Opens a stream that reads a model response in the given format.
 *
 * @example Read a response in two chunks
 * ```ts
 * import { createExpressInferenceFormat } from '@netscript/ai/a2ui/express';
 * import { openA2uiInferenceStream } from '@netscript/ai/a2ui/inference';
 *
 * const stream = openA2uiInferenceStream({ format: createExpressInferenceFormat() });
 * stream.feed('Here it is: <a2ui>root = Te');
 * const parts = stream.feed('xt("Ready")</a2ui>');
 * parts[0]?.type; // "a2ui"
 * stream.close();
 * ```
 */
export function openA2uiInferenceStream(
  options: OpenA2uiInferenceStreamOptions,
): A2uiResponseStream {
  return createResponseStream(options, createInferenceError);
}

/** Finds the first closing tag. Used when a format has no scanner of its own. */
function createPlainScanner(): A2uiBlockScanner {
  return createWindowScanner((text, position) => {
    const index = text.indexOf(A2UI_BLOCK_CLOSE_TAG, position);
    const undecided = Math.max(position, text.length - A2UI_BLOCK_CLOSE_TAG.length + 1);
    return index === -1 ? [undecided, false] : [index, true];
  });
}

/** Returns the length of the tail that may still become an opening tag. */
function partialOpenTagLength(text: string): number {
  for (let length = A2UI_BLOCK_OPEN_TAG.length - 1; length > 0; length--) {
    if (text.endsWith(A2UI_BLOCK_OPEN_TAG.slice(0, length))) return length;
  }
  return 0;
}

/** Lists the surfaces that a batch names. */
function surfacesOf(messages: readonly AgentToRendererMessage[]): ReadonlySet<string> {
  const bodies = messages.flatMap((message) => Object.values(message));
  return new Set(
    bodies.flatMap((body) =>
      isRecord(body) && typeof body.surfaceId === 'string' ? [body.surfaceId] : []
    ),
  );
}

/** Copies the surfaces that a batch names, so that it can be tried without touching the store. */
function copyStore(
  store: A2uiSurfaceStore,
  catalogs: readonly A2uiCatalogDefinition[],
  messages: readonly AgentToRendererMessage[],
): A2uiSurfaceStore {
  const copy = createA2uiSurfaceStore({ catalogs });
  for (const surfaceId of surfacesOf(messages)) {
    const surface = store.getSurface(surfaceId);
    if (!surface) continue;
    copy.processMessage({
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId,
        ...(surface.catalogId !== undefined ? { catalogId: surface.catalogId } : {}),
        sendDataModel: surface.sendDataModel,
        ...(surface.components.size > 0 ? { components: [...surface.components.values()] } : {}),
        dataModel: surface.dataModel,
        ...(surface.metadata !== undefined ? { metadata: { extensions: surface.metadata } } : {}),
      },
    });
  }
  return copy;
}

/** Applies a batch to a store that has no operation for it. */
function processAll(
  store: A2uiSurfaceStore,
  catalogs: readonly A2uiCatalogDefinition[],
  messages: readonly AgentToRendererMessage[],
): A2uiProcessResult {
  for (const target of [copyStore(store, catalogs, messages), store]) {
    for (const message of messages) {
      const result = target.processMessage(message);
      if (!result.ok) return result;
    }
  }
  return { ok: true, errors: [] };
}

/**
 * Checks a batch and applies it to a store. A rejected batch leaves the store as it was.
 *
 * @internal
 */
export function applyBatch(
  store: A2uiSurfaceStore,
  catalogs: readonly A2uiCatalogDefinition[],
  messages: readonly AgentToRendererMessage[],
  createError: A2uiInferenceErrorFactory = createInferenceError,
): void {
  const violation = findCatalogViolation(messages, catalogs, {
    surfaceCatalogId: (surfaceId) => store.getSurface(surfaceId)?.catalogId,
  });
  if (violation) throw createError('validation', violation.message, { code: violation.code });
  const { ok, errors } = store.processBatch?.(messages) ?? processAll(store, catalogs, messages);
  if (ok) return;
  const cause = errors[0]?.error;
  throw createError('validation', cause?.message ?? 'The surface store rejected a message.', {
    code: cause?.code ?? 'A2UI_SURFACE_REJECTED',
  });
}

/**
 * Opens a stream that raises the errors of the given factory.
 *
 * With `apply: false`, the stream compiles a block and leaves the store alone. The caller then
 * changes the messages before it checks and applies them.
 *
 * @internal
 */
export function createResponseStream(
  options: OpenA2uiInferenceStreamOptions & { readonly apply?: boolean },
  createError: A2uiInferenceErrorFactory,
): A2uiResponseStream {
  const { format, wrapped = true, afterRejectedBlock = 'throw', apply = true } = options;
  const { maxBlockLength = A2UI_MAX_BLOCK_LENGTH } = options;
  const { catalogs } = format;
  const store = options.store ?? createA2uiSurfaceStore({ catalogs });
  const fences = new ProseFences();
  const history: A2uiInferencePartialPart[] = [];

  let prose = '';
  /** The chunks of the open block. Joining them with every chunk would copy the block each time. */
  let block: string[] = [];
  let blockLength = 0;
  let scanner = createPlainScanner();
  let inBlock = !wrapped;
  let afterBlock = false;
  let closed = false;
  let ignoresRest = false;

  const emitMessages = (messages: readonly AgentToRendererMessage[], out: A2uiStreamPart[]) => {
    if (messages.length === 0) return;
    if (apply) applyBatch(store, catalogs, messages, createError);
    out.push({ type: 'a2ui', messages, isFinal: true, truncated: false });
    history.push({ type: 'a2ui', messages, isFinal: true });
  };

  const emitText = (text: string, isFinal: boolean, out: A2uiStreamPart[]): void => {
    if (text.length === 0) return;
    fences.record(text);
    out.push({ type: 'text', text, isFinal });
    history.push({ type: 'text', text, isFinal });
  };

  const errorOf = (cause: unknown): A2uiInferenceError =>
    cause instanceof A2uiInferenceError ? cause : createError(
      'parse',
      `The "${format.name}" format could not read the block.`,
      { code: 'A2UI_PARSE_ERROR', cause },
    );

  const reject = (cause: A2uiInferenceError, out: A2uiStreamPart[]): void => {
    const error = withPartialResults(cause, history);
    if (afterRejectedBlock === 'continue') {
      out.push({ type: 'error', error, isFinal: false, truncated: error.truncated });
      return;
    }
    closed = true;
    throw error;
  };

  const truncation = (message: string, cause?: A2uiInferenceError): A2uiInferenceError =>
    createError('parse', message, {
      code: 'A2UI_STREAM_TRUNCATED',
      truncated: true,
      ...(cause ? { line: cause.line, column: cause.column, cause } : {}),
    });

  /** Rejects a block that is too long. Its end is unknown, so nothing after it can be read. */
  const rejectLength = (out: A2uiStreamPart[]): string => {
    leaveBlock();
    ignoresRest = true;
    reject(
      createError('parse', `The block is longer than ${maxBlockLength} characters.`, {
        code: 'A2UI_BLOCK_TOO_LONG',
      }),
      out,
    );
    return '';
  };

  const readProse = (chunk: string, out: A2uiStreamPart[]): string => {
    prose += chunk;
    const open = prose.indexOf(A2UI_BLOCK_OPEN_TAG);
    if (open === -1) {
      flushProse(false, out);
      return '';
    }
    const before = afterBlock ? fences.afterBlock(prose.slice(0, open)) : prose.slice(0, open);
    const rest = prose.slice(open + A2UI_BLOCK_OPEN_TAG.length);
    prose = '';
    afterBlock = false;
    emitText(fences.beforeBlock(before), true, out);
    inBlock = true;
    scanner = format.createBlockScanner?.() ?? createPlainScanner();
    return rest;
  };

  const flushProse = (isEnd: boolean, out: A2uiStreamPart[]): void => {
    if (afterBlock && prose.length > 0) {
      if (!isEnd && fences.awaitsClosingFence(prose)) return;
      prose = fences.afterBlock(prose);
      afterBlock = false;
    }
    const held = isEnd ? 0 : Math.max(partialOpenTagLength(prose), fences.heldLength(prose));
    const ready = prose.slice(0, prose.length - held);
    prose = prose.slice(ready.length);
    emitText(ready, isEnd, out);
  };

  const readBlock = (chunk: string, out: A2uiStreamPart[]): string => {
    const start = blockLength;
    const end = scanner.scan(chunk);
    // The end of an open block may be the start of its closing tag, which does not count.
    const length = end === -1 ? start + chunk.length - A2UI_BLOCK_CLOSE_TAG.length + 1 : end;
    if (length > maxBlockLength) return rejectLength(out);
    if (end === -1) {
      keep(chunk);
      return '';
    }
    // Only the part of this block, because one chunk can hold many blocks.
    const last = chunk.slice(0, Math.max(0, end - start));
    const source = [...block, last].join('').slice(0, end);
    const rest = chunk.slice(Math.max(0, end - start + A2UI_BLOCK_CLOSE_TAG.length));
    leaveBlock();
    try {
      emitMessages(format.compile(source), out);
    } catch (cause) {
      reject(errorOf(cause), out);
    }
    return rest;
  };

  const keep = (chunk: string): void => {
    block.push(chunk);
    blockLength += chunk.length;
  };

  const leaveBlock = (): void => {
    block = [];
    blockLength = 0;
    inBlock = false;
    afterBlock = true;
  };

  const read = (chunk: string, out: A2uiStreamPart[]): void => {
    let rest = chunk;
    while (rest.length > 0) rest = inBlock ? readBlock(rest, out) : readProse(rest, out);
  };

  const closeWrapped = (out: A2uiStreamPart[]): void => {
    if (inBlock) {
      leaveBlock();
      reject(truncation('The response ended inside an <a2ui> block.'), out);
      return;
    }
    flushProse(true, out);
  };

  const closeUnwrapped = (out: A2uiStreamPart[]): void => {
    inBlock = false;
    const response = block.join('');
    const source = stripMarkdownFences(response);
    const isFenceOpen = hasOpenFence(response);
    if (source.length === 0 && !isFenceOpen) return;
    if (isFenceOpen || format.isComplete?.(source) === false) {
      reject(truncation('The response ended before the A2UI source was complete.'), out);
      return;
    }
    try {
      emitMessages(format.compile(source), out);
    } catch (cause) {
      const error = errorOf(cause);
      // Without `isComplete`, a parse error is the only sign that the response stopped early.
      const isCut = error.category === 'parse' && format.isComplete === undefined;
      reject(isCut ? truncation(error.message, error) : error, out);
    }
  };

  return {
    get isInBlock(): boolean {
      return inBlock;
    },
    get store(): A2uiSurfaceStore {
      return store;
    },
    feed(chunk) {
      if (closed) {
        throw createError('parse', 'Cannot feed a closed A2UI stream.', {
          code: 'A2UI_STREAM_CLOSED',
        });
      }
      const out: A2uiStreamPart[] = [];
      if (ignoresRest) return out;
      if (wrapped) {
        read(chunk, out);
        return out;
      }
      keep(chunk);
      if (blockLength > maxBlockLength) rejectLength(out);
      return out;
    },
    close() {
      if (closed) return [];
      closed = true;
      const out: A2uiStreamPart[] = [];
      if (ignoresRest) return out;
      if (wrapped) closeWrapped(out);
      else closeUnwrapped(out);
      return out;
    },
  };
}
