/**
 * Concrete Zod schemas for A2UI v1.0 and MCP Apps streaming chunk variants on `AgentChunk`.
 *
 * Split from `ai.contract-schemas.ts` so every contract schema file stays under the 300-line
 * doctrine cap while preserving concrete Zod types under `--isolatedDeclarations`.
 *
 * @module
 */

import { z } from 'zod';
import { type AgentToRendererMessage, parseAgentToRendererMessage } from '@netscript/ai/a2ui';

const metadataRecordZodSchema: z.ZodRecord<z.ZodString, z.ZodUnknown> = z.record(
  z.string(),
  z.unknown(),
);

const a2uiAgentMessageZodSchema: z.ZodCustom<AgentToRendererMessage, AgentToRendererMessage> = z
  .custom<AgentToRendererMessage>(
    (val) => parseAgentToRendererMessage(val).ok,
    'Invalid A2UI v1.0 AgentToRendererMessage payload.',
  );

/** Concrete schema for an {@link import('@netscript/ai/contracts').A2uiMessageChunk}. */
export const a2uiMessageChunkZodSchema: z.ZodObject<{
  type: z.ZodLiteral<'a2ui-message'>;
  message: typeof a2uiAgentMessageZodSchema;
  surfaceId: z.ZodOptional<z.ZodString>;
  isFinal: z.ZodBoolean;
}> = z.object({
  type: z.literal('a2ui-message'),
  message: a2uiAgentMessageZodSchema,
  surfaceId: z.string().optional(),
  isFinal: z.boolean(),
});

const a2uiStreamErrorZodSchema: z.ZodObject<{
  code: z.ZodString;
  message: z.ZodString;
  line: z.ZodOptional<z.ZodNumber>;
  column: z.ZodOptional<z.ZodNumber>;
}> = z.object({
  code: z.string(),
  message: z.string(),
  line: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
});

/** Concrete schema for an {@link import('@netscript/ai/contracts').A2uiStreamStatusChunk}. */
export const a2uiStreamStatusChunkZodSchema: z.ZodObject<{
  type: z.ZodLiteral<'a2ui-stream-status'>;
  surfaceId: z.ZodOptional<z.ZodString>;
  status: z.ZodEnum<{
    streaming: 'streaming';
    complete: 'complete';
    truncated: 'truncated';
    error: 'error';
  }>;
  isFinal: z.ZodBoolean;
  error: z.ZodOptional<typeof a2uiStreamErrorZodSchema>;
}> = z.object({
  type: z.literal('a2ui-stream-status'),
  surfaceId: z.string().optional(),
  status: z.enum(['streaming', 'complete', 'truncated', 'error']),
  isFinal: z.boolean(),
  error: a2uiStreamErrorZodSchema.optional(),
});

/** Concrete schema for an {@link import('@netscript/ai/contracts').McpAppResourceChunk}. */
export const mcpAppResourceChunkZodSchema: z.ZodObject<{
  type: z.ZodLiteral<'mcp-app-resource'>;
  uri: z.ZodString;
  mimeType: z.ZodString;
  serverName: z.ZodOptional<z.ZodString>;
  toolCallId: z.ZodOptional<z.ZodString>;
  meta: z.ZodOptional<typeof metadataRecordZodSchema>;
}> = z.object({
  type: z.literal('mcp-app-resource'),
  uri: z.string(),
  mimeType: z.string(),
  serverName: z.string().optional(),
  toolCallId: z.string().optional(),
  meta: metadataRecordZodSchema.optional(),
});
