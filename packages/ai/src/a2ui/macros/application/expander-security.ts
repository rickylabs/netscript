/**
 * Final batch-wide security enforcement for {@link createA2uiMacroExpander}:
 * `sendDataModel: false` locking, fail-closed checks on evicted/untracked surfaces for host-only
 * writes, outbound reads, relative template refs, and templates, cross-turn re-scanning of EVERY
 * historical component version on the surface, and `callRendererFunction` outbound guards.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import {
  A2UI_PROTOCOL_VERSION,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
} from '../../domain/types.ts';
import {
  collectCatalogChildSlots,
  extractDirectChildIds,
  extractTemplateChildren,
} from '../domain/template-scopes.ts';
import {
  type A2uiDataVisibility,
  A2uiMacroStructuralError,
  type A2uiVisibilityManifest,
} from '../domain/types.ts';
import {
  collectCatalogUrlPropNames,
  inspectComponentOutboundBindings,
  inspectOutboundValue,
  type LocalFunctionCatalogIndex,
} from '../domain/visibility-scan.ts';
import {
  assertActionContextExcludesHostOnly,
  assertOutboundInspectionExcludesHostOnly,
  computeVisibilityManifest,
} from '../domain/visibility.ts';

/** Staged message tagged with its surface epoch (so delete+recreate in one batch stay isolated). */
export interface EpochTaggedMessage {
  readonly message: AgentToRendererMessage;
  readonly epochKey?: string;
}

/** Per-epoch security metadata accumulated during batch expansion. */
export interface SurfaceEpochRecord {
  readonly surfaceId: string;
  readonly visibility: Map<string, A2uiDataVisibility>;
  readonly componentHistory: A2uiComponentNode[];
  sendDataModel?: boolean;
  visibilityVerified: boolean;
  componentsVerified: boolean;
  createdInBatch: boolean;
  updatedWithHostOnlyInBatch: boolean;
}

function hasRestrictedVisibilityPaths(manifest: A2uiVisibilityManifest | undefined): boolean {
  if (!manifest) return false;
  return Object.values(manifest.paths).some((tier) => tier !== 'model-visible');
}

/**
 * Enforce final batch-wide security invariants across ALL outgoing messages and surface epochs:
 * 1. Lock `createSurface.sendDataModel = false` for any surface epoch carrying non-model-visible data.
 * 2. Fail closed if `updateComponents` writes restricted data without a verified lock AND verified
 *    component history, or if an evicted/stateless surface attempts outbound data reads, relative
 *    template refs, or unverified templates.
 * 3. Re-scan EVERY historical component version on the surface AND every outgoing message/call
 *    (`createSurface`, `updateComponents`, `callRendererFunction`) against restricted paths.
 */
