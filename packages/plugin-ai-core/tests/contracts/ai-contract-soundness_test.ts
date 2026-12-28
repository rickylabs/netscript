import { assert, assertEquals } from '@std/assert';
import type {
  A2uiMessageChunk,
  A2uiStreamStatusChunk,
  AgentChunk,
  McpAppResourceChunk,
} from '@netscript/ai/contracts';
import { A2UI_BASIC_CATALOG_ID } from '@netscript/ai/a2ui';
import { MCP_APP_RESOURCE_MIME_TYPE } from '@netscript/ai/mcp-apps';
import type {
  ChatChunk,
  ChatInput,
  EmbedInput,
  EmbedResponse,
  ModelsResponse,
  ReasoningChunk,
  ToolInvokeResponse,
  TranscribeResponse,
} from '../../src/contracts/v1/mod.ts';
import { ChatChunkSchema } from '../../src/contracts/v1/mod.ts';
import { aiContractV1, createAiRouter } from '../../mod.ts';

// Type-level soundness assertions for the precise AI contract.
// Each `@ts-expect-error` must stay an error; otherwise the contract surface has
// been loosened back to `any`/`unknown` in a way the compiler can no longer guard.

const _validChatInput = {
  model: 'anthropic:claude-sonnet-4-5',
  messages: [{ role: 'user', content: 'hello' }],
} satisfies ChatInput;

const _badChatInput: ChatInput = {
  model: 'anthropic:claude-sonnet-4-5',
  messages: [
    {
      // @ts-expect-error - role must be a MessageRole
      role: 'visitor',
      content: 'hello',
    },
  ],
};

const _badModelsResponse: ModelsResponse = {
  models: [{
    id: 'claude',
    // @ts-expect-error - provider must be a string
    provider: 123,
  }],
};

const _badToolResponse: ToolInvokeResponse = {
  content: 'ok',
  // @ts-expect-error - state must be complete/error
  state: 'pending',
};

const _validEmbedInput = {
  model: { provider: 'demo', model: 'embed' },
  input: ['one', 'two'],
} satisfies EmbedInput;

const _badEmbedResponse: EmbedResponse = {
  // @ts-expect-error - embeddings must be arrays of numbers
  embeddings: [['not-a-number']],
};

const _badTranscribeResponse: TranscribeResponse = {
  // @ts-expect-error - text must be a string
  text: 42,
};

const _router = createAiRouter({
  describe: () => ({
    pluginName: '@netscript/plugin-ai',
    contractVersions: ['v1'],
    routeGroups: ['ai'],
    capabilities: ['chat'],
  }),
  async *chat() {
    yield { type: 'done' as const };
  },
  models: () => ({ models: [] }),
  invokeTool: () => ({ content: 'No tools registered.', state: 'error' as const }),
  embed: () => ({ embeddings: [] }),
  transcribe: () => ({ text: '' }),
});

const _validReasoningChunk = {
  type: 'reasoning',
  delta: 'thinking...',
} satisfies ReasoningChunk;

const _reasoningIsChatChunk: ChatChunk = _validReasoningChunk;

// Compile-time bidirectional lockstep drift guard: ChatChunk and @netscript/ai/contracts
// AgentChunk must match on every discriminant tag and UI frame shape.
type AssertExact<T, U> = [T] extends [U] ? ([U] extends [T] ? true : never) : never;
const _chunkTypeLockstep: AssertExact<ChatChunk['type'], AgentChunk['type']> = true;
const _a2uiMsgShapeLockstep: AssertExact<
  Extract<ChatChunk, { type: 'a2ui-message' }>,
  A2uiMessageChunk
> = true;
const _a2uiStatusShapeLockstep: AssertExact<
  Extract<ChatChunk, { type: 'a2ui-stream-status' }>,
  A2uiStreamStatusChunk
> = true;
const _mcpAppShapeLockstep: AssertExact<
  Extract<ChatChunk, { type: 'mcp-app-resource' }>,
  McpAppResourceChunk
> = true;

const _validA2uiMessageChunk = {
  type: 'a2ui-message',
  surfaceId: 'surface-1',
  isFinal: true,
  message: {
    version: '1.0',
    createSurface: { surfaceId: 'surface-1', catalogId: A2UI_BASIC_CATALOG_ID },
  },
  hostOnlyPaths: ['/iban'],
  modelVisiblePaths: ['/city'],
} satisfies A2uiMessageChunk;
const _a2uiMessageIsChatChunk: ChatChunk = _validA2uiMessageChunk;

const _validA2uiStreamStatusChunk = {
  type: 'a2ui-stream-status',
  surfaceId: 'surface-1',
  status: 'truncated',
  isFinal: false,
  error: { code: 'A2UI_EXPRESS_TRUNCATED', message: 'Truncated block', line: 2, column: 5 },
} satisfies A2uiStreamStatusChunk;
const _a2uiStatusIsChatChunk: ChatChunk = _validA2uiStreamStatusChunk;

