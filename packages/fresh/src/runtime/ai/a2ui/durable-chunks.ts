/**
 * Canonical durable stream `CUSTOM` chunk encodings and deterministic One-Projection Law
 * folding reducers for A2UI v1.0 (`netscript.chat.a2ui`) and MCP Apps (`netscript.chat.mcp_app`).
 *
 * 100% browser-safe (zero Node/KV/logger/service imports).
 *
 * @module
 */

import {
  type AgentToRendererMessage,
  applyDataModelUpdate,
  parseAgentToRendererMessage,
} from '@netscript/ai/a2ui';
import type { McpUiResourceMeta } from '@netscript/ai/mcp-apps';

/** Durable stream `CUSTOM` chunk name for A2UI v1.0 surface lifecycle events. */
export const NETSCRIPT_CHAT_A2UI_CHUNK = 'netscript.chat.a2ui' as const;

/** Durable stream `CUSTOM` chunk name for MCP App resource attachment events. */
export const NETSCRIPT_CHAT_MCP_APP_CHUNK = 'netscript.chat.mcp_app' as const;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Non-wire stream status event persisted alongside A2UI messages (e.g. truncation or parse error). */
export interface ChatA2uiStreamStatus {
  /** Discriminant for durable A2UI stream status events. */
  readonly type: 'a2ui-stream-status';
  /** Target surface ID when known. */
  readonly surfaceId?: string;
  /** `true` once the A2UI surface stream terminated cleanly; `false` if truncated or errored. */
  readonly isFinal: boolean;
  /** Optional machine-readable error attached when streaming failed or truncated. */
  readonly error?: { readonly code: string; readonly message: string };
}

/** Payload carried inside a `{ type: 'CUSTOM', name: 'netscript.chat.a2ui', value }` chunk. */
export interface ChatA2uiCustomPayload {
  /** Owning assistant `UIMessage.id`. */
  readonly messageId: string;
  /** Strictly increasing per-message sequence number for idempotent deduplication. */
  readonly seq: number;
  /** Validated A2UI v1.0 agent-to-renderer message or terminal stream status. */
  readonly event: AgentToRendererMessage | ChatA2uiStreamStatus;
  /** Optional explicit `'host-only'` JSON Pointer paths (default: all dataModel paths are host-only). */
  readonly hostOnlyPaths?: readonly string[];
  /** Optional explicit `'model-visible'` JSON Pointer paths allowed in Turn 2+ model history. */
  readonly modelVisiblePaths?: readonly string[];
}

/** Payload carried inside a `{ type: 'CUSTOM', name: 'netscript.chat.mcp_app', value }` chunk. */
export interface ChatMcpAppCustomPayload {
  /** Owning assistant `UIMessage.id`. */
  readonly messageId: string;
  /** Originating MCP tool call ID used for idempotent deduplication. */
  readonly toolCallId: string;
  /** Optional MCP tool name that produced this app resource. */
  readonly toolName?: string;
  /** MCP server identifier hosting the `ui://` resource. */
  readonly serverId: string;
  /** Canonical `ui://` resource URI. */
  readonly resourceUri: string;
  /** Resource MIME type (e.g. `text/html;profile=mcp-app`). */
  readonly mimeType: string;
  /** Optional resource-level `_meta.ui` metadata (CSP, permissions, prefersBorder). */
  readonly meta?: McpUiResourceMeta;
}

