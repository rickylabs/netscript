/**
 * Type-checked source stub for the generated in-process AI chat stream API route.
 *
 * @module
 */

import { defineStub, type StubSource } from '@netscript/plugin/adapter';

/**
 * Single canonical app-owned in-process AI stream route serving `POST /api/ai/chat-stream`.
 *
 * Runs the workspace's in-process `@netscript/ai` agent loop directly inside the app server
 * (no HTTP gateway hop, no streams dependency required, and no outbound request derived from
 * incoming request headers), streams `AgentChunk` events as Server-Sent Events, binds the
 * `/v1/ai` contract router, and propagates `request.signal` into `loop.stop()` for cancellation.
 */
export const chatStreamRouteStub: StubSource<never> = defineStub({
  source: `/**
 * App-owned, in-process AI chat stream route serving POST /api/ai/chat-stream.
 *
 * Runs the workspace agent loop directly inside the Fresh server (no HTTP forwarding and no
 * external streams service required), streams AgentChunk SSE frames to ChatIsland, and threads
 * request.signal into loop.stop() so client cancellation stops generation cleanly.
 */

import { type AiRuntime, createAiRuntime } from '@netscript/ai';
import { type AgentLoop, createAgentLoop, slidingWindowHistory } from '@netscript/ai/agent';
import type { AgentChunk } from '@netscript/ai/contracts';
import {
  aiContractV1,
  type AiRouterImplementation,
  createAiRouter,
} from '@netscript/plugin-ai-core';

/** Minimal Fresh 2 route handler context for /api/ai/chat-stream. */
export interface ChatStreamRouteContext {
  /** Incoming HTTP request. */
  readonly req: Request;
}

/** Shared request payload accepted by POST /api/ai/chat-stream and sent by ChatIsland. */
export interface ChatTurnRequest {
  /** Stable conversation session identifier (defaults to \`'default'\`). */
  readonly sessionId: string;
  /** User prompt for this turn; any extra client transcript fields are ignored. */
  readonly message: {
    readonly role: 'user';
    readonly text: string;
  };
  /** Optional \`provider:model-id\` override; defaults to \`DEFAULT_CHAT_MODEL\`. */
  readonly model?: string;
}

/** Optional collaborators injected by tests or custom host wrappers. */
export interface ChatStreamCollaborators {
  readonly createAssistantAgent?: () => AgentLoop;
  readonly ai?: () => AiRuntime;
  readonly chatModelId?: (ref?: string) => string;
  readonly defaultModel?: string;
}

type AiRequestContext = {
  readonly request: Request;
};

interface ResolvedAiCollaborators {
  readonly createAssistantAgent: () => AgentLoop;
  readonly ai: () => AiRuntime;
  readonly chatModelId: (ref?: string) => string;
  readonly defaultModel: string;
}

const FALLBACK_CHAT_MODEL = 'anthropic:claude-sonnet-5-5';

const capabilities = {
  pluginName: '@netscript/plugin-ai',
  contractVersions: ['v1'],
  routeGroups: ['ai'],
  capabilities: ['chat', 'models', 'tools', 'embeddings', 'transcription'],
} as const;

let cachedAiDirectoryUrl: URL | null | undefined;
let fallbackRuntime: AiRuntime | undefined;

function defaultChatModelId(ref: string = FALLBACK_CHAT_MODEL): string {
  return ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref;
}

function defaultProviderId(ref: string): string {
  return ref.includes(':') ? ref.slice(0, ref.indexOf(':')) : 'anthropic';
}

function mutableContent<T>(content: string | readonly T[]): string | T[] {
  return typeof content === 'string' ? content : [...content];
}

function directoryUrlFromFsPath(fsPath: string): URL {
  const normalized = fsPath.replaceAll('\\\\', '/').replace(/\\/+$/, '');
  const prefix = normalized.startsWith('/') ? 'file://' : 'file:///';
  const encoded = normalized
    .split('/')
    .map((segment, index) =>
      index === 0 && /^[A-Za-z]:$/.test(segment) ? segment : encodeURIComponent(segment)
    )
    .join('/');
  return new URL(\`\${prefix}\${encoded}/\`);
}

async function urlExists(url: URL): Promise<boolean> {
  try {
    await Deno.stat(url);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

async function findAiDirectoryUrl(): Promise<URL | undefined> {
  if (cachedAiDirectoryUrl !== undefined) {
    return cachedAiDirectoryUrl ?? undefined;
  }
  const startDirs: URL[] = [];
  try {
    const moduleUrl = new URL(import.meta.url);
    if (moduleUrl.protocol === 'file:') {
      startDirs.push(new URL('./', moduleUrl));
    }
  } catch {
    // Non-file module URL (for example data: URLs in tests).
  }
  try {
    startDirs.push(directoryUrlFromFsPath(Deno.cwd()));
  } catch {
    // Restricted working directory access.
  }

  const visited = new Set<string>();
  for (const startDir of startDirs) {
    let cursor = startDir;
    while (!visited.has(cursor.href)) {
      visited.add(cursor.href);
      const nestedAi = new URL('ai/', cursor);
      if (
        await urlExists(new URL('agents/assistant.ts', nestedAi)) ||
        await urlExists(new URL('models.ts', nestedAi))
      ) {
        cachedAiDirectoryUrl = nestedAi;
        return nestedAi;
      }
      if (
        await urlExists(new URL('agents/assistant.ts', cursor)) &&
        await urlExists(new URL('models.ts', cursor))
      ) {
        cachedAiDirectoryUrl = cursor;
        return cursor;
      }
      const parent = new URL('../', cursor);
      if (parent.href === cursor.href) break;
      cursor = parent;
    }
  }
  cachedAiDirectoryUrl = null;
  return undefined;
}

async function loadOptionalAiModule<T>(
  aiDirUrl: URL,
  relativePath: string,
): Promise<T | undefined> {
  const fileUrl = new URL(relativePath, aiDirUrl);
  if (!await urlExists(fileUrl)) return undefined;
  try {
    return await import(/* @vite-ignore */ fileUrl.href) as T;
  } catch {
    return undefined;
  }
}

function createFallbackAiRuntime(defaultModel: string): AiRuntime {
  if (!fallbackRuntime) {
    fallbackRuntime = createAiRuntime({
      defaultModelProvider: defaultProviderId(defaultModel),
    });
  }
  return fallbackRuntime;
}

async function ensureFallbackProviderRegistered(defaultModel: string): Promise<void> {
  const providerId = defaultProviderId(defaultModel);
  if (
    providerId === 'anthropic' ||
    providerId === 'openai-compatible' ||
    providerId === 'openrouter' ||
    providerId === 'ollama'
  ) {
    const specifier = \`@netscript/ai/\${providerId}\`;
    await import(/* @vite-ignore */ specifier);
  }
}

async function resolveCollaborators(
  overrides?: ChatStreamCollaborators,
): Promise<ResolvedAiCollaborators> {
  const aiDirUrl = overrides?.createAssistantAgent && overrides?.ai && overrides?.defaultModel
    ? undefined
    : await findAiDirectoryUrl();

  let defaultModel = overrides?.defaultModel ?? FALLBACK_CHAT_MODEL;
  let chatModelIdFn = overrides?.chatModelId ?? defaultChatModelId;
  let aiFn = overrides?.ai;
  let createAgentFn = overrides?.createAssistantAgent;

  if (aiDirUrl) {
    if (!overrides?.defaultModel) {
      const modelsMod = await loadOptionalAiModule<{ readonly DEFAULT_CHAT_MODEL?: string }>(
        aiDirUrl,
        'models.ts',
      );
      if (typeof modelsMod?.DEFAULT_CHAT_MODEL === 'string') {
        defaultModel = modelsMod.DEFAULT_CHAT_MODEL;
      }
    }
    if (!aiFn || !overrides?.chatModelId) {
      const barrelMod = await loadOptionalAiModule<{
        readonly ai?: () => AiRuntime;
        readonly chatModelId?: (ref?: string) => string;
        readonly DEFAULT_CHAT_MODEL?: string;
      }>(aiDirUrl, 'ai.ts');
      if (!aiFn && typeof barrelMod?.ai === 'function') {
        aiFn = barrelMod.ai;
      }
      if (!overrides?.chatModelId && typeof barrelMod?.chatModelId === 'function') {
        chatModelIdFn = barrelMod.chatModelId;
      }
      if (!overrides?.defaultModel && typeof barrelMod?.DEFAULT_CHAT_MODEL === 'string') {
        defaultModel = barrelMod.DEFAULT_CHAT_MODEL;
      }
    }
    if (!createAgentFn) {
      const assistantMod = await loadOptionalAiModule<{
        readonly createAssistantAgent?: () => AgentLoop;
      }>(aiDirUrl, 'agents/assistant.ts');
      if (typeof assistantMod?.createAssistantAgent === 'function') {
        createAgentFn = assistantMod.createAssistantAgent;
      }
    }
  }

  if (!createAgentFn) {
    await ensureFallbackProviderRegistered(defaultModel);
  }
  const resolvedAi = aiFn ?? (() => createFallbackAiRuntime(defaultModel));
  const resolvedCreateAgent = createAgentFn ?? (() => {
    const runtime = resolvedAi();
    const provider = runtime.getModelProvider();
    if (provider.createChatClient === undefined) {
      throw new Error('The configured AI provider does not support chat clients.');
    }
    return createAgentLoop({
      modelProvider: { id: provider.id, createChatClient: provider.createChatClient },
      history: slidingWindowHistory({ maxMessages: 32 }),
      tools: runtime.tools,
    });
  });

  return {
    createAssistantAgent: resolvedCreateAgent,
    ai: resolvedAi,
    chatModelId: chatModelIdFn,
    defaultModel,
  };
}

function parseChatTurnRequest(raw: unknown): ChatTurnRequest | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const rawSessionId = record.sessionId;
  const sessionId = rawSessionId === undefined
    ? 'default'
    : typeof rawSessionId === 'string' && rawSessionId.trim().length > 0
    ? rawSessionId.trim()
    : null;
  if (sessionId === null) return null;

  const rawMessage = record.message;
  if (typeof rawMessage !== 'object' || rawMessage === null || Array.isArray(rawMessage)) {
    return null;
  }
  const messageRecord = rawMessage as Record<string, unknown>;
  if (messageRecord.role !== 'user' || typeof messageRecord.text !== 'string') return null;
  const text = messageRecord.text.trim();
  if (text.length === 0) return null;

  const rawModel = record.model;
  if (rawModel !== undefined && (typeof rawModel !== 'string' || rawModel.trim().length === 0)) {
    return null;
  }

  return {
    sessionId,
    message: { role: 'user', text },
    ...(typeof rawModel === 'string' ? { model: rawModel.trim() } : {}),
  };
}

/** Run the in-process agent loop for one user prompt and yield AgentChunk events. */
export async function* streamChat(input: {
  readonly message: string;
  readonly model?: string;
  readonly signal?: AbortSignal;
  readonly collaborators?: ChatStreamCollaborators;
}): AsyncGenerator<AgentChunk> {
  const collaborators = await resolveCollaborators(input.collaborators);
  const loop = collaborators.createAssistantAgent();
  const onAbort = () => loop.stop();
  if (input.signal?.aborted) {
    loop.stop();
  } else {
    input.signal?.addEventListener('abort', onAbort, { once: true });
  }
  const generation = loop.run({
    model: collaborators.chatModelId(input.model ?? collaborators.defaultModel),
    messages: [{ role: 'user', content: input.message }],
    system: 'You are the assistant. Be concise and precise.',
  }, { signal: input.signal });

  try {
    for await (const chunk of generation) {
      yield chunk;
    }
  } finally {
    input.signal?.removeEventListener('abort', onAbort);
    if (input.signal?.aborted) {
      loop.stop();
    }
  }
}

const aiRouteImplementation: AiRouterImplementation<AiRequestContext> = {
  describe: () => capabilities,
  chat: async function* ({ input, signal }) {
    const latestUserText = [...input.messages]
      .reverse()
      .find((message) => message.role === 'user')?.content;
    const message = typeof latestUserText === 'string' ? latestUserText : '';
    const model = typeof input.model === 'string' ? input.model : input.model.model;

    for await (const chunk of streamChat({ message, model, signal })) {
      if (chunk.type === 'message') {
        yield {
          ...chunk,
          message: {
            ...chunk.message,
            content: mutableContent(chunk.message.content),
            toolCalls: chunk.message.toolCalls?.map((toolCall) => ({ ...toolCall })),
          },
        };
      } else if (chunk.type === 'tool-result') {
        yield {
          ...chunk,
          result: { ...chunk.result, content: mutableContent(chunk.result.content) },
        };
      } else {
        yield { ...chunk };
      }
    }
  },
  models: async ({ input }) => {
    const { ai } = await resolveCollaborators();
    const providerId = input?.provider ?? ai().defaultModelProvider ?? 'anthropic';
    const models = await ai().getModelProvider(providerId).listModels();
    return { models: [...models] };
  },
  invokeTool: async ({ input }) => {
    const { ai } = await resolveCollaborators();
    const handlerFn = ai().tools.resolveHandler(input.name);
    if (!handlerFn) {
      return { content: \`Tool "\${input.name}" is not registered.\`, state: 'error' };
    }
    const result = await handlerFn({
      id: crypto.randomUUID(),
      name: input.name,
      arguments: JSON.stringify(input.arguments ?? {}),
      state: 'input-complete',
    });
    return { ...result, content: mutableContent(result.content) };
  },
  embed: async ({ input }) => {
    const { ai } = await resolveCollaborators();
    const values = Array.isArray(input.input) ? input.input : [input.input];
    const model = typeof input.model === 'string' ? input.model : input.model.model;
    const response = await ai().embeddings.embed(values, { model });
    return {
      embeddings: response.embeddings.map((embedding) => [...embedding]),
      model: response.model,
      usage: response.usage,
    };
  },
  transcribe: () =>
    Promise.resolve({
      text: 'Transcription is not configured in this scaffold. Wire a transcription provider here.',
    }),
};

/** Contract handle imported explicitly so this route stays tied to /v1/ai. */
export const aiRouteContract = aiContractV1;

/**
 * Contract-bound /v1/ai router handlers for host integrations and tests.
 * The request context is explicit so the binding retains its app-owned request.
 */
export const aiRouter = createAiRouter<AiRequestContext>(aiRouteImplementation);

/**
 * Handle one POST /api/ai/chat-stream request in-process and stream AgentChunk SSE frames.
 *
 * Non-POST methods return 405 Method Not Allowed; invalid payloads return 400. Any extra client
 * transcript fields are ignored so only the validated user prompt reaches the agent loop.
 */
export async function handleChatRequest(
  request: Request,
  collaborators?: ChatStreamCollaborators,
): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json(
      { error: 'Method not allowed. Send a POST request with { sessionId, message }.' },
      { status: 405, headers: { allow: 'POST' } },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsed = parseChatTurnRequest(rawBody);
  if (!parsed) {
    return Response.json(
      {
        error:
          'Invalid chat request payload. Expected { sessionId?, message: { role: "user", text }, model? }.',
      },
      { status: 400 },
    );
  }

  const encoder = new TextEncoder();
  const abort = new AbortController();
  const onRequestAbort = () => abort.abort(request.signal.reason);
  if (request.signal.aborted) {
    abort.abort(request.signal.reason);
  } else {
    request.signal.addEventListener('abort', onRequestAbort, { once: true });
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sendEvent = (payload: unknown): void => {
        controller.enqueue(encoder.encode(\`data: \${JSON.stringify(payload)}\\n\\n\`));
      };
      try {
        for await (
          const chunk of streamChat({
            message: parsed.message.text,
            model: parsed.model,
            signal: abort.signal,
            collaborators,
          })
        ) {
          if (abort.signal.aborted) break;
          if (chunk.type === 'error') {
            sendEvent({ type: 'error', error: chunk.error });
          } else {
            sendEvent(chunk);
          }
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          const message = error instanceof Error ? error.message : String(error);
          sendEvent({ type: 'error', error: message });
          sendEvent({ type: 'done' });
        }
      } finally {
        request.signal.removeEventListener('abort', onRequestAbort);
        controller.close();
      }
    },
    cancel() {
      abort.abort(new DOMException('Client disconnected.', 'AbortError'));
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-content-type-options': 'nosniff',
    },
  });
}

/** Fresh 2 route handler serving POST /api/ai/chat-stream (also directly callable with a Request). */
export function handler(input: Request | ChatStreamRouteContext): Promise<Response> {
  return handleChatRequest(input instanceof Request ? input : input.req);
}
`,
  tokens: [],
});
