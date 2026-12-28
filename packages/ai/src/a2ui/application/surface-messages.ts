/**
 * Applies agent messages to the surfaces of a store, without making the result visible.
 *
 * The store publishes the changes of one message, or of a whole batch, when every check has passed.
 *
 * @module
 */

import type { AgentToRendererMessage, ErrorMessage } from '../domain/messages.ts';
import { assertSafeDataModelValue, writeToDataModel } from '../domain/schema/data-model.ts';
import { safeId, safeName, safePointer } from '../domain/schema/safe-text.ts';
import { assertNoUnredactedSecrets } from '../domain/security.ts';
import type { A2uiCatalogDefinition, A2uiComponentNode } from '../domain/types.ts';
import { checkDataUpdate, checkIds, checkSafeData } from './catalog-check.ts';
import { makeFunctionCallError, makeStructuredError, makeSurfaceError } from './dynamic-eval.ts';
import {
  validateAgentRendererFunctionCall,
  validateAndMergeSurfaceComponents,
} from './surface-validation.ts';

/** Immutable snapshot of one active A2UI v1.0 surface. */
export interface A2uiSurfaceState {
  /** Globally unique surface identifier. */
  readonly surfaceId: string;
  /** Optional surface-level default catalog ID. */
  readonly catalogId?: string;
  /** Whether the surface opted into `sendDataModel` (defaults to `false`). */
  readonly sendDataModel: boolean;
  /** Whether the `"root"` component has arrived (supports delayed `root` delivery). */
  readonly isRootReady: boolean;
  /** Flat adjacency map of component ID -> component node. */
  readonly components: ReadonlyMap<string, A2uiComponentNode>;
  /** Current root data model object (deep-cloned on ingest). */
  readonly dataModel: Readonly<Record<string, unknown>>;
  /** Optional surface metadata extensions. */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Looks up a surface. */
export type ReadSurface = (surfaceId: string) => A2uiSurfaceState | undefined;

/** Surfaces by ID. `undefined` stands for a deleted one. */
export type SurfaceChanges = ReadonlyMap<string, A2uiSurfaceState | undefined>;

/** Surfaces that messages have changed and that nobody outside has seen yet. */
export class SurfaceDraft {
  readonly #read: ReadSurface;
  readonly #surfaces = new Map<string, A2uiSurfaceState | undefined>();
  #changes = new Map<string, A2uiSurfaceState | undefined>();
  #owned = new WeakSet<object>();

  /** Creates a draft on top of published surfaces. */
  constructor(read: ReadSurface) {
    this.#read = read;
  }

  /** Parts of the data models that belong to this draft, so that a write needs no further copy. */
  get owned(): WeakSet<object> {
    return this.#owned;
  }

  /** Returns a surface with its changes. */
  get(surfaceId: string): A2uiSurfaceState | undefined {
    return this.#surfaces.has(surfaceId) ? this.#surfaces.get(surfaceId) : this.#read(surfaceId);
  }

  /** Changes a surface. `undefined` deletes it. */
  set(surfaceId: string, state: A2uiSurfaceState | undefined): void {
    this.#surfaces.set(surfaceId, state);
    this.#changes.set(surfaceId, state);
  }

