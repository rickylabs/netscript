/**
 * Regression and compatibility coverage for the TanStack-to-owned chat boundary.
 *
 * @module
 */

import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertStrictEquals,
  assertThrows,
} from '@std/assert';
import { EventType } from '@tanstack/ai';
import type { AnyTextAdapter, StreamChunk, TokenUsage } from '@tanstack/ai';

import type { ChatClientEvent } from '../src/ports/chat-client.ts';
import { AiRateLimitError } from '../src/contracts/errors.ts';
import { toTanstackChatClient } from '../src/adapters/tanstack-chat-client.ts';

const FULL_USAGE = {
  promptTokens: 101,
  completionTokens: 102,
  totalTokens: 103,
  promptTokensDetails: {
    cachedTokens: 201,
    cacheWriteTokens: 202,
    audioTokens: 203,
    videoTokens: 204,
    imageTokens: 205,
    textTokens: 206,
    documentTokens: 207,
  },
  completionTokensDetails: {
    reasoningTokens: 301,
    audioTokens: 302,
    videoTokens: 303,
    imageTokens: 304,
    textTokens: 305,
    documentTokens: 306,
  },
  billed: {
    quantity: 401,
    unit: 'seconds',
  },
  providerUsageDetails: {
    providerRequestId: 'usage-sentinel-403',
  },
  cost: 501,
  costDetails: {
    upstreamCost: 502,
    upstreamInputCost: 503,
    upstreamOutputCost: 504,
  },
} satisfies TokenUsage;

const EXPECTED_USAGE_LEAF_COUNT = 23;

function createUsageAdapter(usage?: TokenUsage): AnyTextAdapter {
  return {
    kind: 'text',
    name: 'usage-fixture',
    model: 'usage-fixture-model',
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
          type: EventType.RUN_FINISHED,
          threadId: 'usage-thread',
          runId: 'usage-run',
          finishReason: 'stop',
          usage,
        };
      })();
    },
    structuredOutput(): Promise<never> {
      return Promise.reject(new Error('structuredOutput is not exercised by this test'));
    },
  };
}

/** Build the smallest text adapter that emits the supplied TanStack chunks. */
function streamingAdapter(chunks: readonly StreamChunk[]): AnyTextAdapter {
  return {
    kind: 'text',
    name: 'compatibility-test',
    model: 'compatibility-test-model',
    '~types': {
      providerOptions: {},
      inputModalities: [],
      messageMetadataByModality: {},
      toolCapabilities: [],
      toolCallMetadata: {},
      systemPromptMetadata: {},
    },
    chatStream(): AsyncIterable<StreamChunk> {
      return (async function* () {
        yield* chunks;
      })();
    },
    structuredOutput(): Promise<never> {
      return Promise.reject(new Error('structuredOutput is not exercised by this test'));
    },
  };
}

async function collectEvents(usage?: TokenUsage): Promise<ChatClientEvent[]> {
  const client = toTanstackChatClient(createUsageAdapter(usage), {
    name: 'usage-fixture',
    kind: 'text',
  });
  const events: ChatClientEvent[] = [];
  for await (
    const event of client.stream({
      messages: [{ role: 'user', content: 'report usage' }],
    })
  ) {
    events.push(event);
  }
  return events;
}

async function collectChunks(chunks: readonly StreamChunk[]): Promise<ChatClientEvent[]> {
  const client = toTanstackChatClient(streamingAdapter(chunks), {
    kind: 'text',
    name: 'compatibility-test',
  });
  const events: ChatClientEvent[] = [];
  for await (const event of client.stream({ messages: [{ role: 'user', content: 'hello' }] })) {
    events.push(event);
  }
  return events;
}

Deno.test('bridge validates busy retry delays and keeps only the safe provider code', async () => {
  for (const retryAfterMs of [0, 12, -1, NaN, Infinity]) {
    const events = await collectChunks([{
      type: EventType.RUN_ERROR,
      message: 'busy',
      code: '503',
      retryAfterMs,
      rawEvent: { privateRequest: 'do-not-retain' },
    }]);
    const event = events.find((value) => value.type === 'error');
    assert(event?.type === 'error');
    assertInstanceOf(event.cause, AiRateLimitError);
    assertEquals(event.cause.status, 503);
    assertEquals(event.cause.cause, '503');
    assertEquals(
      event.cause.retryAfterMs,
      retryAfterMs >= 0 && Number.isFinite(retryAfterMs) ? retryAfterMs : undefined,
    );
    assert(!JSON.stringify(events).includes('do-not-retain'));
  }
});

function leafEntries(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) {
    return [`${prefix}=${JSON.stringify(value)}`];
  }
  return Object.entries(value).flatMap(([key, nested]) =>
    leafEntries(nested, prefix.length === 0 ? key : `${prefix}.${key}`)
  ).sort();
}

