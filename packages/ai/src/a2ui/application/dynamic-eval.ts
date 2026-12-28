/**
 * Dynamic value evaluation and component graph helpers shared by {@link createA2uiSurfaceStore}.
 *
 * All catalog/function lookups use `Object.hasOwn` to block `Object.prototype` property bypasses.
 *
 * @module
 */

import type {
  A2uiFunctionEvalContext,
  BasicCatalogFunctionRuntime,
} from '../domain/basic-functions.ts';
import { type A2uiDataScope, resolveJsonPointer } from '../domain/json-pointer.ts';
import type { ErrorMessage } from '../domain/messages.ts';
import { isRecord } from '../domain/schema/guards.ts';
import { safeName } from '../domain/schema/safe-text.ts';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type A2uiDataBinding,
  type A2uiFunctionCall,
  isA2uiCallerAllowed,
} from '../domain/types.ts';

/** Custom catalog function executor registered alongside the Basic Catalog runtime. */
export type A2uiCatalogFunctionHandler = (
  args: Readonly<Record<string, unknown>>,
  context: A2uiFunctionEvalContext,
) => unknown;

/** Create a structured A2UI `error` message (`VALIDATION_FAILED`, `UNALLOWED_PARENT`, `UNALLOWED_CHILD`). */
export function makeStructuredError(
  code: 'VALIDATION_FAILED' | 'UNALLOWED_PARENT' | 'UNALLOWED_CHILD',
  surfaceId: string,
  path: string,
  message: string,
): ErrorMessage {
  return { version: A2UI_PROTOCOL_VERSION, error: { code, surfaceId, path, message } };
}

/** Create a generic surface-scoped A2UI `error` message. */
export function makeSurfaceError(code: string, surfaceId: string, message: string): ErrorMessage {
  return { version: A2UI_PROTOCOL_VERSION, error: { code, surfaceId, message } };
}

/** Create a generic `functionCallId`-scoped A2UI `error` message (carries no `surfaceId`). */
export function makeFunctionCallError(
  code: string,
  functionCallId: string,
  message: string,
): ErrorMessage {
  return { version: A2UI_PROTOCOL_VERSION, error: { code, functionCallId, message } };
}

/** Extract direct child component IDs referenced by a flat adjacency component node. */
export function extractDirectChildIds(node: A2uiComponentNode): readonly string[] {
  const ids: string[] = [];
  if (typeof node.child === 'string') ids.push(node.child);
  if (typeof node.trigger === 'string') ids.push(node.trigger);
  if (typeof node.content === 'string') ids.push(node.content);
  if (typeof node.entryPointChild === 'string') ids.push(node.entryPointChild);
  if (typeof node.contentChild === 'string') ids.push(node.contentChild);
  if (Array.isArray(node.children)) {
    for (const c of node.children) {
      if (typeof c === 'string') ids.push(c);
    }
  } else if (isRecord(node.children) && typeof node.children.componentId === 'string') {
    ids.push(node.children.componentId);
  }
  if (Array.isArray(node.tabs)) {
    for (const tab of node.tabs) {
      if (isRecord(tab) && typeof tab.child === 'string') ids.push(tab.child);
    }
  }
  return ids;
}

function isDataBinding(value: unknown): value is A2uiDataBinding {
  return isRecord(value) && typeof value['@path'] === 'string' && Object.keys(value).length === 1;
}

function isFunctionCall(value: unknown): value is A2uiFunctionCall {
  return isRecord(value) && typeof value['@call'] === 'string';
}

const FORBIDDEN_ARG_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function assertSafeArgValue(value: unknown, seen: WeakSet<object> = new WeakSet()): void {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertSafeArgValue(value[i], seen);
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(record)) {
    if (FORBIDDEN_ARG_KEYS.has(key)) {
      throw new Error(`Forbidden prototype key "${key}" in function call arguments.`);
    }
    assertSafeArgValue(record[key], seen);
  }
}

/** Context required to evaluate dynamic values against registered catalogs and runtimes. */
export interface DynamicEvalDeps {
  readonly catalogs: ReadonlyMap<string, A2uiCatalogDefinition>;
  readonly basicRuntime: BasicCatalogFunctionRuntime;
  readonly customFunctions?: Readonly<
    Record<string, Readonly<Record<string, A2uiCatalogFunctionHandler>>>
  >;
  readonly defaultLocale?: string;
}