  /** Returns what changed since the last call. Later changes leave these surfaces as they are. */
  takeChanges(): SurfaceChanges {
    const changes = this.#changes;
    this.#changes = new Map();
    this.#owned = new WeakSet();
    return changes;
  }
}

/** What the checks of a store need. */
export interface SurfaceMessageContext {
  /** The registered catalogs by ID. */
  readonly catalogs: ReadonlyMap<string, A2uiCatalogDefinition>;
  /** Whether a secret in a message is an error. */
  readonly enforceSecretGuard: boolean;
}

const unknownSurface = (surfaceId: string): readonly ErrorMessage[] => [
  makeSurfaceError('UNKNOWN_SURFACE', surfaceId, `Surface "${safeName(surfaceId)}" not found.`),
];

const invalid = (surfaceId: string, path: string, message: string): readonly ErrorMessage[] => [
  makeStructuredError('VALIDATION_FAILED', surfaceId, path, message),
];

function mergeComponents(
  current: A2uiSurfaceState,
  components: readonly A2uiComponentNode[],
  { catalogs, enforceSecretGuard }: SurfaceMessageContext,
  draft: SurfaceDraft,
): readonly ErrorMessage[] {
  const { errors, nextComponents } = validateAndMergeSurfaceComponents(
    catalogs,
    current,
    components,
    enforceSecretGuard,
  );
  if (errors.length > 0) return errors;
  draft.set(current.surfaceId, {
    ...current,
    components: nextComponents,
    isRootReady: nextComponents.has('root'),
  });
  return [];
}

function createSurface(
  message: Extract<AgentToRendererMessage, { readonly createSurface: unknown }>,
  context: SurfaceMessageContext,
  draft: SurfaceDraft,
): readonly ErrorMessage[] {
  const { surfaceId, catalogId, sendDataModel, components = [], dataModel, metadata } =
    message.createSurface;
  const { catalogs, enforceSecretGuard } = context;
  const name = `Surface "${safeName(surfaceId)}"`;
  if (draft.get(surfaceId)) {
    const problem = `${name} already exists; delete it before re-creating.`;
    return [makeSurfaceError('DUPLICATE_SURFACE', surfaceId, problem)];
  }
  if (catalogId !== undefined && !catalogs.has(catalogId)) {
    const problem = `${name} references an unregistered catalog.`;
    return [makeSurfaceError('UNKNOWN_CATALOG', surfaceId, problem)];
  }
  const unsafe = checkSafeData(metadata ?? {}, 'Surface metadata', !enforceSecretGuard);
  if (unsafe) return invalid(surfaceId, '/metadata', unsafe.message);
  try {
    assertSafeDataModelValue(dataModel);
    if (enforceSecretGuard) assertNoUnredactedSecrets(dataModel);
  } catch (cause) {
    const problem = cause instanceof Error ? cause.message : 'Invalid initial dataModel.';
    return invalid(surfaceId, '/dataModel', problem);
  }
  const state: A2uiSurfaceState = {
    surfaceId,
    catalogId,
    sendDataModel: sendDataModel === true,
    isRootReady: false,
    components: new Map(),
    dataModel: dataModel === undefined ? {} : structuredClone(dataModel),
    metadata: metadata?.extensions ? structuredClone(metadata.extensions) : undefined,
  };
  if (components.length > 0) return mergeComponents(state, components, context, draft);
  draft.set(surfaceId, state);
  return [];
}

function updateDataModel(
  current: A2uiSurfaceState,
  path: string | undefined,
  value: unknown,
  { enforceSecretGuard }: SurfaceMessageContext,
  draft: SurfaceDraft,
): readonly ErrorMessage[] {
  const { surfaceId, dataModel } = current;
  const place = safePointer(path ?? '/');
  // The model held no secret before, so the update and its place decide whether it holds one now.
  const unsafe = checkDataUpdate(path, value, { dataModel, allowsSecrets: !enforceSecretGuard });
  if (unsafe) return invalid(surfaceId, place, unsafe.message);
  try {
    const next = writeToDataModel(dataModel, path, value, draft);
    draft.set(surfaceId, { ...current, dataModel: next });
    return [];
  } catch (cause) {
    const problem = cause instanceof Error ? cause.message : 'Failed to update dataModel.';
    return invalid(surfaceId, place, problem);
  }
}

/** Rejects an ID that is a prototype key or a secret, and does not repeat it. */
function checkMessageIds(
  message: AgentToRendererMessage,
  allowsSecrets: boolean,
): readonly ErrorMessage[] {
  const [unsafe] = Object.values(message)
    .flatMap((payload) => checkIds(payload, allowsSecrets) ?? []);
  if (!unsafe) return [];
  const correlated = 'callRendererFunction' in message
    ? message.callRendererFunction
    : 'agentFunctionResponse' in message
    ? message.agentFunctionResponse
    : undefined;
  return correlated
    ? [makeFunctionCallError(
      'VALIDATION_FAILED',
      safeId(correlated.functionCallId, allowsSecrets),
      unsafe.message,
    )]
    : invalid('unknown', '/surfaceId', unsafe.message);
}

/** Applies one message to a draft. A message with errors changes nothing. */
export function applySurfaceMessage(
  message: AgentToRendererMessage,
  context: SurfaceMessageContext,
  draft: SurfaceDraft,
): readonly ErrorMessage[] {
  const { catalogs, enforceSecretGuard } = context;
  const unsafeIds = checkMessageIds(message, !enforceSecretGuard);
  if (unsafeIds.length > 0) return unsafeIds;
  if ('createSurface' in message) return createSurface(message, context, draft);
  if ('updateComponents' in message) {
    const { surfaceId, components } = message.updateComponents;
    const current = draft.get(surfaceId);
    return current
      ? mergeComponents(current, components, context, draft)
      : unknownSurface(surfaceId);
  }
  if ('updateDataModel' in message) {
    const { surfaceId, path, value } = message.updateDataModel;
    const current = draft.get(surfaceId);
    return current
      ? updateDataModel(current, path, value, context, draft)
      : unknownSurface(surfaceId);
  }
  if ('deleteSurface' in message) {
    const { surfaceId } = message.deleteSurface;
    if (!draft.get(surfaceId)) return unknownSurface(surfaceId);
    draft.set(surfaceId, undefined);
    return [];
  }
  if ('callRendererFunction' in message) {
    const { callRendererFunction } = message;
    const error = validateAgentRendererFunctionCall(
      catalogs,
      callRendererFunction,
      enforceSecretGuard,
    );
    return error ? [error] : [];
  }
  const { agentFunctionResponse } = message;
  const unsafe = checkSafeData(agentFunctionResponse, 'Function response', !enforceSecretGuard);
  if (!unsafe) return [];
  const { functionCallId } = agentFunctionResponse;
  return [makeFunctionCallError('VALIDATION_FAILED', functionCallId, unsafe.message)];
}
