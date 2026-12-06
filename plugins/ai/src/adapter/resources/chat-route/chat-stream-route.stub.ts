/**
 * Type-checked source stub for the generated app-side AI chat stream API route.
 *
 * @module
 */

import { defineStub, type StubSource } from '@netscript/plugin/adapter';

/**
 * App-owned Fresh API route serving `/api/ai/chat-stream`.
 *
 * Validates POST payloads against `@netscript/plugin-ai/contracts` (`ChatInputSchema`) and
 * forwards only to the AI plugin's real exposed `chat` procedure (`/api/plugins/ai/chat`),
 * propagating the incoming `AbortSignal` so client disconnects cancel upstream generation.
 */
export const chatStreamRouteStub: StubSource<never> = defineStub({
  source: `/**
 * App-owned Fresh API route serving /api/ai/chat-stream.
 *
 * Forwards requests only to the AI plugin's exposed \`chat\` procedure (/api/plugins/ai/chat)
 * and propagates the request AbortSignal so client cancellation stops upstream generation.
 */

import { ChatInputSchema } from '@netscript/plugin-ai/contracts';

/** Minimal Fresh 2 route handler context for /api/ai/chat-stream. */
export interface ChatStreamRouteContext {
  /** Incoming HTTP request. */
  readonly req: Request;
}

const AI_CHAT_PROCEDURE_PATH = '/api/plugins/ai/chat';

function buildForwardHeaders(source: Headers): Headers {
  const headers = new Headers({
    accept: 'text/event-stream',
    'content-type': 'application/json',
  });
  const authorization = source.get('authorization');
  if (authorization) {
    headers.set('authorization', authorization);
  }
  return headers;
}

function resolveChatProcedureUrl(requestUrl: string): URL {
  return new URL(AI_CHAT_PROCEDURE_PATH, new URL(requestUrl).origin);
}

/** Fresh route handlers serving /api/ai/chat-stream. */
export const handler = {
  async GET(ctx: ChatStreamRouteContext): Promise<Response> {
    const incomingUrl = new URL(ctx.req.url);
    const upstreamUrl = resolveChatProcedureUrl(ctx.req.url);
    upstreamUrl.search = incomingUrl.search;
    const upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: buildForwardHeaders(ctx.req.headers),
      signal: ctx.req.signal,
    });
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: {
        'content-type': upstream.headers.get('content-type') ?? 'text/event-stream',
        'cache-control': 'no-cache',
      },
    });
  },

  async POST(ctx: ChatStreamRouteContext): Promise<Response> {
    let rawBody: unknown;
    try {
      rawBody = await ctx.req.json();
    } catch {
      return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const parsed = ChatInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      return Response.json({ error: 'Invalid chat request payload.' }, { status: 400 });
    }
    const upstream = await fetch(resolveChatProcedureUrl(ctx.req.url), {
      method: 'POST',
      headers: buildForwardHeaders(ctx.req.headers),
      body: JSON.stringify(parsed.data),
      signal: ctx.req.signal,
    });
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: {
        'content-type': upstream.headers.get('content-type') ?? 'text/event-stream',
        'cache-control': 'no-cache',
      },
    });
  },
};
`,
  tokens: [],
});
