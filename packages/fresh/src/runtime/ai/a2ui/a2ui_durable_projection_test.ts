import { assert, assertEquals } from '@std/assert';
import { convertMessagesToModelMessages, type UIMessage } from '@tanstack/ai';
import { StreamProcessor } from '@tanstack/ai/client';
import { A2UI_BASIC_CATALOG_ID, A2UI_PROTOCOL_VERSION } from '@netscript/ai/a2ui';
import {
  chatMessageChunks,
  createChatMessageReplay,
} from '../../../internal/chat-message-replay.ts';
import {
  createChatA2uiChunk,
  createChatMcpAppChunk,
  projectChatSnapshot,
  projectHistoryForModel,
  type TypedResultA2uiProjector,
} from '../mod.ts';

function runLiveSubscribe(chunks: readonly unknown[]) {
  const replay = createChatMessageReplay();
  const liveProcessor = new StreamProcessor();
  for (const chunk of chunks) {
    const forwarded = replay.apply(chunk);
    if (
      forwarded !== null && typeof forwarded === 'object' &&
      (forwarded as Record<string, unknown>).type === 'MESSAGES_SNAPSHOT'
    ) {
      liveProcessor.setMessages(
        structuredClone((forwarded as { messages: UIMessage[] }).messages),
      );
    } else {
      liveProcessor.processChunk(forwarded as Parameters<StreamProcessor['processChunk']>[0]);
    }
  }
  return liveProcessor.getMessages();
}

function runColdMaterialize(chunks: readonly unknown[]) {
  const replay = createChatMessageReplay();
  for (const chunk of chunks) {
    replay.apply(chunk);
  }
  return replay.messages();
}