/** Serializable snapshot of one A2UI v1.0 surface folded into durable `UIMessage.parts`. */
export interface DurableA2uiSurfaceState {
  /** Surface identifier. */
  readonly surfaceId: string;
  /** Optional surface-level catalog ID. */
  readonly catalogId?: string;
  /** Whether the surface opted into `sendDataModel` (always defaults to `false`). */
  readonly sendDataModel: boolean;
  /** Whether the `"root"` component is present. */
  readonly isRootReady: boolean;
  /** Flat adjacency map of component ID -> component node record. */
  readonly components: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Current surface data model (isolated per surface; host-only by default in history). */
  readonly dataModel: Readonly<Record<string, unknown>>;
  /** Optional surface metadata. */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Durable `UIMessage.parts` entry representing a folded A2UI v1.0 surface. */
export interface DurableA2uiSurfacePart {
  /** Durable part discriminant. */
  readonly type: 'a2ui-surface';
  /** Surface identifier. */
  readonly surfaceId: string;
  /** Folded deterministic surface state. */
  readonly state: DurableA2uiSurfaceState;
  /** Highest applied `seq` for idempotent dedup across seed/live handoff. */
  readonly lastSeq: number;
  /** `true` once finalized; `false` while streaming or truncated. */
  readonly isFinal: boolean;
  /** `true` if `deleteSurface` removed this surface (tombstone preventing stale re-application). */
  readonly deleted?: boolean;
  /** Optional parse or stream truncation error. */
  readonly error?: { readonly code: string; readonly message: string };
  /** Explicit `'host-only'` JSON Pointer paths (always stripped from model history). */
  readonly hostOnlyPaths?: readonly string[];
  /** Explicit `'model-visible'` JSON Pointer paths allowed through `projectHistoryForModel`. */
  readonly modelVisiblePaths?: readonly string[];
}

/** Durable `UIMessage.parts` entry representing an attached MCP App resource. */
export interface DurableMcpAppPart {
  /** Durable part discriminant. */
  readonly type: 'mcp-app';
  /** Originating MCP tool call ID. */
  readonly toolCallId: string;
  /** Optional MCP tool name. */
  readonly toolName?: string;
  /** Owning MCP server ID. */
  readonly serverId: string;
  /** Canonical `ui://` resource URI. */
  readonly resourceUri: string;
  /** Resource MIME type. */
  readonly mimeType: string;
  /** Optional resource-level `_meta.ui` metadata. */
  readonly meta?: McpUiResourceMeta;
}

/** Encode a canonical `netscript.chat.a2ui` `CUSTOM` durable stream chunk. */
export function createChatA2uiChunk(payload: ChatA2uiCustomPayload): {
  readonly type: 'CUSTOM';
  readonly name: typeof NETSCRIPT_CHAT_A2UI_CHUNK;
  readonly value: ChatA2uiCustomPayload;
} {
  return { type: 'CUSTOM', name: NETSCRIPT_CHAT_A2UI_CHUNK, value: payload };
}

/** Encode a canonical `netscript.chat.mcp_app` `CUSTOM` durable stream chunk. */
export function createChatMcpAppChunk(payload: ChatMcpAppCustomPayload): {
  readonly type: 'CUSTOM';
  readonly name: typeof NETSCRIPT_CHAT_MCP_APP_CHUNK;
  readonly value: ChatMcpAppCustomPayload;
} {
  return { type: 'CUSTOM', name: NETSCRIPT_CHAT_MCP_APP_CHUNK, value: payload };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizePlainValue(value: unknown, depth = 0): unknown {
  if (depth > 32) return null;
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => sanitizePlainValue(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    out[key] = sanitizePlainValue(entry, depth + 1);
  }
  return out;
}

function sanitizePlainRecord(value: unknown): Record<string, unknown> {
  const sanitized = sanitizePlainValue(value);
  return isPlainRecord(sanitized) ? sanitized : {};
}

function mergeUniquePaths(
  existing: readonly string[] | undefined,
  incoming: readonly string[] | undefined,
): readonly string[] | undefined {
  if (!existing && !incoming) return undefined;
  const merged = new Set<string>();
  for (const p of existing ?? []) if (typeof p === 'string' && p.startsWith('/')) merged.add(p);
  for (const p of incoming ?? []) if (typeof p === 'string' && p.startsWith('/')) merged.add(p);
  return merged.size > 0 ? [...merged] : undefined;
}

function ensureTargetMessageParts(messages: unknown[], messageId: string): unknown[] {
  for (const candidate of messages) {
    if (isPlainRecord(candidate) && candidate.id === messageId) {
      if (!Array.isArray(candidate.parts)) {
        candidate.parts = [];
      }
      return candidate.parts as unknown[];
    }
  }
  const parts: unknown[] = [];
  messages.push({ id: messageId, role: 'assistant', parts });
  return parts;
}

function isDurableA2uiSurfacePart(value: unknown): value is DurableA2uiSurfacePart {
  return isPlainRecord(value) &&
    value.type === 'a2ui-surface' &&
    typeof value.surfaceId === 'string' &&
    typeof value.lastSeq === 'number' &&
    isPlainRecord(value.state);
}

function isDurableMcpAppPart(value: unknown): value is DurableMcpAppPart {
  return isPlainRecord(value) &&
    value.type === 'mcp-app' &&
    typeof value.toolCallId === 'string';
}

function findSurfacePartIndex(parts: readonly unknown[], surfaceId: string): number {
  return parts.findIndex(
    (part) => isDurableA2uiSurfacePart(part) && part.surfaceId === surfaceId,
  );
}

function mergeComponentsRecord(
  base: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  incoming: readonly Readonly<Record<string, unknown>>[],
): Record<string, Record<string, unknown>> {
  const next: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(base)) {
    if (!FORBIDDEN_KEYS.has(k)) next[k] = sanitizePlainRecord(v);
  }
  for (const comp of incoming) {
    const id = typeof comp.id === 'string' ? comp.id : undefined;
    if (!id || FORBIDDEN_KEYS.has(id)) continue;
    next[id] = sanitizePlainRecord(comp);
  }
  return next;
}

function isStreamStatusEvent(value: unknown): value is ChatA2uiStreamStatus {
  return isPlainRecord(value) && value.type === 'a2ui-stream-status' &&
    typeof value.isFinal === 'boolean';
}

function createEmptySurfaceState(surfaceId: string): DurableA2uiSurfaceState {
  return {
    surfaceId,
    sendDataModel: false,
    isRootReady: false,
    components: {},
    dataModel: {},
  };
}

/**
 * Deterministically fold a `netscript.chat.a2ui` `CUSTOM` payload onto `messages` in place.
 *
 * Enforces idempotent `(messageId, seq)` deduplication and strict
 * `createSurface -> updateComponents/updateDataModel -> deleteSurface` ordering.
 */
export function foldA2uiCustomChunk(
  messages: unknown[],
  rawPayload: unknown,
  seenSeqs: Set<string>,
): boolean {
  if (!isPlainRecord(rawPayload)) return false;
  const messageId = typeof rawPayload.messageId === 'string' && rawPayload.messageId.length > 0
    ? rawPayload.messageId
    : undefined;
  const seq = typeof rawPayload.seq === 'number' && Number.isInteger(rawPayload.seq) &&
      rawPayload.seq >= 0
    ? rawPayload.seq
    : undefined;
  if (!messageId || seq === undefined) return false;

  const dedupKey = `${messageId}:${seq}`;
  if (seenSeqs.has(dedupKey)) return false;

  const hostOnlyPaths = Array.isArray(rawPayload.hostOnlyPaths)
    ? rawPayload.hostOnlyPaths.filter((p): p is string => typeof p === 'string')
    : undefined;
  const modelVisiblePaths = Array.isArray(rawPayload.modelVisiblePaths)
    ? rawPayload.modelVisiblePaths.filter((p): p is string => typeof p === 'string')
    : undefined;

  const rawEvent = rawPayload.event;
  if (isStreamStatusEvent(rawEvent)) {
    seenSeqs.add(dedupKey);
    const parts = ensureTargetMessageParts(messages, messageId);
    let partIndex = rawEvent.surfaceId ? findSurfacePartIndex(parts, rawEvent.surfaceId) : -1;
    const cleanError = isPlainRecord(rawEvent.error) &&
        typeof rawEvent.error.code === 'string' && typeof rawEvent.error.message === 'string'
      ? { code: rawEvent.error.code, message: rawEvent.error.message }
      : undefined;
    if (!rawEvent.surfaceId) {
      // The status belongs to a block, and the block has changed no surface that is complete.
      const isCompletion = rawEvent.isFinal && !cleanError;
      partIndex = parts.findLastIndex((part) =>
        isDurableA2uiSurfacePart(part) && !part.isFinal && !(isCompletion && part.error)
      );
      if (partIndex < 0 && isCompletion) return false;
    }

    if (partIndex >= 0) {
      const existing = parts[partIndex];
      if (!isDurableA2uiSurfacePart(existing) || existing.lastSeq >= seq) return false;
      const updated: DurableA2uiSurfacePart = {
        ...existing,
        lastSeq: seq,
        isFinal: rawEvent.isFinal,
        ...(cleanError ? { error: cleanError } : {}),
      };
      parts[partIndex] = updated;
      return true;
    }

    const fallbackId = rawEvent.surfaceId ?? `surface-${seq}`;
    const newPart: DurableA2uiSurfacePart = {
      type: 'a2ui-surface',
      surfaceId: fallbackId,
      state: createEmptySurfaceState(fallbackId),
      lastSeq: seq,
      isFinal: rawEvent.isFinal,
      ...(cleanError ? { error: cleanError } : {}),
    };
    parts.push(newPart);
    return true;
  }

  const parsedResult = parseAgentToRendererMessage(rawEvent);
  if (!parsedResult.ok) return false;
  const parsed = parsedResult.value;

  seenSeqs.add(dedupKey);
  const parts = ensureTargetMessageParts(messages, messageId);

  if ('createSurface' in parsed) {
    const cs = parsed.createSurface;
    const existingIdx = findSurfacePartIndex(parts, cs.surfaceId);
    if (existingIdx >= 0) {
      const prev = parts[existingIdx];
      if (isDurableA2uiSurfacePart(prev) && prev.lastSeq >= seq) return false;
    }
    const components = mergeComponentsRecord({}, cs.components ?? []);
    const dataModel = cs.dataModel ? sanitizePlainRecord(cs.dataModel) : {};
    const part: DurableA2uiSurfacePart = {
      type: 'a2ui-surface',
      surfaceId: cs.surfaceId,
      state: {
        surfaceId: cs.surfaceId,
        ...(cs.catalogId ? { catalogId: cs.catalogId } : {}),
        sendDataModel: cs.sendDataModel === true,
        isRootReady: Object.hasOwn(components, 'root'),
        components,
        dataModel,
        ...(cs.metadata ? { metadata: sanitizePlainRecord(cs.metadata) } : {}),
      },
      lastSeq: seq,
      isFinal: true,
      deleted: false,
      ...(hostOnlyPaths ? { hostOnlyPaths: mergeUniquePaths(undefined, hostOnlyPaths) } : {}),
      ...(modelVisiblePaths
        ? { modelVisiblePaths: mergeUniquePaths(undefined, modelVisiblePaths) }
        : {}),
    };
    if (existingIdx >= 0) {
      parts[existingIdx] = part;
    } else {
      parts.push(part);
    }
    return true;
  }

  if ('updateComponents' in parsed) {
    const uc = parsed.updateComponents;
    const idx = findSurfacePartIndex(parts, uc.surfaceId);
    if (idx < 0) return false;
    const prev = parts[idx];
    if (!isDurableA2uiSurfacePart(prev) || prev.deleted === true || prev.lastSeq >= seq) {
      return false;
    }
    const nextComponents = mergeComponentsRecord(prev.state.components, uc.components);
    const updated: DurableA2uiSurfacePart = {
      ...prev,
      lastSeq: seq,
      state: {
        ...prev.state,
        components: nextComponents,
        isRootReady: Object.hasOwn(nextComponents, 'root'),
      },
    };
    parts[idx] = updated;
    return true;
  }

  if ('updateDataModel' in parsed) {
    const ud = parsed.updateDataModel;
    const idx = findSurfacePartIndex(parts, ud.surfaceId);
    if (idx < 0) return false;
    const prev = parts[idx];
    if (!isDurableA2uiSurfacePart(prev) || prev.deleted === true || prev.lastSeq >= seq) {
      return false;
    }
    let nextDataModel: Readonly<Record<string, unknown>>;
    try {
      nextDataModel = applyDataModelUpdate(prev.state.dataModel, ud.path, ud.value);
    } catch {
      return false;
    }
    const mergedHostOnly = mergeUniquePaths(prev.hostOnlyPaths, hostOnlyPaths);
    const mergedModelVisible = mergeUniquePaths(prev.modelVisiblePaths, modelVisiblePaths);
    const updated: DurableA2uiSurfacePart = {
      ...prev,
      lastSeq: seq,
      state: { ...prev.state, dataModel: nextDataModel },
      ...(mergedHostOnly ? { hostOnlyPaths: mergedHostOnly } : {}),
      ...(mergedModelVisible ? { modelVisiblePaths: mergedModelVisible } : {}),
    };
    parts[idx] = updated;
    return true;
  }

  if ('deleteSurface' in parsed) {
    const ds = parsed.deleteSurface;
    const idx = findSurfacePartIndex(parts, ds.surfaceId);
    if (idx < 0) return false;
    const prev = parts[idx];
    if (!isDurableA2uiSurfacePart(prev) || prev.lastSeq >= seq) return false;
    const updated: DurableA2uiSurfacePart = {
      ...prev,
      lastSeq: seq,
      isFinal: true,
      deleted: true,
      state: {
        ...prev.state,
        isRootReady: false,
        components: {},
        dataModel: {},
      },
    };
    parts[idx] = updated;
    return true;
  }

  return false;
}

/**
 * Deterministically fold a `netscript.chat.mcp_app` `CUSTOM` payload onto `messages` in place.
 *
 * Deduplicates strictly by `toolCallId` on the target message's `parts`.
 */
export function foldMcpAppCustomChunk(
  messages: unknown[],
  rawPayload: unknown,
): boolean {
  if (!isPlainRecord(rawPayload)) return false;
  const messageId = typeof rawPayload.messageId === 'string' && rawPayload.messageId.length > 0
    ? rawPayload.messageId
    : undefined;
  const toolCallId = typeof rawPayload.toolCallId === 'string' && rawPayload.toolCallId.length > 0
    ? rawPayload.toolCallId
    : undefined;
  const serverId = typeof rawPayload.serverId === 'string' && rawPayload.serverId.length > 0
    ? rawPayload.serverId
    : undefined;
  const resourceUri =
    typeof rawPayload.resourceUri === 'string' && rawPayload.resourceUri.startsWith('ui://')
      ? rawPayload.resourceUri
      : undefined;
  const mimeType = typeof rawPayload.mimeType === 'string' && rawPayload.mimeType.length > 0
    ? rawPayload.mimeType
    : undefined;
  if (!messageId || !toolCallId || !serverId || !resourceUri || !mimeType) return false;

  const parts = ensureTargetMessageParts(messages, messageId);
  const part: DurableMcpAppPart = {
    type: 'mcp-app',
    toolCallId,
    ...(typeof rawPayload.toolName === 'string' && rawPayload.toolName.length > 0
      ? { toolName: rawPayload.toolName }
      : {}),
    serverId,
    resourceUri,
    mimeType,
    ...(isPlainRecord(rawPayload.meta)
      ? { meta: sanitizePlainRecord(rawPayload.meta) as McpUiResourceMeta }
      : {}),
  };

  const existingIdx = parts.findIndex(
    (candidate) => isDurableMcpAppPart(candidate) && candidate.toolCallId === toolCallId,
  );
  if (existingIdx >= 0) {
    parts[existingIdx] = part;
  } else {
    parts.push(part);
  }
  return true;
}
