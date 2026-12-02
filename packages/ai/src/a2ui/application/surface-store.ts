/**
 * Stateful A2UI v1.0 surface store and agent-to-renderer message processor.
 *
 * Supports delayed `root` arrival, forward child ID references, multi-catalog resolution
 * (surface default `catalogId` + per-node `@catalogId` / per-call `catalogId`), explicit `null`
 * data model deletion, nested template scopes, and reactive subscriptions.
 *
 * @module
 */

import { parseAgentToRendererMessage } from '../domain/agent-message-schema.ts';
import { BASIC_CATALOG_DEFINITION } from '../domain/basic-catalog.ts';
import {
  type A2uiFunctionEvalContext,
  type BasicCatalogFunctionRuntime,
  createBasicCatalogFunctionRuntime,
} from '../domain/basic-functions.ts';
import { type A2uiDataScope, applyDataModelUpdate } from '../domain/json-pointer.ts';
import type {
  AgentToRendererMessage,
  CallRendererFunctionMessage,
  ErrorMessage,
} from '../domain/messages.ts';
import { isRecord } from '../domain/schema-primitives.ts';
import { assertNoUnredactedSecrets, type OriginCheckedLinkPolicy } from '../domain/security.ts';
import type {
  A2uiCatalogDefinition,
  A2uiComponentNode,
  A2uiComponentSchema,
  A2uiFunctionResponse,
} from '../domain/types.ts';
import {
  type A2uiCatalogFunctionHandler,
  evaluateSurfaceDynamicValue,
  extractDirectChildIds,
  makeStructuredError,
  makeSurfaceError,
} from './dynamic-eval.ts';

export type { A2uiCatalogFunctionHandler };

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
  /** Current root data model object. */
  readonly dataModel: Readonly<Record<string, unknown>>;
  /** Optional surface metadata extensions. */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Result returned by {@link A2uiSurfaceStore.processMessage}. */
export interface A2uiProcessResult {
  /** Whether the message was accepted without validation/topology errors. */
  readonly ok: boolean;
  /** Structured or generic A2UI `error` messages emitted during processing. */
  readonly errors: readonly ErrorMessage[];
}

/** Options configuring {@link createA2uiSurfaceStore}. */
export interface A2uiSurfaceStoreOptions {
  /** Additional catalogs registered alongside the built-in Basic Catalog v1.0. */
  readonly catalogs?: readonly A2uiCatalogDefinition[];
  /** Custom function executors keyed by `catalogId -> functionName -> handler`. */
  readonly customFunctions?: Readonly<
    Record<string, Readonly<Record<string, A2uiCatalogFunctionHandler>>>
  >;
  /** Link policy forwarded to the Basic Catalog `openUrl` function. */
  readonly linkPolicy?: OriginCheckedLinkPolicy;
  /** Handler invoked when `openUrl` passes user activation and `linkPolicy`. */
  readonly onOpenUrl?: (url: string) => void;
  /** Optional callback receiving incoming `callRendererFunction` messages. */
  readonly onCallRendererFunction?: (
    call: CallRendererFunctionMessage['callRendererFunction'],
  ) => void;
  /** Optional callback receiving incoming `agentFunctionResponse` messages. */
  readonly onAgentFunctionResponse?: (response: A2uiFunctionResponse) => void;
  /** Enforce {@link assertNoUnredactedSecrets} on incoming `dataModel` writes (defaults to `true`). */
  readonly enforceSecretGuard?: boolean;
  /** Default locale for Basic Catalog formatters (`'en-US'`). */
  readonly locale?: string;
}

/** Listener notified whenever any surface is created, updated, or deleted. */
export type A2uiSurfaceStoreListener = (
  surfaceId: string,
  state: A2uiSurfaceState | undefined,
) => void;

