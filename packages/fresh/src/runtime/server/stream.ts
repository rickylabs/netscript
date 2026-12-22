/**
 * Streaming HTML renderer for Fresh pages using Preact's renderToReadableStream.
 *
 * Provides progressive HTML delivery via Suspense boundaries, enabling
 * Partial Streaming Rendering (PSR) where shell HTML is sent immediately
 * and deferred regions stream in as their data resolves.
 *
 * @module
 */

import { renderToReadableStream } from 'preact-render-to-string/stream';
import { render as renderToString } from 'preact-render-to-string';
import type { VNode } from 'preact';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Renderable Preact tree accepted by Fresh streaming helpers.
 */
export type StreamingRenderable = object;

/** Readable stream returned by the Preact streaming renderer. */
export interface StreamingRenderStream extends ReadableStream<Uint8Array> {
  /** Resolves when all renderer boundaries have completed. */
  readonly allReady: Promise<void>;
}

/** Renderer port used by `renderToStream` to create an HTML byte stream. */
export type StreamingRenderer = (
  vnode: StreamingRenderable,
  context?: Record<string, unknown>,
) => StreamingRenderStream;

/**
 * Options for streaming HTML rendering.
 */
export interface StreamRenderOptions {
  /** AbortSignal to cancel the stream. */
  signal?: AbortSignal;
  /** Preact context object passed to `renderToReadableStream`. */
  context?: Record<string, unknown>;
  /** Renderer implementation used to create the underlying HTML stream. */
  renderer?: StreamingRenderer;
  /** Called when all Suspense boundaries have resolved. */
  onAllReady?: () => void;
  /** Called when a stream-level error occurs. */
  onError?: (error: unknown) => void;
  /** Custom response headers merged onto defaults. */
  headers?: Record<string, string>;
  /** HTTP status code (default: 200). */
  status?: number;
}

/**
 * Result of a streaming render operation.
 */
export interface StreamRenderResult {
  /** The readable stream of HTML chunks (UTF-8). */
  stream: ReadableStream<Uint8Array>;
  /**
   * Promise that resolves once every Suspense boundary in the tree has
   * settled.  Useful for tests or for deciding when to close a connection.
   */
  allReady: Promise<void>;
}

/** Deferred HTML chunk rendered into a shell slot. */
export interface IncrementalStreamChunk {
  /** DOM slot id that receives the rendered chunk. */
  slotId: string;
  /** Render function that produces replacement HTML for the slot. */
  render: () => Promise<string>;
}

// The consumer may already hold the response lock. Only cancel through the
// reader we own, or directly on the renderer before the first pull.
function forwardStream(
  source: StreamingRenderStream,
  options: StreamRenderOptions,
  producer?: AbortController,
): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let stopped = false;
  const { signal } = options;
  let destination: ReadableStreamDefaultController<Uint8Array>;

  function detach() {
    stopped = true;
    signal?.removeEventListener('abort', abort);
  }

  async function cancel(reason: unknown) {
    detach();
    producer?.abort(reason);
    try {
      if (reader) await reader.cancel(reason);
      else await source.cancel(reason);
    } finally {
      reader?.releaseLock();
    }
  }

  function abort() {
    destination.close();
    void cancel(signal?.reason).catch((error) => options.onError?.(error));
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      destination = controller;
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
    },
    async pull(controller) {
      reader ??= source.getReader();
      try {
        const result = await reader.read();
        if (stopped) return;
        if (!result.done) {
          controller.enqueue(result.value);
          return;
        }
        detach();
        reader.releaseLock();
        controller.close();
      } catch (error) {
        if (stopped) return;
        detach();
        reader.releaseLock();
        throw error;
      }
    },
    cancel,
  }, { highWaterMark: 0 });
}

// ============================================================================
// STREAMING RENDERER
// ============================================================================

/**
 * Render a Preact VNode tree to a `ReadableStream` with Suspense streaming.
 *
 * Components wrapped in `<Suspense>` boundaries will have their fallback
 * HTML sent in the initial shell.  Once each boundary resolves the
 * replacement HTML is streamed in-band.
 *
 * @example
 * ```tsx
 * import { renderToStream } from '@netscript/fresh/server';
 *
 * const App = () => <main>Hello</main>;
 *
 * const { stream, allReady } = await renderToStream(<App />);
 * await allReady; // optional — wait until fully flushed
 * ```
 */
