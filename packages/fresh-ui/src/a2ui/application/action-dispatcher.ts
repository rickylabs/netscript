/**
 * Action dispatch, `allowedCallers` / `requiresUserActivation` enforcement, and `@checks`
 * evaluation helpers for {@link A2uiSurface}.
 *
 * @module
 */

import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  type A2uiAction,
  type A2uiCatalogDefinition,
  type A2uiCheckRule,
  type A2uiDataScope,
  type A2uiFunctionAllowedCaller,
  type A2uiFunctionSchema,
  type A2uiSurfaceStore,
  type ActionMessage,
  type CallAgentFunctionMessage,
  type ErrorMessage,
} from '@netscript/ai/a2ui';
import type {
  A2uiActionDispatchContext,
  A2uiCheckEvaluation,
  A2uiSurfaceProps,
} from '../domain/registry-types.ts';
import { isEventUserActivated } from '../presentation/render-helpers.ts';

let callSequence = 0;

function nextFunctionCallId(surfaceId: string): string {
  callSequence += 1;
  return `a2ui-fc-${surfaceId}-${callSequence}`;
}

/** Shared runtime dependencies needed to evaluate checks and dispatch user actions. */
export interface A2uiActionRuntime {
  readonly store: A2uiSurfaceStore;
  readonly catalogs: ReadonlyMap<string, A2uiCatalogDefinition>;
  readonly locale: string;
  readonly onAction?: A2uiSurfaceProps['onAction'];
  readonly onCallAgentFunction?: A2uiSurfaceProps['onCallAgentFunction'];
  readonly onError?: A2uiSurfaceProps['onError'];
}

/** Emit a generic surface-scoped A2UI `error` message to `onError` if registered. */
export function emitSurfaceError(
  runtime: Pick<A2uiActionRuntime, 'onError'>,
  surfaceId: string,
  code: string,
  message: string,
): void {
  const errorMessage: ErrorMessage = {
    version: A2UI_PROTOCOL_VERSION,
    error: { code, surfaceId, message },
  };
  try {
    runtime.onError?.(errorMessage);
  } catch {
    // Host error observers must not turn surface errors into unhandled promise rejections.
  }
}

function isCallerAllowed(
  allowedCallers: A2uiFunctionAllowedCaller | undefined,
  caller: 'agent' | 'renderer',
): boolean {
  const mode = allowedCallers ?? 'rendererOnly';
  if (mode === 'both' || mode === 'rendererOrAgent') return true;
  if (mode === 'renderer' || mode === 'rendererOnly') return caller === 'renderer';
  if (mode === 'agent' || mode === 'agentOnly') return caller === 'agent';
  return false;
}

function lookupFunctionSchema(
  catalogs: ReadonlyMap<string, A2uiCatalogDefinition>,
  catalogId: string,
  fnName: string,
): A2uiFunctionSchema | undefined {
  const catalog = catalogs.get(catalogId);
  if (!catalog?.functions || !Object.hasOwn(catalog.functions, fnName)) return undefined;
  return catalog.functions[fnName];
}

function resolveEventContext(
  runtime: A2uiActionRuntime,
  surfaceId: string,
  rawContext: Readonly<Record<string, unknown>> | undefined,
  scopes: readonly A2uiDataScope[],
  userActivated: boolean,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  if (!rawContext) return resolved;
  for (const [key, value] of Object.entries(rawContext)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    resolved[key] = runtime.store.evaluateDynamicValue(surfaceId, value, scopes, {
      caller: 'renderer',
      userActivated,
      linkSource: 'model',
      locale: runtime.locale,
    });
  }
  return resolved;
}

/** Evaluate a component's `@checks` rules reactively using `readDynamicValue`. */
export function evaluateA2uiChecks(
  checks: readonly A2uiCheckRule[] | undefined,
  readDynamicValue: (value: unknown) => unknown,
): A2uiCheckEvaluation {
  if (!checks || checks.length === 0) return { valid: true, messages: [] };
  const messages: string[] = [];
  for (const rule of checks) {
    try {
      const result = readDynamicValue(rule.condition);
      if (result === false) {
        messages.push(rule.message);
      } else if (
        typeof result === 'object' &&
        result !== null &&
        !Array.isArray(result) &&
        (result as Record<string, unknown>).valid === false
      ) {
        const customMsg = (result as Record<string, unknown>).message;
        messages.push(
          rule.message ||
            (typeof customMsg === 'string' && customMsg.length > 0
              ? customMsg
              : 'Validation failed.'),
        );
      }
    } catch {
      messages.push(rule.message);
    }
  }
  return { valid: messages.length === 0, messages };
}