const _validMcpAppResourceChunk = {
  type: 'mcp-app-resource',
  uri: 'ui://charts/revenue',
  mimeType: MCP_APP_RESOURCE_MIME_TYPE,
  serverName: 'analytics',
  toolCallId: 'call-1',
  meta: { prefersBorder: true },
} satisfies McpAppResourceChunk;
const _mcpAppIsChatChunk: ChatChunk = _validMcpAppResourceChunk;

const _badMcpAppChunk: ChatChunk = {
  type: 'mcp-app-resource',
  // @ts-expect-error - uri must be a string
  uri: 42,
  mimeType: MCP_APP_RESOURCE_MIME_TYPE,
};

const _badA2uiStatusChunk: ChatChunk = {
  type: 'a2ui-stream-status',
  // @ts-expect-error - status must be one of streaming | complete | truncated | error
  status: 'unknown',
  isFinal: false,
};

Deno.test('chat chunk schema validates reasoning, A2UI, and MCP App frames (lockstep with @netscript/ai)', () => {
  assertEquals(_chunkTypeLockstep, true);
  const parsed = ChatChunkSchema.parse(_validReasoningChunk);
  assertEquals(parsed, { type: 'reasoning', delta: 'thinking...' });
  assert(!ChatChunkSchema.safeParse({ type: 'reasoning' }).success);
  assertEquals(_reasoningIsChatChunk.type, 'reasoning');

  // The schema drops what it does not know, and a lost path list would open a private value.
  assertEquals(ChatChunkSchema.parse(_validA2uiMessageChunk), _validA2uiMessageChunk);
  assertEquals(_a2uiMessageIsChatChunk.type, 'a2ui-message');
  assert(
    !ChatChunkSchema.safeParse({
      type: 'a2ui-message',
      isFinal: true,
      message: { version: '2.0', deleteSurface: { surfaceId: 's' } },
    }).success,
  );

  assertEquals(ChatChunkSchema.parse(_validA2uiStreamStatusChunk).type, 'a2ui-stream-status');
  assertEquals(_a2uiStatusIsChatChunk.type, 'a2ui-stream-status');
  assertEquals(_badA2uiStatusChunk.type, 'a2ui-stream-status');

  assertEquals(ChatChunkSchema.parse(_validMcpAppResourceChunk).type, 'mcp-app-resource');
  assertEquals(_mcpAppIsChatChunk.type, 'mcp-app-resource');
  assertEquals(_badMcpAppChunk.type, 'mcp-app-resource');
  assert(
    !ChatChunkSchema.safeParse({
      type: 'mcp-app-resource',
      uri: 'https://evil.example/widget',
      mimeType: MCP_APP_RESOURCE_MIME_TYPE,
    }).success,
  );
  assert(
    !ChatChunkSchema.safeParse({
      type: 'mcp-app-resource',
      uri: 'ui://',
      mimeType: MCP_APP_RESOURCE_MIME_TYPE,
    }).success,
  );
  const pollutedMeta = JSON.parse('{"__proto__":{"polluted":true}}');
  assert(
    !ChatChunkSchema.safeParse({
      type: 'mcp-app-resource',
      uri: 'ui://charts/revenue',
      mimeType: MCP_APP_RESOURCE_MIME_TYPE,
      meta: pollutedMeta,
    }).success,
  );
});

Deno.test('ai contract exposes a precise, non-loosened type surface', () => {
  assertEquals(typeof aiContractV1.chat, 'object');
  assertEquals(typeof aiContractV1.models, 'object');
  assertEquals(_validChatInput.model, 'anthropic:claude-sonnet-4-5');
  assertEquals(_badChatInput.messages[0]?.role as unknown, 'visitor');
  assertEquals(_badModelsResponse.models[0]?.provider as unknown, 123);
  assertEquals(_badToolResponse.state as unknown, 'pending');
  assertEquals(_validEmbedInput.input.length, 2);
  assertEquals(_badEmbedResponse.embeddings[0]?.[0] as unknown, 'not-a-number');
  assertEquals(_badTranscribeResponse.text as unknown, 42);
  assertEquals(typeof _router.chat, 'object');
});

Deno.test('ai contract carries validated Standard Schema base error data', () => {
  const errorMap = aiContractV1.models['~orpc'].errorMap;

  for (const code of ['NOT_FOUND', 'VALIDATION_ERROR', 'INTERNAL'] as const) {
    const definition = errorMap[code];
    assert(definition?.data, `${code} must carry a data schema`);
    assertEquals(definition.data['~standard'].version, 1);
    assertEquals(typeof definition.data['~standard'].validate, 'function');
  }
});