export function renderToStream(
  vnode: StreamingRenderable,
  options: StreamRenderOptions = {},
): StreamRenderResult {
  const producer = options.renderer ? undefined : new AbortController();
  const onError = (error: unknown) => {
    if (!producer?.signal.aborted) (options.onError ?? console.error)(error);
  };
  const source = options.renderer
    ? options.renderer(vnode, options.context)
    : renderToReadableStream(
      vnode as VNode,
      { signal: producer?.signal, onError },
      options.context,
    );
  const allReady = source.allReady.then(() => {
    if (!producer?.signal.aborted && !options.signal?.aborted) options.onAllReady?.();
  });
  const stream = producer || options.signal ? forwardStream(source, options, producer) : source;
  return { stream, allReady };
}

// ============================================================================
// RESPONSE FACTORY
// ============================================================================

/** Default headers applied to every streaming response. */
const STREAMING_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'Transfer-Encoding': 'chunked',
  'Cache-Control': 'no-transform',
  'X-Content-Type-Options': 'nosniff',
};

/**
 * Create a streaming HTTP `Response` from a Preact VNode tree.
 *
 * This is the high-level API for route handlers that want progressive
 * HTML delivery.  The response body is a `ReadableStream` of UTF-8 HTML
 * chunks.
 *
 * @example
 * ```tsx
 * import { createStreamingResponse } from '@netscript/fresh/server';
 *
 * const App = () => <main>Hello</main>;
 *
 * export const handler = {
 *   async GET() {
 *     return await createStreamingResponse(<App />);
 *   },
 * };
 * ```
 */
export function createStreamingResponse(
  vnode: StreamingRenderable,
  options: StreamRenderOptions = {},
): Response {
  const { stream } = renderToStream(vnode, options);

  const headers = new Headers({
    ...STREAMING_HEADERS,
    ...options.headers,
  });

  return new Response(stream, {
    status: options.status ?? 200,
    headers,
  });
}

function encodeHtmlChunk(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function createPatchScript(slotId: string, templateId: string): string {
  return `<script>(function(){const root=document.getElementById(${
    JSON.stringify(slotId)
  });const tpl=document.getElementById(${
    JSON.stringify(templateId)
  });if(!root||!tpl){return;}root.replaceChildren(tpl.content.cloneNode(true));for(const stale of root.querySelectorAll('script')){const next=document.createElement('script');for(const attr of stale.getAttributeNames()){const value=stale.getAttribute(attr);if(value!==null){next.setAttribute(attr,value);}}next.textContent=stale.textContent;stale.replaceWith(next);}tpl.remove();})();</script>`;
}

type SettledIncrementalChunk =
  | { ok: true; index: number; chunk: IncrementalStreamChunk; html: string }
  | { ok: false; index: number; chunk: IncrementalStreamChunk; error: unknown };

async function* settleChunks(
  chunks: IncrementalStreamChunk[],
  onError?: (error: unknown) => void,
): AsyncGenerator<string> {
  const pending = new Map<number, Promise<SettledIncrementalChunk>>(
    chunks.map((chunk, index) => [
      index,
      Promise.resolve().then(() => chunk.render()).then(
        (html): SettledIncrementalChunk => ({ ok: true, index, chunk, html }),
        (error): SettledIncrementalChunk => ({ ok: false, index, chunk, error }),
      ),
    ]),
  );

  while (pending.size > 0) {
    const next = await Promise.race(pending.values());
    pending.delete(next.index);
    if (!next.ok) {
      onError?.(next.error);
      continue;
    }

    const templateId = `ns-stream-template-${next.index}`;
    yield `<template id="${templateId}">${next.html}</template>${
      createPatchScript(next.chunk.slotId, templateId)
    }`;
  }
}

/** Create a streaming response that patches resolved chunks into a rendered shell. */
export function createIncrementalStreamingResponse(
  shell: StreamingRenderable,
  chunks: IncrementalStreamChunk[],
  options: StreamRenderOptions = {},
): Response {
  const headers = new Headers({
    ...STREAMING_HEADERS,
    ...options.headers,
  });

  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encodeHtmlChunk(renderToString(shell as VNode)));

      void (async () => {
        try {
          for await (const chunk of settleChunks(chunks, options.onError)) {
            if (closed || options.signal?.aborted) break;
            controller.enqueue(encodeHtmlChunk(chunk));
          }

          if (!closed) {
            closed = true;
            controller.close();
            if (!options.signal?.aborted) options.onAllReady?.();
          }
        } catch (error) {
          options.onError?.(error);
          if (!closed) {
            closed = true;
            controller.error(error);
          }
        }
      })();
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    status: options.status ?? 200,
    headers,
  });
}
