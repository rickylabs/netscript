/**
 * Internal helpers for {@link createA2uiMacroExpander}: macro registration validation,
 * secret-guard assertions, catalog-validated passthrough fallback card generation, and
 * final batch security enforcement.
 *
 * @module
 */

import { createA2uiSurfaceStore } from '../../application/surface-store.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { applyDataModelUpdate } from '../../domain/json-pointer.ts';
import { assertNoUnredactedSecrets, type SecretGuardOptions } from '../../domain/security.ts';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type A2uiComponentSchema,
} from '../../domain/types.ts';
import { basicComponents } from '../domain/basic-builders.ts';
import { flattenBuilderTree } from '../domain/builders.ts';
import {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  type A2uiDataVisibility,
  A2uiMacroAuthzError,
  type A2uiMacroContext,
  type A2uiMacroSafeDiagnostic,
  A2uiMacroStructuralError,
  type A2uiVisibilityManifest,
} from '../domain/types.ts';
import {
  assertActionContextExcludesHostOnly,
  computeVisibilityManifest,
  normalizeVisibilityPointer,
} from '../domain/visibility.ts';
import type { A2uiMacroDefinition } from './define-macro.ts';

/** Staged `ctx.setData` write queued during macro expansion until commit. */
export interface StagedMacroWrite {
  readonly pointer: string;
  readonly value: unknown;
  readonly visibility: A2uiDataVisibility;
}

/** Mutable per-surface state persisted across turns and cloned transactionally per batch. */
export interface ExpanderSurfaceState {
  readonly catalogs: Map<string, string>;
  readonly visibility: Map<string, Map<string, A2uiDataVisibility>>;
  readonly sendDataModel: Map<string, boolean>;
  readonly components: Map<string, Map<string, A2uiComponentNode>>;
}

/** Create an empty {@link ExpanderSurfaceState}. */
export function createEmptySurfaceState(): ExpanderSurfaceState {
  return {
    catalogs: new Map(),
    visibility: new Map(),
    sendDataModel: new Map(),
    components: new Map(),
  };
}

/** Clone persisted surface state and seed optional stateless-host known surface metadata. */
export function cloneSurfaceState(
  source: ExpanderSurfaceState,
  knownSurfaces?: Readonly<
    Record<
      string,
      {
        readonly catalogId?: string;
        readonly sendDataModel?: boolean;
        readonly visibilityPaths?: Readonly<Record<string, A2uiDataVisibility>>;
      }
    >
  >,
): ExpanderSurfaceState {
  const draft: ExpanderSurfaceState = {
    catalogs: new Map(source.catalogs),
    visibility: new Map(),
    sendDataModel: new Map(source.sendDataModel),
    components: new Map(),
  };
  for (const [sid, map] of source.visibility.entries()) draft.visibility.set(sid, new Map(map));
  for (const [sid, map] of source.components.entries()) draft.components.set(sid, new Map(map));

  for (const [sid, meta] of Object.entries(knownSurfaces ?? {})) {
    if (meta.catalogId !== undefined && !draft.catalogs.has(sid)) {
      draft.catalogs.set(sid, meta.catalogId);
    }
    if (meta.sendDataModel !== undefined && !draft.sendDataModel.has(sid)) {
      draft.sendDataModel.set(sid, meta.sendDataModel);
    }
    if (meta.visibilityPaths) {
      let vis = draft.visibility.get(sid);
      if (!vis) {
        vis = new Map();
        draft.visibility.set(sid, vis);
      }
      for (const [p, tier] of Object.entries(meta.visibilityPaths)) {
        const norm = normalizeVisibilityPointer(p);
        if (!vis.has(norm)) vis.set(norm, tier);
      }
    }
  }
  return draft;
}

/** Replace persisted surface state with a validated draft state upon batch commit. */
export function commitSurfaceState(
  target: ExpanderSurfaceState,
  draft: ExpanderSurfaceState,
): void {
  target.catalogs.clear();
  for (const [k, v] of draft.catalogs.entries()) target.catalogs.set(k, v);
  target.visibility.clear();
  for (const [k, v] of draft.visibility.entries()) target.visibility.set(k, v);
  target.sendDataModel.clear();
  for (const [k, v] of draft.sendDataModel.entries()) target.sendDataModel.set(k, v);
  target.components.clear();
  for (const [k, v] of draft.components.entries()) target.components.set(k, v);
}

