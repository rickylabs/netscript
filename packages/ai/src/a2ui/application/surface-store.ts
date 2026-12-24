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
import type { A2uiDataScope } from '../domain/json-pointer.ts';
import type {
  AgentToRendererMessage,
  CallRendererFunctionMessage,
  ErrorMessage,
  RendererFunctionResponseMessage,
} from '../domain/messages.ts';
import { isNonEmptyString, isPrototypeKey, isRecord } from '../domain/schema/guards.ts';
import type { A2uiValidationIssue } from '../domain/schema/primitives.ts';
import { safePointer } from '../domain/schema/safe-text.ts';
import type { OriginCheckedLinkPolicy } from '../domain/security.ts';
import {
  A2UI_PROTOCOL_VERSION,
  type A2uiCatalogDefinition,
  type A2uiFunctionResponse,
} from '../domain/types.ts';
import {
  type A2uiCatalogFunctionHandler,
  evaluateSurfaceDynamicValue,
  makeStructuredError,
} from './dynamic-eval.ts';
import {
  type A2uiSurfaceState,
  applySurfaceMessage,
  type SurfaceChanges,
  SurfaceDraft,
} from './surface-messages.ts';
import { validateAgentRendererFunctionCall } from './surface-validation.ts';

export type { A2uiCatalogFunctionHandler, A2uiSurfaceState };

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
  /**
   * Validate a sequence of messages and apply all of them, or none when one is invalid.
   *
   * All surfaces change before the first listener runs, and a listener hears about each of them
   * once. A change that a listener makes takes the place of one that is not announced yet. A callback for a call or a response splits the sequence: it sees the surfaces as they are
   * at its place, and a later change is announced on its own. When a callback changes the store
   * itself, the messages after it are checked again on top of that change.
   */
  readonly processBatch?: (rawMessages: readonly unknown[]) => A2uiProcessResult;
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
      isRecord(payload) && isNonEmptyString(payload.surfaceId) && !isPrototypeKey(payload.surfaceId)
    ) {
      return payload.surfaceId;
    }
  }
  return 'unknown';
}

function wireError(rawMessage: unknown, [issue]: readonly A2uiValidationIssue[]): ErrorMessage {
  return makeStructuredError(
    'VALIDATION_FAILED',
    extractFallbackSurfaceId(rawMessage),
    safePointer(`/${issue?.path?.join('/') ?? ''}`),
    issue?.message ?? 'Invalid A2UI message.',
  );
}

/** Messages of a batch up to the next callback, with the surfaces that they lead to. */
interface BatchStep {
  readonly messages: readonly AgentToRendererMessage[];
  readonly changes: SurfaceChanges;
  readonly deliver?: () => void;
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
  const context = { catalogs, enforceSecretGuard };
  const surfaces = new Map<string, A2uiSurfaceState>();
  const listeners = new Set<A2uiSurfaceStoreListener>();
  const evalDeps = {
    catalogs,
    basicRuntime,
    customFunctions: options.customFunctions,
    defaultLocale: options.locale,
  };

  /** Counts the changes, so that a batch sees when a callback or a listener made one. */
  let revision = 0;

  /** Surfaces that each running {@link publish} still announces. A listener can start another one. */
  const announcements = new Set<Set<string>>();

  const announce = (pending: Set<string>): void => {
    for (const surfaceId of pending) {
      for (const listener of listeners) {
        // A listener before this one changed the surface, and everybody has heard about that.
        if (!pending.has(surfaceId)) break;
        listener(surfaceId, surfaces.get(surfaceId));
      }
    }
  };

  /** Changes all surfaces, tells the listeners, and returns the revision that it made. */
  const publish = (changes: SurfaceChanges): number => {
    const pending = new Set<string>();
    for (const [surfaceId, state] of changes) {
      // Nobody has seen a surface that the same messages create and delete.
      if (state === undefined && !surfaces.delete(surfaceId)) continue;
      if (state) surfaces.set(surfaceId, state);
      pending.add(surfaceId);
      for (const earlier of announcements) earlier.delete(surfaceId);
    }
    if (pending.size > 0) revision++;
    const published = revision;
    announcements.add(pending);
    try {
      announce(pending);
    } finally {
      announcements.delete(pending);
    }
    return published;
  };

  /** Returns what hands a call or a response to the application, when it asked for that. */
  const deliveryOf = (message: AgentToRendererMessage): (() => void) | undefined => {
    const { onCallRendererFunction, onAgentFunctionResponse } = options;
    if ('callRendererFunction' in message && onCallRendererFunction) {
      return () => onCallRendererFunction(message.callRendererFunction);
    }
    if ('agentFunctionResponse' in message && onAgentFunctionResponse) {
      return () => onAgentFunctionResponse(message.agentFunctionResponse);
    }
    return undefined;
  };

  const openDraft = (): SurfaceDraft => new SurfaceDraft((surfaceId) => surfaces.get(surfaceId));

  /** Checks all messages, and then applies all of them or none. */
  const processBatch = (rawMessages: readonly unknown[]): A2uiProcessResult => {
    const steps: BatchStep[] = [];
    const draft = openDraft();
    let messages: AgentToRendererMessage[] = [];
    for (const rawMessage of rawMessages) {
      const parsed = parseAgentToRendererMessage(rawMessage);
      if (!parsed.ok) return { ok: false, errors: [wireError(rawMessage, parsed.issues)] };
      const message = parsed.value;
      const errors = applySurfaceMessage(message, context, draft);
      if (errors.length > 0) return { ok: false, errors };
      messages.push(message);
      const deliver = deliveryOf(message);
      if (!deliver) continue;
      steps.push({ messages, changes: draft.takeChanges(), deliver });
      messages = [];
    }
    steps.push({ messages, changes: draft.takeChanges() });
    return applySteps(steps);
  };

  const applySteps = (steps: readonly BatchStep[]): A2uiProcessResult => {
    let expected = revision;
    let isStale = false;
    for (const { messages, changes, deliver } of steps) {
      // The application changed the store, so the prepared surfaces lack that change.
      isStale ||= revision !== expected;
      const draft = openDraft();
      for (const message of isStale ? messages : []) {
        const errors = applySurfaceMessage(message, context, draft);
        if (errors.length > 0) return { ok: false, errors };
      }
      expected = publish(isStale ? draft.takeChanges() : changes);
      deliver?.();
    }
    return { ok: true, errors: [] };
  };

  const processMessage = (rawMessage: unknown): A2uiProcessResult => processBatch([rawMessage]);

  return {
    processMessage,
    processBatch,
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
