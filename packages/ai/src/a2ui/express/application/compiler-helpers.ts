/**
 * Internal catalog indexing, data-binding schema checks, and call-lowering helpers for
 * {@link compileExpress}.
 *
 * @module
 */

import type {
  A2uiCatalogDefinition,
  A2uiComponentSchema,
  A2uiFunctionCall,
  A2uiFunctionSchema,
} from '../../domain/types.ts';
import type {
  ExpressCallArgNode,
  ExpressCallNode,
  ExpressCheckNode,
  ExpressExpressionNode,
  ExpressSpan,
} from '../domain/ast.ts';
import {
  ExpressCatalogError,
  ExpressForbiddenDatabindingError,
  ExpressValidationError,
} from '../domain/errors.ts';

/** Indexed lookup tables over active A2UI catalogs (`Object.hasOwn`-guarded). */
export interface ExpressCatalogIndex {
  /** Catalogs keyed by `catalogId`. */
  readonly byId: ReadonlyMap<string, A2uiCatalogDefinition>;
  /** Resolved default `catalogId`. */
  readonly defaultCatalogId: string;
  /** First-seen component schema per name. */
  readonly components: ReadonlyMap<
    string,
    { readonly catalogId: string; readonly schema: A2uiComponentSchema }
  >;
  /** First-seen function schema per name. */
  readonly functions: ReadonlyMap<
    string,
    { readonly catalogId: string; readonly schema: A2uiFunctionSchema }
  >;
}

/** Inline child-component allocation context threaded through expression evaluation. */
export interface ExpressInlineContext {
  /** Parent component identifier. */
  readonly parentId: string;
  /** Property path suffix used to synthesize deterministic inline child IDs. */
  readonly propName: string;
  /** Deferred child compilation queue executed after parent emission. */
  readonly deferred: Array<() => void>;
}

/** Evaluator callback used by extracted call-lowering helpers. */
export type ExpressExprEvaluator = (
  expr: ExpressExpressionNode,
  inlineCtx: ExpressInlineContext | null,
) => unknown;

const KNOWN_SYSTEM_FUNCTIONS = new Set(['@index']);
const FORBIDDEN_PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Reject prototype-pollution keys (`__proto__`, `constructor`, `prototype`) with a typed error. */
export function assertSafeExpressKey(key: string, context: string, span?: ExpressSpan): void {
  if (FORBIDDEN_PROTOTYPE_KEYS.has(key)) {
    throw new ExpressValidationError(`Forbidden prototype key "${key}" in ${context}.`, {
      code: 'A2UI_EXPRESS_FORBIDDEN_KEY',
      ...(span ?? {}),
    });
  }
}

/** Reject any prototype-pollution segment inside an absolute Express write `$path` pointer. */
export function assertSafeExpressDataPath(rawPath: string, span?: ExpressSpan): string {
  const normalized = normalizeExpressDataPath(rawPath);
  if (normalized === '/') return normalized;
  for (const seg of normalized.slice(1).split('/')) {
    assertSafeExpressKey(seg, 'data path', span);
  }
  return normalized;
}

/**
 * Validate an Express read or template `$path` while preserving the relative vs absolute
 * distinction required by A2UI v1.0 (`""` = current scope item, `"/"` = root, `"/a/b"` =
 * absolute root pointer, `"name"` / `"a/b"` = template-relative pointer).
 */
export function assertSafeExpressReadPath(rawPath: string, span?: ExpressSpan): string {
  if (rawPath === '' || rawPath === '/') return rawPath;
  const body = rawPath.startsWith('/') ? rawPath.slice(1) : rawPath;
  for (const seg of body.split('/')) {
    assertSafeExpressKey(seg, 'data path', span);
  }
  return rawPath;
}

/** Build a safe {@link ExpressCatalogIndex} rejecting empty or duplicate catalog sets. */
export function buildExpressCatalogIndex(
  catalogs: readonly A2uiCatalogDefinition[],
  defaultCatalogId?: string,
): ExpressCatalogIndex {
  if (catalogs.length === 0) {
    throw new ExpressCatalogError('At least one A2UI catalog definition is required.');
  }
  const byId = new Map<string, A2uiCatalogDefinition>();
  const components = new Map<string, { catalogId: string; schema: A2uiComponentSchema }>();
  const functions = new Map<string, { catalogId: string; schema: A2uiFunctionSchema }>();

  for (const cat of catalogs) {
    if (byId.has(cat.catalogId)) {
      throw new ExpressCatalogError(`Duplicate catalogId "${cat.catalogId}".`);
    }
    byId.set(cat.catalogId, cat);
    if (cat.components) {
      for (const key of Object.keys(cat.components)) {
        if (Object.hasOwn(cat.components, key) && !components.has(key)) {
          components.set(key, { catalogId: cat.catalogId, schema: cat.components[key]! });
        }
      }
    }
    if (cat.functions) {
      for (const key of Object.keys(cat.functions)) {
        if (Object.hasOwn(cat.functions, key) && !functions.has(key)) {
          functions.set(key, { catalogId: cat.catalogId, schema: cat.functions[key]! });
        }
      }
    }
  }

  const resolvedDefault = defaultCatalogId ?? catalogs[0]!.catalogId;
  if (!byId.has(resolvedDefault)) {
    throw new ExpressCatalogError(`Default catalogId "${resolvedDefault}" is not registered.`);
  }
  return { byId, defaultCatalogId: resolvedDefault, components, functions };
}

