/**
 * Gives an agent loop a screen.
 *
 * @module
 */

import type { AgentLoop } from '../../../agent/loop.ts';
import type { AgentLoopState } from '../../../agent/state.ts';
import type { AgentChunk } from '../../../contracts/chunk.ts';
import type { AgentLoopInput, AgentLoopOptions, AgentLoopPort } from '../../../ports/agent-loop.ts';
import { type A2uiSurfaceStore, createA2uiSurfaceStore } from '../../application/surface-store.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import {
  type A2uiResponseStream,
  type A2uiStreamPart,
  createResponseStream,
} from '../../inference/application/stream.ts';
import { A2uiInferenceError, createInferenceError } from '../../inference/domain/errors.ts';
import type { A2uiInferenceFormat } from '../../inference/domain/format.ts';
import { orAbort } from './abort.ts';
import { type BlockWriter, createBlockWriter, createMacroBlockWriter } from './block-writer.ts';
import { completeChunk, rejectedChunk } from './chunks.ts';
import { negotiateA2uiCatalogs } from './negotiate.ts';
import type { A2uiOutputMacros, A2uiOutputOptions } from './options.ts';

/** How a run answers. */
type Plan =
  | { readonly kind: 'chunks'; readonly state: AgentLoopState; readonly chunks: AgentChunk[] }
  | { readonly kind: 'text' }
  | {
    readonly kind: 'a2ui';
    readonly format: A2uiInferenceFormat;
    readonly snippet: string;
    readonly writer: BlockWriter;
  };

function isAgentLoop(loop: AgentLoopPort): loop is AgentLoop {
  return 'stop' in loop && typeof loop.stop === 'function' && 'state' in loop;
}

function assertMacroOptions(
  { expander }: A2uiOutputMacros,
  { catalogs, surfaces }: A2uiOutputOptions,
): void {
  if (!surfaces) throw new TypeError('"macros" needs "surfaces", the store of the conversation.');
  const offered = new Set(catalogs.map(({ catalogId }) => catalogId));
  const base = new Set(expander.baseCatalogs.map(({ catalogId }) => catalogId));
  if (offered.symmetricDifference(base).size > 0) {
    throw new TypeError('With "macros", "catalogs" must be the base catalogs of the expander.');
  }
}

/** Ends a run with an error whose details stay in `cause`. */
function failed(error: string, cause: unknown): Plan {
  return {
    kind: 'chunks',
    state: 'errored',
    chunks: [{ type: 'error', error, cause }, { type: 'done' }],
  };
}

/**
 * Lets an agent answer with A2UI surfaces, for one request.
 *
 * The wrapper adds the prompt of the format, takes the blocks out of the text and emits an
 * `a2ui-message` chunk for each message that passes the checks. It passes the run through
 * unchanged when the renderer supports none of the catalogs, so a client without A2UI gets text.
 *
 * @example Answer in Express when the renderer supports it
 * ```ts
 * import { BASIC_CATALOG_DEFINITION, readRendererCapabilities } from '@netscript/ai/a2ui';
 * import { withA2uiOutput } from '@netscript/ai/a2ui/agent';
 * import { createExpressInferenceFormat } from '@netscript/ai/a2ui/express';
 * import type { AgentLoop } from '@netscript/ai/agent';
 *
 * declare const agent: AgentLoop;
 * declare const metadata: Record<string, unknown>;
 *
 * const loop = withA2uiOutput(agent, {
 *   catalogs: [BASIC_CATALOG_DEFINITION],
 *   format: createExpressInferenceFormat,
 *   capabilities: readRendererCapabilities(metadata),
 * });
 * for await (
 *   const chunk of loop.run({
 *     model: 'anthropic:claude-sonnet-5-5',
 *     messages: [{ role: 'user', content: 'Show my order.' }],
 *   })
 * ) {
 *   if (chunk.type === 'a2ui-message') console.log(chunk.surfaceId);
 * }
 * ```
 */