/** Dispatch a user-triggered A2UI `event` or `functionCall` action fail-closed. */
export async function dispatchA2uiAction(options: {
  readonly runtime: A2uiActionRuntime;
  readonly surfaceId: string;
  readonly catalogId: string;
  readonly componentId: string;
  readonly scopes: readonly A2uiDataScope[];
  readonly action: A2uiAction | undefined;
  readonly event?: Event;
}): Promise<void> {
  const { runtime, surfaceId, catalogId, componentId, scopes, action, event } = options;
  if (!action) return;
  const userActivated = isEventUserActivated(event);
  const dispatchContext: A2uiActionDispatchContext = {
    userActivated,
    sourceComponentId: componentId,
    surfaceId,
    event,
  };

  if ('event' in action && action.event) {
    let resolvedContext: Record<string, unknown>;
    try {
      resolvedContext = resolveEventContext(
        runtime,
        surfaceId,
        action.event.context,
        scopes,
        userActivated,
      );
    } catch (error) {
      emitSurfaceError(
        runtime,
        surfaceId,
        'ACTION_CONTEXT_INVALID',
        error instanceof Error ? error.message : String(error),
      );
      return;
    }
    const message: ActionMessage = {
      version: A2UI_PROTOCOL_VERSION,
      action: {
        name: action.event.name,
        surfaceId,
        sourceComponentId: componentId,
        timestamp: new Date().toISOString(),
        context: resolvedContext,
      },
    };
    try {
      await runtime.onAction?.(message, dispatchContext);
    } catch (error) {
      emitSurfaceError(
        runtime,
        surfaceId,
        'ACTION_DISPATCH_FAILED',
        error instanceof Error ? error.message : String(error),
      );
    }
    return;
  }

  if ('functionCall' in action && action.functionCall) {
    const fnCall = action.functionCall;
    const targetCatalogId = fnCall.catalogId ?? catalogId;
    const fnSchema = lookupFunctionSchema(runtime.catalogs, targetCatalogId, fnCall['@call']);
    if (!fnSchema) {
      emitSurfaceError(
        runtime,
        surfaceId,
        'UNKNOWN_FUNCTION',
        `Function "${fnCall['@call']}" is not declared in loaded catalog "${targetCatalogId}".`,
      );
      return;
    }
    if (!isCallerAllowed(fnSchema.allowedCallers, 'renderer')) {
      emitSurfaceError(
        runtime,
        surfaceId,
        'CALLER_NOT_ALLOWED',
        `Function "${
          fnCall['@call']
        }" in catalog "${targetCatalogId}" may only be called by the agent.`,
      );
      return;
    }
    if (fnSchema.requiresUserActivation === true && !userActivated) {
      emitSurfaceError(
        runtime,
        surfaceId,
        'USER_ACTIVATION_REQUIRED',
        `Function "${fnCall['@call']}" requires transient user activation.`,
      );
      return;
    }

    const isRendererOnly = !isCallerAllowed(fnSchema.allowedCallers, 'agent');
    if (isRendererOnly || targetCatalogId === A2UI_BASIC_CATALOG_ID) {
      try {
        runtime.store.evaluateDynamicValue(surfaceId, fnCall, scopes, {
          caller: 'renderer',
          userActivated,
          linkSource: 'model',
          locale: runtime.locale,
        });
      } catch (error) {
        emitSurfaceError(
          runtime,
          surfaceId,
          'FUNCTION_EXECUTION_FAILED',
          error instanceof Error ? error.message : String(error),
        );
      }
      return;
    }

    if (runtime.onCallAgentFunction) {
      const message: CallAgentFunctionMessage = {
        version: A2UI_PROTOCOL_VERSION,
        callAgentFunction: {
          surfaceId,
          functionCallId: nextFunctionCallId(surfaceId),
          callFunction: fnCall,
        },
      };
      try {
        await runtime.onCallAgentFunction(message, dispatchContext);
      } catch (error) {
        emitSurfaceError(
          runtime,
          surfaceId,
          'FUNCTION_EXECUTION_FAILED',
          error instanceof Error ? error.message : String(error),
        );
      }
    } else {
      try {
        runtime.store.evaluateDynamicValue(surfaceId, fnCall, scopes, {
          caller: 'renderer',
          userActivated,
          linkSource: 'model',
          locale: runtime.locale,
        });
      } catch (error) {
        emitSurfaceError(
          runtime,
          surfaceId,
          'FUNCTION_EXECUTION_FAILED',
          error instanceof Error ? error.message : String(error),
        );
      }
    }
  }
}
