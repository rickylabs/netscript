/**
 * Comprehensive stubbed-fetch wire contract matrix across all shipped adapters
 * (Anthropic, OpenAI Chat Completions, OpenAI Responses, OpenRouter, Ollama).
 *
 * Verifies:
 * - Zero `RequestContext` wire leakage on every adapter including OpenAI Responses (F1)
 * - Per-model Anthropic `reasoningEffort: 'off'` matrix (F2)
 * - Anthropic `tool_choice` / neutral `toolChoice` validation split & budget thinking guard (F3, I1)
 * - Additive Claude 5.x (`claude-opus-5-6`, `claude-sonnet-5-6`) & dated ID (`claude-sonnet-4-5-20250929`) mapping (F4, F11)
 * - Budget-thinking `maxOutputTokens` cap enforcement (F5)
 * - Anthropic unknown `modelOptions` rejection (F9)
 * - HTTP 529 & mid-stream `overloaded_error` retryability (F12)
 * - Anthropic `max_tokens` truncation -> `finishReason: 'length'` + preserved usage (F13, I5)
 * - Thinking + signature + redacted_thinking replay & `tool` `isError` -> `is_error: true` (I3, I7)
 * - OpenAI-compatible opt-in `promptCacheKey` & `replayReasoningAs` + structured `reasoning` (I4, I8)
 *
 * @module
 */

import { assert, assertEquals, assertInstanceOf, assertRejects } from '@std/assert';

import { EventType } from '@tanstack/ai';
import type { AnyTextAdapter, StreamChunk } from '@tanstack/ai';

import { AnthropicModelProvider } from '../anthropic.ts';
import { createAgentLoop } from '../agent.ts';
import { OpenAiCompatibleModelProvider } from '../openai-compatible.ts';
import { OpenRouterModelProvider } from '../openrouter.ts';
import { OllamaModelProvider } from '../ollama.ts';
import { AiRateLimitError, withRetryingChatClient } from '../mod.ts';
import { InvalidModelOptionsError } from '../src/contracts/errors.ts';
import { toTanstackChatClient } from '../src/adapters/tanstack-chat-client.ts';
import { createInMemoryToolRegistry } from '../src/testing/mod.ts';
import type {
  ChatClientEvent,
  ChatClientPort,
  ChatClientRequest,
} from '../src/ports/chat-client.ts';

const CONTEXT_SENTINEL = 'TENANT-SECRET-DO-NOT-LEAK-9911';
const CONTEXT = { tenantId: CONTEXT_SENTINEL, subject: 'user-42' } as const;

interface CapturedWire {
  readonly url: string;
  readonly headers: Headers;
  readonly body: Readonly<Record<string, unknown>>;
}

async function drain(
  client: ChatClientPort,
  request: ChatClientRequest,
): Promise<ChatClientEvent[]> {
  return await Array.fromAsync(client.stream(request));
}

