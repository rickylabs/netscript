/** The reduced rendering projection shared by seed and live chat. @module */
import type { AgentToRendererMessage } from '@netscript/ai/a2ui';
import type { McpUiResourceMeta } from '@netscript/ai/mcp-apps';
import type { NetScriptChatMessage, NetScriptChatSnapshot } from './create-chat-connection.ts';
import { type DurableA2uiSurfaceState, foldA2uiCustomChunk } from './a2ui/durable-chunks.ts';

/**
 * A minimal, NetScript-owned renderable unit emitted by the one-projection
 * reducer ({@link projectChatSnapshot}).
 *
 * Covers message `text`, `tool` cards, folded A2UI v1.0 `'a2ui-surface'` parts,
 * and `'mcp-app'` resource parts with stable deterministic IDs shared identically
 * between SSR seed snapshots and live subscriptions.
 */
export interface RenderPart {
  /** Discriminant for the projected UI unit. */
  readonly kind: 'text' | 'tool' | 'a2ui-surface' | 'mcp-app';
  /** Stable id of this part within the transcript. */
  readonly id: string;
  /** Author role the part belongs to. */
  readonly role: 'system' | 'user' | 'assistant' | 'tool';
  /** Reduced text (present when `kind === 'text'`). */
  readonly text?: string;
  /** Invoked tool name (present when `kind === 'tool'` or optionally `'mcp-app'`). */
  readonly toolName?: string;
  /** Lifecycle state of the tool card as reduced from the chunk log. */
  readonly toolState?: 'pending' | 'streaming' | 'complete' | 'error';
  /** Reduced tool input (may be partial while `streaming`). */
  readonly input?: unknown;
  /** Reduced tool output, present once `complete`. */
  readonly output?: unknown;
  /** A2UI surface identifier (present when `kind === 'a2ui-surface'`). */
  readonly surfaceId?: string;
  /** Folded deterministic A2UI v1.0 surface state (present when `kind === 'a2ui-surface'`). */
  readonly surfaceState?: DurableA2uiSurfaceState;
  /** Whether the A2UI surface stream completed cleanly (`false` if truncated or errored). */
  readonly isFinal?: boolean;
  /** Optional machine-readable error attached to a truncated/failed A2UI surface. */
  readonly error?: { readonly code: string; readonly message: string };
  /** Originating MCP tool call ID (present when `kind === 'mcp-app'`). */
  readonly toolCallId?: string;
  /** Owning MCP server identifier (present when `kind === 'mcp-app'`). */
  readonly serverId?: string;
  /** Canonical `ui://` resource URI (present when `kind === 'mcp-app'`). */
  readonly resourceUri?: string;
  /** Resource MIME type (present when `kind === 'mcp-app'`). */
  readonly mimeType?: string;
  /** Optional resource-level `_meta.ui` metadata (present when `kind === 'mcp-app'`). */
  readonly meta?: McpUiResourceMeta;
}

/** Pure projector transforming a completed typed tool result into deterministic A2UI messages. */
export type TypedResultA2uiProjector = (toolResult: {
  readonly messageId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input?: unknown;
  readonly output?: unknown;
}) => readonly AgentToRendererMessage[];

/** Optional configuration for {@link projectChatSnapshot}. */
export interface ProjectChatSnapshotOptions {
  /**
   * Pure typed tool-result projectors keyed by `toolName`, projecting structured tool outputs
   * deterministically into `'a2ui-surface'` render parts on both SSR and live streams.
   */
  readonly projectors?: ReadonlyMap<string, TypedResultA2uiProjector>;
}

// The ONE projection reducer (seed + live share this — see mod.ts @module doc).

/**
 * The single chat projection reducer. Both the seed snapshot
 * ({@link resolveChatSnapshot}) and the live island projection MUST route
 * through this function so text, tool cards, A2UI surfaces, and MCP Apps never
 * diverge between first paint and live chunks (the ONE-PROJECTION LAW).
 */