/** Resolve a component schema by name using active surface catalog precedence. */
export function resolveCatalogComponent(
  index: ExpressCatalogIndex,
  activeCatalogId: string,
  name: string,
  explicitCatalogId?: string,
): { readonly catalogId: string; readonly schema: A2uiComponentSchema } | undefined {
  if (explicitCatalogId) {
    const cat = index.byId.get(explicitCatalogId);
    if (!cat) throw new ExpressCatalogError(`Unknown catalogId "${explicitCatalogId}".`);
    if (cat.components && Object.hasOwn(cat.components, name)) {
      return { catalogId: cat.catalogId, schema: cat.components[name]! };
    }
    return undefined;
  }
  const active = index.byId.get(activeCatalogId);
  if (active?.components && Object.hasOwn(active.components, name)) {
    return { catalogId: active.catalogId, schema: active.components[name]! };
  }
  return index.components.get(name);
}

/** Resolve a function schema by name using active surface catalog precedence. */
export function resolveCatalogFunction(
  index: ExpressCatalogIndex,
  activeCatalogId: string,
  name: string,
  explicitCatalogId?: string,
): { readonly catalogId: string; readonly schema: A2uiFunctionSchema } | undefined {
  if (explicitCatalogId) {
    const cat = index.byId.get(explicitCatalogId);
    if (!cat) throw new ExpressCatalogError(`Unknown catalogId "${explicitCatalogId}".`);
    if (cat.functions && Object.hasOwn(cat.functions, name)) {
      return { catalogId: cat.catalogId, schema: cat.functions[name]! };
    }
    return undefined;
  }
  const active = index.byId.get(activeCatalogId);
  if (active?.functions && Object.hasOwn(active.functions, name)) {
    return { catalogId: active.catalogId, schema: active.functions[name]! };
  }
  return index.functions.get(name);
}

/** Normalize an Express `$path` body to a leading-slash RFC 6901 pointer. */
export function normalizeExpressDataPath(raw: string): string {
  if (raw === '' || raw === '/') return '/';
  return raw.startsWith('/') ? raw : `/${raw}`;
}

function isDynamicObject(val: unknown): boolean {
  return typeof val === 'object' && val !== null && !Array.isArray(val) &&
    (Object.hasOwn(val, '@path') || Object.hasOwn(val, '@call'));
}

function containsDynamicObject(val: unknown): boolean {
  if (isDynamicObject(val)) return true;
  if (Array.isArray(val)) return val.some(containsDynamicObject);
  if (typeof val === 'object' && val !== null) {
    return Object.values(val).some(containsDynamicObject);
  }
  return false;
}

/**
 * Enforce `allowBinding: false` on literal-only component properties while walking
 * nested `itemProperties` (such as `Tabs.tabs[*].title` vs `Tabs.tabs[*].child`).
 */
export function assertPropertyBindingsAllowed(
  componentName: string,
  propName: string,
  value: unknown,
  propSchema: Readonly<Record<string, unknown>> | undefined,
  span: ExpressSpan,
): void {
  if (!propSchema || propSchema.allowBinding !== false) return;
  if (propSchema.kind === 'action' || propSchema.kind === 'checks') return;

  if (isDynamicObject(value)) {
    throw new ExpressForbiddenDatabindingError(componentName, propName, span);
  }
  const itemProps = propSchema.itemProperties as
    | Readonly<Record<string, Readonly<Record<string, unknown>>>>
    | undefined;
  if (itemProps && Array.isArray(value)) {
    for (const item of value) {
      if (isDynamicObject(item)) {
        throw new ExpressForbiddenDatabindingError(componentName, propName, span);
      }
      if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
        for (const [subKey, subVal] of Object.entries(item)) {
          const subSchema = Object.hasOwn(itemProps, subKey) ? itemProps[subKey] : undefined;
          if (subSchema && subSchema.allowBinding === false && containsDynamicObject(subVal)) {
            throw new ExpressForbiddenDatabindingError(
              componentName,
              `${propName}[].${subKey}`,
              span,
            );
          }
        }
      }
    }
    return;
  }
  if (containsDynamicObject(value)) {
    throw new ExpressForbiddenDatabindingError(componentName, propName, span);
  }
}

