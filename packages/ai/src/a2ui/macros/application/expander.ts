/**
 * Transactional, depth-bounded {@link A2uiMacroExpander} enforcing principal/tenant authz,
 * staging-buffer rollback, `'host-only'` `sendDataModel: false` lock across `createSurface` and
 * `updateComponents`, full-batch `action.context` isolation, secret-guard checks, sidecar catalog
 * stripping, and structural-abort vs `passthrough` error semantics.
 *
 * @module
 */

import { parseAgentToRendererMessage } from '../../domain/agent-message-schema.ts';
import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { SecretGuardOptions } from '../../domain/security.ts';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
} from '../../domain/types.ts';
import { type A2uiBuilderNode, flattenBuilderTree, isA2uiBuilderNode } from '../domain/builders.ts';
import {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  type A2uiDataVisibility,
  type A2uiMacroContext,
  A2uiMacroError,
  type A2uiMacroPrincipal,
  type A2uiMacroSafeDiagnostic,
  type A2uiMacroSession,
  A2uiMacroStructuralError,
  type A2uiMacroTenant,
  A2uiMacroValidationError,
  A2uiRecursionError,
  type A2uiSetDataOptions,
  type A2uiVisibilityManifest,
} from '../domain/types.ts';
import {
  assertActionContextExcludesHostOnly,
  computeVisibilityManifest,
  formatSafeDiagnosticForModel,
  normalizeVisibilityPointer,
} from '../domain/visibility.ts';
import type { A2uiMacroDefinition } from './define-macro.ts';
import {
  assertCleanMacroPayload,
  assertUniqueComponentIds,
  buildInferenceCatalogs,
  buildPassthroughErrorCard,
  cloneSurfaceState,
  commitSurfaceState,
  createEmptySurfaceState,
  dryValidateExpandedNodes,
  extractMacroArgs,
  finalizeBatchSecurity,
  indexRegisteredMacros,
  mergeCreateSurfaceWrites,
  runExpanderAuthorize,
  type StagedMacroWrite,
} from './expander-helpers.ts';

/** Error handling policy for recoverable non-structural macro failures. */
export type A2uiMacroErrorPolicy = 'raise' | 'passthrough';

/** Known persisted surface metadata supplied by stateless hosts for cross-turn `updateComponents`. */
export interface A2uiKnownSurfaceMetadata {
  /** Surface's default catalog ID. */
  readonly catalogId?: string;
  /** Verified `sendDataModel` setting from the surface's `createSurface` message (`false` = locked). */
  readonly sendDataModel?: boolean;
  /** Existing visibility map entries previously recorded for this surface. */
  readonly visibilityPaths?: Readonly<Record<string, A2uiDataVisibility>>;
}

/** Options for {@link createA2uiMacroExpander}. */
export interface A2uiMacroExpanderOptions {
  /** Registered macro definitions available during inference and expansion. */
  readonly macros: readonly A2uiMacroDefinition<Readonly<Record<string, unknown>>>[];
  /** Base runtime catalogs allowed in expanded output (defaults to `[BASIC_CATALOG_DEFINITION]`). */
  readonly baseCatalogs?: readonly A2uiCatalogDefinition[];
  /** Optional allowlist of base catalog component names visible during inference. */
  readonly passthroughComponents?: readonly string[];
  /** Maximum recursive macro nesting depth (default `8`). */
  readonly maxMacroDepth?: number;
  /**
   * Error policy for recoverable non-structural failures (`'raise'` default, or `'passthrough'`).
   * Structural/security errors (authz, secrets, truncation, recursion, invalid wire, host-only
   * action leaks, `sendDataModel` lock conflicts) ALWAYS abort.
   */
  readonly onError?: A2uiMacroErrorPolicy;
  /**
   * Optional expander-level authorization hook executed before each macro.
   * Must explicitly return `true` to authorize (fail-closed).
   */
  readonly authorize?: (
    macroName: string,
    args: Readonly<Record<string, unknown>>,
    ctx: A2uiMacroContext,
  ) => boolean | Promise<boolean>;
  /** Optional secret guard options applied to emitted trees and staged data writes. */
  readonly secretGuard?: SecretGuardOptions;
}

