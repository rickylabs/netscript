/**
 * Stateful, atomic A2UI v1.0 surface store and agent-to-renderer message processor.
 *
 * Guarantees per-message atomicity (invalid messages never commit partial state), prototype-safe
 * `Object.hasOwn` catalog lookups, declared enum validation, delayed `root` & forward child refs,
 * deep-cloned `dataModel` isolation, and fail-closed `callRendererFunction` authorization.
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
import {
  type A2uiDataScope,
  applyDataModelUpdate,
  assertSafeDataModelValue,
} from '../domain/json-pointer.ts';
import type {
  AgentToRendererMessage,
  CallRendererFunctionMessage,
  ErrorMessage,
  RendererFunctionResponseMessage,
} from '../domain/messages.ts';
import { isRecord } from '../domain/schema/guards.ts';
import { assertNoUnredactedSecrets, type OriginCheckedLinkPolicy } from '../domain/security.ts';
import {
  A2UI_PROTOCOL_VERSION,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type A2uiFunctionResponse,
} from '../domain/types.ts';
import { checkSafeData } from './catalog-check.ts';
import { safeName } from './safe-text.ts';
import {
  type A2uiCatalogFunctionHandler,
  evaluateSurfaceDynamicValue,
  makeFunctionCallError,
  makeStructuredError,
  makeSurfaceError,
} from './dynamic-eval.ts';
import {
  validateAgentRendererFunctionCall,
  validateAndMergeSurfaceComponents,
} from './surface-validation.ts';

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
  /** Current root data model object (deep-cloned on ingest). */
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
  /** Optional callback receiving validated `callRendererFunction` messages (only after catalog/caller checks pass). */
  readonly onCallRendererFunction?: (
    call: CallRendererFunctionMessage['callRendererFunction'],
  ) => void;
  /** Optional callback receiving incoming `agentFunctionResponse` messages. */
  readonly onAgentFunctionResponse?: (response: A2uiFunctionResponse) => void;
  /** Enforce {@link assertNoUnredactedSecrets} on incoming `dataModel` and component props (defaults to `true`). */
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
  /** Validate and apply a single A2UI v1.0 agent-to-renderer message atomically. */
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
  /** Execute a `callRendererFunction` strictly with `caller: 'agent'` and return a normative response. */
  readonly executeRendererFunctionCall: (
    call: CallRendererFunctionMessage['callRendererFunction'],
  ) => RendererFunctionResponseMessage;
  /** Subscribe to surface creation, mutation, and deletion events. */
  readonly subscribe: (listener: A2uiSurfaceStoreListener) => () => void;
}

function extractFallbackSurfaceId(rawMessage: unknown): string {
  if (!isRecord(rawMessage)) return 'unknown';
  for (
    const arm of [
      'createSurface',
      'updateComponents',
      'updateDataModel',
      'deleteSurface',
      'callRendererFunction',
    ]
  ) {
    const payload = rawMessage[arm];
    if (
      isRecord(payload) && typeof payload.surfaceId === 'string' && payload.surfaceId.length > 0
    ) {
      return payload.surfaceId;
    }
  }
  return 'unknown';
}