/** Apply non-null staged writes into a `createSurface.dataModel` and return deferred null deletes. */
export function mergeCreateSurfaceWrites(
  initialDataModel: Readonly<Record<string, unknown>> | undefined,
  writes: readonly StagedMacroWrite[],
): {
  readonly dataModel: Readonly<Record<string, unknown>> | undefined;
  readonly nullDeletes: readonly StagedMacroWrite[];
} {
  let merged: Readonly<Record<string, unknown>> | undefined = initialDataModel !== undefined
    ? structuredClone(initialDataModel)
    : undefined;
  const nullDeletes: StagedMacroWrite[] = [];
  for (const write of writes) {
    if (write.value === null) nullDeletes.push(write);
    else merged = applyDataModelUpdate(merged ?? {}, write.pointer, write.value);
  }
  return { dataModel: merged, nullDeletes };
}

const NODE_RESERVED_KEYS = new Set(['id', 'component', '@catalogId', '@metadata', 'accessibility']);

/** Extract macro arguments from a component node, stripping reserved wire envelope keys. */
export function extractMacroArgs(node: A2uiComponentNode): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (!NODE_RESERVED_KEYS.has(k)) args[k] = v;
  }
  return args;
}

/** Run the secret guard and map violations to a structural macro security error. */
export function assertCleanMacroPayload(
  value: unknown,
  secretGuard: SecretGuardOptions | undefined,
  macroName: string | undefined,
  path: string,
): void {
  try {
    assertNoUnredactedSecrets(value, secretGuard);
  } catch {
    throw new A2uiMacroStructuralError(
      `Unredacted secret detected at "${path}".`,
      'A2UI_MACRO_SECRET_LEAK',
      macroName,
      path,
    );
  }
}

/** Validate and index registered macros, rejecting duplicates and base-component shadowing. */
export function indexRegisteredMacros(
  macros: readonly A2uiMacroDefinition<Readonly<Record<string, unknown>>>[],
  baseCatalogs: readonly A2uiCatalogDefinition[],
): ReadonlyMap<string, A2uiMacroDefinition<Readonly<Record<string, unknown>>>> {
  const baseComponentNames = new Set<string>();
  for (const cat of baseCatalogs) {
    if (!cat.components) continue;
    for (const key of Object.keys(cat.components)) {
      if (Object.hasOwn(cat.components, key)) baseComponentNames.add(key);
    }
  }

  const macroMap = new Map<string, A2uiMacroDefinition<Readonly<Record<string, unknown>>>>();
  for (const m of macros) {
    if (macroMap.has(m.name)) {
      throw new A2uiMacroStructuralError(
        `Duplicate macro registration "${m.name}".`,
        'A2UI_MACRO_DUPLICATE',
        m.name,
      );
    }
    if (baseComponentNames.has(m.name)) {
      throw new A2uiMacroStructuralError(
        `Macro "${m.name}" cannot shadow base catalog component "${m.name}".`,
        'A2UI_MACRO_SHADOWS_BASE_COMPONENT',
        m.name,
      );
    }
    macroMap.set(m.name, m);
  }
  return macroMap;
}

/** Build the inference catalog array with optional `passthroughComponents` filtering + sidecar. */
export function buildInferenceCatalogs(
  inputCatalogs: readonly A2uiCatalogDefinition[],
  passthroughSet: ReadonlySet<string> | null,
  macroMap: ReadonlyMap<string, A2uiMacroDefinition<Readonly<Record<string, unknown>>>>,
): readonly A2uiCatalogDefinition[] {
  const filteredBase: A2uiCatalogDefinition[] = inputCatalogs.map((cat) => {
    if (!passthroughSet || !cat.components) return cat;
    const kept: Record<string, A2uiComponentSchema> = {};
    for (const [name, schema] of Object.entries(cat.components)) {
      if (Object.hasOwn(cat.components, name) && passthroughSet.has(name)) {
        kept[name] = schema;
      }
    }
    return { ...cat, components: kept };
  });
  const macroComponents: Record<string, A2uiComponentSchema> = {};
  for (const [name, def] of macroMap.entries()) macroComponents[name] = def.catalogSchema;
  return [
    ...filteredBase,
    {
      catalogId: A2UI_MACRO_SIDECAR_CATALOG_ID,
      title: 'NetScript A2UI Macros (Inference Sidecar)',
      components: macroComponents,
    },
  ];
}

