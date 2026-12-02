/**
 * Internal helpers for {@link createA2uiMacroExpander}: macro registration validation,
 * secret-guard assertions, model envelope carry-through (`weight`/`accessibility`),
 * catalog-validated passthrough fallback cards, and final batch security enforcement.
 *
 * @module
 */

import { createA2uiSurfaceStore } from '../../application/surface-store.ts';
import { applyDataModelUpdate } from '../../domain/json-pointer.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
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
} from '../domain/visibility.ts';
import type { A2uiMacroDefinition } from './define-macro.ts';

/** Staged `ctx.setData` write queued during macro expansion until commit. */
export interface StagedMacroWrite {
  readonly pointer: string;
  readonly value: unknown;
  readonly visibility: A2uiDataVisibility;
}

/** Staged message tagged with its surface epoch (so delete+recreate in one batch stay isolated). */
export interface EpochTaggedMessage {
  readonly message: AgentToRendererMessage;
  readonly epochKey?: string;
}

/** Per-epoch security metadata accumulated during batch expansion. */
export interface SurfaceEpochRecord {
  readonly surfaceId: string;
  readonly visibility: Map<string, A2uiDataVisibility>;
  readonly components: Map<string, A2uiComponentNode>;
  sendDataModel?: boolean;
  createdInBatch: boolean;
  updatedWithHostOnlyInBatch: boolean;
}

/**
 * Apply staged macro writes into a `createSurface.dataModel` in exact statement order
 * (including `null` deletions so `set -> delete -> set` preserves the final value).
 */
export function mergeCreateSurfaceWrites(
  initialDataModel: Readonly<Record<string, unknown>> | undefined,
  writes: readonly StagedMacroWrite[],
): Readonly<Record<string, unknown>> | undefined {
  let merged: Readonly<Record<string, unknown>> | undefined = initialDataModel !== undefined
    ? structuredClone(initialDataModel)
    : undefined;
  for (const write of writes) {
    merged = applyDataModelUpdate(merged ?? {}, write.pointer, write.value);
  }
  return merged;
}

const NODE_RESERVED_KEYS = new Set([
  'id',
  'component',
  '@catalogId',
  '@metadata',
  'accessibility',
  '@accessibility',
  'weight',
]);

const CARRIED_ENVELOPE_KEYS = ['weight', 'accessibility', '@accessibility'] as const;

/** Extract macro arguments from a component node, stripping reserved wire envelope keys. */
export function extractMacroArgs(node: A2uiComponentNode): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (!NODE_RESERVED_KEYS.has(k)) args[k] = v;
  }
  return args;
}

/**
 * Carry model-supplied layout/accessibility envelope props (`weight`, `accessibility`,
 * `@accessibility`) from a macro invocation node onto its expanded root component unless the
 * macro explicitly defined them, enforcing secret guards on every carried value.
 */
export function carryModelNodeEnvelopeProps(
  sourceNode: A2uiComponentNode,
  expandedNodes: readonly A2uiComponentNode[],
  secretGuard: SecretGuardOptions | undefined,
  macroName: string,
): readonly A2uiComponentNode[] {
  if (expandedNodes.length === 0) return expandedNodes;
  const root = expandedNodes[0]!;
  let patched: Record<string, unknown> | undefined;
  for (const key of CARRIED_ENVELOPE_KEYS) {
    if (!Object.hasOwn(sourceNode, key)) continue;
    const val = (sourceNode as Record<string, unknown>)[key];
    if (val === undefined) continue;
    assertCleanMacroPayload(val, secretGuard, macroName, `/${sourceNode.id}/${key}`);
    if (!Object.hasOwn(root, key)) {
      if (!patched) patched = { ...root };
      patched[key] = structuredClone(val);
    }
  }
  if (!patched) return expandedNodes;
  return [patched as A2uiComponentNode, ...expandedNodes.slice(1)];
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
 * Preserves numeric `weight` when supplied on the failed macro node so flex layouts remain valid.
 * Aborts structurally if Basic Catalog `Card`/`Text` is not in the allowed `baseCatalogs`.
 */
export function buildPassthroughErrorCard(
  sourceNode: A2uiComponentNode,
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
        diagnostic.macroName ?? sourceNode.id
      }" because Basic Catalog Card/Text is not in allowed baseCatalogs.`,
      'A2UI_MACRO_PASSTHROUGH_CATALOG_UNAVAILABLE',
      diagnostic.macroName,
    );
  }
  const label = diagnostic.macroName
    ? `Unavailable component (${diagnostic.macroName}: ${diagnostic.code})`
    : `Unavailable component (${diagnostic.code})`;
  const weight = typeof sourceNode.weight === 'number' && Number.isFinite(sourceNode.weight)
    ? sourceNode.weight
    : undefined;
  const cardTree = basicComponents.card({
    child: basicComponents.text({ text: label, variant: 'caption' }),
    ...(weight !== undefined ? { weight } : {}),
  });
  return flattenBuilderTree(cardTree, sourceNode.id, defaultCatalogId, usedIds);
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
 * Enforce final batch-wide security invariants across ALL outgoing messages and surface epochs:
 * 1. Lock `createSurface.sendDataModel = false` for any surface epoch carrying host-only paths.
 * 2. Fail closed if `updateComponents` writes host-only data onto a surface epoch that opened
 *    with `sendDataModel: true` or has no verified `sendDataModel: false` lock.
 * 3. Enforce `assertActionContextExcludesHostOnly` (including template-relative root fallback,
 *    `formatString`, `openUrl`, and undeclared remote `@call`) on EVERY outgoing component node.
 */
