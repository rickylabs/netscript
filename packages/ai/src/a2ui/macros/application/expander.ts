/**
 * Transactional, depth-bounded {@link A2uiMacroExpander} enforcing principal/tenant authz,
 * staging-buffer rollback, `'host-only'` `sendDataModel: false` lock, secret-guard checks,
 * sidecar catalog stripping, and structural-abort vs `passthrough` error semantics.
 *
 * @module
 */

import { createA2uiSurfaceStore } from '../../application/surface-store.ts';
import { parseAgentToRendererMessage } from '../../domain/agent-message-schema.ts';
import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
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
import { type A2uiBuilderNode, flattenBuilderTree, isA2uiBuilderNode } from '../domain/builders.ts';
import {
  A2UI_MACRO_SIDECAR_CATALOG_ID,
  type A2uiDataVisibility,
  A2uiMacroAuthzError,
  type A2uiMacroContext,
  A2uiMacroError,
  type A2uiMacroPrincipal,
  type A2uiMacroSafeDiagnostic,
  type A2uiMacroSession,
  A2uiMacroStructuralError,
  type A2uiMacroTenant,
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

/** Error handling policy for recoverable domain-level macro failures. */
export type A2uiMacroErrorPolicy = 'raise' | 'passthrough';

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
   * Error policy for recoverable domain errors (`'raise'` default, or `'passthrough'`).
   * Structural/security errors (authz, secrets, truncation, recursion, invalid wire) ALWAYS abort.
   */
  readonly onError?: A2uiMacroErrorPolicy;
  /** Optional expander-level authorization hook executed before each macro. */
  readonly authorize?: (
    macroName: string,
    args: Readonly<Record<string, unknown>>,
    ctx: A2uiMacroContext,
  ) => boolean | void | Promise<boolean | void>;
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

interface StagedWrite {
  readonly pointer: string;
  readonly value: unknown;
  readonly visibility: A2uiDataVisibility;
}

const NODE_RESERVED_KEYS = new Set(['id', 'component', '@catalogId', '@metadata', 'accessibility']);

function extractMacroArgs(node: A2uiComponentNode): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (!NODE_RESERVED_KEYS.has(k)) args[k] = v;
  }
  return args;
}

