/**
 * Stores the A2UI chunks of an agent loop in a durable chat.
 *
 * @module
 */

import type { A2uiMessageChunk, A2uiStreamStatusChunk } from '@netscript/ai/contracts';
import { type ChatA2uiCustomPayload, createChatA2uiChunk } from './durable-chunks.ts';

/** Options of {@link createAgentA2uiEncoder}. */
export interface AgentA2uiEncoderOptions {
  /** ID of the assistant message that owns the surfaces. */
  readonly messageId: string;
}

/**
 * Turns an A2UI chunk of an agent loop into a durable chunk.
 *
 * Returns `undefined` for the status `streaming`, because there is nothing to store yet.
 */
export type AgentA2uiEncoder = (
  chunk: A2uiMessageChunk | A2uiStreamStatusChunk,
) => ReturnType<typeof createChatA2uiChunk> | undefined;

const TRUNCATED = {
  code: 'A2UI_STREAM_TRUNCATED',
  message: 'The response ended inside an A2UI block.',
};

/** Returns the stored form of a chunk without its place in the message. */
function payloadOf(
  chunk: A2uiMessageChunk | A2uiStreamStatusChunk,
): Omit<ChatA2uiCustomPayload, 'messageId' | 'seq'> | undefined {
  if (chunk.type === 'a2ui-message') {
    const { message, hostOnlyPaths, modelVisiblePaths } = chunk;
    return {
      event: message,
      ...(hostOnlyPaths ? { hostOnlyPaths } : {}),
      ...(modelVisiblePaths ? { modelVisiblePaths } : {}),
    };
  }
  if (chunk.status === 'streaming') return undefined;
  const { status, surfaceId, isFinal, error } = chunk;
  const stored = error
    ? { code: error.code, message: error.message }
    : status === 'truncated'
    ? TRUNCATED
    : undefined;
  return {
    event: {
      type: 'a2ui-stream-status',
      ...(surfaceId !== undefined ? { surfaceId } : {}),
      isFinal,
      ...(stored ? { error: stored } : {}),
    },
  };
}

/**
 * Creates an encoder for the surfaces of one assistant message.
 *
 * It numbers the chunks, so use one encoder for the whole message.
 *
 * @example Store the surfaces of an agent beside its text
 * ```ts
 * import { createAgentA2uiEncoder } from '@netscript/fresh/ai';
 * import type { AgentChunk } from '@netscript/ai/contracts';
 *
 * async function* surfacesOf(chunks: AsyncIterable<AgentChunk>, messageId: string) {
 *   const encode = createAgentA2uiEncoder({ messageId });
 *   for await (const chunk of chunks) {
 *     if (chunk.type !== 'a2ui-message' && chunk.type !== 'a2ui-stream-status') continue;
 *     const stored = encode(chunk);
 *     if (stored) yield stored;
 *   }
 * }
 * ```
 */
export function createAgentA2uiEncoder({ messageId }: AgentA2uiEncoderOptions): AgentA2uiEncoder {
  let seq = 0;
  return (chunk) => {
    const payload = payloadOf(chunk);
    return payload && createChatA2uiChunk({ messageId, seq: seq++, ...payload });
  };
}
