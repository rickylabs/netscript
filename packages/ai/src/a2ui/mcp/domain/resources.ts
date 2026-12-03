/**
 * A2UI-over-MCP (`a2ui://` & `application/a2ui+json`) resource builders and extractors
 * honoring result-level resource override precedence over tool-level defaults.
 *
 * @module
 */

import { parseAgentToRendererMessage } from '../../domain/agent-message-schema.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { A2UI_MEDIA_TYPE } from './catalog.ts';

/** Static `a2ui://` MCP resource descriptor plus serialized `application/a2ui+json` payload. */
export interface A2uiMcpResourcePayload {
  /** `a2ui://` resource URI. */
  readonly uri: string;
  /** Normative A2UI-over-MCP media type (`application/a2ui+json`). */
  readonly mimeType: 'application/a2ui+json';
  /** Optional display name. */
  readonly name?: string;
  /** Optional human-readable title. */
  readonly title?: string;
  /** Optional description. */
  readonly description?: string;
  /** JSON-serialized array of validated A2UI v1.0 messages. */
  readonly text: string;
  /** Validated A2UI v1.0 messages. */
  readonly messages: readonly AgentToRendererMessage[];
}

/** Embedded `application/a2ui+json` MCP `CallToolResult` content block. */
export interface A2uiEmbeddedToolResourceBlock {
  /** Standard MCP embedded resource content discriminant. */
  readonly type: 'resource';
  /** Embedded A2UI resource payload. */
  readonly resource: {
    /** Resource URI (typically `a2ui://...`). */
    readonly uri: string;
    /** Normative media type (`application/a2ui+json`). */
    readonly mimeType: 'application/a2ui+json';
    /** JSON-serialized A2UI v1.0 message array. */
    readonly text: string;
  };
}

/** Extracted A2UI-over-MCP resource discovered from an MCP `CallToolResult`. */
export interface ExtractedA2uiMcpResource {
  /** Resource URI (`a2ui://...` or tool/result URI). */
  readonly uri: string;
  /** Normative media type (`application/a2ui+json`). */
  readonly mimeType: 'application/a2ui+json';
  /** Provenance source (`'result-embedded'`, `'result-meta-override'`, `'result-link'`, or `'tool-default'`). */
  readonly source: 'result-embedded' | 'result-meta-override' | 'result-link' | 'tool-default';
  /** Validated A2UI v1.0 messages when inline payload was present. */
  readonly messages?: readonly AgentToRendererMessage[];
}

/** Options controlling {@link extractA2uiMcpResources}. */
export interface ExtractA2uiMcpResourcesOptions {
  /** Tool-level fallback resource URI (overridden by result-level resources or `_meta`). */
  readonly toolDefaultResourceUri?: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateA2uiMessages(messages: readonly unknown[]): readonly AgentToRendererMessage[] {
  const out: AgentToRendererMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const parsed = parseAgentToRendererMessage(messages[i]);
    if (!parsed.ok) {
      throw new Error(
        `Invalid A2UI v1.0 message at index ${i}: ${parsed.issues[0]?.message ?? 'schema error'}`,
      );
    }
    out.push(parsed.value);
  }
  return Object.freeze(out);
}

