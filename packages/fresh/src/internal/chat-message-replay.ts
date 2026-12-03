/** Native message, A2UI, and MCP App append replay policy over the TanStack chunk protocol. @module */
import type { StreamChunk, UIMessage } from '@tanstack/ai';
import { StreamProcessor } from '@tanstack/ai/client';
import { toMessageEchoChunks } from '@durable-streams/tanstack-ai-transport';
import {
  foldA2uiCustomChunk,
  foldMcpAppCustomChunk,
  NETSCRIPT_CHAT_A2UI_CHUNK,
  NETSCRIPT_CHAT_MCP_APP_CHUNK,
} from '../runtime/ai/a2ui/durable-chunks.ts';

const MESSAGE_APPEND = 'netscript.chat.messages';

/** Encode complete new messages once, alongside compatible upstream text echoes. */
export function chatMessageChunks(messages: readonly unknown[]): readonly unknown[] {
  if (messages.length === 0) return [];
  // The native event follows the echoes so replay restores original parts.
  const chunks: unknown[] = messages.flatMap((message) =>
    toMessageEchoChunks(message as Parameters<typeof toMessageEchoChunks>[0])
  );
  chunks.push({ type: 'CUSTOM', name: MESSAGE_APPEND, value: messages });
  return chunks;
}

/** Replay native appends, A2UI/MCP-App CUSTOM chunks, and ordinary chunks through one upstream reducer. */
export function createChatMessageReplay(initialMessages: readonly unknown[] = []): {
  readonly apply: (chunk: unknown) => unknown;
  readonly messages: () => readonly unknown[];
} {
  const processor = new StreamProcessor();
  processor.setMessages(structuredClone(initialMessages) as UIMessage[]);
  const seenA2uiSeqs = new Set<string>();
  return {
    messages: () => processor.getMessages(),
    apply(chunk) {
      if (chunk === null || typeof chunk !== 'object') return chunk;
      const record = chunk as Record<string, unknown>;
      if (record.type === 'CUSTOM' && record.name === MESSAGE_APPEND) {
        if (!Array.isArray(record.value)) throw new Error('Invalid durable chat message append.');
        const messages = new Map(processor.getMessages().map((message) => [message.id, message]));
        for (const message of record.value as UIMessage[]) messages.set(message.id, message);
        processor.setMessages([...messages.values()]);
        // Consumers speak the standard snapshot protocol, not the storage extension.
        return { type: 'MESSAGES_SNAPSHOT', messages: processor.getMessages() };
      }
      if (record.type === 'CUSTOM' && record.name === NETSCRIPT_CHAT_A2UI_CHUNK) {
        const cloned: unknown[] = structuredClone(processor.getMessages());
        foldA2uiCustomChunk(cloned, record.value, seenA2uiSeqs);
        processor.setMessages(cloned as UIMessage[]);
        return { type: 'MESSAGES_SNAPSHOT', messages: processor.getMessages() };
      }
      if (record.type === 'CUSTOM' && record.name === NETSCRIPT_CHAT_MCP_APP_CHUNK) {
        const cloned: unknown[] = structuredClone(processor.getMessages());
        foldMcpAppCustomChunk(cloned, record.value);
        processor.setMessages(cloned as UIMessage[]);
        return { type: 'MESSAGES_SNAPSHOT', messages: processor.getMessages() };
      }
      const previousLength = processor.getMessages().length;
      processor.processChunk(chunk as StreamChunk);
      if (record.type !== 'MESSAGES_SNAPSHOT') {
        // StreamProcessor stamps newly synthesized messages with the reader's
        // wall clock. That is not persisted data and changes on every reload.
        const messages = processor.getMessages();
        for (let index = previousLength; index < messages.length; index++) {
          delete messages[index].createdAt;
        }
      }
      return chunk;
    },
  };
}