export function finalizeBatchSecurity(input: {
  readonly taggedMessages: readonly EpochTaggedMessage[];
  readonly epochRecords: ReadonlyMap<string, SurfaceEpochRecord>;
  readonly latestEpochKeyBySurface: ReadonlyMap<string, string>;
  readonly draftSendDataModel: Map<string, boolean>;
  readonly declaredLocalFunctions: LocalFunctionCatalogIndex;
  readonly baseCatalogs?: readonly A2uiCatalogDefinition[];
}): {
  readonly messages: readonly AgentToRendererMessage[];
  readonly visibilityManifests: Readonly<Record<string, A2uiVisibilityManifest>>;
} {
  const extraUrlProps = collectCatalogUrlPropNames(input.baseCatalogs);
  const childSlots = collectCatalogChildSlots(input.baseCatalogs);
  const manifestsByEpoch = new Map<string, A2uiVisibilityManifest>();
  for (const [ek, rec] of input.epochRecords.entries()) {
    if (rec.visibility.size > 0) {
      manifestsByEpoch.set(ek, computeVisibilityManifest(rec.surfaceId, rec.visibility));
    }
  }

  for (const [ek, rec] of input.epochRecords.entries()) {
    if (rec.updatedWithHostOnlyInBatch && !rec.createdInBatch) {
      if (rec.sendDataModel === true) {
        throw new A2uiMacroStructuralError(
          `Cannot write restricted data onto surface "${rec.surfaceId}" whose createSurface enabled sendDataModel: true.`,
          'A2UI_MACRO_SEND_DATA_MODEL_CONFLICT',
        );
      }
      if (rec.sendDataModel === undefined || !rec.componentsVerified) {
        throw new A2uiMacroStructuralError(
          `Cannot write restricted data onto untracked/evicted surface "${rec.surfaceId}" without verified sendDataModel: false and prior component history (include deleteSurface+createSurface or supply ctx.knownSurfaces with sendDataModel: false and components).`,
          'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK',
        );
      }
    }
    const manifest = manifestsByEpoch.get(ek);
    if (manifest && rec.componentHistory.length > 0) {
      assertActionContextExcludesHostOnly(
        rec.componentHistory,
        manifest,
        undefined,
        rec.componentHistory,
        input.declaredLocalFunctions,
        input.baseCatalogs,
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
        if (rec && rec.createdInBatch) rec.sendDataModel = nextSendDataModel === true;
        if (rec?.createdInBatch && input.latestEpochKeyBySurface.get(cs.surfaceId) === epochKey) {
          input.draftSendDataModel.set(cs.surfaceId, nextSendDataModel === true);
        }
        if (manifest) {
          assertActionContextExcludesHostOnly(
            cs.components ?? [],
            manifest,
            undefined,
            rec?.componentHistory ?? cs.components ?? [],
            input.declaredLocalFunctions,
            input.baseCatalogs,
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
        if (!rec?.visibilityVerified) {
          const batchIds = new Set(uc.components.map((c) => c.id));
          for (const comp of uc.components) {
            const insp = inspectComponentOutboundBindings(
              comp,
              input.declaredLocalFunctions,
              extraUrlProps,
            );
            const hasUnknownChildEdge = !rec?.componentsVerified &&
              extractDirectChildIds(comp, childSlots).some((childId) => !batchIds.has(childId));
            if (
              insp.rawRefs.length > 0 || insp.opaqueLeakReasons.length > 0 ||
              extractTemplateChildren(comp, childSlots).length > 0 || hasUnknownChildEdge
            ) {
              throw new A2uiMacroStructuralError(
                `Cannot bind outbound data, templates, or pre-existing child references on untracked/evicted surface "${uc.surfaceId}" without verified visibility and component metadata (supply ctx.knownSurfaces.${uc.surfaceId}).`,
                'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK',
                undefined,
                `/${comp.id}`,
              );
            }
          }
        } else if (!rec.componentsVerified && hasRestrictedVisibilityPaths(manifest)) {
          const knownIds = new Set(rec.componentHistory.map((c) => c.id));
          for (const comp of uc.components) {
            const insp = inspectComponentOutboundBindings(
              comp,
              input.declaredLocalFunctions,
              extraUrlProps,
            );
            if (
              insp.opaqueLeakReasons.length > 0 ||
              insp.rawRefs.some((ref) => !ref.startsWith('/'))
            ) {
              throw new A2uiMacroStructuralError(
                `Cannot bind relative outbound path on stateless/evicted surface "${uc.surfaceId}" with restricted data without verified prior components (supply ctx.knownSurfaces.${uc.surfaceId}.components).`,
                'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK',
                undefined,
                `/${comp.id}`,
              );
            }
            for (const tpl of extractTemplateChildren(comp, childSlots)) {
              if (!knownIds.has(tpl.componentId)) {
                throw new A2uiMacroStructuralError(
                  `Cannot attach template target "${tpl.componentId}" on stateless/evicted surface "${uc.surfaceId}" with restricted data without verified prior components (supply ctx.knownSurfaces.${uc.surfaceId}.components).`,
                  'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK',
                  undefined,
                  `/${comp.id}`,
                );
              }
            }
            for (const childId of extractDirectChildIds(comp, childSlots)) {
              if (!knownIds.has(childId)) {
                throw new A2uiMacroStructuralError(
                  `Cannot attach pre-existing child "${childId}" on stateless/evicted surface "${uc.surfaceId}" with restricted data without verified prior components (supply ctx.knownSurfaces.${uc.surfaceId}.components).`,
                  'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK',
                  undefined,
                  `/${comp.id}`,
                );
              }
            }
          }
        }
        if (manifest) {
          assertActionContextExcludesHostOnly(
            uc.components,
            manifest,
            undefined,
            rec?.componentHistory ?? uc.components,
            input.declaredLocalFunctions,
            input.baseCatalogs,
          );
        }
      } else if ('callRendererFunction' in msg) {
        const cf = msg.callRendererFunction;
        const insp = inspectOutboundValue(cf.callFunction, input.declaredLocalFunctions);
        const hasRead = insp.rawRefs.length > 0 || insp.opaqueLeakReasons.length > 0;
        if (cf.surfaceId !== undefined) {
          if (!rec?.visibilityVerified && hasRead) {
            throw new A2uiMacroStructuralError(
              `Cannot evaluate data-reading callRendererFunction "${cf.functionCallId}" on untracked/evicted surface "${cf.surfaceId}" without verified visibility metadata (supply ctx.knownSurfaces.${cf.surfaceId}.visibilityPaths).`,
              'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK',
              undefined,
              `/${cf.functionCallId}`,
            );
          }
          if (manifest) {
            assertOutboundInspectionExcludesHostOnly(cf.functionCallId, insp, manifest);
          }
        } else if (hasRead) {
          for (const m of manifestsByEpoch.values()) {
            assertOutboundInspectionExcludesHostOnly(cf.functionCallId, insp, m);
          }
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
