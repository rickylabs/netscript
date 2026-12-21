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
}

/** Hosts can inject their own agent and configured model references. */
export interface ChatStreamCollaborators {
  readonly createAssistantAgent: () => AgentLoop;
  readonly chatModelId?: (ref: string) => string;
  readonly defaultModel: string;
  readonly models?: readonly string[];
}

const MAX_BODY_BYTES = 64 * 1024;
const MODULE_ERROR =
  'Check ai/agents/assistant.ts, ai/ai.ts and ai/models.ts. Run "netscript plugin ai sync" to rebuild the generated registries.';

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

async function resolveChatCollaborators(): Promise<ChatStreamCollaborators> {
  const root = await findProjectRoot();
  // Check the resolved paths before loading the assistant and its composition root.
  const [assistant, barrel] = await Promise.all(
    ['agents/assistant.ts', 'ai.ts', 'models.ts'].map(async (name) => {
      const path = await Deno.realPath(join(root, 'ai', name));
      const local = relative(root, path);
      if (isAbsolute(local) || !local.startsWith('ai' + sep)) {
        throw new Error('AI module is outside the project AI directory.');
      }
      return pathToFileURL(path).href;
    }),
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
  };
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
      return { message: { role: 'user', text: text.trim() }, model: turn.model?.trim() };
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
}): AsyncGenerator<AgentChunk> {
  const { collaborators, signal } = input;
  // This starter binds one provider. Do not strip a different provider's prefix and
  // inadvertently forward its model ID to the default client.
  const provider = collaborators.defaultModel.split(':', 1)[0];
  const model = input.model && input.model.startsWith(provider + ':') &&
      collaborators.models?.includes(input.model)
    ? input.model
    : collaborators.defaultModel;
  if (signal.aborted) return;
  const loop = collaborators.createAssistantAgent();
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
        const resolved = collaborators ?? await resolveChatCollaborators();
        ready = true;
        for await (
          const chunk of streamChat({
            message: turn.message.text,
            model: turn.model,
            collaborators: resolved,
            signal: abort.signal,
          })
        ) {
          if (abort.signal.aborted) break;
          if (chunk.type === 'error') throw chunk.error;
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