/**
 * Create a stateful, atomic A2UI v1.0 {@link A2uiSurfaceStore} and message processor.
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
              `Surface "${safeName(surfaceId)}" already exists; delete it before re-creating.`,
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
              `Surface "${safeName(surfaceId)}" references an unregistered catalog.`,
            ),
          ],
        };
      }
      const unsafe = checkSafeData(metadata ?? {}, 'Surface metadata', !enforceSecretGuard);
      if (unsafe) {
        return {
          ok: false,
          errors: [
            makeStructuredError('VALIDATION_FAILED', surfaceId, '/metadata', unsafe.message),
          ],
        };
      }
      let initialData: Readonly<Record<string, unknown>> = {};
      if (dataModel !== undefined) {
        try {
          assertSafeDataModelValue(dataModel);
          if (enforceSecretGuard) assertNoUnredactedSecrets(dataModel);
          initialData = structuredClone(dataModel);
        } catch (err) {
          return {
            ok: false,
            errors: [
              makeStructuredError(
                'VALIDATION_FAILED',
                surfaceId,
                '/dataModel',
                err instanceof Error ? err.message : 'Invalid initial dataModel.',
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
        metadata: metadata?.extensions ? structuredClone(metadata.extensions) : undefined,
      };
      if (components && components.length > 0) {
        const res = validateAndMergeSurfaceComponents(
          catalogs,
          state,
          components,
          enforceSecretGuard,
        );
        if (res.errors.length > 0) return { ok: false, errors: res.errors };
        state = {
          ...state,
          components: res.nextComponents,
          isRootReady: res.nextComponents.has('root'),
        };
      }
      surfaces.set(surfaceId, state);
      notify(surfaceId, state);
      return { ok: true, errors: [] };
    }

    if ('updateComponents' in msg) {
      const { surfaceId, components } = msg.updateComponents;
      const current = surfaces.get(surfaceId);
      if (!current) {
        return {
          ok: false,
          errors: [
            makeSurfaceError(
              'UNKNOWN_SURFACE',
              surfaceId,
              `Surface "${safeName(surfaceId)}" not found.`,
            ),
          ],
        };
      }
      const res = validateAndMergeSurfaceComponents(
        catalogs,
        current,
        components,
        enforceSecretGuard,
      );
      if (res.errors.length > 0) return { ok: false, errors: res.errors };
      const next: A2uiSurfaceState = {
        ...current,
        components: res.nextComponents,
        isRootReady: res.nextComponents.has('root'),
      };
      surfaces.set(surfaceId, next);
      notify(surfaceId, next);
      return { ok: true, errors: [] };
    }

    if ('updateDataModel' in msg) {
      const { surfaceId, path, value } = msg.updateDataModel;
      const current = surfaces.get(surfaceId);
      if (!current) {
        return {
          ok: false,
          errors: [
            makeSurfaceError(
              'UNKNOWN_SURFACE',
              surfaceId,
              `Surface "${safeName(surfaceId)}" not found.`,
            ),
          ],
        };
      }
      let nextDataModel: Readonly<Record<string, unknown>>;
      try {
        nextDataModel = applyDataModelUpdate(current.dataModel, path, value);
        if (enforceSecretGuard) assertNoUnredactedSecrets(nextDataModel);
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
      const next: A2uiSurfaceState = { ...current, dataModel: nextDataModel };
      surfaces.set(surfaceId, next);
      notify(surfaceId, next);
      return { ok: true, errors: [] };
    }

    if ('deleteSurface' in msg) {
      const { surfaceId } = msg.deleteSurface;
      if (!surfaces.has(surfaceId)) {
        return {
          ok: false,
          errors: [
            makeSurfaceError(
              'UNKNOWN_SURFACE',
              surfaceId,
              `Surface "${safeName(surfaceId)}" not found.`,
            ),
          ],
        };
      }
      surfaces.delete(surfaceId);
      notify(surfaceId, undefined);
      return { ok: true, errors: [] };
    }

    if ('callRendererFunction' in msg) {
      const callErr = validateAgentRendererFunctionCall(
        catalogs,
        msg.callRendererFunction,
        enforceSecretGuard,
      );
      if (callErr) return { ok: false, errors: [callErr] };
      options.onCallRendererFunction?.(msg.callRendererFunction);
      return { ok: true, errors: [] };
    }

    const { agentFunctionResponse } = msg;
    const unsafe = checkSafeData(agentFunctionResponse, 'Function response', !enforceSecretGuard);
    if (unsafe) {
      const { functionCallId } = agentFunctionResponse;
      return {
        ok: false,
        errors: [makeFunctionCallError('VALIDATION_FAILED', functionCallId, unsafe.message)],
      };
    }
    options.onAgentFunctionResponse?.(agentFunctionResponse);
    return { ok: true, errors: [] };
  };

  const processMessage = (rawMessage: unknown): A2uiProcessResult => {
    const parsed = parseAgentToRendererMessage(rawMessage);
    if (!parsed.ok) {
      const firstIssue = parsed.issues[0];
      return {
        ok: false,
        errors: [
          makeStructuredError(
            'VALIDATION_FAILED',
            extractFallbackSurfaceId(rawMessage),
            '/' + (firstIssue?.path?.join('/') ?? ''),
            firstIssue?.message ?? 'Invalid A2UI message.',
          ),
        ],
      };
    }
    return applyTypedMessage(parsed.value);
  };

  return {
    processMessage,
    processMessages(rawMessages: readonly unknown[]): A2uiProcessResult {
      const allErrors: ErrorMessage[] = [];
      for (const msg of rawMessages) {
        for (const err of processMessage(msg).errors) allErrors.push(err);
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
    executeRendererFunctionCall(call): RendererFunctionResponseMessage {
      const callErr = validateAgentRendererFunctionCall(catalogs, call, enforceSecretGuard);
      if (callErr) {
        return {
          version: A2UI_PROTOCOL_VERSION,
          rendererFunctionResponse: {
            functionCallId: call.functionCallId,
            error: { code: callErr.error.code, message: callErr.error.message },
          },
        };
      }
      try {
        const surface = call.surfaceId ? surfaces.get(call.surfaceId) : undefined;
        const value = evaluateSurfaceDynamicValue(
          evalDeps,
          {
            surfaceId: call.surfaceId ?? '',
            // A call inside another belongs to the catalog of the outer one.
            catalogId: call.callFunction.catalogId,
            dataModel: surface?.dataModel ?? {},
          },
          call.callFunction,
          [],
          { caller: 'agent', userActivated: false, linkSource: 'model' },
        );
        return {
          version: A2UI_PROTOCOL_VERSION,
          rendererFunctionResponse: {
            functionCallId: call.functionCallId,
            value: value === undefined ? null : value,
          },
        };
      } catch (err) {
        return {
          version: A2UI_PROTOCOL_VERSION,
          rendererFunctionResponse: {
            functionCallId: call.functionCallId,
            error: {
              code: 'EXECUTION_ERROR',
              message: err instanceof Error ? err.message : 'Renderer function execution failed.',
            },
          },
        };
      }
    },
    subscribe(listener: A2uiSurfaceStoreListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