function assertCleanPayload(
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

function buildPassthroughErrorCard(
  nodeId: string,
  diagnostic: A2uiMacroSafeDiagnostic,
  defaultCatalogId: string,
  usedIds: Set<string>,
): readonly A2uiComponentNode[] {
  const label = diagnostic.macroName
    ? `Unavailable component (${diagnostic.macroName}: ${diagnostic.code})`
    : `Unavailable component (${diagnostic.code})`;
  const cardTree = basicComponents.card({
    child: basicComponents.text({ text: label, variant: 'caption' }),
  });
  return flattenBuilderTree(cardTree, nodeId, defaultCatalogId, usedIds);
}

/**
 * Create a design-system-agnostic {@link A2uiMacroExpander}.
 *
 * Enforces `StandardSchemaV1` validation, principal/tenant authorization, transactional
 * `ctx.setData` staging & rollback, `'host-only'` `sendDataModel: false` locking, secret guards,
 * recursion limits, and strict structural-abort vs `passthrough` error semantics.
 */
export function createA2uiMacroExpander(options: A2uiMacroExpanderOptions): A2uiMacroExpander {
  const baseCatalogs = options.baseCatalogs ?? [BASIC_CATALOG_DEFINITION];
  const maxMacroDepth = options.maxMacroDepth ?? 8;
  const onError: A2uiMacroErrorPolicy = options.onError ?? 'raise';
  const passthroughSet = options.passthroughComponents
    ? new Set(options.passthroughComponents)
    : null;

  const macroMap = new Map<string, A2uiMacroDefinition<Readonly<Record<string, unknown>>>>();
  for (const m of options.macros) {
    if (macroMap.has(m.name)) {
      throw new A2uiMacroStructuralError(
        `Duplicate macro registration "${m.name}".`,
        'A2UI_MACRO_DUPLICATE',
        m.name,
      );
    }
    macroMap.set(m.name, m);
  }

  const baseCatalogIds = new Set(baseCatalogs.map((c) => c.catalogId));
  const fallbackBaseCatalogId = baseCatalogIds.has(A2UI_BASIC_CATALOG_ID)
    ? A2UI_BASIC_CATALOG_ID
    : baseCatalogs[0]?.catalogId ?? A2UI_BASIC_CATALOG_ID;

  return {
    transformCatalogs(
      inputCatalogs: readonly A2uiCatalogDefinition[] = baseCatalogs,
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

      const surfaceCatalogs = new Map<string, string>();
      const surfaceVisibilityMaps = new Map<string, Map<string, A2uiDataVisibility>>();
      const diagnostics: A2uiMacroSafeDiagnostic[] = [];
      const expandedMessages: AgentToRendererMessage[] = [];
      let callSeq = 0;

      const getVisibilityMap = (surfaceId: string): Map<string, A2uiDataVisibility> => {
        let map = surfaceVisibilityMaps.get(surfaceId);
        if (!map) {
          map = new Map();
          surfaceVisibilityMaps.set(surfaceId, map);
        }
        return map;
      };

      const expandComponentNode = async (
        node: A2uiComponentNode,
        surfaceId: string,
        defaultCatalogId: string,
        usedIds: Set<string>,
        depth: number,
        committedWrites: StagedWrite[],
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
          assertCleanPayload(node, options.secretGuard, undefined, `/${node.id}`);
          usedIds.add(node.id);
          return [node];
        }

        if (depth >= maxMacroDepth) throw new A2uiRecursionError(macro.name, maxMacroDepth);

        const staging: StagedWrite[] = [];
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
          if (options.authorize) {
            let allowed: boolean | void;
            try {
              allowed = await options.authorize(macro.name, validatedArgs, macroCtx);
            } catch (err) {
              if (err instanceof A2uiMacroAuthzError) throw err;
              throw new A2uiMacroAuthzError(
                macro.name,
                err instanceof Error ? err.message : 'Expander authorization failed.',
              );
            }
            if (allowed === false) throw new A2uiMacroAuthzError(macro.name);
          }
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
            assertCleanPayload(write.value, options.secretGuard, macro.name, write.pointer);
          }

          const localIds = new Set(usedIds);
          const flattened = flattenBuilderTree(builderTree, node.id, defaultCatalogId, localIds);
          const nestedStaging: StagedWrite[] = [];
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
              assertCleanPayload(childNode, options.secretGuard, macro.name, `/${childNode.id}`);
              fullyExpanded.push(childNode);
            }
          }

          const dryStore = createA2uiSurfaceStore({
            catalogs: baseCatalogs,
            enforceSecretGuard: true,
          });
          const dryCheck = dryStore.processMessage({
            version: A2UI_PROTOCOL_VERSION,
            createSurface: {
              surfaceId: `${surfaceId}__dry`,
              catalogId: defaultCatalogId,
              components: fullyExpanded,
            },
          });
          if (!dryCheck.ok) {
            throw new A2uiMacroStructuralError(
              `Expanded output of macro "${macro.name}" failed A2UI v1.0 catalog validation: ${
                dryCheck.errors[0]?.error.message ?? 'invalid'
              }`,
              'A2UI_MACRO_OUTPUT_VALIDATION_FAILED',
              macro.name,
            );
          }

          const provisionalVis = new Map(getVisibilityMap(surfaceId));
          for (const w of staging) provisionalVis.set(w.pointer, w.visibility);
          for (const w of nestedStaging) provisionalVis.set(w.pointer, w.visibility);
          const manifest = computeVisibilityManifest(surfaceId, provisionalVis);
          assertActionContextExcludesHostOnly(fullyExpanded, manifest, macro.name);

          // Commit transaction ONLY after all checks succeed.
          for (const id of localIds) usedIds.add(id);
          committedWrites.push(...staging, ...nestedStaging);
          const visMap = getVisibilityMap(surfaceId);
          for (const w of staging) visMap.set(w.pointer, w.visibility);
          for (const w of nestedStaging) visMap.set(w.pointer, w.visibility);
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
            return buildPassthroughErrorCard(node.id, safeDiag, defaultCatalogId, usedIds);
          }
          if (err instanceof A2uiMacroError) throw err;
          throw new A2uiMacroError(err instanceof Error ? err.message : String(err), {
            code: 'A2UI_MACRO_EXECUTION_FAILED',
            structural: false,
            macroName: macro.name,
          });
        }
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
          surfaceCatalogs.set(cs.surfaceId, surfaceCatalogId);

          const usedIds = new Set<string>();
          const committedWrites: StagedWrite[] = [];
          const outComponents: A2uiComponentNode[] = [];
          for (const comp of cs.components ?? []) {
            outComponents.push(
              ...(await expandComponentNode(
                comp,
                cs.surfaceId,
                surfaceCatalogId,
                usedIds,
                0,
                committedWrites,
              )),
            );
          }

          let mergedData: Readonly<Record<string, unknown>> | undefined = cs.dataModel !== undefined
            ? structuredClone(cs.dataModel)
            : undefined;
          const nullDeletes: StagedWrite[] = [];
          for (const write of committedWrites) {
            if (write.value === null) {
              nullDeletes.push(write);
            } else {
              mergedData = applyDataModelUpdate(mergedData ?? {}, write.pointer, write.value);
            }
          }

          const manifest = computeVisibilityManifest(cs.surfaceId, getVisibilityMap(cs.surfaceId));
          const lockedSendDataModel = manifest.sendDataModelLocked ? false : cs.sendDataModel;

          expandedMessages.push({
            version: A2UI_PROTOCOL_VERSION,
            createSurface: {
              surfaceId: cs.surfaceId,
              catalogId: surfaceCatalogId,
              components: outComponents,
              ...(mergedData !== undefined ? { dataModel: mergedData } : {}),
              ...(cs.metadata !== undefined ? { metadata: cs.metadata } : {}),
              ...(lockedSendDataModel !== undefined ? { sendDataModel: lockedSendDataModel } : {}),
            },
          });

          for (const del of nullDeletes) {
            expandedMessages.push({
              version: A2UI_PROTOCOL_VERSION,
              updateDataModel: { surfaceId: cs.surfaceId, path: del.pointer, value: null },
            });
          }
        } else if ('updateComponents' in msg) {
          const uc = msg.updateComponents;
          const surfaceCatalogId = surfaceCatalogs.get(uc.surfaceId) ?? fallbackBaseCatalogId;
          const usedIds = new Set<string>();
          const committedWrites: StagedWrite[] = [];
          const outComponents: A2uiComponentNode[] = [];
          for (const comp of uc.components) {
            outComponents.push(
              ...(await expandComponentNode(
                comp,
                uc.surfaceId,
                surfaceCatalogId,
                usedIds,
                0,
                committedWrites,
              )),
            );
          }
          expandedMessages.push({
            version: A2UI_PROTOCOL_VERSION,
            updateComponents: { surfaceId: uc.surfaceId, components: outComponents },
          });
          for (const write of committedWrites) {
            expandedMessages.push({
              version: A2UI_PROTOCOL_VERSION,
              updateDataModel: { surfaceId: uc.surfaceId, path: write.pointer, value: write.value },
            });
          }
        } else {
          expandedMessages.push(msg);
        }
      }

      const visibilityManifests: Record<string, A2uiVisibilityManifest> = {};
      for (const [sid, map] of surfaceVisibilityMaps.entries()) {
        visibilityManifests[sid] = computeVisibilityManifest(sid, map);
      }
      return { messages: expandedMessages, visibilityManifests, diagnostics };
    },
  };
}