/** Per-request invocation context passed to {@link A2uiMacroExpander.expandMessages}. */
export interface A2uiMacroExpandContext {
  /** Authenticated caller principal. */
  readonly principal: A2uiMacroPrincipal;
  /** Optional tenant boundary. */
  readonly tenant?: A2uiMacroTenant;
  /** Optional session descriptor. */
  readonly session?: A2uiMacroSession;
  /** Optional abort signal. */
  readonly signal?: AbortSignal;
  /** Stream completion flag (`false` indicates truncation and ALWAYS aborts expansion). */
  readonly isFinal?: boolean;
  /** Optional prior surface state supplied by stateless hosts for standalone `updateComponents`. */
  readonly knownSurfaces?: Readonly<Record<string, A2uiKnownSurfaceMetadata>>;
}

/** Result returned by {@link A2uiMacroExpander.expandMessages}. */
export interface A2uiMacroExpansionResult {
  /** Expanded, validated A2UI v1.0 messages with sidecar catalogs stripped. */
  readonly messages: readonly AgentToRendererMessage[];
  /** Per-surface visibility manifests enforcing `sendDataModel: false` and boundary isolation. */
  readonly visibilityManifests: Readonly<Record<string, A2uiVisibilityManifest>>;
  /** Structural-only diagnostics (never carrying raw `dataModel` values). */
  readonly diagnostics: readonly A2uiMacroSafeDiagnostic[];
}

/** Stateful macro catalog transformer and server-side expansion engine. */
export interface A2uiMacroExpander {
  /** Append the inference-only macro sidecar catalog (applying `passthroughComponents` filter). */
  transformCatalogs(
    baseCatalogs?: readonly A2uiCatalogDefinition[],
  ): readonly A2uiCatalogDefinition[];
  /** Expand all macro nodes across a batch of A2UI v1.0 messages transactionally. */
  expandMessages(
    messages: readonly AgentToRendererMessage[],
    ctx: A2uiMacroExpandContext,
  ): Promise<A2uiMacroExpansionResult>;
}

/**
 * Create a design-system-agnostic {@link A2uiMacroExpander}.
 *
 * Enforces `StandardSchemaV1` validation, fail-closed principal/tenant authorization, transactional
 * `ctx.setData` staging & rollback, `'host-only'` `sendDataModel: false` locking across both
 * `createSurface` and `updateComponents`, full-batch `action.context` isolation, secret guards,
 * recursion limits, and strict structural-abort vs `passthrough` error semantics.
 */
