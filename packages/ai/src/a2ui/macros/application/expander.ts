/**
 * Transactional, depth-bounded {@link A2uiMacroExpander} enforcing principal/tenant authz,
 * partitioned bounded CAS surface tracking, staging-buffer rollback, `'host-only'`
 * `sendDataModel: false` locking across `createSurface` and `updateComponents`, full-batch
 * outbound action/interpolation isolation, secret-guard checks, sidecar catalog stripping, and
 * structural-abort vs `passthrough` error semantics.
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
} from '../../domain/types.ts';
import { type A2uiBuilderNode, flattenBuilderTree, isA2uiBuilderNode } from '../domain/builders.ts';
import {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  type A2uiMacroContext,
  A2uiMacroError,
  type A2uiMacroSafeDiagnostic,
  A2uiMacroStructuralError,
  A2uiMacroValidationError,
  A2uiRecursionError,
  type A2uiSetDataOptions,
} from '../domain/types.ts';
import { collectDeclaredLocalFunctions } from '../domain/visibility-scan.ts';
import {
  assertActionContextExcludesHostOnly,
  computeVisibilityManifest,
  formatSafeDiagnosticForModel,
  normalizeVisibilityPointer,
} from '../domain/visibility.ts';
import {
  appendComponentHistory,
  assertCleanMacroPayload,
  assertUniqueComponentIds,
  assertValidIncomingBatch,
  buildInferenceCatalogs,
  buildPassthroughErrorCard,
  carryModelNodeEnvelopeProps,
  dryValidateExpandedNodes,
  extractMacroArgs,
  indexRegisteredMacros,
  mergeCreateSurfaceWrites,
  runExpanderAuthorize,
  type StagedMacroWrite,
} from './expander-helpers.ts';
import {
  type EpochTaggedMessage,
  finalizeBatchSecurity,
  type SurfaceEpochRecord,
} from './expander-security.ts';
import {
  type A2uiKnownSurfaceMetadata,
  type A2uiMacroErrorPolicy,
  type A2uiMacroExpandContext,
  type A2uiMacroExpander,
  type A2uiMacroExpanderOptions,
  type A2uiMacroExpansionResult,
  collectTouchedSurfaceIds,
  createScopedSurfaceStore,
  prepareDraftForCreateSurface,
  prepareDraftForDeleteSurface,
} from './expander-state.ts';

export type {
  A2uiKnownSurfaceMetadata,
  A2uiMacroErrorPolicy,
  A2uiMacroExpandContext,
  A2uiMacroExpander,
  A2uiMacroExpanderOptions,
  A2uiMacroExpansionResult,
};

/**
 * Create a design-system-agnostic {@link A2uiMacroExpander}.
 *
 * State is partitioned by `(tenant.id, principal.id, session.id, session.threadId, surfaceId)`,
 * bounded by `maxTrackedSurfaces` (default `1024`; set `0` for stateless hosts), and committed
 * per-surface with per-key ABA-safe compare-and-swap.
 *
 * A fresh or per-request instance can safely expand standalone `createSurface` batches (atomic
 * with the renderer's `DUPLICATE_SURFACE` check), but neither cache absence nor a prior deletion
 * tombstone proves a surface does not exist in another replica or the renderer. Multi-message or
 * cross-turn batches (`createSurface` followed by `updateComponents` / `callRendererFunction`, or
 * standalone `updateComponents`) require explicit absence or state proof via same-batch
 * `deleteSurface` or authoritative `ctx.knownSurfaces` (`exists: false`, or full
 * `{ sendDataModel, visibilityPaths, components }`). Multi-instance hosts — or any host after an
 * expanded batch is dropped before renderer delivery — should pass authoritative
 * `ctx.knownSurfaces` on the next turn; partial `ctx.knownSurfaces` always fails closed.
 */