/** Stateful A2UI v1.0 surface processor and reactive store. */
export interface A2uiSurfaceStore {
  /** Validate and apply a single A2UI v1.0 agent-to-renderer message. */
  readonly processMessage: (rawMessage: unknown) => A2uiProcessResult;
  /** Validate and apply a sequence of A2UI v1.0 agent-to-renderer messages in order. */
  readonly processMessages: (rawMessages: readonly unknown[]) => A2uiProcessResult;
  /** Read the current snapshot of a surface by ID. */
  readonly getSurface: (surfaceId: string) => A2uiSurfaceState | undefined;
  /** List all active surface IDs. */
  readonly listSurfaces: () => readonly string[];
  /** Evaluate a literal, `{ "@path": ... }`, or `{ "@call": ... }` dynamic value against a surface. */
  readonly evaluateDynamicValue: (
    surfaceId: string,
    value: unknown,
    scopes?: readonly A2uiDataScope[],
    options?: Pick<A2uiFunctionEvalContext, 'caller' | 'userActivated' | 'linkSource' | 'locale'>,
  ) => unknown;
  /** Subscribe to surface creation, mutation, and deletion events. */
  readonly subscribe: (listener: A2uiSurfaceStoreListener) => () => void;
}

/**
 * Create a stateful A2UI v1.0 {@link A2uiSurfaceStore} and message processor.
 *
 * @param options Optional extra catalogs, custom functions, link policy, and callbacks.
 * @returns Stateful A2UI surface store.
 * @example
 * ```ts
 * import { A2UI_BASIC_CATALOG_ID, createA2uiSurfaceStore } from '@netscript/ai/a2ui';
 *
 * const store = createA2uiSurfaceStore();
 * store.processMessage({
 *   version: '1.0',
 *   createSurface: {
 *     surfaceId: 's1',
 *     catalogId: A2UI_BASIC_CATALOG_ID,
 *     components: [{ id: 'root', component: 'Text', text: { '@path': '/greeting' } }],
 *     dataModel: { greeting: 'Hello A2UI' },
 *   },
 * });
 * store.evaluateDynamicValue('s1', { '@path': '/greeting' }); // "Hello A2UI"
 * ```
 */