Deno.test('One-Projection Law: append -> live subscribe and append -> cold materialize produce byte-identical RenderPart[] for A2UI surfaces, ordering, deletion, truncation, dedup, and MCP Apps', () => {
  const msgId = 'assistant-turn-1';
  const chunks: unknown[] = [
    ...chatMessageChunks([
      { id: 'user-1', role: 'user', parts: [{ type: 'text', content: 'Show incident status' }] },
      {
        id: msgId,
        role: 'assistant',
        parts: [{ type: 'text', content: 'Live incident summary:' }],
      },
    ]),
    // Out-of-order update before createSurface MUST be ignored.
    createChatA2uiChunk({
      messageId: msgId,
      seq: 0,
      event: {
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: { surfaceId: 'inc-card', path: '/title', value: 'Stale before create' },
      },
    }),
    // Create primary surface
    createChatA2uiChunk({
      messageId: msgId,
      seq: 1,
      modelVisiblePaths: ['/status'],
      event: {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: 'inc-card',
          catalogId: A2UI_BASIC_CATALOG_ID,
          sendDataModel: false,
          components: [
            { id: 'root', component: 'Text', text: { '@path': '/status' }, variant: 'body' },
          ],
          dataModel: { status: 'Investigating', internalToken: 'host-secret' },
        },
      },
    }),
    // Duplicate (messageId, seq=1) redelivery MUST be idempotent.
    createChatA2uiChunk({
      messageId: msgId,
      seq: 1,
      event: {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: 'inc-card',
          catalogId: A2UI_BASIC_CATALOG_ID,
          components: [{ id: 'root', component: 'Text', text: 'DUPLICATE OVERWRITE' }],
        },
      },
    }),
    // Update components + data model
    createChatA2uiChunk({
      messageId: msgId,
      seq: 2,
      event: {
        version: A2UI_PROTOCOL_VERSION,
        updateComponents: {
          surfaceId: 'inc-card',
          components: [
            { id: 'root', component: 'Column', children: ['body'] },
            { id: 'body', component: 'Text', text: { '@path': '/status' }, variant: 'body' },
          ],
        },
      },
    }),
    createChatA2uiChunk({
      messageId: msgId,
      seq: 3,
      event: {
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: { surfaceId: 'inc-card', path: '/status', value: 'Mitigated' },
      },
    }),
    // Second surface created then deleted (updates after deleteSurface MUST be ignored).
    createChatA2uiChunk({
      messageId: msgId,
      seq: 4,
      event: {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: 'ephemeral-banner',
          catalogId: A2UI_BASIC_CATALOG_ID,
          components: [{ id: 'root', component: 'Text', text: 'Temporary' }],
        },
      },
    }),
    createChatA2uiChunk({
      messageId: msgId,
      seq: 5,
      event: {
        version: A2UI_PROTOCOL_VERSION,
        deleteSurface: { surfaceId: 'ephemeral-banner' },
      },
    }),
    createChatA2uiChunk({
      messageId: msgId,
      seq: 6,
      event: {
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: { surfaceId: 'ephemeral-banner', path: '/x', value: 'must-ignore' },
      },
    }),
    // Third surface truncated mid-stream (`isFinal: false` with error)
    createChatA2uiChunk({
      messageId: msgId,
      seq: 7,
      event: {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: 'truncated-card',
          catalogId: A2UI_BASIC_CATALOG_ID,
          components: [{ id: 'root', component: 'Text', text: 'Partial' }],
        },
      },
    }),
    createChatA2uiChunk({
      messageId: msgId,
      seq: 8,
      event: {
        type: 'a2ui-stream-status',
        surfaceId: 'truncated-card',
        isFinal: false,
        error: { code: 'TRUNCATED_A2UI_BLOCK', message: 'Max tokens reached before </a2ui>' },
      },
    }),
    // MCP App resource attachment + duplicate toolCallId redelivery
    createChatMcpAppChunk({
      messageId: msgId,
      toolCallId: 'call-map-1',
      toolName: 'render_topology',
      serverId: 'topology-mcp',
      resourceUri: 'ui://topology.acme.example/map',
      mimeType: 'text/html;profile=mcp-app',
      meta: { prefersBorder: true },
    }),
    createChatMcpAppChunk({
      messageId: msgId,
      toolCallId: 'call-map-1',
      toolName: 'render_topology',
      serverId: 'topology-mcp',
      resourceUri: 'ui://topology.acme.example/map',
      mimeType: 'text/html;profile=mcp-app',
      meta: { prefersBorder: true },
    }),
  ];

  const liveMessages = runLiveSubscribe(chunks);
  const coldMessages = runColdMaterialize(chunks);

  const liveProjected = projectChatSnapshot(liveMessages);
  const coldProjected = projectChatSnapshot(coldMessages);

  assertEquals(JSON.stringify(liveProjected), JSON.stringify(coldProjected));

  const surfaceParts = liveProjected.renderParts.filter((p) => p.kind === 'a2ui-surface');
  assertEquals(surfaceParts.length, 2, 'deleted ephemeral-banner must not project');
  assertEquals(surfaceParts[0]?.id, `${msgId}:a2ui:inc-card`);
  assertEquals(surfaceParts[0]?.isFinal, true);
  assertEquals(surfaceParts[0]?.surfaceState?.dataModel.status, 'Mitigated');
  assertEquals(Object.keys(surfaceParts[0]?.surfaceState?.components ?? {}).sort(), [
    'body',
    'root',
  ]);

  assertEquals(surfaceParts[1]?.id, `${msgId}:a2ui:truncated-card`);
  assertEquals(surfaceParts[1]?.isFinal, false);
  assertEquals(surfaceParts[1]?.error?.code, 'TRUNCATED_A2UI_BLOCK');

  const mcpParts = liveProjected.renderParts.filter((p) => p.kind === 'mcp-app');
  assertEquals(mcpParts.length, 1, 'duplicate toolCallId must deduplicate');
  assertEquals(mcpParts[0]?.id, `${msgId}:mcp-app:call-map-1`);
  assertEquals(mcpParts[0]?.serverId, 'topology-mcp');
  assertEquals(mcpParts[0]?.resourceUri, 'ui://topology.acme.example/map');
});