export function finalizeBatchSecurity(input: {
  readonly taggedMessages: readonly EpochTaggedMessage[];
  readonly epochRecords: ReadonlyMap<string, SurfaceEpochRecord>;
  readonly latestEpochKeyBySurface: ReadonlyMap<string, string>;
  readonly draftSendDataModel: Map<string, boolean>;
  readonly declaredLocalFunctions: ReadonlySet<string>;
}): {
  readonly messages: readonly AgentToRendererMessage[];
  readonly visibilityManifests: Readonly<Record<string, A2uiVisibilityManifest>>;
} {
  const manifestsByEpoch = new Map<string, A2uiVisibilityManifest>();
  for (const [ek, rec] of input.epochRecords.entries()) {
    if (rec.visibility.size > 0) {
      manifestsByEpoch.set(ek, computeVisibilityManifest(rec.surfaceId, rec.visibility));
    }
  }

  for (const rec of input.epochRecords.values()) {
    if (!rec.updatedWithHostOnlyInBatch || rec.createdInBatch) continue;
    if (rec.sendDataModel === true) {
      throw new A2uiMacroStructuralError(
        `Cannot write host-only data onto surface "${rec.surfaceId}" whose createSurface enabled sendDataModel: true.`,
        'A2UI_MACRO_SEND_DATA_MODEL_CONFLICT',
      );
    }
    if (rec.sendDataModel === undefined) {
      throw new A2uiMacroStructuralError(
        `Cannot write host-only data onto untracked surface "${rec.surfaceId}" without a verified sendDataModel: false lock (include createSurface or supply ctx.knownSurfaces).`,
        'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK',
      );
    }
  }

  const finalMessages: AgentToRendererMessage[] = input.taggedMessages.map(
    ({ message: msg, epochKey }) => {
      const rec = epochKey ? input.epochRecords.get(epochKey) : undefined;
      const manifest = epochKey ? manifestsByEpoch.get(epochKey) : undefined;
      if ('createSurface' in msg) {
        const cs = msg.createSurface;
        const locked = manifest?.sendDataModelLocked === true;
        const nextSendDataModel = locked ? false : cs.sendDataModel;
        if (rec) rec.sendDataModel = nextSendDataModel === true;
        if (input.latestEpochKeyBySurface.get(cs.surfaceId) === epochKey) {
          input.draftSendDataModel.set(cs.surfaceId, nextSendDataModel === true);
        }
        if (manifest) {
          const allComps = [...(rec?.components.values() ?? [])];
          assertActionContextExcludesHostOnly(
            cs.components ?? [],
            manifest,
            undefined,
            allComps,
            input.declaredLocalFunctions,
          );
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
        if (manifest) {
          const allComps = [...(rec?.components.values() ?? [])];
          assertActionContextExcludesHostOnly(
            uc.components,
            manifest,
            undefined,
            allComps,
            input.declaredLocalFunctions,
          );
        }
      }
      return msg;
    },
  );

  const visibilityManifests: Record<string, A2uiVisibilityManifest> = {};
  for (const [sid, ek] of input.latestEpochKeyBySurface.entries()) {
    const m = manifestsByEpoch.get(ek);
    if (m) visibilityManifests[sid] = m;
  }
  return { messages: finalMessages, visibilityManifests };
}