/**
 * Build a schema-valid inert Basic Catalog `Card` + `Text` fallback for `onError: 'passthrough'`.
 *
 * Aborts structurally if Basic Catalog `Card`/`Text` is not present in the allowed `baseCatalogs`
 * so fallback emission never violates the surface's allowed catalog boundary.
 */
export function buildPassthroughErrorCard(
  nodeId: string,
  diagnostic: A2uiMacroSafeDiagnostic,
  defaultCatalogId: string,
  baseCatalogs: readonly A2uiCatalogDefinition[],
  usedIds: Set<string>,
): readonly A2uiComponentNode[] {
  const basicCat = baseCatalogs.find((c) => c.catalogId === A2UI_BASIC_CATALOG_ID);
  if (
    !basicCat?.components || !Object.hasOwn(basicCat.components, 'Card') ||
    !Object.hasOwn(basicCat.components, 'Text')
  ) {
    throw new A2uiMacroStructuralError(
      `Cannot emit passthrough fallback card for "${
        diagnostic.macroName ?? nodeId
      }" because Basic Catalog Card/Text is not in allowed baseCatalogs.`,
      'A2UI_MACRO_PASSTHROUGH_CATALOG_UNAVAILABLE',
      diagnostic.macroName,
    );
  }
  const label = diagnostic.macroName
    ? `Unavailable component (${diagnostic.macroName}: ${diagnostic.code})`
    : `Unavailable component (${diagnostic.code})`;
  const cardTree = basicComponents.card({
    child: basicComponents.text({ text: label, variant: 'caption' }),
  });
  return flattenBuilderTree(cardTree, nodeId, defaultCatalogId, usedIds);
}

/** Run expander-level authorization fail-closed (only explicit `true` permits expansion). */
export async function runExpanderAuthorize(
  authorize:
    | ((
      macroName: string,
      args: Readonly<Record<string, unknown>>,
      ctx: A2uiMacroContext,
    ) => boolean | Promise<boolean>)
    | undefined,
  macroName: string,
  validatedArgs: Readonly<Record<string, unknown>>,
  macroCtx: A2uiMacroContext,
): Promise<void> {
  if (!authorize) return;
  let allowed: boolean;
  try {
    allowed = await authorize(macroName, validatedArgs, macroCtx);
  } catch (err) {
    if (err instanceof A2uiMacroAuthzError) throw err;
    throw new A2uiMacroAuthzError(
      macroName,
      err instanceof Error ? err.message : 'Expander authorization failed.',
    );
  }
  if (allowed !== true) throw new A2uiMacroAuthzError(macroName);
}

/** Validate expanded macro components against allowed base catalogs in an isolated dry store. */
export function dryValidateExpandedNodes(
  baseCatalogs: readonly A2uiCatalogDefinition[],
  surfaceId: string,
  defaultCatalogId: string,
  macroName: string,
  nodes: readonly A2uiComponentNode[],
): void {
  const dryStore = createA2uiSurfaceStore({
    catalogs: baseCatalogs,
    enforceSecretGuard: true,
  });
  const dryCheck = dryStore.processMessage({
    version: A2UI_PROTOCOL_VERSION,
    createSurface: {
      surfaceId: `${surfaceId}__dry`,
      catalogId: defaultCatalogId,
      components: nodes,
    },
  });
  if (!dryCheck.ok) {
    throw new A2uiMacroStructuralError(
      `Expanded output of macro "${macroName}" failed A2UI v1.0 catalog validation: ${
        dryCheck.errors[0]?.error.message ?? 'invalid'
      }`,
      'A2UI_MACRO_OUTPUT_VALIDATION_FAILED',
      macroName,
    );
  }
}