function parseA2uiJsonText(text: string): readonly AgentToRendererMessage[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(
      `Invalid application/a2ui+json JSON payload: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
  const list = Array.isArray(raw) ? raw : [raw];
  return validateA2uiMessages(list);
}

/**
 * Create a validated `a2ui://` MCP resource carrying `application/a2ui+json` content.
 */
export function createA2uiMcpResource(input: {
  readonly uri: string;
  readonly messages: readonly AgentToRendererMessage[];
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
}): A2uiMcpResourcePayload {
  if (!input.uri.startsWith('a2ui://')) {
    throw new Error(`A2UI MCP resource URI must start with "a2ui://" (received "${input.uri}").`);
  }
  const validated = validateA2uiMessages(input.messages);
  return Object.freeze({
    uri: input.uri,
    mimeType: A2UI_MEDIA_TYPE,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    text: JSON.stringify(validated),
    messages: validated,
  });
}

/**
 * Create an embedded `application/a2ui+json` resource content block for an MCP `CallToolResult`.
 */
export function createA2uiToolResource(input: {
  readonly uri: string;
  readonly messages: readonly AgentToRendererMessage[];
}): A2uiEmbeddedToolResourceBlock {
  if (!input.uri.startsWith('a2ui://')) {
    throw new Error(
      `A2UI tool resource URI must start with "a2ui://" (received "${input.uri}").`,
    );
  }
  const validated = validateA2uiMessages(input.messages);
  return Object.freeze({
    type: 'resource',
    resource: Object.freeze({
      uri: input.uri,
      mimeType: A2UI_MEDIA_TYPE,
      text: JSON.stringify(validated),
    }),
  });
}

/**
 * Extract `application/a2ui+json` embedded/linked resources from an MCP `CallToolResult`,
 * honoring A2UI-over-MCP **result-level override precedence** over tool-level declarations.
 */
export function extractA2uiMcpResources(
  result: unknown,
  options: ExtractA2uiMcpResourcesOptions = {},
): readonly ExtractedA2uiMcpResource[] {
  const out: ExtractedA2uiMcpResource[] = [];
  let hasResultOverride = false;

  if (isPlainRecord(result)) {
    // 1. Embedded / linked resources inside CallToolResult.content[] (highest precedence)
    if (Array.isArray(result.content)) {
      for (const block of result.content) {
        if (!isPlainRecord(block)) continue;
        if (block.type === 'resource' && isPlainRecord(block.resource)) {
          const res = block.resource;
          if (res.mimeType === A2UI_MEDIA_TYPE && typeof res.uri === 'string') {
            hasResultOverride = true;
            const messages = typeof res.text === 'string' ? parseA2uiJsonText(res.text) : undefined;
            out.push(
              Object.freeze({
                uri: res.uri,
                mimeType: A2UI_MEDIA_TYPE,
                source: 'result-embedded',
                ...(messages !== undefined ? { messages } : {}),
              }),
            );
          }
        } else if (
          block.type === 'resource_link' && block.mimeType === A2UI_MEDIA_TYPE &&
          typeof block.uri === 'string'
        ) {
          hasResultOverride = true;
          out.push(
            Object.freeze({
              uri: block.uri,
              mimeType: A2UI_MEDIA_TYPE,
              source: 'result-link',
            }),
          );
        }
      }
    }

    // 2. Result-level _meta override (e.g. _meta.a2ui.resourceUri or _meta['a2ui/resourceUri'])
    if (isPlainRecord(result._meta)) {
      const a2uiMeta = isPlainRecord(result._meta.a2ui) ? result._meta.a2ui : undefined;
      const metaUri = typeof a2uiMeta?.resourceUri === 'string'
        ? a2uiMeta.resourceUri
        : typeof result._meta['a2ui/resourceUri'] === 'string'
        ? result._meta['a2ui/resourceUri']
        : undefined;
      if (metaUri && metaUri.startsWith('a2ui://')) {
        hasResultOverride = true;
        if (!out.some((entry) => entry.uri === metaUri)) {
          out.push(
            Object.freeze({
              uri: metaUri,
              mimeType: A2UI_MEDIA_TYPE,
              source: 'result-meta-override',
            }),
          );
        }
      }
    }
  }

  // 3. Tool-level default URI is used ONLY when the result did not override it
  if (!hasResultOverride && options.toolDefaultResourceUri?.startsWith('a2ui://')) {
    out.push(
      Object.freeze({
        uri: options.toolDefaultResourceUri,
        mimeType: A2UI_MEDIA_TYPE,
        source: 'tool-default',
      }),
    );
  }

  return Object.freeze(out);
}