/** Lower an Express `?check(...)` node into an A2UI v1.0 check rule object. */
export function lowerCheckRule(
  check: ExpressCheckNode,
  defaultBoundValue: unknown,
  index: ExpressCatalogIndex,
  activeCatalogId: string,
  evalExpr: ExpressExprEvaluator,
): Record<string, unknown> {
  const fnEntry = resolveCatalogFunction(index, activeCatalogId, check.name);
  if (!fnEntry) {
    throw new ExpressValidationError(`Unknown validation check function "${check.name}".`, {
      code: 'A2UI_EXPRESS_UNKNOWN_FUNCTION',
      ...check.span,
    });
  }
  const argOrder = fnEntry.schema.argOrder ?? fnEntry.schema.requiredArgs ?? [];
  const knownArgs = new Set<string>([...argOrder, ...(fnEntry.schema.requiredArgs ?? [])]);
  const nonValueOrder = argOrder.filter((k) => k !== 'value');
  const args: Record<string, unknown> = {};
  let posIdx = 0;
  let customMessage: string | undefined;

  for (const arg of check.args) {
    if (arg.name === 'message') {
      const msgVal = evalExpr(arg.value, null);
      if (typeof msgVal !== 'string') {
        throw new ExpressValidationError('Check "message" must be a string literal.', arg.span);
      }
      customMessage = msgVal;
    } else if (arg.name !== undefined) {
      assertSafeExpressKey(arg.name, `check "?${check.name}" argument`, arg.span);
      if (knownArgs.size > 0 && !knownArgs.has(arg.name)) {
        throw new ExpressValidationError(
          `Unknown argument "${arg.name}" for check "?${check.name}".`,
          { code: 'A2UI_EXPRESS_UNKNOWN_ARG', ...arg.span },
        );
      }
      args[arg.name] = evalExpr(arg.value, null);
    } else {
      const targetKey = nonValueOrder[posIdx];
      posIdx++;
      if (arg.value.kind === 'variable' && arg.value.isSkipped) continue;
      if (!targetKey) {
        throw new ExpressValidationError(
          `Too many positional arguments for check "?${check.name}".`,
          { code: 'A2UI_EXPRESS_TOO_MANY_ARGS', ...arg.span },
        );
      }
      args[targetKey] = evalExpr(arg.value, null);
    }
  }
  if (!Object.hasOwn(args, 'value') && defaultBoundValue !== undefined) {
    args.value = defaultBoundValue;
  }
  const callObj: Record<string, unknown> = { '@call': check.name, args };
  if (fnEntry.catalogId !== activeCatalogId) callObj.catalogId = fnEntry.catalogId;
  return { condition: callObj, message: customMessage ?? `${check.name} check failed` };
}

/** Lower an Express catalog or `@system` function call into `{ callObj, catalogId }`. */
export function lowerFunctionCall(
  call: ExpressCallNode,
  index: ExpressCatalogIndex,
  activeCatalogId: string,
  evalExpr: ExpressExprEvaluator,
): { readonly callObj: A2uiFunctionCall; readonly catalogId: string } {
  if (call.isSystem) {
    if (!KNOWN_SYSTEM_FUNCTIONS.has(call.callee)) {
      throw new ExpressValidationError(`Unknown protocol system function "${call.callee}".`, {
        code: 'A2UI_EXPRESS_UNKNOWN_FUNCTION',
        ...call.span,
      });
    }
    if (call.args.length > 0) {
      throw new ExpressValidationError(`System function "${call.callee}" takes no arguments.`, {
        code: 'A2UI_EXPRESS_INVALID_ARGS',
        ...call.span,
      });
    }
    return { callObj: { '@call': call.callee }, catalogId: activeCatalogId };
  }

  let explicitCatalogId: string | undefined;
  const filteredArgs: ExpressCallArgNode[] = [];
  for (const arg of call.args) {
    if (arg.name === 'catalogId') {
      const val = evalExpr(arg.value, null);
      if (typeof val !== 'string') {
        throw new ExpressValidationError('Function "catalogId" must be a string.', arg.span);
      }
      explicitCatalogId = val;
    } else {
      filteredArgs.push(arg);
    }
  }

  const fnEntry = resolveCatalogFunction(index, activeCatalogId, call.callee, explicitCatalogId);
  if (!fnEntry) {
    throw new ExpressValidationError(`Unknown function "${call.callee}".`, {
      code: 'A2UI_EXPRESS_UNKNOWN_FUNCTION',
      ...call.span,
    });
  }

  const argOrder = fnEntry.schema.argOrder ?? fnEntry.schema.requiredArgs ?? [];
  const knownArgs = new Set<string>([...argOrder, ...(fnEntry.schema.requiredArgs ?? [])]);
  const compiledArgs: Record<string, unknown> = {};
  let posIdx = 0;

  for (const arg of filteredArgs) {
    if (arg.name !== undefined) {
      assertSafeExpressKey(arg.name, `function "${call.callee}" argument`, arg.span);
      if (knownArgs.size > 0 && !knownArgs.has(arg.name)) {
        throw new ExpressValidationError(
          `Unknown argument "${arg.name}" for function "${call.callee}".`,
          { code: 'A2UI_EXPRESS_UNKNOWN_ARG', ...arg.span },
        );
      }
      compiledArgs[arg.name] = evalExpr(arg.value, null);
    } else {
      const paramName = argOrder[posIdx++];
      if (arg.value.kind === 'variable' && arg.value.isSkipped) continue;
      if (!paramName) {
        throw new ExpressValidationError(
          `Too many positional arguments for function "${call.callee}".`,
          { code: 'A2UI_EXPRESS_TOO_MANY_ARGS', ...arg.span },
        );
      }
      compiledArgs[paramName] = evalExpr(arg.value, null);
    }
  }

  for (const req of fnEntry.schema.requiredArgs ?? []) {
    if (!Object.hasOwn(compiledArgs, req) || compiledArgs[req] === undefined) {
      throw new ExpressValidationError(
        `Function "${call.callee}" is missing required argument "${req}".`,
        { code: 'A2UI_EXPRESS_MISSING_ARG', ...call.span },
      );
    }
  }

  const callObj: A2uiFunctionCall = {
    '@call': call.callee,
    ...(Object.keys(compiledArgs).length > 0 ? { args: compiledArgs } : {}),
    ...(fnEntry.catalogId !== activeCatalogId ? { catalogId: fnEntry.catalogId } : {}),
  };
  return { callObj, catalogId: fnEntry.catalogId };
}