export function createA2uiSurfaceStore(options: A2uiSurfaceStoreOptions = {}): A2uiSurfaceStore {
  const catalogs = new Map<string, A2uiCatalogDefinition>();
  catalogs.set(BASIC_CATALOG_DEFINITION.catalogId, BASIC_CATALOG_DEFINITION);
  for (const catalog of options.catalogs ?? []) {
    catalogs.set(catalog.catalogId, catalog);
  }

  const basicRuntime: BasicCatalogFunctionRuntime = createBasicCatalogFunctionRuntime({
    linkPolicy: options.linkPolicy,
    onOpenUrl: options.onOpenUrl,
    locale: options.locale,
  });

  const enforceSecretGuard = options.enforceSecretGuard !== false;
  const surfaces = new Map<string, A2uiSurfaceState>();
  const listeners = new Set<A2uiSurfaceStoreListener>();
  const evalDeps = {
    catalogs,
    basicRuntime,
    customFunctions: options.customFunctions,
    defaultLocale: options.locale,
  };

  const notify = (surfaceId: string, state: A2uiSurfaceState | undefined): void => {
    for (const listener of listeners) listener(surfaceId, state);
  };

  const resolveComponentSchema = (
    node: A2uiComponentNode,
    surfaceCatalogId: string | undefined,
  ):
    | { readonly catalogId: string; readonly schema: A2uiComponentSchema }
    | { readonly error: string; readonly code: string } => {
    const resolvedCatalogId = node['@catalogId'] ?? surfaceCatalogId;
    if (!resolvedCatalogId) {
      return {
        code: 'UNKNOWN_CATALOG',
        error:
          `Component "${node.id}" (${node.component}) has no "@catalogId" and surface has no default "catalogId".`,
      };
    }
    const catalog = catalogs.get(resolvedCatalogId);
    if (!catalog) {
      return {
        code: 'UNKNOWN_CATALOG',
        error: `Unregistered catalog "${resolvedCatalogId}" referenced by component "${node.id}".`,
      };
    }
    const schema = catalog.components[node.component];
    if (!schema) {
      return {
        code: 'VALIDATION_FAILED',
        error: `Component "${node.component}" is not defined in catalog "${resolvedCatalogId}".`,
      };
    }
    return { catalogId: resolvedCatalogId, schema };
  };

  const upsertComponents = (
    surface: A2uiSurfaceState,
    incoming: readonly A2uiComponentNode[],
  ): { readonly next: A2uiSurfaceState; readonly errors: readonly ErrorMessage[] } => {
    const errors: ErrorMessage[] = [];
    const nextMap = new Map(surface.components);

    for (let i = 0; i < incoming.length; i++) {
      const node = incoming[i];
      if (!node) continue;
      const resolved = resolveComponentSchema(node, surface.catalogId);
      if ('error' in resolved) {
        errors.push(
          resolved.code === 'VALIDATION_FAILED'
            ? makeStructuredError(
              'VALIDATION_FAILED',
              surface.surfaceId,
              `/components/${i}`,
              resolved.error,
            )
            : makeSurfaceError(resolved.code, surface.surfaceId, resolved.error),
        );
        continue;
      }
      let missingProp = false;
      for (const reqProp of resolved.schema.requiredProps ?? []) {
        if (node[reqProp] === undefined) {
          errors.push(
            makeStructuredError(
              'VALIDATION_FAILED',
              surface.surfaceId,
              `/components/${i}/${reqProp}`,
              `Component "${node.component}" (${node.id}) is missing required property "${reqProp}".`,
            ),
          );
          missingProp = true;
        }
      }
      if (!missingProp) nextMap.set(node.id, node);
    }

    for (const parent of nextMap.values()) {
      const parentResolved = resolveComponentSchema(parent, surface.catalogId);
      if ('error' in parentResolved) continue;
      for (const childId of extractDirectChildIds(parent)) {
        const child = nextMap.get(childId);
        if (!child) continue;
        const childResolved = resolveComponentSchema(child, surface.catalogId);
        if ('error' in childResolved) continue;
        if (
          parentResolved.schema.allowedChildren &&
          !parentResolved.schema.allowedChildren.includes(child.component)
        ) {
          errors.push(
            makeStructuredError(
              'UNALLOWED_CHILD',
              surface.surfaceId,
              `/components/${parent.id}`,
              `Component "${parent.component}" does not allow child "${child.component}".`,
            ),
          );
        }
        if (
          childResolved.schema.allowedParents &&
          !childResolved.schema.allowedParents.includes(parent.component)
        ) {
          errors.push(
            makeStructuredError(
              'UNALLOWED_PARENT',
              surface.surfaceId,
              `/components/${child.id}`,
              `Component "${child.component}" is not allowed under parent "${parent.component}".`,
            ),
          );
        }
      }
    }

    return { next: { ...surface, components: nextMap, isRootReady: nextMap.has('root') }, errors };
  };

  const applyTypedMessage = (msg: AgentToRendererMessage): A2uiProcessResult => {
    if ('createSurface' in msg) {
      const { surfaceId, catalogId, sendDataModel, components, dataModel, metadata } =
        msg.createSurface;
      if (surfaces.has(surfaceId)) {
        return {
          ok: false,
          errors: [
            makeSurfaceError(
              'DUPLICATE_SURFACE',
              surfaceId,
              `Surface "${surfaceId}" already exists; delete it before re-creating.`,
            ),
          ],
        };
      }
      if (catalogId !== undefined && !catalogs.has(catalogId)) {
        return {
          ok: false,
          errors: [
            makeSurfaceError(
              'UNKNOWN_CATALOG',
              surfaceId,
              `Surface "${surfaceId}" references unregistered catalog "${catalogId}".`,
            ),
          ],
        };
      }
      const initialData: Readonly<Record<string, unknown>> = dataModel ? { ...dataModel } : {};
      if (enforceSecretGuard) {
        try {
          assertNoUnredactedSecrets(initialData);
        } catch (err) {
          return {
            ok: false,
            errors: [
              makeSurfaceError(
                'UNREDACTED_SECRET',
                surfaceId,
                err instanceof Error ? err.message : 'Unredacted secret blocked.',
              ),
            ],
          };
        }
      }
      let state: A2uiSurfaceState = {
        surfaceId,
        catalogId,
        sendDataModel: sendDataModel === true,
        isRootReady: false,
        components: new Map(),
        dataModel: initialData,
        metadata: metadata?.extensions,
      };
      let errors: readonly ErrorMessage[] = [];
      if (components && components.length > 0) {
        const res = upsertComponents(state, components);
        state = res.next;
        errors = res.errors;
      }
      surfaces.set(surfaceId, state);
      notify(surfaceId, state);
      return { ok: errors.length === 0, errors };
    }

    if ('updateComponents' in msg) {
      const { surfaceId, components } = msg.updateComponents;
      const current = surfaces.get(surfaceId);
      if (!current) {
        return {
          ok: false,
          errors: [
            makeSurfaceError('UNKNOWN_SURFACE', surfaceId, `Surface "${surfaceId}" not found.`),
          ],
        };
      }
      const { next, errors } = upsertComponents(current, components);
      surfaces.set(surfaceId, next);
      notify(surfaceId, next);
      return { ok: errors.length === 0, errors };
    }

    if ('updateDataModel' in msg) {
      const { surfaceId, path, value } = msg.updateDataModel;
      const current = surfaces.get(surfaceId);
      if (!current) {
        return {
          ok: false,
          errors: [
            makeSurfaceError('UNKNOWN_SURFACE', surfaceId, `Surface "${surfaceId}" not found.`),
          ],
        };
      }
      try {
        if (enforceSecretGuard) assertNoUnredactedSecrets(value);
        const next: A2uiSurfaceState = {
          ...current,
          dataModel: applyDataModelUpdate(current.dataModel, path, value),
        };
        surfaces.set(surfaceId, next);
        notify(surfaceId, next);
        return { ok: true, errors: [] };
      } catch (err) {
        return {
          ok: false,
          errors: [
            makeStructuredError(
              'VALIDATION_FAILED',
              surfaceId,
              path ?? '/',
              err instanceof Error ? err.message : 'Failed to update dataModel.',
            ),
          ],
        };
      }
    }

    if ('deleteSurface' in msg) {
      const { surfaceId } = msg.deleteSurface;
      if (!surfaces.has(surfaceId)) {
        return {
          ok: false,
          errors: [
            makeSurfaceError('UNKNOWN_SURFACE', surfaceId, `Surface "${surfaceId}" not found.`),
          ],
        };
      }
      surfaces.delete(surfaceId);
      notify(surfaceId, undefined);
      return { ok: true, errors: [] };
    }

    if ('callRendererFunction' in msg) {
      options.onCallRendererFunction?.(msg.callRendererFunction);
      return { ok: true, errors: [] };
    }

    options.onAgentFunctionResponse?.(msg.agentFunctionResponse);
    return { ok: true, errors: [] };
  };

  return {
    processMessage(rawMessage: unknown): A2uiProcessResult {
      const parsed = parseAgentToRendererMessage(rawMessage);
      if (!parsed.ok) {
        const firstIssue = parsed.issues[0];
        const fallbackSurfaceId = isRecord(rawMessage) && isRecord(rawMessage.createSurface) &&
            typeof rawMessage.createSurface.surfaceId === 'string'
          ? rawMessage.createSurface.surfaceId
          : 'unknown';
        return {
          ok: false,
          errors: [
            makeStructuredError(
              'VALIDATION_FAILED',
              fallbackSurfaceId,
              '/' + (firstIssue?.path?.join('/') ?? ''),
              firstIssue?.message ?? 'Invalid A2UI message.',
            ),
          ],
        };
      }
      return applyTypedMessage(parsed.value);
    },
    processMessages(rawMessages: readonly unknown[]): A2uiProcessResult {
      const allErrors: ErrorMessage[] = [];
      for (const msg of rawMessages) {
        for (const err of this.processMessage(msg).errors) allErrors.push(err);
      }
      return { ok: allErrors.length === 0, errors: allErrors };
    },
    getSurface(surfaceId: string): A2uiSurfaceState | undefined {
      return surfaces.get(surfaceId);
    },
    listSurfaces(): readonly string[] {
      return [...surfaces.keys()];
    },
    evaluateDynamicValue(surfaceId, value, scopes = [], evalOptions = {}): unknown {
      const surface = surfaces.get(surfaceId);
      return evaluateSurfaceDynamicValue(
        evalDeps,
        { surfaceId, catalogId: surface?.catalogId, dataModel: surface?.dataModel ?? {} },
        value,
        scopes,
        evalOptions,
      );
    },
    subscribe(listener: A2uiSurfaceStoreListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
