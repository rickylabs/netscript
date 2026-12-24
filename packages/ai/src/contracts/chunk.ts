/**
 * Agent-loop stream chunk contract.
 *
 * The agent loop (E3) is an async-iterable of these discriminated chunks.
 * Defining the union here lets provider adapters and consumers agree on the
 * wire vocabulary before the loop is implemented. Per Q1, a real
 * {@linkcode UsageChunk} is part of the union from day one.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../a2ui/domain/messages.ts';
import type { Message } from './message.ts';
import type { ToolCall, ToolResult } from './tool.ts';
import type { Usage } from './usage.ts';

/** Discriminant tags for {@linkcode AgentChunk}. */
export type AgentChunkType =
  | 'text'
  | 'reasoning'
  | 'tool-call'
  | 'tool-result'
  | 'a2ui-message'
  | 'a2ui-stream-status'
  | 'mcp-app-resource'
  | 'message'
  | 'usage'
  | 'error'
  | 'done';

/** Incremental assistant text output. */
export interface TextChunk {
  /** Discriminant. */
  readonly type: 'text';
  /** The text fragment appended this tick. */
  readonly delta: string;
}

/**
 * Incremental model reasoning / extended-thinking output.
 *
 * Emitted when a reasoning-capable provider streams its chain-of-thought deltas
 * (surfaced via {@linkcode import('./generation.ts').GenerationOptions}'s
 * `reasoningEffort`). Distinct from
 * {@linkcode TextChunk} so a UI can render the thinking trace separately from the
 * final answer; providers without a reasoning wire never emit it.
 */
export interface ReasoningChunk {
  /** Discriminant. */
  readonly type: 'reasoning';
  /** The reasoning fragment appended this tick. */
  readonly delta: string;
}

/** A tool invocation requested by the model. */
export interface ToolCallChunk {
  /** Discriminant. */
  readonly type: 'tool-call';
  /** The requested tool call. */
  readonly toolCall: ToolCall;
}

/** The result of an executed tool, fed back into the loop. */
export interface ToolResultChunk {
  /** Discriminant. */
  readonly type: 'tool-result';
  /** The executed tool's result. */
  readonly result: ToolResult;
}

/** A validated A2UI v1.0 agent-to-renderer message emitted during streaming. */
export interface A2uiMessageChunk {
  /** Discriminant. */
  readonly type: 'a2ui-message';
  /** Validated A2UI v1.0 agent-to-renderer wire message. */
  readonly message: AgentToRendererMessage;
  /** Owning A2UI surface identifier when applicable. */
  readonly surfaceId?: string;
  /** Whether the enclosing A2UI block reached clean termination. */
  readonly isFinal: boolean;
  /**
   * JSON Pointers into the data model whose values must not go back to the model.
   *
   * A server that expands macros fills this. The list holds paths and no values.
   */
  readonly hostOnlyPaths?: readonly string[];
  /** JSON Pointers into the data model whose values the model may read in a later turn. */
  readonly modelVisiblePaths?: readonly string[];
}

/** Terminal or incremental status signal for an A2UI stream block (including truncation). */
export interface A2uiStreamStatusChunk {
  /** Discriminant. */
  readonly type: 'a2ui-stream-status';
  /** Surface identifier when known. */
  readonly surfaceId?: string;
  /** Lifecycle status of the A2UI stream block. */
  readonly status: 'streaming' | 'complete' | 'truncated' | 'error';
  /** Whether the block completed cleanly (`false` on mid-block truncation). */
  readonly isFinal: boolean;
  /** Optional structural error descriptor (never carrying raw dataModel values). */
  readonly error?: {
    /** Stable machine-readable error code. */
    readonly code: string;
    /** Human-readable error message. */
    readonly message: string;
    /** Optional 1-based line number in the inference stream. */
    readonly line?: number;
    /** Optional 1-based column number in the inference stream. */
    readonly column?: number;
  };
}

/** An MCP Apps UI resource reference (`ui://...`) associated with a tool invocation. */
export interface McpAppResourceChunk {
  /** Discriminant. */
  readonly type: 'mcp-app-resource';
  /** `ui://` resource URI advertised via tool `_meta.ui.resourceUri`. */
  readonly uri: string;
  /** MIME type (for example `text/html;profile=mcp-app`). */
  readonly mimeType: string;
  /** Originating MCP server name when known. */
  readonly serverName?: string;
  /** Correlating tool call identifier when emitted from a tool execution. */
  readonly toolCallId?: string;
  /** Additional protocol metadata (`_meta.ui` CSP/permissions/border hints). */
  readonly meta?: Readonly<Record<string, unknown>>;
}

/** A fully-assembled message committed to the transcript. */
export interface MessageChunk {
  /** Discriminant. */
  readonly type: 'message';
  /** The completed message. */
  readonly message: Message;
}

/**
 * Token usage emitted by the loop. Q1: this is a real chunk the loop produces
 * (typically once per model step and/or at completion).
 */
export interface UsageChunk {
  /** Discriminant. */
  readonly type: 'usage';
  /** Usage accounted for the step/run. */
  readonly usage: Usage;
}

/** A recoverable or terminal error surfaced through the stream. */
export interface ErrorChunk {
  /** Discriminant. */
  readonly type: 'error';
  /** Human-readable error message. */
  readonly error: string;
  /** Underlying cause, when available. */
  readonly cause?: unknown;
}

/** Terminal chunk closing a run, optionally carrying final usage. */
export interface DoneChunk {
  /** Discriminant. */
  readonly type: 'done';
  /** Final usage for the run, when available. */
  readonly usage?: Usage;
}

/**
 * Discriminated union of everything the agent loop can stream.
 */
export type AgentChunk =
  | TextChunk
  | ReasoningChunk
  | ToolCallChunk
  | ToolResultChunk
  | A2uiMessageChunk
  | A2uiStreamStatusChunk
  | McpAppResourceChunk
  | MessageChunk
  | UsageChunk
  | ErrorChunk
  | DoneChunk;