function assertCompleteUsage(actual: unknown, expected: TokenUsage): void {
  assertEquals(actual, expected, 'the bridge dropped or changed usage detail');
  assertStrictEquals(actual, expected, 'the bridge reconstructed the upstream usage object');
  const expectedLeaves = leafEntries(expected);
  assertEquals(expectedLeaves.length, EXPECTED_USAGE_LEAF_COUNT);
  assertEquals(
    leafEntries(actual),
    expectedLeaves,
    'the bridge changed the recursive usage leaf census',
  );
}

Deno.test('TanStack usage: a fully populated upstream object survives the owned boundary', async () => {
  const events = await collectEvents(FULL_USAGE);
  assertEquals(events.length, 1);
  const finish = events[0];
  assert(finish?.type === 'finish');
  assertEquals(finish.finishReason, 'stop');
  assertCompleteUsage(finish.usage, FULL_USAGE);
});

Deno.test('TanStack usage: the completeness oracle rejects the old core-only projection', () => {
  const oldProjection = {
    promptTokens: FULL_USAGE.promptTokens,
    completionTokens: FULL_USAGE.completionTokens,
    totalTokens: FULL_USAGE.totalTokens,
  };
  assertThrows(() => assertCompleteUsage(oldProjection, FULL_USAGE));
});

Deno.test('TanStack usage: an omitted upstream usage remains omitted', async () => {
  const events = await collectEvents();
  assertEquals(events.length, 1);
  const finish = events[0];
  assert(finish?.type === 'finish');
  assertEquals(finish.usage, undefined);
});

Deno.test('TanStack bridge retains tool names across 0.52 tool-end events', async () => {
  const events = await collectChunks([
    {
      type: EventType.TOOL_CALL_START,
      toolCallId: 'call-1',
      toolCallName: 'weather',
    },
    {
      type: EventType.TOOL_CALL_ARGS,
      toolCallId: 'call-1',
      delta: '{"city":"Paris"}',
    },
    {
      type: EventType.TOOL_CALL_END,
      toolCallId: 'call-1',
    },
  ]);

  assertEquals(events, [{
    type: 'tool-call',
    toolCall: {
      id: 'call-1',
      name: 'weather',
      arguments: '{"city":"Paris"}',
    },
  }]);
});

Deno.test('TanStack bridge converts 0.52 AG-UI usage arrays', async () => {
  const events = await collectChunks([{
    type: EventType.RUN_FINISHED,
    threadId: 'thread-1',
    runId: 'run-1',
    usage: [{
      provider: 'test-provider',
      model: 'test-model',
      inputTokens: 2,
      outputTokens: 3,
      totalTokens: 6,
    }],
    finishReason: 'stop',
  }]);

  assertEquals(events, [{
    type: 'finish',
    usage: { promptTokens: 2, completionTokens: 3, totalTokens: 6 },
    finishReason: 'stop',
  }]);
});

Deno.test('TanStack bridge forwards threadId, reasoning, and promptCache onto chat() options', async () => {
  interface SeenChatOptions {
    readonly threadId?: unknown;
    readonly reasoning?: unknown;
    readonly promptCache?: unknown;
  }
  let seen: SeenChatOptions | undefined;
  const adapter: AnyTextAdapter = {
    kind: 'text',
    name: 'capture',
    model: 'capture-model',
    '~types': {
      providerOptions: {},
      inputModalities: [],
      messageMetadataByModality: {},
      toolCapabilities: [],
      toolCallMetadata: {},
      systemPromptMetadata: {},
    },
    chatStream(options: SeenChatOptions): AsyncIterable<StreamChunk> {
      seen = {
        threadId: options.threadId,
        reasoning: options.reasoning,
        promptCache: options.promptCache,
      };
      return (async function* () {})();
    },
    structuredOutput(): Promise<never> {
      return Promise.reject(new Error('not used'));
    },
  };
  const client = toTanstackChatClient(adapter, {
    name: 'capture',
    kind: 'text',
    mapReasoning: (options) => options.reasoningEffort,
  });

  for await (
    const _event of client.stream({
      messages: [{ role: 'user', content: 'hello' }],
      threadId: 'thread-stable-42',
      options: { reasoningEffort: 'xhigh', promptCache: { retention: 'long', key: 'cache-k' } },
    })
  ) {
    // Drain empty stream.
  }

  assertEquals(seen?.threadId, 'thread-stable-42');
  assertEquals(seen?.reasoning, { level: 'xhigh', summary: true });
  assertEquals(seen?.promptCache, { retention: 'long', key: 'cache-k' });
});
