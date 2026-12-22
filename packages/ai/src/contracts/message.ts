/**
 * Conversation message contract.
 *
 * The single canonical message shape passed to model providers and threaded
 * through the agent loop. Structurally aligned with `@tanstack/ai`'s
 * `ModelMessage` so E2 adapters map without translation.
 *
 * @module
 */

import type { MessageContent } from './content.ts';
import type { ToolCall } from './tool.ts';

/**
 * Role of a message author within a conversation.
 */
export type MessageRole = 'system' | 'user' | 'assistant' | 'tool';

/**
 * A signed (or redacted) reasoning block captured from an assistant turn so it
 * can be replayed back to the provider across subsequent tool-loop steps.
 */
export interface ThinkingBlock {
  /** Reasoning summary/content text (empty string for redacted blocks). */
  readonly content: string;
  /** Provider-issued integrity signature or encrypted payload for replay. */
  readonly signature?: string;
  /** Marks a provider-encrypted thinking block (`content` empty, payload in `signature`). */
  readonly redacted?: boolean;
}

/**
 * A single conversation message.
 *
 * - `assistant` messages may carry {@linkcode Message.toolCalls} and
 *   {@linkcode Message.thinking} (replayed across tool steps).
 * - `tool` messages carry the result of a prior tool call, set
 *   {@linkcode Message.toolCallId} to correlate it, and may set
 *   {@linkcode Message.isError} when the tool failed.
 */
export interface Message {
  /** Author role. */
  readonly role: MessageRole;
  /** The message body — text or multimodal parts. */
  readonly content: MessageContent;
  /** Optional author label (e.g. a tool or participant name). */
  readonly name?: string;
  /** Correlates a `tool`-role message with the originating call. */
  readonly toolCallId?: string;
  /** Tool calls requested by an `assistant` message. */
  readonly toolCalls?: readonly ToolCall[];
  /** Signed/redacted reasoning blocks attached to an `assistant` message for replay. */
  readonly thinking?: readonly ThinkingBlock[];
  /** Marks a `tool`-role message as a tool execution failure (`is_error` on Anthropic). */
  readonly isError?: boolean;
}
