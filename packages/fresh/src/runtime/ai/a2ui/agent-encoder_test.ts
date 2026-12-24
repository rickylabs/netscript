import { assertEquals } from '@std/assert';
import type { A2uiMessageChunk, A2uiStreamStatusChunk } from '@netscript/ai/contracts';
import {
  chatMessageChunks,
  createChatMessageReplay,
} from '../../../internal/chat-message-replay.ts';
import { createAgentA2uiEncoder, projectChatSnapshot, projectHistoryForModel } from '../mod.ts';

const MESSAGE_ID = 'answer';

function created(surfaceId: string, dataModel = {}): A2uiMessageChunk {
  return {
    type: 'a2ui-message',
    surfaceId,
    isFinal: true,
    message: {
      version: '1.0',
      createSurface: {
        surfaceId,
        components: [{ id: 'root', component: 'Text', text: 'Ready' }],
        dataModel,
      },
    },
  };
}

const FAILED: A2uiStreamStatusChunk = {
  type: 'a2ui-stream-status',
  status: 'error',
  isFinal: false,
  error: { code: 'A2UI_UNKNOWN_COMPONENT', message: 'Unknown component.', line: 2, column: 4 },
};
const COMPLETE: A2uiStreamStatusChunk = {
  type: 'a2ui-stream-status',
  status: 'complete',
  isFinal: true,
};

/** Stores the chunks of an agent and returns the messages that a client reads back. */
function store(chunks: readonly (A2uiMessageChunk | A2uiStreamStatusChunk)[]): readonly unknown[] {
  const encode = createAgentA2uiEncoder({ messageId: MESSAGE_ID });
  const replay = createChatMessageReplay();
  for (const chunk of chatMessageChunks([{ id: MESSAGE_ID, role: 'assistant', parts: [] }])) {
    replay.apply(chunk);
  }
  for (const chunk of chunks) {
    const stored = encode(chunk);
    if (stored) replay.apply(stored);
  }
  return replay.messages();
}

function surfacesOf(messages: readonly unknown[]) {
  return projectChatSnapshot(messages as Parameters<typeof projectChatSnapshot>[0]).renderParts
    .filter(({ kind }) => kind === 'a2ui-surface')
    .map(({ surfaceId, isFinal, error }) => ({ surfaceId, isFinal, code: error?.code }));
}

Deno.test('the encoder stores what a client needs and numbers it', () => {
  const encode = createAgentA2uiEncoder({ messageId: MESSAGE_ID });
  const message = created('s');
  assertEquals(
    encode({ type: 'a2ui-stream-status', status: 'streaming', isFinal: false }),
    undefined,
  );
  assertEquals(
    encode({ ...message, hostOnlyPaths: ['/iban'], modelVisiblePaths: ['/city'] })
      ?.value,
    {
      messageId: MESSAGE_ID,
      seq: 0,
      event: message.message,
      hostOnlyPaths: ['/iban'],
      modelVisiblePaths: ['/city'],
    },
  );
  assertEquals(encode(FAILED)?.value, {
    messageId: MESSAGE_ID,
    seq: 1,
    event: {
      type: 'a2ui-stream-status',
      isFinal: false,
      error: { code: 'A2UI_UNKNOWN_COMPONENT', message: 'Unknown component.' },
    },
  });
  assertEquals(
    encode({ type: 'a2ui-stream-status', status: 'truncated', isFinal: false })?.value.event,
    {
      type: 'a2ui-stream-status',
      isFinal: false,
      error: {
        code: 'A2UI_STREAM_TRUNCATED',
        message: 'The response ended inside an A2UI block.',
      },
    },
  );
});

Deno.test('a block that fails does not break a surface that is complete', () => {
  assertEquals(surfacesOf(store([created('s'), COMPLETE, FAILED])), [
    { surfaceId: 's', isFinal: true, code: undefined },
    { surfaceId: 'surface-2', isFinal: false, code: 'A2UI_UNKNOWN_COMPONENT' },
  ]);
});

Deno.test('a completed block without a surface adds nothing and repairs nothing', () => {
  assertEquals(surfacesOf(store([COMPLETE])), []);
  assertEquals(surfacesOf(store([FAILED, COMPLETE])), [
    { surfaceId: 'surface-0', isFinal: false, code: 'A2UI_UNKNOWN_COMPONENT' },
  ]);
});

Deno.test('the paths of an agent decide what the model reads in the next turn', () => {
  const messages = store([
    {
      ...created('s', { iban: 'private-value', city: 'Basel', note: 'unlisted-value' }),
      hostOnlyPaths: ['/iban'],
      modelVisiblePaths: ['/city'],
    },
  ]);
  const history = JSON.stringify(projectHistoryForModel(messages));
  assertEquals(history.includes('Basel'), true);
  assertEquals(history.includes('private-value'), false);
  assertEquals(history.includes('unlisted-value'), false);
});
