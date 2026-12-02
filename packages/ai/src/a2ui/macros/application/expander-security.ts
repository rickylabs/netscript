/**
 * Final batch-wide security enforcement for {@link createA2uiMacroExpander}:
 * `sendDataModel: false` locking, fail-closed checks on evicted/untracked surfaces for both
 * host-only writes and outbound reads/templates, cross-turn re-scanning of ALL stored surface
 * components, and `callRendererFunction` outbound data-isolation guards.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { A2UI_PROTOCOL_VERSION, type A2uiComponentNode } from '../../domain/types.ts';
import { extractTemplateChildren } from '../domain/template-scopes.ts';
import {
  type A2uiDataVisibility,
  A2uiMacroStructuralError,
  type A2uiVisibilityManifest,
} from '../domain/types.ts';
import {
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
  readonly components: Map<string, A2uiComponentNode>;
  sendDataModel?: boolean;
  visibilityVerified: boolean;
  componentsVerified: boolean;
  createdInBatch: boolean;
  updatedWithHostOnlyInBatch: boolean;
}

/**
 * Enforce final batch-wide security invariants across ALL outgoing messages and surface epochs:
 * 1. Lock `createSurface.sendDataModel = false` for any surface epoch carrying host-only paths.
 * 2. Fail closed if `updateComponents` writes host-only data without a verified lock, or if an
 *    untracked/evicted surface attempts outbound data reads or templates without verified metadata.
 * 3. Re-scan EVERY stored component on the surface AND every outgoing message/call
 *    (`createSurface`, `updateComponents`, `callRendererFunction`) against host-only paths.
 */
export function finalizeBatchSecurity(input: {
  readonly taggedMessages: readonly EpochTaggedMessage[];
  readonly epochRecords: ReadonlyMap<string, SurfaceEpochRecord>;
  readonly latestEpochKeyBySurface: ReadonlyMap<string, string>;
  readonly draftSendDataModel: Map<string, boolean>;
  readonly declaredLocalFunctions: LocalFunctionCatalogIndex;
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

  for (const [ek, rec] of input.epochRecords.entries()) {
    if (rec.updatedWithHostOnlyInBatch && !rec.createdInBatch) {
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
    const manifest = manifestsByEpoch.get(ek);
    if (manifest && rec.components.size > 0) {
      const allComps = [...rec.components.values()];
      assertActionContextExcludesHostOnly(
        allComps,
        manifest,
        undefined,
        allComps,
        input.declaredLocalFunctions,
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
        if (!rec?.visibilityVerified) {
          for (const comp of uc.components) {
            const insp = inspectComponentOutboundBindings(comp, input.declaredLocalFunctions);
            if (
              insp.rawRefs.length > 0 || insp.opaqueLeakReasons.length > 0 ||
              extractTemplateChildren(comp).length > 0
            ) {
              throw new A2uiMacroStructuralError(
                `Cannot bind outbound data or templates on untracked/evicted surface "${uc.surfaceId}" without verified visibility metadata (supply ctx.knownSurfaces.${uc.surfaceId}.visibilityPaths).`,
                'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK',
                undefined,
                `/${comp.id}`,
              );
            }
          }
        } else if (
          !rec.componentsVerified && manifest &&
          Object.values(manifest.paths).some((t) => t === 'host-only')
        ) {
          for (const comp of uc.components) {
            for (const tpl of extractTemplateChildren(comp)) {
              if (!rec.components.has(tpl.componentId)) {
                throw new A2uiMacroStructuralError(
                  `Cannot attach template target "${tpl.componentId}" on stateless surface "${uc.surfaceId}" with host-only data without verified prior components (supply ctx.knownSurfaces.${uc.surfaceId}.components).`,
                  'A2UI_MACRO_UNVERIFIED_SURFACE_LOCK',
                  undefined,
                  `/${comp.id}`,
                );
              }
            }
          }
        }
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