export function projectChatSnapshot(
  messages: readonly unknown[],
  options: ProjectChatSnapshotOptions = {},
): Pick<NetScriptChatSnapshot, 'messages' | 'renderParts'> {
  const outMessages: NetScriptChatMessage[] = [];
  const renderParts: RenderPart[] = [];

  messages.forEach((raw, index) => {
    const record = asRecord(raw);
    const id = asString(record.id) ?? `message-${index}`;
    const role = normalizeRole(record.role);
    const parts = Array.isArray(record.parts) ? record.parts : [];

    const textSegments: string[] = [];
    parts.forEach((rawPart, partIndex) => {
      const part = asRecord(rawPart);
      const type = asString(part.type) ?? 'text';
      if (type === 'a2ui-surface') {
        if (part.deleted === true) return;
        const surfaceId = asString(part.surfaceId);
        const state = normalizeSurfaceState(part.state, surfaceId);
        if (!surfaceId || !state) return;
        const errRec = asRecord(part.error);
        const errCode = asString(errRec.code);
        const errMsg = asString(errRec.message);
        renderParts.push({
          kind: 'a2ui-surface',
          id: `${id}:a2ui:${surfaceId}`,
          role,
          surfaceId,
          surfaceState: state,
          isFinal: part.isFinal !== false,
          ...(errCode && errMsg ? { error: { code: errCode, message: errMsg } } : {}),
        });
        return;
      }
      if (type === 'mcp-app') {
        const toolCallId = asString(part.toolCallId);
        const serverId = asString(part.serverId);
        const resourceUri = asString(part.resourceUri);
        const mimeType = asString(part.mimeType);
        if (!toolCallId || !serverId || !resourceUri || !mimeType) return;
        const toolName = asString(part.toolName);
        renderParts.push({
          kind: 'mcp-app',
          id: `${id}:mcp-app:${toolCallId}`,
          role,
          toolCallId,
          ...(toolName ? { toolName } : {}),
          serverId,
          resourceUri,
          mimeType,
          ...(isPlainObject(part.meta) ? { meta: part.meta as McpUiResourceMeta } : {}),
        });
        return;
      }
      if (type.includes('tool')) {
        const toolCallId = asString(part.toolCallId) ?? `${id}:tool:${partIndex}`;
        const toolName = asString(part.toolName) ?? asString(part.name) ?? 'tool';
        const toolState = normalizeToolState(part.state);
        renderParts.push({
          kind: 'tool',
          id: toolCallId,
          role,
          toolName,
          toolState,
          input: part.input,
          output: part.output,
        });
        const projector = options.projectors?.get(toolName);
        if (projector && toolState === 'complete' && part.output !== undefined) {
          const projectedMessages = projector({
            messageId: id,
            toolCallId,
            toolName,
            input: part.input,
            output: part.output,
          });
          if (projectedMessages.length > 0) {
            const synthetic: unknown[] = [];
            const seqs = new Set<string>();
            projectedMessages.forEach((event, eventIdx) => {
              foldA2uiCustomChunk(synthetic, { messageId: id, seq: eventIdx, event }, seqs);
            });
            const firstMsg = asRecord(synthetic[0]);
            const syntheticParts = Array.isArray(firstMsg.parts) ? firstMsg.parts : [];
            for (const rawSp of syntheticParts) {
              const sp = asRecord(rawSp);
              if (sp.type !== 'a2ui-surface' || sp.deleted === true) continue;
              const surfaceId = asString(sp.surfaceId);
              const state = normalizeSurfaceState(sp.state, surfaceId);
              if (!surfaceId || !state) continue;
              renderParts.push({
                kind: 'a2ui-surface',
                id: `${id}:a2ui:${surfaceId}`,
                role,
                surfaceId,
                surfaceState: state,
                isFinal: sp.isFinal !== false,
              });
            }
          }
        }
        return;
      }
      const text = asString(part.text) ?? asString(part.content);
      if (text) textSegments.push(text);
    });

    const content = textSegments.join('') || asString(record.content) || '';
    outMessages.push({ id, role, content });
    if (content) {
      renderParts.push({ kind: 'text', id: `${id}:text`, role, text: content });
    }
  });

  return { messages: outMessages, renderParts };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function normalizeRole(value: unknown): NetScriptChatMessage['role'] {
  return value === 'system' || value === 'user' || value === 'tool' ? value : 'assistant';
}

function normalizeToolState(value: unknown): RenderPart['toolState'] {
  return value === 'pending' || value === 'streaming' || value === 'error' ? value : 'complete';
}

function normalizeSurfaceState(
  raw: unknown,
  fallbackSurfaceId: string | undefined,
): DurableA2uiSurfaceState | undefined {
  if (!isPlainObject(raw)) return undefined;
  const surfaceId = asString(raw.surfaceId) ?? fallbackSurfaceId;
  if (!surfaceId) return undefined;
  const components = isPlainObject(raw.components)
    ? (raw.components as Readonly<Record<string, Readonly<Record<string, unknown>>>>)
    : {};
  const dataModel = isPlainObject(raw.dataModel) ? raw.dataModel : {};
  return {
    surfaceId,
    ...(typeof raw.catalogId === 'string' ? { catalogId: raw.catalogId } : {}),
    sendDataModel: raw.sendDataModel === true,
    isRootReady: raw.isRootReady === true || Object.hasOwn(components, 'root'),
    components,
    dataModel,
    ...(isPlainObject(raw.metadata) ? { metadata: raw.metadata } : {}),
  };
}
