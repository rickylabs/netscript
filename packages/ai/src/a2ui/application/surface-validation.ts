/**
 * Atomic component merging, catalog/enum/topology validation, and `callRendererFunction`
 * authorization helpers shared by {@link createA2uiSurfaceStore}.
 *
 * @module
 */

import type { CallRendererFunctionMessage, ErrorMessage } from '../domain/messages.ts';
import { isRecord } from '../domain/schema/guards.ts';
import { safeId, safeName } from '../domain/schema/safe-text.ts';
import { assertNoUnredactedSecrets } from '../domain/security.ts';
import {
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type A2uiComponentSchema,
  isA2uiCallerAllowed,
} from '../domain/types.ts';
import { checkIds, checkRendererCall, checkSafeData } from './catalog-check.ts';
import { checkChildList, createCatalogLookup } from './catalog-values.ts';
import {
  extractDirectChildIds,
  makeFunctionCallError,
  makeStructuredError,
  makeSurfaceError,
} from './dynamic-eval.ts';

function isDynamicExpression(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value['@path'] === 'string' && Object.keys(value).length === 1) return true;
  return typeof value['@call'] === 'string';
}

function matchesDeclaredType(value: unknown, expectedType: unknown): boolean {
  if (typeof expectedType !== 'string') return true;
  switch (expectedType) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isRecord(value);
    case 'null':
      return value === null;
    default:
      return true;
  }
}

/** Names a component in an error. */
function placeOf({ component, id }: A2uiComponentNode): string {
  return `Component "${safeName(component)}" (${safeName(id)})`;
}

/** Resolve a component's schema safely using `Object.hasOwn` against registered catalogs. */
export function resolveCatalogComponentSchema(
  catalogs: ReadonlyMap<string, A2uiCatalogDefinition>,
  node: A2uiComponentNode,
  surfaceCatalogId: string | undefined,
):
  | { readonly catalogId: string; readonly schema: A2uiComponentSchema }
  | { readonly error: string; readonly code: string } {
  const place = placeOf(node);
  const resolvedCatalogId = node['@catalogId'] ?? surfaceCatalogId;
  if (!resolvedCatalogId) {
    return {
      code: 'UNKNOWN_CATALOG',
      error: `${place} has no "@catalogId" and surface has no default "catalogId".`,
    };
  }
  const catalog = catalogs.get(resolvedCatalogId);
  if (!catalog) {
    return {
      code: 'UNKNOWN_CATALOG',
      error: `${place} references an unregistered catalog.`,
    };
  }
  const schema = catalog.components && Object.hasOwn(catalog.components, node.component)
    ? catalog.components[node.component]
    : undefined;
  if (!schema) {
    return {
      code: 'VALIDATION_FAILED',
      error: `${place} is not defined in catalog "${resolvedCatalogId}".`,
    };
  }
  return { catalogId: resolvedCatalogId, schema };
}