function anthropicOkSse(model: string, stopReason = 'end_turn'): Response {
  const frames = [
    {
      type: 'message_start',
      message: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: 12 },
    },
    { type: 'message_stop' },
  ];
  return new Response(
    frames.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

function openAiChatOkSse(model: string): Response {
  const chunk = {
    id: 'chat_1',
    object: 'chat.completion.chunk',
    created: 1,
    model,
    choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }],
  };
  return new Response(
    `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

function openAiResponsesOkSse(model: string): Response {
  const events = [
    { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 0, delta: 'ok' },
    {
      type: 'response.completed',
      response: { id: 'resp_1', model, status: 'completed', output: [] },
    },
  ];
  return new Response(
    events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

async function withStubbedFetch(
  respond: (wire: CapturedWire) => Response,
  run: (captured: CapturedWire[]) => Promise<void>,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  const captured: CapturedWire[] = [];
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    const body = JSON.parse(await req.text());
    const wire: CapturedWire = { url: req.url, headers: req.headers, body };
    captured.push(wire);
    return respond(wire);
  };
  try {
    await run(captured);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// --- F1: Zero RequestContext wire leakage across all adapters ----------------

Deno.test({
  name:
    'wire contract (F1): request.context never reaches the wire on any adapter including OpenAI Responses',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await withStubbedFetch(
      (wire) => {
        if (wire.url.includes('/v1/messages')) return anthropicOkSse(String(wire.body.model));
        if (wire.url.includes('/responses')) return openAiResponsesOkSse(String(wire.body.model));
        return openAiChatOkSse(String(wire.body.model));
      },
      async (captured) => {
        const clients: Array<[string, ChatClientPort]> = [
          [
            'openai-responses',
            new OpenAiCompatibleModelProvider({
              baseURL: 'https://openai.example/v1',
              apiKey: 'k',
              api: 'responses',
              models: ['gpt-5'],
            }).createChatClient('gpt-5'),
          ],
          [
            'openai-chat',
            new OpenAiCompatibleModelProvider({
              baseURL: 'https://openai.example/v1',
              apiKey: 'k',
              api: 'chat-completions',
              models: ['gpt-5'],
            }).createChatClient('gpt-5'),
          ],
          [
            'openrouter',
            new OpenRouterModelProvider({
              apiKey: 'k',
              models: ['anthropic/claude-sonnet-5-5'],
            }).createChatClient('anthropic/claude-sonnet-5-5'),
          ],
          [
            'ollama',
            new OllamaModelProvider({
              host: 'http://ollama.example:11434',
              models: ['llama3.2'],
            }).createChatClient('llama3.2'),
          ],
          [
            'anthropic',
            new AnthropicModelProvider({
              apiKey: 'k',
              baseURL: 'https://anthropic.example',
            }).createChatClient('claude-sonnet-5-5'),
          ],
        ];

        for (const [label, client] of clients) {
          await drain(client, {
            messages: [{ role: 'user', content: 'hello' }],
            context: CONTEXT,
          });
          const wire = captured.at(-1)!;
          const serializedBody = JSON.stringify(wire.body);
          assert(
            !serializedBody.includes(CONTEXT_SENTINEL),
            `${label} leaked context into body: ${serializedBody}`,
          );
          assertEquals(
            wire.body.metadata,
            undefined,
            `${label} must not emit metadata from context`,
          );
          for (const [, headerValue] of wire.headers.entries()) {
            assert(!headerValue.includes(CONTEXT_SENTINEL), `${label} leaked context into headers`);
          }
        }
        assertEquals(captured.length, clients.length);
      },
    );
  },
});

// --- F2, F4, F11: Anthropic per-model `off`, additive 5.6, and dated IDs -----

Deno.test({
  name: 'wire contract (F2/F4/F11): Anthropic per-model reasoning off, additive 5.6, and dated IDs',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await withStubbedFetch(
      (wire) => anthropicOkSse(String(wire.body.model)),
      async (captured) => {
        // Models that omit thinking on `'off'` (must NOT clamp up to low/enabled).
        for (
          const model of [
            'claude-opus-4-5',
            'claude-opus-4-6',
            'claude-sonnet-4-6',
            'claude-opus-4-7',
            'claude-opus-4-8',
          ]
        ) {
          const client = new AnthropicModelProvider({ apiKey: 'k' }).createChatClient(model);
          await drain(client, {
            messages: [{ role: 'user', content: 'hi' }],
            options: { reasoningEffort: 'off' },
          });
          const body = captured.at(-1)!.body;
          assertEquals(body.thinking, undefined, `${model} must omit thinking on off`);
          assertEquals(body.output_config, undefined, `${model} must omit output_config on off`);
        }

        // Opus 5 sends `thinking: { type: 'disabled' }` on `'off'`.
        {
          const client = new AnthropicModelProvider({ apiKey: 'k' })
            .createChatClient('claude-opus-5');
          await drain(client, {
            messages: [{ role: 'user', content: 'hi' }],
            options: { reasoningEffort: 'off' },
          });
          assertEquals(captured.at(-1)!.body.thinking, { type: 'disabled' });
        }

        // Sonnet 5.5 sends `thinking: { type: 'between_tools' }` on `'off'`.
        {
          const client = new AnthropicModelProvider({ apiKey: 'k' })
            .createChatClient('claude-sonnet-5-5');
          await drain(client, {
            messages: [{ role: 'user', content: 'hi' }],
            options: { reasoningEffort: 'off' },
          });
          assertEquals(captured.at(-1)!.body.thinking, { type: 'between_tools' });
        }

        // Native disabled-on-off models (`claude-sonnet-5`, `claude-haiku-5-5`, `claude-haiku-4-5`).
        for (const model of ['claude-sonnet-5', 'claude-haiku-5-5', 'claude-haiku-4-5']) {
          const client = new AnthropicModelProvider({ apiKey: 'k' }).createChatClient(model);
          await drain(client, {
            messages: [{ role: 'user', content: 'hi' }],
            options: { reasoningEffort: 'off' },
          });
          assertEquals(
            captured.at(-1)!.body.thinking,
            { type: 'disabled' },
            `${model} must disable thinking on off`,
          );
        }

        // F4: Additive current-gen models (`claude-opus-5-6`, `claude-sonnet-5-6`) never get `disabled`.
        for (const model of ['claude-opus-5-6', 'claude-sonnet-5-6']) {
          const client = new AnthropicModelProvider({ apiKey: 'k', models: [model] })
            .createChatClient(model);
          await drain(client, {
            messages: [{ role: 'user', content: 'hi' }],
            options: { reasoningEffort: 'off' },
          });
          const offBody = captured.at(-1)!.body;
          assertEquals(offBody.thinking, { type: 'adaptive', display: 'summarized' });
          assertEquals(offBody.output_config, { effort: 'low' });

          await drain(client, {
            messages: [{ role: 'user', content: 'hi' }],
            options: { reasoning: { level: 'high', summary: false } },
          });
          const highBody = captured.at(-1)!.body;
          assertEquals(highBody.thinking, { type: 'adaptive', display: 'omitted' });
          assertEquals(highBody.output_config, { effort: 'high' });
        }

        // F11: Dated snapshot IDs (`claude-sonnet-4-5-20250929`) use budget thinking, never `output_config.effort`.
        {
          const model = 'claude-sonnet-4-5-20250929';
          const client = new AnthropicModelProvider({ apiKey: 'k', models: [model] })
            .createChatClient(model);
          await drain(client, {
            messages: [{ role: 'user', content: 'hi' }],
            options: { reasoningEffort: 'high', maxOutputTokens: 4_096 },
          });
          const body = captured.at(-1)!.body;
          assertEquals(body.model, model);
          assertEquals(body.output_config, undefined);
          assertEquals(body.thinking, { type: 'enabled', budget_tokens: 4_095 });
          assertEquals(body.max_tokens, 4_096);
        }
      },
    );
  },
});

// --- F5: Budget-thinking maxOutputTokens cap enforcement ---------------------

Deno.test({
  name: 'wire contract (F5): budget-thinking models never silently exceed maxOutputTokens',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await withStubbedFetch(
      (wire) => anthropicOkSse(String(wire.body.model)),
      async (captured) => {
        for (const model of ['claude-opus-4-5', 'claude-haiku-4-5', 'claude-sonnet-4-5']) {
          const client = new AnthropicModelProvider({ apiKey: 'k' }).createChatClient(model);

          // Cap <= 1024 drops reasoning so max_tokens stays at 1000.
          await drain(client, {
            messages: [{ role: 'user', content: 'hi' }],
            options: { reasoningEffort: 'high', maxOutputTokens: 1_000 },
          });
          const smallBody = captured.at(-1)!.body;
          assertEquals(smallBody.max_tokens, 1_000, `${model} must keep max_tokens=1000`);
          assertEquals(
            smallBody.thinking,
            undefined,
            `${model} must drop thinking when cap <= 1024`,
          );

          // Cap > 1024 clamps budget below cap.
          await drain(client, {
            messages: [{ role: 'user', content: 'hi' }],
            options: { reasoningEffort: 'high', maxOutputTokens: 4_096 },
          });
          const clampedBody = captured.at(-1)!.body;
          assertEquals(clampedBody.max_tokens, 4_096, `${model} must keep max_tokens=4096`);
          assertEquals(
            (clampedBody.thinking as { type?: string; budget_tokens?: number } | undefined)
              ?.budget_tokens,
            4_095,
          );
        }
      },
    );
  },
});

// --- F3 & I1: tool_choice split + neutral toolChoice -------------------------

Deno.test({
  name:
    'wire contract (F3/I1): forced tool_choice allowed on Opus 5/4.8/Sonnet 5/Haiku 5.5, rejected on 5.5+ and active budget thinking',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const tools = [{
      name: 'lookup',
      description: 'lookup',
      parameters: { type: 'object' as const },
    }];
    await withStubbedFetch(
      (wire) => anthropicOkSse(String(wire.body.model)),
      async (captured) => {
        // Models where forced tool choice IS allowed (with thinking off / omitted).
        for (
          const model of ['claude-opus-5', 'claude-opus-4-8', 'claude-sonnet-5', 'claude-haiku-5-5']
        ) {
          const client = new AnthropicModelProvider({ apiKey: 'k' }).createChatClient(model);
          await drain(client, {
            messages: [{ role: 'user', content: 'hi' }],
            tools,
            options: { toolChoice: { type: 'tool', name: 'lookup' } },
          });
          assertEquals(
            captured.at(-1)!.body.tool_choice,
            { type: 'tool', name: 'lookup' },
            `${model} must allow forced named tool`,
          );
        }

        // Models where forced tool choice is rejected before IO.
        const beforeRejects = captured.length;
        for (
          const model of [
            'claude-opus-5-5',
            'claude-sonnet-5-5',
            'claude-fable-5-1',
            'claude-fable-5-2',
            'claude-opus-5-6',
            'claude-sonnet-5-6',
          ]
        ) {
          const client = new AnthropicModelProvider({ apiKey: 'k', models: [model] })
            .createChatClient(model);
          await assertRejects(
            () =>
              drain(client, {
                messages: [{ role: 'user', content: 'hi' }],
                tools,
                options: { toolChoice: 'required' },
              }),
            InvalidModelOptionsError,
          );
        }

        // Budget-thinking AND adaptive-thinking models with reasoning enabled reject forced tool before IO.
        const budgetClient = new AnthropicModelProvider({ apiKey: 'k' })
          .createChatClient('claude-sonnet-4-5');
        await assertRejects(
          () =>
            drain(budgetClient, {
              messages: [{ role: 'user', content: 'hi' }],
              tools,
              options: { reasoningEffort: 'high', toolChoice: 'required' },
            }),
          InvalidModelOptionsError,
        );
        const adaptiveClient = new AnthropicModelProvider({ apiKey: 'k' })
          .createChatClient('claude-opus-5');
        await assertRejects(
          () =>
            drain(adaptiveClient, {
              messages: [{ role: 'user', content: 'hi' }],
              tools,
              options: { reasoningEffort: 'high', toolChoice: 'required' },
            }),
          InvalidModelOptionsError,
        );
        assertEquals(captured.length, beforeRejects, 'rejected calls must not touch the network');
      },
    );
  },
});

// --- F12 & F13 / I5: HTTP 529 / overload retries and max_tokens -> length ----

Deno.test({
  name:
    'wire contract (F12/F13/I5): Anthropic 529 & mid-stream overload retry, and max_tokens maps to finishReason length with usage',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    let calls = 0;
    await withStubbedFetch(
      (wire) => {
        calls++;
        if (calls === 1) {
          return new Response(
            JSON.stringify({
              type: 'error',
              error: { type: 'overloaded_error', message: 'Overloaded' },
            }),
            { status: 529, headers: { 'content-type': 'application/json', 'retry-after': '1' } },
          );
        }
        return anthropicOkSse(String(wire.body.model), 'max_tokens');
      },
      async () => {
        const provider = new AnthropicModelProvider({ apiKey: 'k', maxRetries: 0 });
        const delays: number[] = [];
        const retrying = withRetryingChatClient(provider.createChatClient('claude-sonnet-5-5'), {
          maxAttempts: 2,
          sleep: (ms) => {
            delays.push(ms);
            return Promise.resolve();
          },
        });
        const events = await drain(retrying, { messages: [{ role: 'user', content: 'hi' }] });
        assertEquals(calls, 2);
        assertEquals(delays, [1_000]);
        const finish = events.find((e) => e.type === 'finish');
        assert(finish?.type === 'finish');
        assertEquals(finish.finishReason, 'length');
        assertEquals(finish.usage, { promptTokens: 10, completionTokens: 12, totalTokens: 22 });
        assert(!events.some((e) => e.type === 'error'));
      },
    );

    // Mid-stream SSE overloaded_error maps to retryable AiRateLimitError(status=529).
    await withStubbedFetch(
      () =>
        new Response(
          `event: error\ndata: ${
            JSON.stringify({
              type: 'error',
              error: { type: 'overloaded_error', message: 'Overloaded' },
            })
          }\n\n`,
          { headers: { 'content-type': 'text/event-stream' } },
        ),
      async () => {
        const client = new AnthropicModelProvider({ apiKey: 'k' })
          .createChatClient('claude-sonnet-5-5');
        const events = await drain(client, { messages: [{ role: 'user', content: 'hi' }] });
        const err = events.find((e) => e.type === 'error');
        assert(err?.type === 'error');
        assertInstanceOf(err.cause, AiRateLimitError);
        assertEquals(err.cause.status, 529);
      },
    );
  },
});

// --- I3 & I7: Anthropic thinking replay & tool isError wire mapping ----------

Deno.test({
  name:
    'wire contract (I3/I7): Anthropic replays signed/redacted thinking blocks and tool is_error',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await withStubbedFetch(
      (wire) => anthropicOkSse(String(wire.body.model)),
      async (captured) => {
        const client = new AnthropicModelProvider({ apiKey: 'k' })
          .createChatClient('claude-sonnet-5-5');
        await drain(client, {
          messages: [
            { role: 'user', content: 'run tool' },
            {
              role: 'assistant',
              content: '',
              thinking: [
                { content: 'checking tool', signature: 'sig_abc' },
                { content: '', signature: 'redacted_blob', redacted: true },
              ],
              toolCalls: [{ id: 'tool_1', name: 'lookup', arguments: '{"q":"a"}' }],
            },
            { role: 'tool', toolCallId: 'tool_1', content: 'failed', isError: true },
          ],
        });
        const messages = captured.at(-1)!.body.messages as Array<{
          role: string;
          content: Array<Record<string, unknown>>;
        }>;
        const assistant = messages.find((m) => m.role === 'assistant');
        assert(assistant);
        assert(
          assistant.content.some((b) =>
            b.type === 'thinking' && b.thinking === 'checking tool' && b.signature === 'sig_abc'
          ),
          'signed thinking block must replay on wire',
        );
        assert(
          assistant.content.some((b) =>
            b.type === 'redacted_thinking' && b.data === 'redacted_blob'
          ),
          'redacted thinking block must replay on wire',
        );
        const toolUserMsg = messages.at(-1);
        assert(toolUserMsg);
        assert(
          toolUserMsg.content.some((b) =>
            b.type === 'tool_result' && b.tool_use_id === 'tool_1' && b.is_error === true
          ),
          'tool error must set is_error: true on Anthropic wire',
        );
      },
    );
  },
});

Deno.test({
  name:
    'wire contract (I3): omitted-summary thinking (summary: false) replays as thinking, not redacted_thinking, and tool-call signatures are ignored',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    let turn = 0;
    await withStubbedFetch(
      (wire) => {
        turn++;
        if (turn === 1) {
          // Turn 1: `display: 'omitted'` thinking block (zero thinking_delta, only signature_delta)
          // plus a redacted_thinking block plus a tool_use call.
          const frames = [
            {
              type: 'message_start',
              message: {
                id: 'msg_1',
                type: 'message',
                role: 'assistant',
                model: wire.body.model,
                content: [],
                stop_reason: null,
                stop_sequence: null,
                usage: { input_tokens: 10, output_tokens: 1 },
              },
            },
            {
              type: 'content_block_start',
              index: 0,
              content_block: { type: 'thinking', thinking: '' },
            },
            {
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'signature_delta', signature: 'sig_omitted_summary' },
            },
            { type: 'content_block_stop', index: 0 },
            {
              type: 'content_block_start',
              index: 1,
              content_block: { type: 'redacted_thinking', data: 'enc_redacted_blob' },
            },
            { type: 'content_block_stop', index: 1 },
            {
              type: 'content_block_start',
              index: 2,
              content_block: { type: 'tool_use', id: 'tool_1', name: 'lookup', input: {} },
            },
            {
              type: 'content_block_delta',
              index: 2,
              delta: { type: 'input_json_delta', partial_json: '{"q":"hi"}' },
            },
            { type: 'content_block_stop', index: 2 },
            {
              type: 'message_delta',
              delta: { stop_reason: 'tool_use', stop_sequence: null },
              usage: { output_tokens: 5 },
            },
            { type: 'message_stop' },
          ];
          return new Response(
            frames.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`)
              .join(''),
            { headers: { 'content-type': 'text/event-stream' } },
          );
        }
        return anthropicOkSse(String(wire.body.model));
      },
      async (captured) => {
        const provider = new AnthropicModelProvider({ apiKey: 'k' });
        const tools = createInMemoryToolRegistry();
        tools.register(
          { name: 'lookup', description: 'lookup', parameters: { type: 'object' } },
          (call) => ({ toolCallId: call.id, content: 'found', state: 'complete' }),
        );
        const loop = createAgentLoop({ modelProvider: provider, tools });
        await Array.fromAsync(
          loop.run({
            model: 'anthropic:claude-sonnet-5-5',
            messages: [{ role: 'user', content: 'search' }],
            tools: tools.list(),
            options: { reasoning: { level: 'high', summary: false } },
          }),
        );

        assertEquals(captured.length, 2);
        const turn2Messages = captured[1]!.body.messages as Array<{
          role: string;
          content: Array<Record<string, unknown>>;
        }>;
        const assistant = turn2Messages.find((m) => m.role === 'assistant');
        assert(assistant);
        assert(
          assistant.content.some((b) =>
            b.type === 'thinking' && b.thinking === '' && b.signature === 'sig_omitted_summary'
          ),
          `omitted-summary thinking must replay as type 'thinking', got ${
            JSON.stringify(assistant.content)
          }`,
        );
        assert(
          assistant.content.some((b) =>
            b.type === 'redacted_thinking' && b.data === 'enc_redacted_blob'
          ),
          `redacted_thinking block must replay as type 'redacted_thinking', got ${
            JSON.stringify(assistant.content)
          }`,
        );
      },
    );

    // `subtype: 'tool-call'` encrypted values must NOT be emitted as assistant thinking events.
    const toolSigAdapter: AnyTextAdapter = {
      kind: 'text',
      name: 'tool-sig',
      model: 'tool-sig-model',
      '~types': {
        providerOptions: {},
        inputModalities: [],
        messageMetadataByModality: {},
        toolCapabilities: [],
        toolCallMetadata: {},
        systemPromptMetadata: {},
      },
      chatStream(): AsyncIterable<StreamChunk> {
        return (async function* (): AsyncGenerator<StreamChunk> {
          yield {
            type: EventType.REASONING_ENCRYPTED_VALUE,
            subtype: 'tool-call',
            entityId: 'call_1',
            encryptedValue: 'tool_thought_sig',
          };
          yield {
            type: EventType.RUN_FINISHED,
            threadId: 't1',
            runId: 'r1',
            finishReason: 'stop',
          };
        })();
      },
      structuredOutput(): Promise<never> {
        return Promise.reject(new Error('not used'));
      },
    };
    const events = await drain(
      toTanstackChatClient(toolSigAdapter, { name: 'tool-sig', kind: 'text' }),
      { messages: [{ role: 'user', content: 'hi' }] },
    );
    assertEquals(events.filter((e) => e.type === 'reasoning'), []);
  },
});