Deno.test('One-Projection Law: TypedResultA2uiProjector and legacy sessions project identically', () => {
  const legacyChunks = chatMessageChunks([
    { id: 'u1', role: 'user', parts: [{ type: 'text', content: 'Check billing' }] },
    {
      id: 'a1',
      role: 'assistant',
      parts: [
        {
          type: 'tool-call',
          toolCallId: 'tc-99',
          toolName: 'billing_summary',
          state: 'complete',
          input: { accountId: 'acct-1' },
          output: { balanceUsd: 420 },
        },
        { type: 'text', content: 'Here is your balance.' },
      ],
    },
  ]);

  const billingProjector: TypedResultA2uiProjector = ({ toolCallId, output }) => {
    const balance = (output as { balanceUsd?: number })?.balanceUsd ?? 0;
    return [
      {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: `billing-${toolCallId}`,
          catalogId: A2UI_BASIC_CATALOG_ID,
          components: [{ id: 'root', component: 'Text', text: `$${balance}` }],
          dataModel: { balance },
        },
      },
    ];
  };

  const projectors = new Map([['billing_summary', billingProjector]]);
  const live = projectChatSnapshot(runLiveSubscribe(legacyChunks), { projectors });
  const cold = projectChatSnapshot(runColdMaterialize(legacyChunks), { projectors });
  assertEquals(JSON.stringify(live), JSON.stringify(cold));

  // Legacy projection without projectors stays untouched (only text + tool parts).
  const legacyOnly = projectChatSnapshot(runColdMaterialize(legacyChunks));
  assertEquals(legacyOnly.renderParts.map((p) => p.kind), ['text', 'tool', 'text']);

  // With projector enabled, typed tool result deterministically adds an a2ui-surface part.
  assertEquals(live.renderParts.map((p) => p.kind), ['text', 'tool', 'a2ui-surface', 'text']);
  assertEquals(live.renderParts[2]?.surfaceId, 'billing-tc-99');
  assertEquals(live.renderParts[2]?.surfaceState?.dataModel.balance, 420);
});

Deno.test('Sensitive canary isolation: host-only dataModel never leaks through projectHistoryForModel or convertMessagesToModelMessages', () => {
  const canarySecret = 'CANARY_HOST_ONLY_SECRET_99123_DO_NOT_LEAK';
  const canaryErrorLeak = 'CANARY_ERROR_MESSAGE_LEAK_77441';
  const msgId = 'assistant-canary';

  const chunks: unknown[] = [
    ...chatMessageChunks([
      { id: 'u-canary', role: 'user', parts: [{ type: 'text', content: 'Open audit record' }] },
      { id: msgId, role: 'assistant', parts: [{ type: 'text', content: 'Loaded audit card.' }] },
    ]),
    createChatA2uiChunk({
      messageId: msgId,
      seq: 1,
      hostOnlyPaths: ['/audit/ssn'],
      modelVisiblePaths: ['/audit/publicStatus', '/audit/ssn'],
      event: {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: 'audit-surface',
          catalogId: A2UI_BASIC_CATALOG_ID,
          sendDataModel: true,
          components: [{ id: 'root', component: 'Text', text: { '@path': '/audit/publicStatus' } }],
          dataModel: {
            audit: {
              publicStatus: 'OPEN',
              ssn: canarySecret,
              implicitHostOnly: canarySecret,
            },
          },
        },
      },
    }),
    createChatA2uiChunk({
      messageId: msgId,
      seq: 2,
      event: {
        type: 'a2ui-stream-status',
        surfaceId: 'audit-surface',
        isFinal: false,
        error: { code: 'HYDRATION_FAILED', message: `Failed near ${canaryErrorLeak}` },
      },
    }),
  ];

  const nativeMessages = runColdMaterialize(chunks);
  // Sanity-check that the canary IS present in durable host-side state before projection.
  assert(JSON.stringify(nativeMessages).includes(canarySecret));
  assert(JSON.stringify(nativeMessages).includes(canaryErrorLeak));

  const projectedForModel = projectHistoryForModel(nativeMessages);
  const projectedJson = JSON.stringify(projectedForModel);

  assert(!projectedJson.includes(canarySecret), 'host-only canary leaked into projected history');
  assert(
    !projectedJson.includes(canaryErrorLeak),
    'raw surface error message leaked into projected history',
  );
  assert(!projectedJson.includes('"sendDataModel":true'), 'sendDataModel must not be true');
  assert(projectedJson.includes('OPEN'), 'explicit model-visible path must be preserved');
  assert(projectedJson.includes('HYDRATION_FAILED'), 'machine-readable error code must survive');

  // Feed projected history into real TanStack convertMessagesToModelMessages for Turn 2+ LLM call.
  const modelInput: unknown = projectedForModel;
  const modelMessages = convertMessagesToModelMessages(
    modelInput as Parameters<typeof convertMessagesToModelMessages>[0],
  );
  const modelJson = JSON.stringify(modelMessages);
  assert(!modelJson.includes(canarySecret), 'host-only canary leaked into Turn 2 ModelMessage[]');
  assert(!modelJson.includes(canaryErrorLeak), 'error canary leaked into Turn 2 ModelMessage[]');
});