/** Validate and merge incoming components into a candidate map (caller discards on any error). */
export function validateAndMergeSurfaceComponents(
  catalogs: ReadonlyMap<string, A2uiCatalogDefinition>,
  surface: {
    readonly surfaceId: string;
    readonly catalogId?: string;
    readonly components: ReadonlyMap<string, A2uiComponentNode>;
  },
  incoming: readonly A2uiComponentNode[],
  enforceSecretGuard: boolean,
): {
  readonly nextComponents: ReadonlyMap<string, A2uiComponentNode>;
  readonly errors: readonly ErrorMessage[];
} {
  const errors: ErrorMessage[] = [];
  const nextMap = new Map(surface.components);
  const incomingIndexById = new Map<string, number>();

  for (let i = 0; i < incoming.length; i++) {
    const node = incoming[i];
    if (!node) continue;
    const unsafe = checkSafeData(node, placeOf(node), true);
    if (unsafe) {
      errors.push(
        makeStructuredError(
          'VALIDATION_FAILED',
          surface.surfaceId,
          `/components/${i}`,
          unsafe.message,
        ),
      );
      continue;
    }
    if (enforceSecretGuard) {
      try {
        assertNoUnredactedSecrets(node);
      } catch (err) {
        errors.push(
          makeStructuredError(
            'VALIDATION_FAILED',
            surface.surfaceId,
            `/components/${i}`,
            err instanceof Error ? err.message : 'Unredacted secret blocked in component.',
          ),
        );
        continue;
      }
    }
    const resolved = resolveCatalogComponentSchema(catalogs, node, surface.catalogId);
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
    let nodeValid = true;
    for (const reqProp of resolved.schema.requiredProps ?? []) {
      if (!Object.hasOwn(node, reqProp) || node[reqProp] === undefined) {
        errors.push(
          makeStructuredError(
            'VALIDATION_FAILED',
            surface.surfaceId,
            `/components/${i}/${reqProp}`,
            `${placeOf(node)} is missing required property "${reqProp}".`,
          ),
        );
        nodeValid = false;
      }
    }
    if (resolved.schema.properties) {
      for (const [propName, propSchema] of Object.entries(resolved.schema.properties)) {
        if (!Object.hasOwn(node, propName) || node[propName] === undefined) continue;
        const propVal = node[propName];
        if (propSchema.kind === 'childList') {
          const found = checkChildList(propVal, `The property ${node.component}.${propName}`);
          if (!found) continue;
          errors.push(
            makeStructuredError(
              'VALIDATION_FAILED',
              surface.surfaceId,
              `/components/${i}/${propName}`,
              found.message,
            ),
          );
          nodeValid = false;
          continue;
        }
        if (isDynamicExpression(propVal)) continue;
        const enumValues = propSchema.enum;
        if (Array.isArray(enumValues) && !enumValues.includes(propVal)) {
          errors.push(
            makeStructuredError(
              'VALIDATION_FAILED',
              surface.surfaceId,
              `/components/${i}/${propName}`,
              `The value of ${node.component}.${propName} is not one of the declared values.`,
            ),
          );
          nodeValid = false;
        } else if (!matchesDeclaredType(propVal, propSchema.type)) {
          errors.push(
            makeStructuredError(
              'VALIDATION_FAILED',
              surface.surfaceId,
              `/components/${i}/${propName}`,
              `Expected type "${String(propSchema.type)}" for ${node.component}.${propName}.`,
            ),
          );
          nodeValid = false;
        }
      }
    }
    if (nodeValid) {
      nextMap.set(node.id, structuredClone(node));
      incomingIndexById.set(node.id, i);
    }
  }

  // Validate implicit Surface parent on incoming root component.
  const rootIncomingIdx = incomingIndexById.get('root');
  if (rootIncomingIdx !== undefined) {
    const rootNode = nextMap.get('root');
    if (rootNode) {
      const rootResolved = resolveCatalogComponentSchema(catalogs, rootNode, surface.catalogId);
      if (
        !('error' in rootResolved) &&
        rootResolved.schema.allowedParents &&
        !rootResolved.schema.allowedParents.includes('Surface')
      ) {
        errors.push(
          makeStructuredError(
            'UNALLOWED_PARENT',
            surface.surfaceId,
            `/components/${rootIncomingIdx}`,
            `Component "${rootNode.component}" is not allowed under root parent "Surface".`,
          ),
        );
      }
    }
  }

  // Validate topology strictly on edges touching at least one incoming node.
  for (const parent of nextMap.values()) {
    const parentIncoming = incomingIndexById.has(parent.id);
    const childIds = extractDirectChildIds(parent);
    if (!parentIncoming && !childIds.some((cid) => incomingIndexById.has(cid))) continue;
    const parentResolved = resolveCatalogComponentSchema(catalogs, parent, surface.catalogId);
    if ('error' in parentResolved) continue;
    for (const childId of childIds) {
      if (!parentIncoming && !incomingIndexById.has(childId)) continue;
      const child = nextMap.get(childId);
      if (!child) continue;
      const childResolved = resolveCatalogComponentSchema(catalogs, child, surface.catalogId);
      if ('error' in childResolved) continue;
      const parentIdx = incomingIndexById.get(parent.id);
      const childIdx = incomingIndexById.get(child.id);
      if (
        parentResolved.schema.allowedChildren &&
        !parentResolved.schema.allowedChildren.includes(child.component)
      ) {
        errors.push(
          makeStructuredError(
            'UNALLOWED_CHILD',
            surface.surfaceId,
            parentIdx !== undefined ? `/components/${parentIdx}` : `/components/${childIdx ?? 0}`,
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
            childIdx !== undefined ? `/components/${childIdx}` : `/components/${parentIdx ?? 0}`,
            `Component "${child.component}" is not allowed under parent "${parent.component}".`,
          ),
        );
      }
    }
  }

  return { nextComponents: nextMap, errors };
}

/**
 * Validate an agent-initiated `callRendererFunction`: IDs, catalog, own-property function,
 * `allowedCallers`, user activation, and every argument and nested call.
 */
export function validateAgentRendererFunctionCall(
  catalogs: ReadonlyMap<string, A2uiCatalogDefinition>,
  call: CallRendererFunctionMessage['callRendererFunction'],
  enforceSecretGuard = true,
): ErrorMessage | undefined {
  const unsafeId = checkIds(call, !enforceSecretGuard);
  if (unsafeId) {
    return makeFunctionCallError(
      'INVALID_FUNCTION_CALL',
      safeId(call.functionCallId, !enforceSecretGuard),
      unsafeId.message,
    );
  }
  const fnName = call.callFunction['@call'];
  const catalogId = call.callFunction.catalogId;
  const catalog = catalogs.get(catalogId);
  if (!catalog) {
    return makeFunctionCallError(
      'UNKNOWN_CATALOG',
      call.functionCallId,
      'Unregistered catalog in callRendererFunction.',
    );
  }
  const fnSchema = catalog.functions && Object.hasOwn(catalog.functions, fnName)
    ? catalog.functions[fnName]
    : undefined;
  if (!fnSchema) {
    return makeFunctionCallError(
      'UNKNOWN_FUNCTION',
      call.functionCallId,
      `Function "${safeName(fnName)}" is not defined in catalog "${catalogId}".`,
    );
  }
  if (!isA2uiCallerAllowed(fnSchema.allowedCallers, 'agent')) {
    return makeFunctionCallError(
      'CALLER_NOT_ALLOWED',
      call.functionCallId,
      `Function "${fnName}" is not callable by "agent" (allowedCallers: "${
        fnSchema.allowedCallers ?? 'rendererOnly'
      }").`,
    );
  }
  const found = checkRendererCall(
    call,
    createCatalogLookup([...catalogs.values()]),
    !enforceSecretGuard,
  );
  return found &&
    makeFunctionCallError('INVALID_FUNCTION_CALL', call.functionCallId, found.message);
}