export function createA2uiMacroExpander(options: A2uiMacroExpanderOptions): A2uiMacroExpander {
  const baseCatalogs = options.baseCatalogs ?? [BASIC_CATALOG_DEFINITION];
  const maxMacroDepth = options.maxMacroDepth ?? 8;
  const onError: A2uiMacroErrorPolicy = options.onError ?? 'raise';
  const passthroughSet = options.passthroughComponents
    ? new Set(options.passthroughComponents)
    : null;
  const macroMap = indexRegisteredMacros(options.macros, baseCatalogs);

  const baseCatalogIds = new Set(baseCatalogs.map((c) => c.catalogId));
  const fallbackBaseCatalogId = baseCatalogIds.has(A2UI_BASIC_CATALOG_ID)
    ? A2UI_BASIC_CATALOG_ID
    : baseCatalogs[0]?.catalogId ?? A2UI_BASIC_CATALOG_ID;

  // Persisted per-surface state across turns (committed ONLY when an entire batch succeeds).
  const persisted = createEmptySurfaceState();

  return {
    transformCatalogs(
      inputCatalogs: readonly A2uiCatalogDefinition[] = baseCatalogs,
    ): readonly A2uiCatalogDefinition[] {
      return buildInferenceCatalogs(inputCatalogs, passthroughSet, macroMap);
    },

    async expandMessages(
      messages: readonly AgentToRendererMessage[],
      ctx: A2uiMacroExpandContext,
    ): Promise<A2uiMacroExpansionResult> {
      if (ctx.isFinal === false) {
        throw new A2uiMacroStructuralError(
          'Refusing to expand truncated A2UI stream (isFinal: false).',
          'A2UI_MACRO_TRUNCATED_INPUT',
        );
      }

      const draft = cloneSurfaceState(persisted, ctx.knownSurfaces);
      const diagnostics: A2uiMacroSafeDiagnostic[] = [];
      const draftMessages: AgentToRendererMessage[] = [];
      const createdInBatch = new Set<string>();
      const updatedWithHostOnlyInBatch = new Set<string>();
      let callSeq = 0;

      const getVisibilityMap = (surfaceId: string): Map<string, A2uiDataVisibility> => {
        let map = draft.visibility.get(surfaceId);
        if (!map) {
          map = new Map();
          draft.visibility.set(surfaceId, map);
        }
        return map;
      };

      const expandComponentNode = async (
        node: A2uiComponentNode,
        surfaceId: string,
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

          // Reserve node.id and all already-allocated surface IDs before flattening children.
          const localIds = new Set(usedIds);
          localIds.delete(node.id);
          const flattened = flattenBuilderTree(builderTree, node.id, defaultCatalogId, localIds);
          const nestedStaging: StagedMacroWrite[] = [];
          const fullyExpanded: A2uiComponentNode[] = [];

          for (const childNode of flattened) {
            if (macroMap.has(childNode.component)) {
              const sub = await expandComponentNode(
                childNode,
                surfaceId,
                defaultCatalogId,
                localIds,
                depth + 1,
                nestedStaging,
              );
              fullyExpanded.push(...sub);
            } else {
              assertCleanMacroPayload(
                childNode,
                options.secretGuard,
                macro.name,
                `/${childNode.id}`,
              );
              fullyExpanded.push(childNode);
            }
          }

          dryValidateExpandedNodes(
            baseCatalogs,
            surfaceId,
            defaultCatalogId,
            macro.name,
            fullyExpanded,
          );

          const provisionalVis = new Map(getVisibilityMap(surfaceId));
          for (const w of staging) provisionalVis.set(w.pointer, w.visibility);
          for (const w of nestedStaging) provisionalVis.set(w.pointer, w.visibility);
          const manifest = computeVisibilityManifest(surfaceId, provisionalVis);
          assertActionContextExcludesHostOnly(fullyExpanded, manifest, macro.name);

          // Commit writes to parent staging buffer ONLY after all checks succeed.
          // Visibility map is committed at depth 0 so nested rollbacks leave zero manifest entries.
          for (const id of localIds) usedIds.add(id);
          committedWrites.push(...staging, ...nestedStaging);
          if (depth === 0) {
            const visMap = getVisibilityMap(surfaceId);
            for (const w of staging) visMap.set(w.pointer, w.visibility);
            for (const w of nestedStaging) visMap.set(w.pointer, w.visibility);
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
              node.id,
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
        surfaceCatalogId: string,
        incoming: readonly A2uiComponentNode[],
        initialIds: ReadonlySet<string>,
      ): Promise<{
        readonly components: readonly A2uiComponentNode[];
        readonly writes: readonly StagedMacroWrite[];
      }> => {
        assertUniqueComponentIds(incoming, surfaceId);
        // Pre-seed ALL incoming sibling IDs so generated macro child IDs never collide with them.
        const usedIds = new Set<string>(initialIds);
        for (const comp of incoming) usedIds.add(comp.id);

        const committedWrites: StagedMacroWrite[] = [];
        const outComponents: A2uiComponentNode[] = [];
        for (const comp of incoming) {
          outComponents.push(
            ...(await expandComponentNode(
              comp,
              surfaceId,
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
        const wireCheck = parseAgentToRendererMessage(msg);
        if (!wireCheck.ok) {
          throw new A2uiMacroStructuralError(
            `Invalid incoming A2UI wire envelope: ${
              wireCheck.issues[0]?.message ?? 'schema error'
            }`,
            'A2UI_MACRO_INVALID_WIRE_ENVELOPE',
          );
        }

        if ('createSurface' in msg) {
          const cs = msg.createSurface;
          const surfaceCatalogId = !cs.catalogId || cs.catalogId === A2UI_MACRO_SIDECAR_CATALOG_ID
            ? fallbackBaseCatalogId
            : cs.catalogId;
          draft.catalogs.set(cs.surfaceId, surfaceCatalogId);
          createdInBatch.add(cs.surfaceId);
          draft.sendDataModel.set(cs.surfaceId, cs.sendDataModel === true);

          const { components: outComponents, writes } = await expandComponentList(
            cs.surfaceId,
            surfaceCatalogId,
            cs.components ?? [],
            new Set(),
          );

          const compMap = new Map<string, A2uiComponentNode>();
          for (const c of outComponents) compMap.set(c.id, c);
          draft.components.set(cs.surfaceId, compMap);

          const { dataModel: mergedData, nullDeletes } = mergeCreateSurfaceWrites(
            cs.dataModel,
            writes,
          );
          draftMessages.push({
            version: A2UI_PROTOCOL_VERSION,
            createSurface: {
              surfaceId: cs.surfaceId,
              catalogId: surfaceCatalogId,
              components: outComponents,
              ...(mergedData !== undefined ? { dataModel: mergedData } : {}),
              ...(cs.metadata !== undefined ? { metadata: cs.metadata } : {}),
              ...(cs.sendDataModel !== undefined ? { sendDataModel: cs.sendDataModel } : {}),
            },
          });
          for (const del of nullDeletes) {
            draftMessages.push({
              version: A2UI_PROTOCOL_VERSION,
              updateDataModel: { surfaceId: cs.surfaceId, path: del.pointer, value: null },
            });
          }
        } else if ('updateComponents' in msg) {
          const uc = msg.updateComponents;
          const surfaceCatalogId = draft.catalogs.get(uc.surfaceId) ?? fallbackBaseCatalogId;
          const existingMap = draft.components.get(uc.surfaceId) ?? new Map();
          const { components: outComponents, writes } = await expandComponentList(
            uc.surfaceId,
            surfaceCatalogId,
            uc.components,
            new Set(existingMap.keys()),
          );

          const nextMap = new Map(existingMap);
          for (const c of outComponents) nextMap.set(c.id, c);
          draft.components.set(uc.surfaceId, nextMap);

          if (writes.some((w) => w.visibility !== 'model-visible')) {
            updatedWithHostOnlyInBatch.add(uc.surfaceId);
          }

          draftMessages.push({
            version: A2UI_PROTOCOL_VERSION,
            updateComponents: { surfaceId: uc.surfaceId, components: outComponents },
          });
          for (const write of writes) {
            draftMessages.push({
              version: A2UI_PROTOCOL_VERSION,
              updateDataModel: { surfaceId: uc.surfaceId, path: write.pointer, value: write.value },
            });
          }
        } else if ('deleteSurface' in msg) {
          const sid = msg.deleteSurface.surfaceId;
          draft.catalogs.delete(sid);
          draft.visibility.delete(sid);
          draft.sendDataModel.delete(sid);
          draft.components.delete(sid);
          draftMessages.push(msg);
        } else {
          draftMessages.push(msg);
        }
      }

      const finalized = finalizeBatchSecurity({
        draftMessages,
        draftVisibility: draft.visibility,
        draftSendDataModel: draft.sendDataModel,
        draftComponents: draft.components,
        createdInBatch,
        updatedWithHostOnlyInBatch,
      });

      commitSurfaceState(persisted, draft);
      return {
        messages: finalized.messages,
        visibilityManifests: finalized.visibilityManifests,
        diagnostics,
      };
    },
  };
}
