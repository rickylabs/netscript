/**
 * Tells a macro expander what happened to each surface.
 *
 * An expander refuses to change a surface whose history it cannot see, and never takes a missing
 * entry as proof that a surface is new. The record is therefore complete for a surface that this
 * run has created, and holds no more than the application knows for an earlier one.
 *
 * @module
 */

import type { A2uiSurfaceStore } from '../../application/surface-store.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiDataVisibility, A2uiKnownSurfaceMetadata } from '../../macros/mod.ts';
import { surfaceIdOf, type VisibilityManifests } from './chunks.ts';

/** The entries that an expander receives with a block. */
export type KnownSurfaces = Readonly<Record<string, A2uiKnownSurfaceMetadata>>;

/** Keeps the record of one run. */
export interface KnownSurfaceRecord {
  /** Returns an entry for each surface that the messages name. */
  entriesFor(messages: readonly AgentToRendererMessage[]): KnownSurfaces;
  /** Adds a block that the surface store has accepted. */
  add(messages: readonly AgentToRendererMessage[], manifests: VisibilityManifests): void;
}

const STRICTNESS: Readonly<Record<A2uiDataVisibility, number>> = {
  'model-visible': 0,
  'guest-readable': 1,
  'host-only': 2,
};

function mergeStrictest(
  known: Readonly<Record<string, A2uiDataVisibility>>,
  added: Readonly<Record<string, A2uiDataVisibility>>,
): Readonly<Record<string, A2uiDataVisibility>> {
  const merged = new Map(Object.entries(known));
  for (const [path, visibility] of Object.entries(added)) {
    const current = merged.get(path);
    if (current === undefined || STRICTNESS[visibility] > STRICTNESS[current]) {
      merged.set(path, visibility);
    }
  }
  return Object.fromEntries(merged);
}

/** Starts the record of a run from the surfaces and the entries of the application. */
export function recordKnownSurfaces(
  store: A2uiSurfaceStore,
  earlier: KnownSurfaces = {},
): KnownSurfaceRecord {
  // An entry that denies a surface which the store has is wrong, so it proves nothing.
  const entries = new Map(Object.entries(earlier).filter(([, entry]) => entry.exists !== false));

  const update = (
    surfaceId: string,
    change: (entry: A2uiKnownSurfaceMetadata) => A2uiKnownSurfaceMetadata,
  ): void => {
    const entry = entries.get(surfaceId);
    if (entry) entries.set(surfaceId, change(entry));
  };

  return {
    entriesFor(messages) {
      const known = new Map<string, A2uiKnownSurfaceMetadata>();
      for (const surfaceId of new Set(messages.map(surfaceIdOf))) {
        if (surfaceId === undefined) continue;
        const entry = store.getSurface(surfaceId) ? entries.get(surfaceId) : { exists: false };
        if (entry) known.set(surfaceId, entry);
      }
      return Object.fromEntries(known);
    },
    add(messages, manifests) {
      for (const message of messages) {
        if ('createSurface' in message) {
          const { surfaceId, catalogId, components = [], sendDataModel } = message.createSurface;
          entries.set(surfaceId, {
            exists: true,
            ...(catalogId !== undefined ? { catalogId } : {}),
            sendDataModel: sendDataModel === true,
            visibilityPaths: {},
            components,
          });
        } else if ('updateComponents' in message) {
          const { surfaceId, components } = message.updateComponents;
          update(
            surfaceId,
            (entry) =>
              entry.components
                ? { ...entry, components: [...entry.components, ...components] }
                : entry,
          );
        } else if ('deleteSurface' in message) {
          entries.delete(message.deleteSurface.surfaceId);
        }
      }
      for (const [surfaceId, { paths }] of Object.entries(manifests)) {
        update(
          surfaceId,
          (entry) =>
            entry.visibilityPaths
              ? { ...entry, visibilityPaths: mergeStrictest(entry.visibilityPaths, paths) }
              : entry,
        );
      }
    },
  };
}
