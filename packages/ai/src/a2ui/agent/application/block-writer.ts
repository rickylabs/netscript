/**
 * Turns the messages of one compiled block into chunks, or rejects the block as a whole.
 *
 * @module
 */

import type { A2uiMessageChunk } from '../../../contracts/chunk.ts';
import { findCatalogViolation } from '../../application/catalog-check.ts';
import type { A2uiSurfaceStore } from '../../application/surface-store.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import { applyBatch } from '../../inference/application/stream.ts';
import { A2uiInferenceError } from '../../inference/domain/errors.ts';
import type { A2uiMacroExpander, A2uiMacroExpansionResult } from '../../macros/mod.ts';
import { orAbort } from './abort.ts';
import { messageChunks } from './chunks.ts';
import { recordKnownSurfaces } from './known-surfaces.ts';
import type { A2uiMacroRunContext } from './options.ts';

/** Checks a block, applies it to the surfaces of the run and returns its chunks. */
export interface BlockWriter {
  /** @throws {A2uiInferenceError} When the block is rejected. The surfaces are unchanged then. */
  write(
    messages: readonly AgentToRendererMessage[],
    signal: AbortSignal,
  ): Promise<readonly A2uiMessageChunk[]>;
}

/** Creates a writer for blocks without macros. */
export function createBlockWriter(
  store: A2uiSurfaceStore,
  catalogs: readonly A2uiCatalogDefinition[],
): BlockWriter {
  return {
    write(messages) {
      return Promise.resolve().then(() => {
        applyBatch(store, catalogs, messages);
        return messageChunks(messages);
      });
    },
  };
}

/** What a writer with macros works on. */
export interface MacroBlockWriterOptions {
  /** The surfaces of the conversation. */
  readonly store: A2uiSurfaceStore;
  /** Expands the macros. */
  readonly expander: A2uiMacroExpander;
  /** The catalogs that the model sees. */
  readonly visibleCatalogs: readonly A2uiCatalogDefinition[];
  /** The caller of the run. */
  readonly context: A2uiMacroRunContext;
}

const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/** Hides the text of a macro error, which can hold host-only data, and keeps its code. */
function macroError(cause: unknown): A2uiInferenceError {
  const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
  return new A2uiInferenceError('validation', 'The server could not expand a macro of the block.', {
    code: typeof code === 'string' && ERROR_CODE.test(code) ? code : 'A2UI_MACRO_FAILED',
    cause,
  });
}

/** Creates a writer that expands the macros of a block between two checks. */
export function createMacroBlockWriter(options: MacroBlockWriterOptions): BlockWriter {
  const { store, expander, visibleCatalogs } = options;
  const { principal, tenant, session, knownSurfaces } = options.context;
  const record = recordKnownSurfaces(store, knownSurfaces);

  // The model may write only what it has seen. This also keeps a secret or an undeclared argument
  // away from the code of a macro.
  const assertVisible = (messages: readonly AgentToRendererMessage[]): void => {
    const found = findCatalogViolation(messages, visibleCatalogs, {
      surfaceCatalogId: (surfaceId) => store.getSurface(surfaceId)?.catalogId,
    });
    if (found) throw new A2uiInferenceError('validation', found.message, { code: found.code });
  };

  const expand = async (
    messages: readonly AgentToRendererMessage[],
    signal: AbortSignal,
  ): Promise<A2uiMacroExpansionResult> => {
    try {
      const expansion = expander.expandMessages(messages, {
        principal,
        ...(tenant ? { tenant } : {}),
        ...(session ? { session } : {}),
        signal,
        isFinal: true,
        knownSurfaces: record.entriesFor(messages),
      });
      return await orAbort(expansion, signal);
    } catch (cause) {
      throw macroError(cause);
    }
  };

  return {
    async write(messages, signal) {
      assertVisible(messages);
      const expanded = await expand(messages, signal);
      applyBatch(store, expander.baseCatalogs, expanded.messages);
      record.add(expanded.messages, expanded.visibilityManifests);
      return messageChunks(expanded.messages, expanded.visibilityManifests);
    },
  };
}
