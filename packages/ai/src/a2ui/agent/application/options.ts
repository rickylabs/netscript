/**
 * What an application passes to {@link withA2uiOutput}.
 *
 * @module
 */

import type { AgentLoopInput } from '../../../ports/agent-loop.ts';
import type { A2uiSurfaceStore } from '../../application/surface-store.ts';
import type { A2uiDecisionOutcome } from '../../decision/mod.ts';
import type { A2uiCatalogDefinition, A2uiRendererCapabilities } from '../../domain/types.ts';
import type { A2uiInferenceError } from '../../inference/domain/errors.ts';
import type { A2uiInferenceFormatFactory } from '../../inference/domain/format.ts';
import type {
  A2uiKnownSurfaceMetadata,
  A2uiMacroExpander,
  A2uiMacroPrincipal,
  A2uiMacroSession,
  A2uiMacroTenant,
} from '../../macros/mod.ts';

/** What a {@link A2uiOutputRoute} receives beside the input of the run. */
export interface A2uiOutputRouteContext {
  /** The catalogs that the application offers and the renderer supports. */
  readonly catalogs: readonly A2uiCatalogDefinition[];
  /** Aborts when the caller stops the run. */
  readonly signal: AbortSignal;
}

/**
 * Answers a run before the language model does, usually with a decision router.
 *
 * `surface` ends the run with a screen, `text` lets the language model answer without A2UI, and
 * `fallback` lets it answer in the configured format.
 */
export type A2uiOutputRoute = (
  input: AgentLoopInput,
  context: A2uiOutputRouteContext,
) => A2uiDecisionOutcome | Promise<A2uiDecisionOutcome>;

/** Who asks, and what the application knows about the surfaces of earlier runs. */
export interface A2uiMacroRunContext {
  /** The authenticated caller. */
  readonly principal: A2uiMacroPrincipal;
  /** The tenant of the caller. */
  readonly tenant?: A2uiMacroTenant;
  /** The session of the caller. */
  readonly session?: A2uiMacroSession;
  /**
   * What earlier runs stored about their surfaces.
   *
   * An expander rejects a change to a surface when it cannot see its history. The surfaces of the
   * present run need no entry.
   */
  readonly knownSurfaces?: Readonly<Record<string, A2uiKnownSurfaceMetadata>>;
}

/** Macros that the model may write and the server expands. */
export interface A2uiOutputMacros {
  /** Expands the macros of a block. */
  readonly expander: A2uiMacroExpander;
  /**
   * Returns the authenticated caller of the run.
   *
   * The run ends with an error, before the model is called, when this returns `undefined`.
   */
  readonly context: (
    input: AgentLoopInput,
  ) => A2uiMacroRunContext | undefined | Promise<A2uiMacroRunContext | undefined>;
}

/** Options of {@link withA2uiOutput}. */
export interface A2uiOutputOptions {
  /** Catalogs that the application offers. With macros, they are the base catalogs of the expander. */
  readonly catalogs: readonly A2uiCatalogDefinition[];
  /** Creates the format in which the model writes, for example `createExpressInferenceFormat`. */
  readonly format: A2uiInferenceFormatFactory;
  /** What the renderer supports. Without it, the client gets plain text. */
  readonly capabilities?: A2uiRendererCapabilities;
  /** Answers with a known screen before the language model is called. */
  readonly route?: A2uiOutputRoute;
  /** Macros of the application. They need `surfaces`. */
  readonly macros?: A2uiOutputMacros;
  /**
   * The surfaces of the conversation. The wrapper adds the ones that it emits.
   *
   * Without it, every run starts empty, so the model can only create new surfaces.
   */
  readonly surfaces?: A2uiSurfaceStore;
  /** Longest block in characters. The default is 262,144. */
  readonly maxBlockLength?: number;
  /**
   * Receives every rejected block, for a log on the server.
   *
   * The client gets only a code and a safe text. The `cause` of this error can hold private data.
   */
  readonly onRejectedBlock?: (error: A2uiInferenceError) => void;
}