export function withA2uiOutput(loop: AgentLoop, options: A2uiOutputOptions): AgentLoop;
/** Lets a custom agent loop answer with A2UI surfaces, for one request. */
export function withA2uiOutput(loop: AgentLoopPort, options: A2uiOutputOptions): AgentLoopPort;
export function withA2uiOutput(loop: AgentLoopPort, options: A2uiOutputOptions): AgentLoopPort {
  const { macros, route } = options;
  if (macros) assertMacroOptions(macros, options);
  const catalogs = negotiateA2uiCatalogs(options.capabilities, options.catalogs);
  // A macro may use any base catalog, so the renderer has to support all of them.
  const isActive = macros
    ? catalogs.length === options.catalogs.length && catalogs.length > 0
    : catalogs.length > 0;

  let controller: AbortController | undefined;
  /** The state while the wrapper itself works. Otherwise the state of the loop counts. */
  let ownState: AgentLoopState | undefined;

  const answerFromRoute = async (
    input: AgentLoopInput,
    store: A2uiSurfaceStore,
    signal: AbortSignal,
  ): Promise<Plan | undefined> => {
    if (!route) return undefined;
    const outcome = await orAbort(route(input, { catalogs, signal }), signal);
    if (outcome.kind === 'text') return { kind: 'text' };
    if (outcome.kind !== 'surface') return undefined;
    const { screen, messages } = outcome;
    const chunks = await createBlockWriter(store, catalogs).write(messages, signal);
    return {
      kind: 'chunks',
      state: 'done',
      chunks: [
        ...chunks,
        completeChunk(messages),
        // The transcript names the screen. Its values stay out, because the model reads this.
        {
          type: 'message',
          message: { role: 'assistant', content: `Showed the screen "${screen}".` },
        },
        { type: 'done' },
      ],
    };
  };

  const macroWriter = async (
    { expander, context }: A2uiOutputMacros,
    visibleCatalogs: readonly A2uiCatalogDefinition[],
    input: AgentLoopInput,
    store: A2uiSurfaceStore,
    signal: AbortSignal,
  ): Promise<BlockWriter> => {
    const caller = await orAbort(context(input), signal);
    if (!caller?.principal?.id) throw new TypeError('The run has no authenticated principal.');
    return createMacroBlockWriter({ store, expander, visibleCatalogs, context: caller });
  };

  const plan = async (input: AgentLoopInput, signal: AbortSignal): Promise<Plan> => {
    const store = options.surfaces ?? createA2uiSurfaceStore({ catalogs });
    let step = 'The A2UI route failed.';
    try {
      signal.throwIfAborted();
      const routed = await answerFromRoute(input, store, signal);
      if (routed) return routed;
      step = 'The A2UI output could not be prepared.';
      const visible = macros?.expander.transformCatalogs(macros.expander.baseCatalogs) ?? catalogs;
      const format = options.format(visible);
      const snippet = format.promptSnippet();
      // A format has nothing to say when no screen fits the catalogs of the renderer.
      if (snippet.length === 0) return { kind: 'text' };
      const writer = macros
        ? await macroWriter(macros, visible, input, store, signal)
        : createBlockWriter(store, catalogs);
      return { kind: 'a2ui', format, snippet, writer };
    } catch (cause) {
      if (!signal.aborted) return failed(step, cause);
      return { kind: 'chunks', state: 'aborted', chunks: [{ type: 'done' }] };
    }
  };

  /** Writes the parts of one chunk of text. An abort ends it between two blocks. */
  async function* write(
    parts: readonly A2uiStreamPart[],
    writer: BlockWriter,
    signal: AbortSignal,
  ): AsyncGenerator<AgentChunk> {
    for (const part of parts) {
      if (signal.aborted) return;
      if (part.type === 'text') {
        yield { type: 'text', delta: part.text };
        continue;
      }
      try {
        if (part.type === 'error') throw part.error;
        const chunks = await writer.write(part.messages, signal);
        yield* chunks;
        yield completeChunk(chunks.map(({ message }) => message));
      } catch (cause) {
        if (signal.aborted) return;
        if (!(cause instanceof A2uiInferenceError)) throw cause;
        options.onRejectedBlock?.(cause);
        yield rejectedChunk(cause);
      }
    }
  }

  async function* runWithOutput(
    { format, snippet, writer }: Extract<Plan, { kind: 'a2ui' }>,
    input: AgentLoopInput,
    runOptions: AgentLoopOptions & { readonly signal: AbortSignal },
  ): AsyncGenerator<AgentChunk> {
    const { signal } = runOptions;
    const { maxBlockLength } = options;
    const open = (): A2uiResponseStream =>
      createResponseStream({
        format,
        apply: false,
        afterRejectedBlock: 'continue',
        ...(maxBlockLength !== undefined ? { maxBlockLength } : {}),
      }, createInferenceError);

    let stream: A2uiResponseStream | undefined;
    let isAnnounced = false;
    const system = input.system ? `${input.system}\n\n${snippet}` : snippet;
    for await (const chunk of loop.run({ ...input, system }, runOptions)) {
      if (chunk.type === 'text') {
        if (signal.aborted) continue;
        stream ??= open();
        let hasEnded = false;
        for await (const written of write(stream.feed(chunk.delta), writer, signal)) {
          hasEnded ||= written.type === 'a2ui-stream-status';
          yield written;
        }
        if (signal.aborted) continue;
        if (hasEnded) isAnnounced = false;
        if (stream.isInBlock && !isAnnounced) {
          isAnnounced = true;
          yield { type: 'a2ui-stream-status', status: 'streaming', isFinal: false };
        } else if (!stream.isInBlock && isAnnounced) {
          // An empty block ends without a message.
          isAnnounced = false;
          yield completeChunk([]);
        }
        continue;
      }
      if (stream && ['message', 'error', 'done'].includes(chunk.type)) {
        yield* write(stream.close(), writer, signal);
        stream = undefined;
        isAnnounced = false;
      }
      yield chunk;
    }
    if (stream) yield* write(stream.close(), writer, signal);
  }

  async function* run(
    input: AgentLoopInput,
    runOptions?: AgentLoopOptions,
  ): AsyncGenerator<AgentChunk> {
    ownState = undefined;
    if (!isActive) {
      yield* loop.run(input, runOptions);
      return;
    }
    const current = new AbortController();
    controller = current;
    const signal = runOptions?.signal
      ? AbortSignal.any([runOptions.signal, current.signal])
      : current.signal;
    ownState = 'running';
    try {
      const planned = await plan(input, signal);
      if (planned.kind === 'chunks') {
        for (const chunk of planned.chunks) {
          // The surfaces hold the whole screen by now, so the client gets all of it.
          if (chunk.type === 'done') {
            ownState = signal.aborted && planned.state === 'done' ? 'aborted' : planned.state;
          }
          yield chunk;
        }
        return;
      }
      ownState = undefined;
      const inner = { ...runOptions, signal };
      if (planned.kind === 'text') yield* loop.run(input, inner);
      else yield* runWithOutput(planned, input, inner);
    } finally {
      if (ownState === 'running') ownState = 'aborted';
      if (controller === current) controller = undefined;
    }
  }

  if (!isAgentLoop(loop)) return { run };
  const output: AgentLoop = {
    get state(): AgentLoopState {
      return ownState ?? loop.state;
    },
    run,
    stop(): void {
      controller?.abort(new DOMException('Agent loop stopped.', 'AbortError'));
      loop.stop();
    },
  };
  return output;
}