/** Lower an Express `Event("name", context?)` call into an A2UI v1.0 event action. */
export function lowerEventCall(
  call: ExpressCallNode,
  evalExpr: ExpressExprEvaluator,
): Record<string, unknown> {
  let name: unknown;
  let context: unknown;
  let posIdx = 0;
  for (const arg of call.args) {
    if (arg.name === 'name') name = evalExpr(arg.value, null);
    else if (arg.name === 'context') context = evalExpr(arg.value, null);
    else if (arg.name !== undefined) {
      throw new ExpressValidationError(`Unknown Event argument "${arg.name}".`, arg.span);
    } else if (posIdx === 0) {
      name = evalExpr(arg.value, null);
      posIdx++;
    } else if (posIdx === 1) {
      context = evalExpr(arg.value, null);
      posIdx++;
    } else {
      throw new ExpressValidationError('Event accepts at most 2 arguments.', arg.span);
    }
  }
  if (typeof name !== 'string' || name.length === 0) {
    throw new ExpressValidationError('Event requires a non-empty string name.', call.span);
  }
  if (context !== undefined) {
    if (typeof context !== 'object' || context === null || Array.isArray(context)) {
      throw new ExpressValidationError('Event context must be a map object.', call.span);
    }
    return { event: { name, context } };
  }
  return { event: { name } };
}

/** Lower an Express `Template(componentId, path)` call into an A2UI v1.0 template child list. */
export function lowerTemplateCall(
  call: ExpressCallNode,
  inlineCtx: ExpressInlineContext | null,
  evalExpr: ExpressExprEvaluator,
): Record<string, unknown> {
  let componentId: unknown;
  let pathVal: unknown;
  let posIdx = 0;
  for (const arg of call.args) {
    const target = arg.name ?? (posIdx++ === 0 ? 'componentId' : 'path');
    if (target === 'componentId') {
      componentId = evalExpr(
        arg.value,
        inlineCtx
          ? {
            parentId: inlineCtx.parentId,
            propName: `${inlineCtx.propName}_item`,
            deferred: inlineCtx.deferred,
          }
          : null,
      );
    } else if (target === 'path') {
      const rawPath = evalExpr(arg.value, null);
      pathVal = typeof rawPath === 'string'
        ? rawPath
        : typeof rawPath === 'object' && rawPath !== null &&
            typeof (rawPath as Record<string, unknown>)['@path'] === 'string'
        ? (rawPath as Record<string, unknown>)['@path']
        : rawPath;
    } else {
      throw new ExpressValidationError(`Unknown Template argument "${target}".`, arg.span);
    }
  }
  if (typeof componentId !== 'string' || typeof pathVal !== 'string') {
    throw new ExpressValidationError(
      'Template requires componentId (identifier or inline component) and data path.',
      call.span,
    );
  }
  return { componentId, path: assertSafeExpressReadPath(pathVal, call.span) };
}
