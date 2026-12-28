/**
 * Type-checked source stub for the generated in-process AI chat stream API route.
 *
 * @module
 */

import { defineStub, type StubSource } from '@netscript/plugin/adapter';

/** App-owned POST route with bounded input and cancellation on stream disconnect. */
export const chatStreamRouteStub: StubSource<never> = defineStub({
  source: `/**
 * App-owned single-turn POST /api/ai/chat-stream. This starter is unauthenticated.
 * Verify the session before calling handleChatRequest in a public deployment.
 */
import type { A2uiRendererCapabilities } from '@netscript/ai/a2ui';
import type { A2uiOutputOptions } from '@netscript/ai/a2ui/agent';
import type { AgentLoop } from '@netscript/ai/agent';
import type { AgentChunk } from '@netscript/ai/contracts';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Minimal Fresh route context. */
export interface ChatStreamRouteContext {
  readonly req: Request;
}

/** Each request supplies one user message, without a client transcript. */
export interface ChatTurnRequest {
  readonly message: { readonly role: 'user'; readonly text: string };
  readonly model?: string;
  /** What the A2UI renderer of the client supports. Without it, the answer is text. */
  readonly a2ui?: A2uiRendererCapabilities;
  /** Name of the screen that asks. The client chooses it, so it proves nothing. */
  readonly screen?: string;
}

/** What ai/a2ui.ts receives. The body of the request is already read. */
export interface A2uiOutputRequest {
  readonly request: Request;
  readonly screen?: string;
}

/** The options of ai/a2ui.ts. The route adds what the renderer supports. */
export type ChatA2uiOutput = Omit<A2uiOutputOptions, 'capabilities'>;

/** Exported by the optional module ai/a2ui.ts. Return undefined to answer with text. */
export type ResolveA2uiOutput = (
  input: A2uiOutputRequest,
) => ChatA2uiOutput | undefined | Promise<ChatA2uiOutput | undefined>;

/** Hosts can inject their own agent and configured model references. */
export interface ChatStreamCollaborators {
  readonly createAssistantAgent: () => AgentLoop;
  readonly chatModelId?: (ref: string) => string;
  readonly defaultModel: string;
  readonly models?: readonly string[];
  readonly resolveA2uiOutput?: ResolveA2uiOutput;
}

const MAX_SCREEN_LENGTH = 128;
const MAX_BODY_BYTES = 64 * 1024;
const MODULE_ERROR =
  'Check ai/agents/assistant.ts, ai/ai.ts, ai/models.ts and ai/a2ui.ts. Run "netscript plugin ai sync" to rebuild the generated registries.';

async function findProjectRoot(): Promise<string> {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (true) {
    for (const marker of ['netscript.config.ts', 'appsettings.json']) {
      try {
        await Deno.stat(join(dir, marker));
        return await Deno.realPath(dir);
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
    }
    const parent = dirname(dir);
    if (dir === parent) throw new Error('Cannot locate the NetScript project.');
    dir = parent;
  }
}

async function resolveAiModule(root: string, name: string): Promise<string> {
  const path = await Deno.realPath(join(root, 'ai', name));
  const local = relative(root, path);
  if (isAbsolute(local) || !local.startsWith('ai' + sep)) {
    throw new Error('AI module is outside the project AI directory.');
  }
  return pathToFileURL(path).href;
}

/** Loads ai/a2ui.ts. A project without this file answers with text. */
async function loadA2uiOutput(root: string): Promise<ResolveA2uiOutput | undefined> {
  let module: string;
  try {
    module = await resolveAiModule(root, 'a2ui.ts');
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
  const { resolveA2uiOutput } = await import(/* @vite-ignore */ module);
  if (typeof resolveA2uiOutput !== 'function') {
    throw new Error('ai/a2ui.ts must export the function resolveA2uiOutput.');
  }
  return resolveA2uiOutput;
}

async function resolveChatCollaborators(usesA2ui: boolean): Promise<ChatStreamCollaborators> {
  const root = await findProjectRoot();
  // Check the resolved paths before loading the assistant and its composition root.
  const [assistant, barrel] = await Promise.all(
    ['agents/assistant.ts', 'ai.ts', 'models.ts'].map((name) => resolveAiModule(root, name)),
  );
  const agent = await import(/* @vite-ignore */ assistant);
  const config = await import(/* @vite-ignore */ barrel);
  const models = Object.values(config.AI_MODELS as Record<string, string>);
  if (
    typeof agent.createAssistantAgent !== 'function' ||
    typeof config.DEFAULT_CHAT_MODEL !== 'string' || !models.includes(config.DEFAULT_CHAT_MODEL)
  ) {
    throw new Error('Check the assistant factory and the default chat model.');
  }
  return {
    createAssistantAgent: agent.createAssistantAgent,
    chatModelId: config.chatModelId,
    defaultModel: config.DEFAULT_CHAT_MODEL,
    models,
    resolveA2uiOutput: usesA2ui ? await loadA2uiOutput(root) : undefined,
  };
}

/** Reads the optional A2UI fields, or returns undefined when one of them is invalid. */
async function readA2uiFields(
  turn: { readonly a2ui?: unknown; readonly screen?: unknown },
): Promise<Pick<ChatTurnRequest, 'a2ui' | 'screen'> | undefined> {
  const { a2ui, screen } = turn;
  if (
    screen !== undefined &&
    (typeof screen !== 'string' || screen.length === 0 || screen.length > MAX_SCREEN_LENGTH)
  ) return undefined;
  if (a2ui === undefined) return { screen };
  const { rendererCapabilitiesSchema } = await import('@netscript/ai/a2ui');
  const result = await rendererCapabilitiesSchema['~standard'].validate(a2ui);
  if (result.issues) return undefined;
  // The catalogs of the server count, so the inline catalogs of the client are left out.
  const { supportedCatalogIds } = result.value['1.0'];
  return { a2ui: { '1.0': { supportedCatalogIds } }, screen };
}

async function readTurn(request: Request): Promise<ChatTurnRequest | Response> {
  const tooLarge = () =>
    Response.json({ error: 'Chat requests must fit in 64 KiB.' }, { status: 413 });
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return tooLarge();
  const reader = request.body?.getReader();
  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  try {
    while (reader) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (length + chunk.value.byteLength > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return tooLarge();
      }
      bytes.set(chunk.value, length);
      length += chunk.value.byteLength;
    }
    const turn = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
    const text = turn?.message?.text;
    if (
      turn?.message?.role === 'user' && typeof text === 'string' && text.trim() &&
      (turn.model === undefined || (typeof turn.model === 'string' && turn.model.trim()))
    ) {
      const fields = await readA2uiFields(turn);
      if (!fields) {
        return Response.json({ error: 'Send valid "a2ui" and "screen" values.' }, { status: 400 });
      }
      return { message: { role: 'user', text: text.trim() }, model: turn.model?.trim(), ...fields };
    }
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  } finally {
    reader?.releaseLock();
  }
  return Response.json({ error: 'Send a user message with nonempty text.' }, { status: 400 });
}

/** Stream a single prompt with a server-configured model. */
export async function* streamChat(input: {
  readonly message: string;
  readonly model?: string;
  readonly signal: AbortSignal;
  readonly collaborators: ChatStreamCollaborators;
  readonly a2ui?: A2uiOutputOptions;
}): AsyncGenerator<AgentChunk> {
  const { collaborators, signal, a2ui } = input;
  // This starter binds one provider. Do not strip a different provider's prefix and
  // inadvertently forward its model ID to the default client.
  const provider = collaborators.defaultModel.split(':', 1)[0];
  const model = input.model && input.model.startsWith(provider + ':') &&
      collaborators.models?.includes(input.model)
    ? input.model
    : collaborators.defaultModel;
  if (signal.aborted) return;
  const agent = collaborators.createAssistantAgent();
  const loop = a2ui
    ? (await import('@netscript/ai/a2ui/agent')).withA2uiOutput(agent, a2ui)
    : agent;
  // An abort during the import has no listener yet.
  if (signal.aborted) return;
  const stop = () => loop.stop();
  signal.addEventListener('abort', stop, { once: true });
  try {
    yield* loop.run({
      model: collaborators.chatModelId?.(model) ?? model.slice(model.indexOf(':') + 1),
      messages: [{ role: 'user', content: input.message }],
      system: 'You are the assistant. Be concise and precise.',
    }, { signal });
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/** Validate the byte limit and user message before loading any AI modules. */
export async function handleChatRequest(
  request: Request,
  collaborators?: ChatStreamCollaborators,
): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Send a POST request.' }, {
      status: 405,
      headers: { allow: 'POST' },
    });
  }
  const turn = await readTurn(request);
  if (turn instanceof Response) return turn;
  const encoder = new TextEncoder();
  const abort = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: unknown) => {
        if (!abort.signal.aborted) {
          controller.enqueue(encoder.encode('data: ' + JSON.stringify(payload) + '\\n\\n'));
        }
      };
      let ready = false;
      try {
        const { a2ui, screen } = turn;
        const resolved = collaborators ?? await resolveChatCollaborators(a2ui !== undefined);
        ready = true;
        const output = a2ui && await resolved.resolveA2uiOutput?.({ request, screen });
        for await (
          const chunk of streamChat({
            message: turn.message.text,
            model: turn.model,
            collaborators: resolved,
            signal: abort.signal,
            a2ui: output && { ...output, capabilities: a2ui },
          })
        ) {
          if (abort.signal.aborted) break;
          if (chunk.type === 'error') throw new Error(chunk.error, { cause: chunk.cause });
          // The text of this message holds the A2UI source, which a client must not show.
          if (output && chunk.type === 'message') continue;
          send(chunk);
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          console.error('AI chat failed', error);
          send({
            type: 'error',
            error: ready ? 'Chat failed. Check the server logs.' : MODULE_ERROR,
          });
          send({ type: 'done' });
        }
      } finally {
        if (!abort.signal.aborted) controller.close();
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-content-type-options': 'nosniff',
    },
  });
}

/** Fresh route handler. */
export function handler(input: Request | ChatStreamRouteContext): Promise<Response> {
  return handleChatRequest(input instanceof Request ? input : input.req);
}
`,
  tokens: [],
});