/** Recursively resolve a literal, `{ "@path": ... }`, or `{ "@call": ... }` dynamic value. */
export function evaluateSurfaceDynamicValue(
  deps: DynamicEvalDeps,
  surface: {
    readonly surfaceId: string;
    readonly catalogId?: string;
    readonly dataModel: Readonly<Record<string, unknown>>;
  },
  value: unknown,
  scopes: readonly A2uiDataScope[] = [],
  evalOptions: Pick<A2uiFunctionEvalContext, 'caller' | 'userActivated' | 'linkSource' | 'locale'> =
    {},
): unknown {
  if (isDataBinding(value)) {
    return resolveJsonPointer(surface.dataModel, value['@path'], scopes);
  }
  if (isFunctionCall(value)) {
    const fnName = value['@call'];
    const resolvedArgs: Record<string, unknown> = Object.create(null);
    if (value.args) {
      for (const k of Object.getOwnPropertyNames(value.args)) {
        if (FORBIDDEN_ARG_KEYS.has(k)) {
          throw new Error(`Forbidden prototype key "${k}" in function call arguments.`);
        }
        const evaluated = evaluateSurfaceDynamicValue(
          deps,
          surface,
          value.args[k],
          scopes,
          evalOptions,
        );
        assertSafeArgValue(evaluated);
        resolvedArgs[k] = evaluated;
      }
    }
    const evalCtx: A2uiFunctionEvalContext = {
      dataModel: surface.dataModel,
      scopes,
      caller: evalOptions.caller ?? 'renderer',
      userActivated: evalOptions.userActivated,
      linkSource: evalOptions.linkSource ?? 'model',
      locale: evalOptions.locale ?? deps.defaultLocale,
    };
    if (fnName.startsWith('@')) {
      return deps.basicRuntime.invoke(fnName, resolvedArgs, evalCtx);
    }
    const effectiveCatalogId = value.catalogId ?? surface.catalogId;
    if (!effectiveCatalogId) {
      throw new Error(
        `Function "${safeName(fnName)}" has no catalogId and its surface has no default catalogId.`,
      );
    }
    const catalog = deps.catalogs.get(effectiveCatalogId);
    const fnSchema = catalog?.functions && Object.hasOwn(catalog.functions, fnName)
      ? catalog.functions[fnName]
      : undefined;
    if (!catalog || !fnSchema) {
      const place = catalog ? `catalog "${effectiveCatalogId}"` : 'a registered catalog';
      throw new Error(`Function "${safeName(fnName)}" is not defined in ${place}.`);
    }
    const caller = evalCtx.caller ?? 'renderer';
    if (!isA2uiCallerAllowed(fnSchema.allowedCallers, caller)) {
      throw new Error(`Function "${fnName}" is not allowed for caller "${caller}".`);
    }
    if (fnSchema.requiresUserActivation && evalCtx.userActivated !== true) {
      throw new Error(`Function "${fnName}" requires transient user activation.`);
    }
    for (const reqArg of fnSchema.requiredArgs ?? []) {
      if (!Object.hasOwn(resolvedArgs, reqArg) || resolvedArgs[reqArg] === undefined) {
        throw new Error(`Function "${fnName}" is missing required argument "${reqArg}".`);
      }
    }
    if (effectiveCatalogId === A2UI_BASIC_CATALOG_ID) {
      return deps.basicRuntime.invoke(fnName, resolvedArgs, evalCtx);
    }
    const catalogHandlers = deps.customFunctions &&
        Object.hasOwn(deps.customFunctions, effectiveCatalogId)
      ? deps.customFunctions[effectiveCatalogId]
      : undefined;
    const customHandler = catalogHandlers && Object.hasOwn(catalogHandlers, fnName)
      ? catalogHandlers[fnName]
      : undefined;
    if (!customHandler) {
      throw new Error(`No runtime handler registered for "${effectiveCatalogId}#${fnName}".`);
    }
    return customHandler(resolvedArgs, evalCtx);
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      evaluateSurfaceDynamicValue(deps, surface, item, scopes, evalOptions)
    );
  }
  return value;
}
