/**
 * Model-facing history serialization boundary (`projectHistoryForModel`) preventing cross-turn
 * sensitive `'host-only'` `dataModel` leakage into Turn 2+ LLM prompts.
 *
 * 100% browser-safe (zero Node/KV/logger/service imports).
 *
 * @module
 */

import { applyDataModelUpdate, resolveJsonPointer } from '@netscript/ai/a2ui';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Options controlling {@link projectHistoryForModel} redaction behavior. */
export interface ProjectHistoryForModelOptions {
  /**
   * Optional per-surface allowlist of RFC 6901 JSON Pointer paths explicitly marked `'model-visible'`
   * in addition to any `modelVisiblePaths` carried on the durable part itself.
   *
   * Every other path in a surface's `dataModel` is treated as `'host-only'` and stripped.
   */
  readonly modelVisiblePathsBySurface?: Readonly<Record<string, readonly string[]>>;
  /**
   * Retain compact non-sensitive surface summaries (`surfaceId`, `catalogId`, `componentIds`,
   * `isFinal`, `deleted`, plus explicitly `'model-visible'` data) in projected parts.
   * Defaults to `true`.
   */
  readonly includeSurfaceSummary?: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneSafeValue(value: unknown, depth = 0): unknown {
  if (depth > 32) return null;
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => cloneSafeValue(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    out[key] = cloneSafeValue(entry, depth + 1);
  }
  return out;
}

function extractModelVisibleData(
  dataModel: Readonly<Record<string, unknown>>,
  modelVisiblePaths: readonly string[],
  hostOnlyPaths: ReadonlySet<string>,
): Record<string, unknown> {
  let out: Record<string, unknown> = {};
  for (const pointer of modelVisiblePaths) {
    if (typeof pointer !== 'string' || !pointer.startsWith('/')) continue;
    if (hostOnlyPaths.has(pointer) || hostOnlyPaths.has('/')) continue;
    if (pointer === '/' && hostOnlyPaths.size > 0) continue;
    let blockedByHostOnly = false;
    for (const blocked of hostOnlyPaths) {
      if (pointer.startsWith(`${blocked}/`) || blocked.startsWith(`${pointer}/`)) {
        blockedByHostOnly = true;
        break;
      }
    }
    if (blockedByHostOnly) continue;
    try {
      const value = resolveJsonPointer(dataModel, pointer);
      if (value !== undefined) {
        out = applyDataModelUpdate(out, pointer, cloneSafeValue(value)) as Record<string, unknown>;
      }
    } catch {
      // Ignore invalid pointers fail-closed.
    }
  }
  return out;
}

function projectA2uiSurfacePart(
  part: Readonly<Record<string, unknown>>,
  options: ProjectHistoryForModelOptions,
): Record<string, unknown> {
  const surfaceId = typeof part.surfaceId === 'string' ? part.surfaceId : 'unknown';
  const state = isPlainRecord(part.state) ? part.state : {};
  const hostOnlySet = new Set<string>(
    Array.isArray(part.hostOnlyPaths)
      ? part.hostOnlyPaths.filter((p): p is string => typeof p === 'string' && p.startsWith('/'))
      : [],
  );
  const visiblePaths = new Set<string>();
  if (Array.isArray(part.modelVisiblePaths)) {
    for (const p of part.modelVisiblePaths) {
      if (typeof p === 'string' && p.startsWith('/')) visiblePaths.add(p);
    }
  }
  const extraVisible = options.modelVisiblePathsBySurface &&
      Object.hasOwn(options.modelVisiblePathsBySurface, surfaceId)
    ? options.modelVisiblePathsBySurface[surfaceId]
    : undefined;
  if (Array.isArray(extraVisible)) {
    for (const p of extraVisible) {
      if (typeof p === 'string' && p.startsWith('/')) visiblePaths.add(p);
    }
  }

  const rawDataModel = isPlainRecord(state.dataModel) ? state.dataModel : {};
  const visibleData = visiblePaths.size > 0
    ? extractModelVisibleData(rawDataModel, [...visiblePaths], hostOnlySet)
    : {};
  const componentIds = isPlainRecord(state.components) ? Object.keys(state.components) : [];

  const summary: Record<string, unknown> = {
    type: 'a2ui-surface',
    surfaceId,
    ...(typeof state.catalogId === 'string' ? { catalogId: state.catalogId } : {}),
    isFinal: part.isFinal === true,
    ...(part.deleted === true ? { deleted: true } : {}),
    componentIds,
    ...(Object.keys(visibleData).length > 0 ? { modelVisibleData: visibleData } : {}),
  };

  if (isPlainRecord(part.error) && typeof part.error.code === 'string') {
    // Emit only machine-readable error code — never raw error messages that could echo host-only data.
    summary.error = { code: part.error.code };
  }

  return summary;
}

function stripRawA2uiDataModels(value: unknown, depth = 0): unknown {
  if (depth > 32 || value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripRawA2uiDataModels(item, depth + 1));
  }
  const rec = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(rec)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (key === 'dataModel') {
      // Never leak raw A2UI dataModel objects into Turn 2+ LLM history.
      continue;
    }
    if (key === 'sendDataModel') {
      out[key] = false;
      continue;
    }
    if (key === 'updateDataModel' && isPlainRecord(entry)) {
      out[key] = {
        surfaceId: typeof entry.surfaceId === 'string' ? entry.surfaceId : '',
        path: typeof entry.path === 'string' ? entry.path : '/',
      };
      continue;
    }
    out[key] = stripRawA2uiDataModels(entry, depth + 1);
  }
  return out;
}