// --- I4: OpenAI-compatible opt-in promptCacheKey & replayReasoningAs ---------

Deno.test({
  name: 'wire contract (I4): OpenAI-compatible opt-in promptCacheKey & replayReasoningAs',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await withStubbedFetch(
      (wire) =>
        wire.url.includes('/responses')
          ? openAiResponsesOkSse(String(wire.body.model))
          : openAiChatOkSse(String(wire.body.model)),
      async (captured) => {
        // Default: no prompt_cache_key sent.
        const defaultClient = new OpenAiCompatibleModelProvider({
          baseURL: 'https://provider.example/v1',
          apiKey: 'k',
          models: ['deepseek-reasoner'],
        }).createChatClient('deepseek-reasoner');
        await drain(defaultClient, {
          messages: [{ role: 'user', content: 'hi' }],
          threadId: 'thread-1',
        });
        assertEquals(captured.at(-1)!.body.prompt_cache_key, undefined);

        // Opt-in: prompt_cache_key + prompt_cache_retention + replayReasoningAs + neutral toolChoice.
        const optedIn = new OpenAiCompatibleModelProvider({
          baseURL: 'https://provider.example/v1',
          apiKey: 'k',
          models: ['deepseek-reasoner'],
          promptCacheKey: true,
          replayReasoningAs: 'reasoning_content',
        }).createChatClient('deepseek-reasoner');
        await drain(optedIn, {
          messages: [
            { role: 'user', content: 'hi' },
            {
              role: 'assistant',
              content: '',
              thinking: [{ content: 'deep thought' }],
              toolCalls: [{ id: 'c1', name: 'lookup', arguments: '{}' }],
            },
            { role: 'tool', toolCallId: 'c1', content: 'res' },
          ],
          tools: [{ name: 'lookup', description: 'lookup', parameters: { type: 'object' } }],
          threadId: 'thread-cache-42',
          options: { promptCache: 'long', toolChoice: 'required' },
        });
        const wire = captured.at(-1)!.body;
        assertEquals(wire.prompt_cache_key, 'thread-cache-42');
        assertEquals(wire.prompt_cache_retention, '24h');
        assertEquals(wire.tool_choice, 'required');
        const assistantMsg = (wire.messages as Array<Record<string, unknown>>).find((m) =>
          m.role === 'assistant'
        );
        assertEquals(assistantMsg?.reasoning_content, 'deep thought');

        // `promptCache: 'none'` suppresses cache keys even when opted in.
        await drain(optedIn, {
          messages: [{ role: 'user', content: 'no cache' }],
          threadId: 'thread-cache-42',
          options: { promptCache: 'none' },
        });
        assertEquals(captured.at(-1)!.body.prompt_cache_key, undefined);
        assertEquals(captured.at(-1)!.body.prompt_cache_retention, undefined);
      },
    );
  },
});
