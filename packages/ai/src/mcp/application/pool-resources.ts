/**
 * Internal helpers extracting `ui://` MCP App resources and `application/a2ui+json`
 * A2UI-over-MCP resources from {@link McpToolResult} payloads while honoring result-level
 * `_meta.ui` override precedence over tool-level declarations.
 *
 * @module
 */

import {
  extractA2uiMcpResources,
  type ExtractedA2uiMcpResource,
} from '../../a2ui/mcp/domain/resources.ts';
import type { McpUiResourceMeta } from '../../mcp-apps/domain/types.ts';
import {
  parseMcpUiResourceMeta,
  resolveToolUiResourceUri,
} from '../../mcp-apps/domain/visibility.ts';
import type { McpToolResult } from '../../ports/mcp-transport.ts';

/** Data-only `ui://` resource surfaced from an MCP tool result. */
export interface McpUiResource {
  /** The original `ui://` resource URI. */
  readonly uri: string;
  /** Alias consumed by iframe/widget renderers. */
  readonly src: string;
  /** MIME type of the resource payload, when advertised by the server. */
  readonly mimeType?: string;
  /** Inline text payload, when the server returns one. */
  readonly text?: string;
  /** Inline base64 payload, when the server returns one. */
  readonly blob?: string;
  /** MCP server id that produced the resource. */
  readonly serverId?: string;
  /** Server-native tool name that produced the resource. */
  readonly toolName?: string;
  /** Tool-call id associated with the result, when present. */
  readonly toolCallId?: string;
  /** Resource-level `_meta.ui` (`csp`, `permissions`, `prefersBorder`, `domain`) when present. */
  readonly uiMeta?: McpUiResourceMeta;
}

/** MCP tool result plus extracted `ui://` and `application/a2ui+json` resources. */
export interface McpPooledToolResult extends McpToolResult {
  /** Data-only `ui://` resources found in the result payload (result overrides take precedence). */
  readonly uiResources: readonly McpUiResource[];
  /** Extracted `application/a2ui+json` A2UI-over-MCP resources, when present. */
  readonly a2uiResources?: readonly ExtractedA2uiMcpResource[];
}

interface ResourceContext {
  readonly serverId?: string;
  readonly toolName?: string;
  readonly toolCallId?: string;
  readonly toolMeta?: Readonly<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function optionalString(key: string, value: unknown): Readonly<Record<string, string>> {
  const str = stringValue(value);
  return str === undefined ? {} : { [key]: str };
}

function parseJson(value: string): unknown | undefined {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function toUiResource(
  value: Readonly<Record<string, unknown>>,
  context: ResourceContext,
): McpUiResource | undefined {
  const resource = isRecord(value.resource) ? value.resource : value;
  const uri = stringValue(resource.uri);
  if (uri === undefined || !uri.startsWith('ui://')) return undefined;
  let uiMeta: McpUiResourceMeta | undefined;
  try {
    uiMeta = parseMcpUiResourceMeta(resource._meta);
  } catch {
    uiMeta = undefined;
  }
  return {
    uri,
    src: uri,
    ...optionalString('mimeType', resource.mimeType),
    ...optionalString('text', resource.text),
    ...optionalString('blob', resource.blob),
    ...optionalString('serverId', context.serverId),
    ...optionalString('toolName', context.toolName),
    ...optionalString('toolCallId', context.toolCallId),
    ...(uiMeta !== undefined ? { uiMeta } : {}),
  };
}

function visit(value: unknown, inspect: (value: Readonly<Record<string, unknown>>) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) visit(item, inspect);
    return;
  }
  if (!isRecord(value)) return;
  inspect(value);
  for (const child of Object.values(value)) visit(child, inspect);
}

/** Attach extracted `ui://` and `application/a2ui+json` resources onto an {@link McpToolResult}. */
export function attachExtractedMcpResources(
  result: McpToolResult,
  context: ResourceContext = {},
): McpPooledToolResult {
  const uiMap = new Map<string, McpUiResource>();
  let hasResultUiOverride = false;

  // 1. Embedded/linked ui:// blocks from raw contentBlocks (highest precedence)
  if (result.contentBlocks) {
    for (const block of result.contentBlocks) {
      const ui = toUiResource(block, context);
      if (ui) {
        hasResultUiOverride = true;
        uiMap.set(ui.uri, ui);
      }
    }
  }

  // 2. Fallback scan of parsed JSON content string (legacy compatibility)
  const parsed = parseJson(result.content);
  if (parsed !== undefined) {
    visit(parsed, (candidate) => {
      const ui = toUiResource(candidate, context);
      if (ui && !uiMap.has(ui.uri)) {
        hasResultUiOverride = true;
        uiMap.set(ui.uri, ui);
      }
    });
  }

  // 3. Result-level _meta.ui.resourceUri override
  let resultMetaUri: string | undefined;
  try {
    resultMetaUri = resolveToolUiResourceUri(result._meta);
  } catch {
    resultMetaUri = undefined;
  }
  if (resultMetaUri && !uiMap.has(resultMetaUri)) {
    hasResultUiOverride = true;
    let uiMeta: McpUiResourceMeta | undefined;
    try {
      uiMeta = parseMcpUiResourceMeta(result._meta);
    } catch {
      uiMeta = undefined;
    }
    uiMap.set(resultMetaUri, {
      uri: resultMetaUri,
      src: resultMetaUri,
      ...optionalString('serverId', context.serverId),
      ...optionalString('toolName', context.toolName),
      ...optionalString('toolCallId', context.toolCallId),
      ...(uiMeta !== undefined ? { uiMeta } : {}),
    });
  }

  // 4. Tool-level _meta.ui.resourceUri default ONLY when result did not override
  if (!hasResultUiOverride && context.toolMeta) {
    let toolUri: string | undefined;
    try {
      toolUri = resolveToolUiResourceUri(context.toolMeta);
    } catch {
      toolUri = undefined;
    }
    if (toolUri) {
      uiMap.set(toolUri, {
        uri: toolUri,
        src: toolUri,
        ...optionalString('serverId', context.serverId),
        ...optionalString('toolName', context.toolName),
        ...optionalString('toolCallId', context.toolCallId),
      });
    }
  }

  // 5. Extract application/a2ui+json resources with result-level override precedence
  const toolA2uiDefault = isRecord(context.toolMeta) && isRecord(context.toolMeta.a2ui) &&
      typeof context.toolMeta.a2ui.resourceUri === 'string'
    ? context.toolMeta.a2ui.resourceUri
    : undefined;
  const a2uiRawInput = {
    content: result.contentBlocks ?? (Array.isArray(parsed) ? parsed : undefined),
    _meta: result._meta,
  };
  let a2uiResources: readonly ExtractedA2uiMcpResource[] = [];
  try {
    a2uiResources = extractA2uiMcpResources(a2uiRawInput, {
      toolDefaultResourceUri: toolA2uiDefault,
    });
  } catch {
    a2uiResources = [];
  }

  return {
    ...result,
    uiResources: [...uiMap.values()],
    ...(a2uiResources.length > 0 ? { a2uiResources } : {}),
  };
}
