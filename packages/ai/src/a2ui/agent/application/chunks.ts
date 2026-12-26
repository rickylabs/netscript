/**
 * Writes accepted and rejected blocks as chunks of an agent loop.
 *
 * @module
 */

import type { A2uiMessageChunk, A2uiStreamStatusChunk } from '../../../contracts/chunk.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiInferenceError } from '../../inference/domain/errors.ts';
import type { A2uiVisibilityManifest } from '../../macros/mod.ts';

/** Visibility manifests by the ID of their surface. */
export type VisibilityManifests = Readonly<Record<string, A2uiVisibilityManifest>>;

/** Returns the surface that a message belongs to. */
export function surfaceIdOf(message: AgentToRendererMessage): string | undefined {
  if ('createSurface' in message) return message.createSurface.surfaceId;
  if ('updateComponents' in message) return message.updateComponents.surfaceId;
  if ('updateDataModel' in message) return message.updateDataModel.surfaceId;
  if ('deleteSurface' in message) return message.deleteSurface.surfaceId;
  if ('callRendererFunction' in message) return message.callRendererFunction.surfaceId;
  return undefined;
}

type VisibilityFields = Pick<A2uiMessageChunk, 'hostOnlyPaths' | 'modelVisiblePaths'>;

/** Splits the paths of a surface. Everything that the model may not read counts as host-only. */
function visibilityFields(manifest: A2uiVisibilityManifest | undefined): VisibilityFields {
  const hostOnlyPaths: string[] = [];
  const modelVisiblePaths: string[] = [];
  for (const [path, visibility] of Object.entries(manifest?.paths ?? {})) {
    (visibility === 'model-visible' ? modelVisiblePaths : hostOnlyPaths).push(path);
  }
  return {
    ...(hostOnlyPaths.length > 0 ? { hostOnlyPaths } : {}),
    ...(modelVisiblePaths.length > 0 ? { modelVisiblePaths } : {}),
  };
}

/** Returns one chunk for each message of an accepted block. */
export function messageChunks(
  messages: readonly AgentToRendererMessage[],
  manifests: VisibilityManifests = {},
): readonly A2uiMessageChunk[] {
  return messages.map((message) => {
    const surfaceId = surfaceIdOf(message);
    if (surfaceId === undefined) return { type: 'a2ui-message', message, isFinal: true };
    const manifest = Object.hasOwn(manifests, surfaceId) ? manifests[surfaceId] : undefined;
    return {
      type: 'a2ui-message',
      message,
      surfaceId,
      isFinal: true,
      ...visibilityFields(manifest),
    };
  });
}

/** Ends an accepted block. The chunk names the surface when the block has only one. */
export function completeChunk(messages: readonly AgentToRendererMessage[]): A2uiStreamStatusChunk {
  const [surfaceId, ...others] = new Set(messages.map(surfaceIdOf));
  return {
    type: 'a2ui-stream-status',
    status: 'complete',
    isFinal: true,
    ...(surfaceId !== undefined && others.length === 0 ? { surfaceId } : {}),
  };
}

/** Reports a rejected block. The chunk names no surface, because the block has changed none. */
export function rejectedChunk(error: A2uiInferenceError): A2uiStreamStatusChunk {
  const { code, message, line, column, truncated } = error;
  return {
    type: 'a2ui-stream-status',
    status: truncated ? 'truncated' : 'error',
    isFinal: false,
    error: {
      code,
      message,
      ...(line !== undefined ? { line } : {}),
      ...(column !== undefined ? { column } : {}),
    },
  };
}