/** Verify all outgoing component IDs in a message are unique (throws structural error on collision). */
export function assertUniqueComponentIds(
  components: readonly A2uiComponentNode[],
  surfaceId: string,
): void {
  const seen = new Set<string>();
  for (const comp of components) {
    if (seen.has(comp.id)) {
      throw new A2uiMacroStructuralError(
        `Duplicate component identifier "${comp.id}" on surface "${surfaceId}".`,
        'A2UI_MACRO_DUPLICATE_COMPONENT_ID',
        undefined,
        `/${comp.id}`,
      );
    }
    seen.add(comp.id);
  }
}

/**
 * Enforce final batch-wide security invariants across ALL outgoing messages (model-written AND
 * macro-expanded):
 * 1. Lock `createSurface.sendDataModel = false` for any surface containing host-only paths,
 *    including paths introduced by a subsequent `updateComponents` in the same batch.
 * 2. Fail closed if `updateComponents` writes host-only data onto a surface that already opened
 *    with `sendDataModel: true` or has no verified `sendDataModel: false` lock.
 * 3. Enforce `assertActionContextExcludesHostOnly` on EVERY outgoing component node in the batch.
 */
export function finalizeBatchSecurity(input: {
  readonly draftMessages: readonly AgentToRendererMessage[];
  readonly draftVisibility: ReadonlyMap<string, ReadonlyMap<string, A2uiDataVisibility>>;
  readonly draftSendDataModel: Map<string, boolean>;
  readonly draftComponents: ReadonlyMap<string, ReadonlyMap<string, A2uiComponentNode>>;
  readonly createdInBatch: ReadonlySet<string>;
  readonly updatedWithHostOnlyInBatch: ReadonlySet<string>;
}): {
  readonly messages: readonly AgentToRendererMessage[];
  readonly visibilityManifests: Readonly<Record<string, A2uiVisibilityManifest>>;
} {
  const manifests = new Map<string, A2uiVisibilityManifest>();
  for (const [sid, visMap] of input.draftVisibility.entries()) {
    manifests.set(sid, computeVisibilityManifest(sid, visMap));
  }

  // Enforce sendDataModel: false lock for updateComponents on surfaces without a createSurface in this batch.
  for (const sid of input.updatedWithHostOnlyInBatch) {
    if (input.createdInBatch.has(sid)) continue;
    const knownFlag = input.draftSendDataModel.get(sid);
    if (knownFlag === true) {
      throw new A2uiMacroStructuralError(
        `Cannot write host-only data onto surface "${sid}" whose createSurface enabled sendDataModel: true.`,
        'A2UI_MACRO_SEND_DATA_MODEL_CONFLICT',
      );
    }
    if (knownFlag === undefined) {
      throw new A2uiMacroStructuralError(
        `Cannot write host-only data onto untracked surface "${sid}" without a verified sendDataModel: false lock (include createSurface or supply ctx.knownSurfaces).`,
        'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK',
      );
    }
  }

  const finalMessages: AgentToRendererMessage[] = input.draftMessages.map((msg) => {
    if ('createSurface' in msg) {
      const cs = msg.createSurface;
      const manifest = manifests.get(cs.surfaceId);
      const locked = manifest?.sendDataModelLocked === true;
      const nextSendDataModel = locked ? false : cs.sendDataModel;
      input.draftSendDataModel.set(cs.surfaceId, nextSendDataModel === true);
      if (manifest) {
        const allComps = [...(input.draftComponents.get(cs.surfaceId)?.values() ?? [])];
        assertActionContextExcludesHostOnly(cs.components ?? [], manifest, undefined, allComps);
      }
      return {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          ...cs,
          ...(nextSendDataModel !== undefined ? { sendDataModel: nextSendDataModel } : {}),
        },
      };
    }
    if ('updateComponents' in msg) {
      const uc = msg.updateComponents;
      const manifest = manifests.get(uc.surfaceId);
      if (manifest) {
        const allComps = [...(input.draftComponents.get(uc.surfaceId)?.values() ?? [])];
        assertActionContextExcludesHostOnly(uc.components, manifest, undefined, allComps);
      }
    }
    return msg;
  });

  const visibilityManifests: Record<string, A2uiVisibilityManifest> = {};
  for (const [sid, m] of manifests.entries()) visibilityManifests[sid] = m;
  return { messages: finalMessages, visibilityManifests };
}