export function createA2uiMacroExpander(options: A2uiMacroExpanderOptions): A2uiMacroExpander {
  const baseCatalogs = options.baseCatalogs ?? [BASIC_CATALOG_DEFINITION];
  const maxMacroDepth = options.maxMacroDepth ?? 8;
  const onError: A2uiMacroErrorPolicy = options.onError ?? 'raise';
  const passthroughSet = options.passthroughComponents
    ? new Set(options.passthroughComponents)
    : null;
  const macroMap = indexRegisteredMacros(options.macros, baseCatalogs);
  const declaredLocalFunctions = collectDeclaredLocalFunctions(baseCatalogs);

  const baseCatalogIds = new Set(baseCatalogs.map((c) => c.catalogId));
  const fallbackBaseCatalogId = baseCatalogIds.has(A2UI_BASIC_CATALOG_ID)
    ? A2UI_BASIC_CATALOG_ID
    : baseCatalogs[0]?.catalogId ?? A2UI_BASIC_CATALOG_ID;

  const surfaceStore = createScopedSurfaceStore(options.maxTrackedSurfaces ?? 1024);

  return {
    baseCatalogs,

    transformCatalogs(
      inputCatalogs: readonly A2uiCatalogDefinition[] = baseCatalogs,
    ): readonly A2uiCatalogDefinition[] {
      return buildInferenceCatalogs(inputCatalogs, passthroughSet, macroMap);
    },

    async expandMessages(
      messages: readonly AgentToRendererMessage[],
      ctx: A2uiMacroExpandContext,
    ): Promise<A2uiMacroExpansionResult> {
      assertValidIncomingBatch(messages, ctx.isFinal);

      const touchedSurfaceIds = collectTouchedSurfaceIds(messages);
      const draft = surfaceStore.snapshotForBatch(ctx, touchedSurfaceIds, ctx.knownSurfaces);
      const diagnostics: A2uiMacroSafeDiagnostic[] = [];
      const taggedMessages: EpochTaggedMessage[] = [];
      const surfaceEpochNum = new Map<string, number>();
      const epochRecords = new Map<string, SurfaceEpochRecord>();
      const latestEpochKeyBySurface = new Map<string, string>();
      let callSeq = 0;

      const getActiveEpochKey = (surfaceId: string): string =>
        `${surfaceEpochNum.get(surfaceId) ?? 0}:${surfaceId}`;

      const getOrCreateEpochRecord = (surfaceId: string): {
        readonly epochKey: string;
        readonly record: SurfaceEpochRecord;
      } => {
        const epochKey = getActiveEpochKey(surfaceId);
        let record = epochRecords.get(epochKey);
        if (!record) {
          record = {
            surfaceId,
            visibility: new Map(draft.visibility.get(surfaceId) ?? []),
            componentHistory: [...(draft.componentHistory.get(surfaceId) ?? [])],
            sendDataModel: draft.sendDataModel.get(surfaceId),
            visibilityVerified: draft.visibilityVerified.has(surfaceId),
            componentsVerified: draft.componentsVerified.has(surfaceId),
            createdInBatch: false,
            updatedWithHostOnlyInBatch: false,
          };
          epochRecords.set(epochKey, record);
        }
        latestEpochKeyBySurface.set(surfaceId, epochKey);
        return { epochKey, record };
      };

      const expandComponentNode = async (
        node: A2uiComponentNode,
        surfaceId: string,
        epochRecord: SurfaceEpochRecord,
        defaultCatalogId: string,
        usedIds: Set<string>,
        depth: number,
        committedWrites: StagedMacroWrite[],
      ): Promise<readonly A2uiComponentNode[]> => {
        const isSidecarNode = node['@catalogId'] === A2UI_MACRO_SIDECAR_CATALOG_ID;
        const macro = macroMap.get(node.component);

        if (!macro) {
          if (isSidecarNode) {
            throw new A2uiMacroStructuralError(
              `Unregistered sidecar macro "${node.component}".`,
              'A2UI_MACRO_UNKNOWN',
              node.component,
            );
          }
          assertCleanMacroPayload(node, options.secretGuard, undefined, `/${node.id}`);
          usedIds.add(node.id);
          return [node];
        }

        if (depth >= maxMacroDepth) throw new A2uiRecursionError(macro.name, maxMacroDepth);

        const staging: StagedMacroWrite[] = [];
        const callId = `macro-${++callSeq}`;
        const macroCtx: A2uiMacroContext = {
          principal: ctx.principal,
          ...(ctx.tenant !== undefined ? { tenant: ctx.tenant } : {}),
          ...(ctx.session !== undefined ? { session: ctx.session } : {}),
          ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
          surfaceId,
          catalogId: defaultCatalogId,
          callId,
          setData(pointer: string, value: unknown, dataOpts?: A2uiSetDataOptions): void {
            staging.push({
              pointer: normalizeVisibilityPointer(pointer),
              value: structuredClone(value),
              visibility: dataOpts?.visibility ?? 'host-only',
            });
          },
        };

        try {
          const validatedArgs = await macro.validateArgs(extractMacroArgs(node));
          await runExpanderAuthorize(options.authorize, macro.name, validatedArgs, macroCtx);
          await macro.authorize(validatedArgs, macroCtx);

          const builderTree: A2uiBuilderNode = await macro.expand(validatedArgs, macroCtx);
          if (!isA2uiBuilderNode(builderTree)) {
            throw new A2uiMacroStructuralError(
              `Macro "${macro.name}" must return an A2uiBuilderNode tree.`,
              'A2UI_MACRO_INVALID_OUTPUT',
              macro.name,
            );
          }

          for (const write of staging) {
            assertCleanMacroPayload(write.value, options.secretGuard, macro.name, write.pointer);
          }

          const localIds = new Set(usedIds);
          localIds.delete(node.id);
          const flattened = flattenBuilderTree(builderTree, node.id, defaultCatalogId, localIds);
          const nestedStaging: StagedMacroWrite[] = [];
          const expandedChildren: A2uiComponentNode[] = [];

          for (const childNode of flattened) {
            if (macroMap.has(childNode.component)) {
              const sub = await expandComponentNode(
                childNode,
                surfaceId,
                epochRecord,
                defaultCatalogId,
                localIds,
                depth + 1,
                nestedStaging,
              );
              expandedChildren.push(...sub);
            } else {
              assertCleanMacroPayload(
                childNode,
                options.secretGuard,
                macro.name,
                `/${childNode.id}`,
              );
              expandedChildren.push(childNode);
            }
          }

          const fullyExpanded = carryModelNodeEnvelopeProps(
            node,
            expandedChildren,
            options.secretGuard,
            macro.name,
          );

          dryValidateExpandedNodes(
            baseCatalogs,
            surfaceId,
            defaultCatalogId,
            macro.name,
            fullyExpanded,
          );

          const provisionalVis = new Map(epochRecord.visibility);
          for (const w of staging) provisionalVis.set(w.pointer, w.visibility);
          for (const w of nestedStaging) provisionalVis.set(w.pointer, w.visibility);
          const manifest = computeVisibilityManifest(surfaceId, provisionalVis);
          assertActionContextExcludesHostOnly(
            fullyExpanded,
            manifest,
            macro.name,
            fullyExpanded,
            declaredLocalFunctions,
            baseCatalogs,
          );

          for (const id of localIds) usedIds.add(id);
          committedWrites.push(...staging, ...nestedStaging);
          if (depth === 0) {
            let liveVis = draft.visibility.get(surfaceId);
            if (!liveVis) {
              liveVis = new Map();
              draft.visibility.set(surfaceId, liveVis);
            }
            for (const w of [...staging, ...nestedStaging]) {
              epochRecord.visibility.set(w.pointer, w.visibility);
              liveVis.set(w.pointer, w.visibility);
            }
          }
          return fullyExpanded;
        } catch (err) {
          if (err instanceof A2uiMacroError && err.structural) throw err;
          if (err instanceof DOMException && err.name === 'AbortError') {
            throw new A2uiMacroStructuralError(
              'Macro expansion aborted.',
              'A2UI_MACRO_ABORTED',
              macro.name,
            );
          }
          const safeDiag = formatSafeDiagnosticForModel(err, macro.name);
          diagnostics.push(safeDiag);
          if (onError === 'passthrough') {
            const localIds = new Set(usedIds);
            localIds.delete(node.id);
            const fallback = buildPassthroughErrorCard(
              node,
              safeDiag,
              defaultCatalogId,
              baseCatalogs,
              localIds,
            );
            for (const id of localIds) usedIds.add(id);
            return fallback;
          }
          if (err instanceof A2uiMacroValidationError) throw err;
          throw new A2uiMacroError(`Macro "${macro.name}" execution failed (${safeDiag.code}).`, {
            code: safeDiag.code,
            structural: false,
            macroName: macro.name,
            path: safeDiag.path,
            cause: err,
          });
        }
      };

      const expandComponentList = async (
        surfaceId: string,
        epochRecord: SurfaceEpochRecord,
        surfaceCatalogId: string,
        incoming: readonly A2uiComponentNode[],
        initialIds: ReadonlySet<string>,
      ): Promise<{
        readonly components: readonly A2uiComponentNode[];
        readonly writes: readonly StagedMacroWrite[];
      }> => {
        assertUniqueComponentIds(incoming, surfaceId);
        const usedIds = new Set<string>(initialIds);
        for (const comp of incoming) usedIds.add(comp.id);

        const committedWrites: StagedMacroWrite[] = [];
        const outComponents: A2uiComponentNode[] = [];
        for (const comp of incoming) {
          outComponents.push(
            ...(await expandComponentNode(
              comp,
              surfaceId,
              epochRecord,
              surfaceCatalogId,
              usedIds,
              0,
              committedWrites,
            )),
          );
        }
        assertUniqueComponentIds(outComponents, surfaceId);
        return { components: outComponents, writes: committedWrites };
      };

      for (const msg of messages) {
        if ('createSurface' in msg) {
          const cs = msg.createSurface;
          const surfaceCatalogId = !cs.catalogId || cs.catalogId === A2UI_MACRO_SIDECAR_CATALOG_ID
            ? fallbackBaseCatalogId
            : cs.catalogId;
          const absenceProven = prepareDraftForCreateSurface(
            draft,
            cs.surfaceId,
            surfaceCatalogId,
            cs.sendDataModel,
          );
          if (epochRecords.has(getActiveEpochKey(cs.surfaceId))) {
            surfaceEpochNum.set(cs.surfaceId, (surfaceEpochNum.get(cs.surfaceId) ?? 0) + 1);
          }

          const { epochKey, record } = getOrCreateEpochRecord(cs.surfaceId);
          record.createdInBatch = absenceProven;
          record.visibilityVerified = absenceProven;
          record.componentsVerified = absenceProven;
          record.sendDataModel = absenceProven ? cs.sendDataModel === true : undefined;

          const { components: outComponents, writes } = await expandComponentList(
            cs.surfaceId,
            record,
            surfaceCatalogId,
            cs.components ?? [],
            new Set(),
          );

          appendComponentHistory(record.componentHistory, outComponents, cs.surfaceId);
          draft.componentHistory.set(cs.surfaceId, [...record.componentHistory]);

          const mergedData = mergeCreateSurfaceWrites(cs.dataModel, writes);
          taggedMessages.push({
            epochKey,
            message: {
              version: A2UI_PROTOCOL_VERSION,
              createSurface: {
                surfaceId: cs.surfaceId,
                catalogId: surfaceCatalogId,
                components: outComponents,
                ...(mergedData !== undefined ? { dataModel: mergedData } : {}),
                ...(cs.metadata !== undefined ? { metadata: cs.metadata } : {}),
                ...(cs.sendDataModel !== undefined ? { sendDataModel: cs.sendDataModel } : {}),
              },
            },
          });
        } else if ('updateComponents' in msg) {
          const uc = msg.updateComponents;
          const surfaceCatalogId = draft.catalogs.get(uc.surfaceId) ?? fallbackBaseCatalogId;
          const { epochKey, record } = getOrCreateEpochRecord(uc.surfaceId);
          const existingIds = new Set(record.componentHistory.map((c) => c.id));
          const { components: outComponents, writes } = await expandComponentList(
            uc.surfaceId,
            record,
            surfaceCatalogId,
            uc.components,
            existingIds,
          );

          appendComponentHistory(record.componentHistory, outComponents, uc.surfaceId);
          draft.componentHistory.set(uc.surfaceId, [...record.componentHistory]);

          if (writes.some((w) => w.visibility !== 'model-visible')) {
            record.updatedWithHostOnlyInBatch = true;
          }

          taggedMessages.push({
            epochKey,
            message: {
              version: A2UI_PROTOCOL_VERSION,
              updateComponents: { surfaceId: uc.surfaceId, components: outComponents },
            },
          });
          for (const write of writes) {
            taggedMessages.push({
              epochKey,
              message: {
                version: A2UI_PROTOCOL_VERSION,
                updateDataModel: {
                  surfaceId: uc.surfaceId,
                  path: write.pointer,
                  value: write.value,
                },
              },
            });
          }
        } else if ('deleteSurface' in msg) {
          const sid = msg.deleteSurface.surfaceId;
          surfaceEpochNum.set(sid, (surfaceEpochNum.get(sid) ?? 0) + 1);
          prepareDraftForDeleteSurface(draft, sid);
          taggedMessages.push({ message: msg });
        } else if ('callRendererFunction' in msg) {
          assertCleanMacroPayload(
            msg.callRendererFunction,
            options.secretGuard,
            undefined,
            '/callRendererFunction',
          );
          const sid = msg.callRendererFunction.surfaceId;
          if (sid) {
            const { epochKey } = getOrCreateEpochRecord(sid);
            taggedMessages.push({ epochKey, message: msg });
          } else {
            taggedMessages.push({ message: msg });
          }
        } else {
          taggedMessages.push({ message: msg });
        }
      }

      const finalized = finalizeBatchSecurity({
        taggedMessages,
        epochRecords,
        latestEpochKeyBySurface,
        draftSendDataModel: draft.sendDataModel,
        declaredLocalFunctions,
        baseCatalogs,
      });

      surfaceStore.commitBatch(ctx, draft);
      return {
        messages: finalized.messages,
        visibilityManifests: finalized.visibilityManifests,
        diagnostics,
      };
    },
  };
}