/**
 * Project persisted `snapshot.nativeMessages` into a model-safe history array before calling
 * `convertMessagesToModelMessages` on Turn 2+.
 *
 * Strips all `'host-only'` `dataModel` values (every `dataModel` path defaults to `'host-only'`
 * unless explicitly listed in `modelVisiblePaths` / `options.modelVisiblePathsBySurface`),
 * forces `sendDataModel: false`, redacts error message strings on surface parts, and never mutates
 * the input array.
 */
export function projectHistoryForModel(
  messages: readonly unknown[],
  options: ProjectHistoryForModelOptions = {},
): readonly Record<string, unknown>[] {
  const includeSummary = options.includeSurfaceSummary !== false;
  const projected: Record<string, unknown>[] = [];

  for (const raw of messages) {
    if (!isPlainRecord(raw)) continue;
    const nextMessage: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      if (key === 'parts' && Array.isArray(value)) {
        const nextParts: unknown[] = [];
        for (const rawPart of value) {
          if (isPlainRecord(rawPart) && rawPart.type === 'a2ui-surface') {
            if (includeSummary) {
              nextParts.push(projectA2uiSurfacePart(rawPart, options));
            }
            continue;
          }
          if (isPlainRecord(rawPart) && rawPart.type === 'mcp-app') {
            nextParts.push({
              type: 'mcp-app',
              ...(typeof rawPart.toolCallId === 'string' ? { toolCallId: rawPart.toolCallId } : {}),
              ...(typeof rawPart.toolName === 'string' ? { toolName: rawPart.toolName } : {}),
              ...(typeof rawPart.serverId === 'string' ? { serverId: rawPart.serverId } : {}),
              ...(typeof rawPart.resourceUri === 'string'
                ? { resourceUri: rawPart.resourceUri }
                : {}),
              ...(typeof rawPart.mimeType === 'string' ? { mimeType: rawPart.mimeType } : {}),
            });
            continue;
          }
          nextParts.push(stripRawA2uiDataModels(rawPart));
        }
        nextMessage.parts = nextParts;
        continue;
      }
      nextMessage[key] = stripRawA2uiDataModels(value);
    }
    projected.push(nextMessage);
  }

  return projected;
}
